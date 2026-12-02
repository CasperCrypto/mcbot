/**
 * The team's work, live, and the loop back to the person.
 *
 * An agent hands a teammate work as a task on Hermes' board (`kanban_create`); Hermes' dispatcher starts
 * it in a session of its own. McBot did not start that work, so without this nothing in the app would
 * show it, and nobody would tell the person when it was done. Every couple of seconds this:
 *
 * 1. reads the board (engine/kanban.ts) and each running task's session (engine/hermesData.ts
 *    `readTaskWork`) and pushes what changed to the windows (`WorkView`, src/harness/teamWork.ts);
 * 2. starts work that waits: Hermes' gateway dispatches only every `kanban.dispatch_interval_seconds`
 *    (60 by default), so a task that is ready is started with one dispatcher pass (`DISPATCH_ARGV`);
 * 3. closes the loop: a McBot run that hands out tasks (shown as `run.handoff`) is remembered in
 *    <workspace>/handoffs.json; once every one of them is settled (done, stopped for the person, waiting
 *    for review) and the agent is free, McBot runs it again in the same conversation with what came of
 *    them (`reportPrompt`), so the lead brings the results back to the person. A report that hands out
 *    more work is followed up the same way, up to MAX_DEPTH times in a row.
 */
import type { TaskView, TaskWork, WorkItem, WorkView } from "../src/contracts/api";
import type { RunEvent } from "../src/contracts/run";
import { SETTLED, handoffTaskId, workItems } from "../src/harness/teamWork";
import { atomicWrite, readTextOrNull } from "./fsutil";
import { readTaskWork } from "./hermesData";
import { readTask, readTasks, tasksCreatedBetween } from "./kanban";
import type { RunStore } from "./runStore";

/** Work an agent handed out in one McBot run, waiting to be brought back to the person. */
export interface PendingReport {
  /** The run that handed it out. */
  runId: string;
  boardId: string;
  agentNodeId: string;
  profile: string;
  /** The conversation the report continues. */
  conversation?: string;
  /** Who asked, when it was someone who joined (a guest sees the report in their own chat). */
  by?: { id: string; name: string };
  tasks: string[];
  /** 0 for work handed out in a person's run; one more for each report that hands out more. */
  depth: number;
  /** Unix ms. */
  since: number;
}

/** Reports that hand out more work are followed up this many times in a row, then left to the person. */
export const MAX_DEPTH = 3;
/** A report still waiting after this long is dropped (its tasks stay on the board). */
export const REPORT_TTL_MS = 3 * 86_400_000;
/** At most one dispatcher pass this often, and only for a task that has waited this long. */
export const DISPATCH_EVERY_MS = 5000;
export const READY_WAIT_MS = 1500;
/** A report that could not start (the board has errors, a budget is spent) is tried again after this long. */
export const RETRY_MS = 30_000;

export interface TeamWorkOptions {
  root: string;
  /** <workspace>/handoffs.json */
  file: string;
  store: RunStore;
  /** Every board with its compiled team: profile → agent node id. */
  boards(): Promise<{ boardId: string; team: ReadonlyMap<string, string> }[]>;
  /** Is a McBot run of this agent going right now (or about to start)? */
  isBusy(profile: string): boolean;
  /** Start the report-back run. Resolves to its run id, null when it can't start now (tried again later), or "drop". */
  report(r: PendingReport, tasks: TaskView[]): Promise<string | null | "drop">;
  /** One dispatcher pass; absent: Hermes' own gateway starts ready tasks on its own schedule. */
  dispatch?(): Promise<void>;
  /** New live work for a board. */
  publish(view: WorkView): void;
  /** Hides saved key values and the home folder in what agents wrote. */
  hide?(text: string): string;
  intervalMs?: number;
  now?(): number;
}

export class TeamWork {
  private pending: PendingReport[] = [];
  private loaded: Promise<void> | null = null;
  /** Runs in flight: who they are, and the tasks they handed out so far. */
  private readonly runs = new Map<string, { boardId: string; agentNodeId: string; profile: string; conversation?: string; by?: { id: string; name: string }; startedAt: number; created: number; tasks: string[]; depth: number }>();
  /** Report runs McBot started, by run id: how deep in a row of reports they are. */
  private readonly depthOf = new Map<string, number>();
  private readonly last = new Map<string, string>();
  private readonly views = new Map<string, WorkView>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking: Promise<void> | null = null;
  private lastDispatch = 0;
  /** A report that could not start waits this long before it is tried again, by the run that handed the work out. */
  private readonly retryAt = new Map<string, number>();
  private dispatching: Promise<void> | null = null;
  private readonly unsubscribe: () => void;

  constructor(private readonly opts: TeamWorkOptions) {
    this.unsubscribe = opts.store.subscribe((e) => this.onEvent(e));
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now();
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.opts.intervalMs ?? 2000);
    this.timer.unref?.();
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.unsubscribe();
  }

  /** The newest live work of a board (read now when nothing was read yet). */
  async view(boardId: string): Promise<WorkView> {
    const known = this.views.get(boardId);
    if (known) return known;
    const board = (await this.opts.boards()).find((b) => b.boardId === boardId);
    return board ? this.read(board.boardId, board.team) : { boardId, items: [] };
  }

  /** Reports waiting for their tasks (tests, diagnostics), once every change to them is on disk. */
  async waiting(): Promise<PendingReport[]> {
    await this.load();
    await this.saving;
    return [...this.pending];
  }

  /** Start ready work now: a task just made, or one whose blocker just finished. */
  nudge(): void {
    this.lastDispatch = 0;
    void this.dispatchSoon(true);
  }

  private onEvent(e: RunEvent): void {
    switch (e.type) {
      case "run.started":
        this.runs.set(e.runId, {
          boardId: e.boardId, agentNodeId: e.agentNodeId, profile: e.profile, startedAt: e.ts, created: 0, tasks: [],
          depth: this.depthOf.get(e.runId) ?? 0,
          ...(e.conversation ? { conversation: e.conversation } : {}),
          ...(e.by ? { by: { id: e.by, name: e.byName ?? "" } } : {}),
        });
        return;
      case "run.tool.finished": {
        const run = this.runs.get(e.runId);
        if (!run || e.tool !== "kanban_create" || e.isError) return;
        run.created += 1;
        const id = handoffTaskId(e.output);
        if (id) this.handedOff(e.runId, id);
        // Started now, not at the gateway's next tick.
        this.nudge();
        return;
      }
      case "run.finished": {
        const run = this.runs.get(e.runId);
        this.runs.delete(e.runId);
        this.depthOf.delete(e.runId);
        if (!run) return;
        // kanban_create answered without its id reaching McBot (a cut preview): find what it made on the board.
        if (run.created > run.tasks.length) {
          for (const t of tasksCreatedBetween(this.opts.root, run.profile, run.startedAt - 1000, e.ts + 1000)) this.handedOff(e.runId, t.id, run);
        }
        if (!run.tasks.length || run.depth >= MAX_DEPTH) return;
        void this.remember({
          runId: e.runId, boardId: run.boardId, agentNodeId: run.agentNodeId, profile: run.profile, tasks: run.tasks, depth: run.depth, since: e.ts,
          ...(run.conversation ? { conversation: run.conversation } : {}),
          ...(run.by ? { by: run.by } : {}),
        });
        return;
      }
      default:
        return;
    }
  }

  /** A task this run made: shown in its chat as a hand-off card. */
  private handedOff(runId: string, taskId: string, known = this.runs.get(runId)): void {
    if (!known || known.tasks.includes(taskId)) return;
    known.tasks.push(taskId);
    const t = readTask(this.opts.root, taskId, new Map());
    this.opts.store.emit(runId, { type: "run.handoff", taskId, title: t?.title ?? "", assignee: t?.assignee ?? null });
  }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      try {
        const saved = JSON.parse((await readTextOrNull(this.opts.file)) ?? "[]") as unknown;
        if (Array.isArray(saved)) this.pending = saved.filter((r): r is PendingReport => !!r && typeof r === "object" && typeof (r as PendingReport).runId === "string" && Array.isArray((r as PendingReport).tasks));
      } catch {
        this.pending = [];
      }
    })();
    return this.loaded;
  }

  /** Changes to handoffs.json, one after another. */
  private saving: Promise<void> = Promise.resolve();

  private queue(fn: () => Promise<void>): Promise<void> {
    const next = this.saving.then(fn);
    this.saving = next.catch((err: unknown) => console.error("[engine] team work: could not save hand-offs:", err));
    return this.saving;
  }

  /** Write the reports as they are now (only from inside `queue`). */
  private write(): Promise<void> {
    return atomicWrite(this.opts.file, `${JSON.stringify(this.pending, null, 2)}\n`);
  }

  private remember(r: PendingReport): Promise<void> {
    return this.queue(async () => {
      await this.load();
      if (this.pending.some((p) => p.runId === r.runId)) return;
      this.pending.push(r);
      await this.write();
    });
  }

  /** A board's live work, read now. */
  private read(boardId: string, team: ReadonlyMap<string, string>): WorkView {
    const tasks = readTasks(this.opts.root, team, boardId);
    const work = new Map<string, TaskWork>();
    for (const t of tasks) {
      if (t.status !== "running" || !t.assignee) continue;
      const w = readTaskWork(this.opts.root, t.assignee, t.id, this.opts.hide);
      if (w) work.set(t.id, w);
    }
    return { boardId, items: workItems(tasks, work, this.now()) };
  }

  tick(): Promise<void> {
    this.ticking ??= this.tickOnce().catch((err: unknown) => console.error("[engine] team work:", err)).finally(() => (this.ticking = null));
    return this.ticking;
  }

  private async tickOnce(): Promise<void> {
    await this.load();
    const boards = await this.opts.boards();
    let waiting = false;
    for (const b of boards) {
      const view = this.read(b.boardId, b.team);
      this.views.set(b.boardId, view);
      const key = JSON.stringify(view.items);
      if (this.last.get(b.boardId) !== key) {
        this.last.set(b.boardId, key);
        this.opts.publish(view);
      }
      const now = this.now();
      waiting ||= view.items.some((i) => i.status === "ready" && i.profile && b.team.has(i.profile) && now - (i.startedAt ?? now) >= READY_WAIT_MS);
    }
    if (waiting) void this.dispatchSoon(false);
    await this.reportSettled(boards);
  }

  private async dispatchSoon(now: boolean): Promise<void> {
    if (!this.opts.dispatch || this.dispatching) return;
    if (!now && this.now() - this.lastDispatch < DISPATCH_EVERY_MS) return;
    this.lastDispatch = this.now();
    this.dispatching = this.opts.dispatch().catch((err: unknown) => console.error("[engine] team work: dispatch:", err)).finally(() => (this.dispatching = null));
    await this.dispatching;
  }

  /** Bring back each agent's handed-out work once all of it is settled and the agent is free. */
  private async reportSettled(boards: { boardId: string; team: ReadonlyMap<string, string> }[]): Promise<void> {
    if (!this.pending.length) return;
    const now = this.now();
    let changed = false;
    for (const r of [...this.pending]) {
      const drop = () => { this.pending = this.pending.filter((p) => p !== r); changed = true; };
      const board = boards.find((b) => b.boardId === r.boardId);
      if (!board || !board.team.has(r.profile) || now - r.since > REPORT_TTL_MS) { drop(); continue; }
      const tasks: TaskView[] = r.tasks.flatMap((id) => {
        const t = readTask(this.opts.root, id, board.team);
        return t ? [t] : [];
      });
      if (tasks.some((t) => !SETTLED.has(t.status))) continue;
      // Put away by a person: nothing to bring back.
      const report = tasks.filter((t) => t.status !== "archived");
      if (!report.length) { drop(); continue; }
      if (this.opts.isBusy(r.profile) || (this.retryAt.get(r.runId) ?? 0) > now) continue;
      const runId = await this.opts.report(r, report).catch((err: unknown) => {
        console.error("[engine] team work: report:", err);
        return null;
      });
      if (runId === "drop") { drop(); continue; }
      if (!runId) {
        this.retryAt.set(r.runId, now + RETRY_MS);
        continue;
      }
      this.retryAt.delete(r.runId);
      this.depthOf.set(runId, r.depth + 1);
      const started = this.runs.get(runId);
      if (started) started.depth = r.depth + 1;
      drop();
    }
    if (changed) await this.queue(() => this.write());
  }
}

/** A board's live work, for windows that have not heard any yet. */
export const NO_WORK = (boardId: string): WorkView => ({ boardId, items: [] as WorkItem[] });

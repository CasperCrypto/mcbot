import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type { WorkView } from "../src/contracts/api";
import { kanbanDb } from "./kanban";
import { RunStore } from "./runStore";
import { MAX_DEPTH, TeamWork, type PendingReport } from "./teamWork";

/** Hermes' board, the columns McBot reads (as engine/kanban.test.ts). */
const DDL = `
CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT, assignee TEXT, status TEXT NOT NULL, priority INTEGER DEFAULT 0,
  created_by TEXT, created_at INTEGER NOT NULL, started_at INTEGER, completed_at INTEGER, result TEXT, last_failure_error TEXT, tenant TEXT);
CREATE TABLE task_links (parent_id TEXT NOT NULL, child_id TEXT NOT NULL, PRIMARY KEY (parent_id, child_id));
CREATE TABLE task_comments (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE task_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, profile TEXT, status TEXT NOT NULL, started_at INTEGER NOT NULL,
  ended_at INTEGER, outcome TEXT, summary TEXT, error TEXT);
`;
const TEAM = new Map([["lead", "n-lead"], ["writer", "n-writer"]]);
const NOW = 1_800_000_000_000;

function setup(opts: { busy?: Set<string>; report?: (r: PendingReport) => Promise<string | null | "drop"> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mcbot-team-"));
  const root = join(dir, "hermes");
  mkdirSync(root, { recursive: true });
  const db = new DatabaseSync(kanbanDb(root));
  db.exec(DDL);
  const store = new RunStore(join(dir, "runs"));
  const published: WorkView[] = [];
  const reports: { r: PendingReport; tasks: string[] }[] = [];
  let dispatches = 0;
  let now = NOW;
  const team = new TeamWork({
    root, file: join(dir, "handoffs.json"), store,
    boards: async () => [{ boardId: "launch", team: TEAM }],
    isBusy: (p) => opts.busy?.has(p) ?? false,
    report: async (r, tasks) => {
      reports.push({ r, tasks: tasks.map((t) => t.id) });
      return opts.report ? opts.report(r) : `run_report_${reports.length}`;
    },
    dispatch: async () => { dispatches++; },
    publish: (v) => published.push(v),
    now: () => now,
  });
  const addTask = (id: string, status: string, over: { assignee?: string; createdBy?: string; result?: string; createdAt?: number } = {}) =>
    db.prepare("INSERT INTO tasks (id, title, body, assignee, status, created_by, created_at, result) VALUES (?, ?, '', ?, ?, ?, ?, ?)")
      .run(id, `Task ${id}`, over.assignee ?? "writer", status, over.createdBy ?? "lead", Math.floor((over.createdAt ?? NOW) / 1000), over.result ?? null);
  const setStatus = (id: string, status: string, result?: string) => db.prepare("UPDATE tasks SET status = ?, result = ? WHERE id = ?").run(status, result ?? null, id);
  return { dir, root, db, store, team, published, reports, addTask, setStatus, dispatches: () => dispatches, tick: (ms = 0) => { now += ms; return team.tick(); } };
}

/** A lead's run that hands the writer a task, as the runs API reports it. */
function leadRun(s: ReturnType<typeof setup>, runId: string, taskId: string, at = NOW, extra: object = {}) {
  s.store.emit(runId, { type: "run.started", boardId: "launch", agentNodeId: "n-lead", profile: "lead", prompt: "Launch it", argv: [], hermesHome: s.root, cwd: "", conversation: "mcbot:launch:n-lead", ...extra }, at);
  s.store.emit(runId, { type: "run.tool.started", tool: "kanban_create", toolNodeId: null }, at + 10);
  s.store.emit(runId, { type: "run.tool.finished", tool: "kanban_create", output: `{"ok": true, "task_id": "${taskId}", "status": "ready"}`, durationMs: 5, isError: false, toolNodeId: null }, at + 20);
}
const finish = (s: ReturnType<typeof setup>, runId: string, at = NOW + 1000) =>
  s.store.emit(runId, { type: "run.finished", status: "succeeded", exitCode: 0, text: "Handed to the writer.", tokens: null, durationMs: 1000, sessionId: "s1", error: null }, at);

describe("TeamWork", () => {
  it("shows a hand-off in the lead's run, starts it at once, and pushes the board's work live", async () => {
    const s = setup();
    s.addTask("t_aaaa0001", "ready");
    leadRun(s, "run_1", "t_aaaa0001");
    const events = await s.store.events("run_1");
    expect(events.find((e) => e.type === "run.handoff")).toMatchObject({ taskId: "t_aaaa0001", title: "Task t_aaaa0001", assignee: "writer" });
    await new Promise((r) => setTimeout(r, 0));
    expect(s.dispatches()).toBe(1);
    await s.tick();
    expect(s.published.at(-1)).toMatchObject({ boardId: "launch", items: [{ taskId: "t_aaaa0001", status: "ready", profile: "writer", agentNodeId: "n-writer" }] });
    const pushed = s.published.length;
    await s.tick();
    expect(s.published).toHaveLength(pushed);
    s.setStatus("t_aaaa0001", "running");
    await s.tick();
    expect(s.published.at(-1)!.items[0]).toMatchObject({ status: "running" });
    expect(await s.team.view("launch")).toEqual(s.published.at(-1));
    s.team.stop();
  });

  it("brings the work back to the lead, in the same conversation, once all of it is settled and the lead is free", async () => {
    const busy = new Set<string>();
    const s = setup({ busy });
    s.addTask("t_aaaa0001", "ready");
    s.addTask("t_aaaa0002", "ready");
    leadRun(s, "run_1", "t_aaaa0001");
    s.store.emit("run_1", { type: "run.tool.finished", tool: "kanban_create", output: '{"ok": true, "task_id": "t_aaaa0002"}', durationMs: 5, isError: false, toolNodeId: null }, NOW + 30);
    finish(s, "run_1");
    await new Promise((r) => setTimeout(r, 0));
    expect(await s.team.waiting()).toEqual([expect.objectContaining({ runId: "run_1", profile: "lead", conversation: "mcbot:launch:n-lead", tasks: ["t_aaaa0001", "t_aaaa0002"], depth: 0 })]);
    expect(JSON.parse(readFileSync(join(s.dir, "handoffs.json"), "utf8"))).toHaveLength(1);

    s.setStatus("t_aaaa0001", "done", "Drafted");
    await s.tick();
    expect(s.reports).toEqual([]);
    s.setStatus("t_aaaa0002", "blocked");
    busy.add("lead");
    await s.tick();
    expect(s.reports).toEqual([]);
    busy.delete("lead");
    await s.tick();
    expect(s.reports).toEqual([{ r: expect.objectContaining({ runId: "run_1", conversation: "mcbot:launch:n-lead" }), tasks: ["t_aaaa0001", "t_aaaa0002"] }]);
    expect(await s.team.waiting()).toEqual([]);
    await s.tick();
    expect(s.reports).toHaveLength(1);
    s.team.stop();
  });

  it("finds what a run made on the board when kanban_create's answer did not carry the id", async () => {
    const s = setup();
    s.addTask("t_bbbb0001", "ready", { createdAt: NOW + 500 });
    s.addTask("t_bbbb0002", "ready", { createdBy: "someone-else", createdAt: NOW + 500 });
    s.store.emit("run_2", { type: "run.started", boardId: "launch", agentNodeId: "n-lead", profile: "lead", prompt: "Go", argv: [], hermesHome: s.root, cwd: "" }, NOW);
    s.store.emit("run_2", { type: "run.tool.finished", tool: "kanban_create", output: "", durationMs: 5, isError: false, toolNodeId: null }, NOW + 600);
    finish(s, "run_2", NOW + 2000);
    await new Promise((r) => setTimeout(r, 0));
    expect((await s.store.events("run_2")).filter((e) => e.type === "run.handoff").map((e) => (e as { taskId: string }).taskId)).toEqual(["t_bbbb0001"]);
    expect((await s.team.waiting())[0]).toMatchObject({ tasks: ["t_bbbb0001"] });
    s.team.stop();
  });

  it("drops work a person put away, and stops following up a chain of reports", async () => {
    const s = setup();
    s.addTask("t_cccc0001", "ready");
    leadRun(s, "run_3", "t_cccc0001");
    finish(s, "run_3");
    await new Promise((r) => setTimeout(r, 0));
    s.setStatus("t_cccc0001", "archived");
    await s.tick();
    expect(s.reports).toEqual([]);
    expect(await s.team.waiting()).toEqual([]);

    // A report run that hands out more work at the last allowed depth is not followed up again.
    s.addTask("t_cccc0002", "ready");
    leadRun(s, "run_deep", "t_cccc0002", NOW, { report: { tasks: ["t_cccc0001"] } });
    (s.team as unknown as { runs: Map<string, { depth: number }> }).runs.get("run_deep")!.depth = MAX_DEPTH;
    finish(s, "run_deep");
    await new Promise((r) => setTimeout(r, 0));
    expect(await s.team.waiting()).toEqual([]);
    s.team.stop();
  });

  it("tries a report that could not start again later, and drops one for a guest who left", async () => {
    let answer: string | null | "drop" = null;
    const s = setup({ report: async () => answer });
    s.addTask("t_dddd0001", "done");
    leadRun(s, "run_4", "t_dddd0001");
    finish(s, "run_4");
    await new Promise((r) => setTimeout(r, 0));
    await s.tick();
    expect(s.reports).toHaveLength(1);
    await s.tick(1000);
    expect(s.reports).toHaveLength(1);
    answer = "drop";
    await s.tick(31_000);
    expect(s.reports).toHaveLength(2);
    expect(await s.team.waiting()).toEqual([]);
    s.team.stop();
  });
});

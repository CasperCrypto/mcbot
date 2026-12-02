/**
 * The team's work outside McBot's own runs, in the shapes the app shows (pure).
 *
 * An agent with hand-offs gives teammates tasks on Hermes' board (`kanban_create`); Hermes' dispatcher
 * starts each in a session of its own. The engine (engine/teamWork.ts) reads the board and those sessions
 * and pushes `WorkItem`s live, so the app shows who is working on what as it happens. When every task an
 * agent handed out in one run is settled, the engine runs that agent again in the same conversation with
 * `reportPrompt`, so it brings the results back to the person instead of leaving them on the board.
 */
import type { TaskStatus, TaskView, TaskWork, WorkItem } from "../contracts/api";

/** Hermes' `kanban_create` answers `{"ok": true, "task_id": "t_…", …}` (tools/kanban_tools.py `_ok`). */
export function handoffTaskId(output: string): string | null {
  const m = /"task_id"\s*:\s*"(t_[a-f0-9]{4,32})"/.exec(output);
  return m ? m[1]! : null;
}

/** Needs nothing more from its agent for now: finished, stopped for a person, waiting for a review, or put away. */
export const SETTLED: ReadonlySet<TaskStatus> = new Set<TaskStatus>(["done", "blocked", "review", "archived"]);

/** What shows as the team's work: what is being done, what waits to start, what waits for a person. */
const OPEN: ReadonlySet<TaskStatus> = new Set<TaskStatus>(["triage", "todo", "scheduled", "ready", "running", "blocked", "review"]);

/** How long a finished task stays in the live list, so a chat's hand-off cards can show how it ended. */
export const RECENT_MS = 24 * 3_600_000;
/** At most this many items per board, newest first. */
export const MAX_ITEMS = 100;

/** The board's tasks (newest first, engine/kanban.ts readTasks) as live work; `work` holds running tasks' sessions. */
export function workItems(tasks: readonly TaskView[], work: ReadonlyMap<string, TaskWork>, now: number): WorkItem[] {
  return tasks
    .filter((t) => OPEN.has(t.status) || (t.status === "done" && (t.completedAt ?? 0) >= now - RECENT_MS))
    .slice(0, MAX_ITEMS)
    .map((t) => {
      const w = t.status === "running" ? work.get(t.id) : undefined;
      const last = w?.recent.at(-1);
      return {
        taskId: t.id,
        title: t.title,
        profile: t.assignee,
        agentNodeId: t.agentNodeId,
        status: t.status,
        createdBy: t.createdBy,
        startedAt: t.startedAt ?? t.createdAt,
        step: last ? { tool: last.tool, detail: last.detail } : null,
        steps: w?.steps ?? 0,
        lastAt: w?.lastAt ?? null,
        result: t.status === "running" ? null : t.result ?? t.error ?? null,
        completedAt: t.completedAt,
      };
    });
}

const clip = (text: string, n: number) => {
  const t = text.trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

/** Each result is kept whole up to this many characters; the lead reads more with `kanban_show`. */
export const REPORT_RESULT_MAX = 4000;

function outcome(t: TaskView): string {
  const said = (t.result ?? t.error ?? "").trim();
  switch (t.status) {
    case "done": return said ? `done. Result:\n${clip(said, REPORT_RESULT_MAX)}` : "done.";
    case "blocked": return said ? `stopped and needs the person: ${clip(said, 600)}` : "stopped and needs the person.";
    case "review": return said ? `finished and waits for the person's review. Result:\n${clip(said, REPORT_RESULT_MAX)}` : "finished and waits for the person's review.";
    default: return `${t.status}.`;
  }
}

/**
 * What McBot sends the lead when the work it handed out is settled: one block per task with its outcome,
 * then what to do with it. `nameOf` turns a profile into the name people know ("writer" → "Writer").
 */
export function reportPrompt(tasks: readonly TaskView[], nameOf: (profile: string) => string): string {
  const lines = tasks.map((t) => `- ${t.assignee ? nameOf(t.assignee) : "Nobody yet"}, "${clip(t.title, 120)}" (${t.id}): ${outcome(t)}`);
  const one = tasks.length === 1;
  return [
    `${one ? "The work you handed out is" : "All the work you handed out is"} settled:`,
    lines.join("\n\n"),
    "Bring it together for the person now: what came of it, what is still open, and anything you need from them. If a result needs work, hand it out again; `kanban_show` has the whole task.",
  ].join("\n\n");
}

/** Who the report is from, in the chat: "Writer finished", "Writer and Designer finished", "3 teammates finished". */
export function reportTitle(names: readonly string[]): string {
  const who = [...new Set(names)];
  if (who.length === 0) return "Your team finished";
  if (who.length === 1) return `${who[0]} finished`;
  if (who.length === 2) return `${who[0]} and ${who[1]} finished`;
  return `${who.length} teammates finished`;
}

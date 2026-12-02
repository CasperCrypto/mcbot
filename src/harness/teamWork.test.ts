import { describe, expect, it } from "vitest";
import type { TaskView, TaskWork } from "../contracts/api";
import { MAX_ITEMS, RECENT_MS, REPORT_RESULT_MAX, handoffTaskId, reportPrompt, reportTitle, workItems } from "./teamWork";

const NOW = 1_800_000_000_000;
const task = (id: string, over: Partial<TaskView> = {}): TaskView => ({
  id, title: `Task ${id}`, body: "", assignee: "writer", agentNodeId: "n-writer", status: "ready", priority: 0,
  createdBy: "lead", createdAt: NOW - 60_000, startedAt: null, completedAt: null, result: null, error: null,
  parents: [], children: [], comments: 0, ...over,
});

describe("handoffTaskId", () => {
  it("reads the task id from kanban_create's answer, also when the preview is cut short", () => {
    expect(handoffTaskId('{"ok": true, "task_id": "t_1a2b3c4d", "status": "ready", "gated": false}')).toBe("t_1a2b3c4d");
    expect(handoffTaskId('{"ok": true, "task_id": "t_9f9f", "stat')).toBe("t_9f9f");
  });
  it("finds nothing in a failure or another tool's answer", () => {
    expect(handoffTaskId('{"error": "assignee is required"}')).toBeNull();
    expect(handoffTaskId("")).toBeNull();
    expect(handoffTaskId('{"task_id": "../../etc"}')).toBeNull();
  });
});

describe("workItems", () => {
  it("lists open work and recently finished work, with a running task's latest step", () => {
    const work = new Map<string, TaskWork>([["t_run1", { steps: 3, recent: [{ tool: "web_search", detail: "launch ideas", at: NOW - 5000 }], said: "Looking", lastAt: NOW - 5000 }]]);
    const items = workItems([
      task("t_run1", { status: "running", startedAt: NOW - 120_000 }),
      task("t_wait", { status: "ready" }),
      task("t_done", { status: "done", completedAt: NOW - 3_600_000, result: "Drafted it" }),
      task("t_old0", { status: "done", completedAt: NOW - RECENT_MS - 1 }),
      task("t_arch", { status: "archived" }),
      task("t_blok", { status: "blocked", error: "Needs the brand colours" }),
    ], work, NOW);
    expect(items.map((i) => i.taskId)).toEqual(["t_run1", "t_wait", "t_done", "t_blok"]);
    expect(items[0]).toMatchObject({ status: "running", profile: "writer", agentNodeId: "n-writer", startedAt: NOW - 120_000, step: { tool: "web_search", detail: "launch ideas" }, steps: 3, lastAt: NOW - 5000, result: null });
    expect(items[1]).toMatchObject({ step: null, steps: 0, startedAt: NOW - 60_000 });
    expect(items[2]).toMatchObject({ result: "Drafted it", completedAt: NOW - 3_600_000 });
    expect(items[3]).toMatchObject({ result: "Needs the brand colours" });
  });
  it("keeps a board's list short", () => {
    const many = Array.from({ length: MAX_ITEMS + 20 }, (_, i) => task(`t_${(1000 + i).toString(16)}`));
    expect(workItems(many, new Map(), NOW)).toHaveLength(MAX_ITEMS);
  });
});

describe("reportPrompt", () => {
  const nameOf = (p: string) => ({ writer: "Writer", designer: "Designer" })[p] ?? p;
  it("gives the lead each outcome in words, then what to do with it", () => {
    const text = reportPrompt([
      task("t_aaaa", { title: "Draft the launch post", status: "done", result: "Launch day is here." }),
      task("t_bbbb", { title: "Make the hero image", assignee: "designer", status: "blocked", error: "Needs the brand colours" }),
      task("t_cccc", { title: "Check the copy", status: "review", result: "Looks good" }),
    ], nameOf);
    expect(text).toBe([
      "All the work you handed out is settled:",
      [
        '- Writer, "Draft the launch post" (t_aaaa): done. Result:\nLaunch day is here.',
        '- Designer, "Make the hero image" (t_bbbb): stopped and needs the person: Needs the brand colours',
        '- Writer, "Check the copy" (t_cccc): finished and waits for the person\'s review. Result:\nLooks good',
      ].join("\n\n"),
      "Bring it together for the person now: what came of it, what is still open, and anything you need from them. If a result needs work, hand it out again; `kanban_show` has the whole task.",
    ].join("\n\n"));
  });
  it("keeps a long result to its first part", () => {
    const text = reportPrompt([task("t_aaaa", { status: "done", result: "x".repeat(REPORT_RESULT_MAX + 500) })], nameOf);
    expect(text.startsWith("The work you handed out is settled:")).toBe(true);
    expect(text).toContain(`${"x".repeat(REPORT_RESULT_MAX - 1)}…`);
    expect(text).not.toContain("x".repeat(REPORT_RESULT_MAX));
  });
});

describe("reportTitle", () => {
  it("names who finished", () => {
    expect(reportTitle([])).toBe("Your team finished");
    expect(reportTitle(["Writer", "Writer"])).toBe("Writer finished");
    expect(reportTitle(["Writer", "Designer"])).toBe("Writer and Designer finished");
    expect(reportTitle(["Writer", "Designer", "Coder"])).toBe("3 teammates finished");
  });
});

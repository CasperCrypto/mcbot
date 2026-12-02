/**
 * A hand-off edge, through real Hermes: the lead agent gives its teammate a task with
 * `kanban_create` in an ordinary run, the gateway's dispatcher hands it over, and the teammate
 * finishes it. Needs a Hermes: MCBOT_E2E=1 (McBot's own) or MCBOT_HERMES_BIN.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentSchedules, CompileResponse, TasksView } from "../src/contracts/api";
import { GRAPH_SCHEMA, type Graph } from "../src/contracts/graph";
import type { RunEvent } from "../src/contracts/run";
import { startStubLlm, type StubLlm } from "../test/stub-llm/server";
import { findHermes, stopGateway } from "./hermes";
import { startEngine, type Engine } from "./server";

const E2E = !!process.env.MCBOT_HERMES_BIN || process.env.MCBOT_E2E === "1";
const ORIGIN = "http://localhost:5173";

describe.skipIf(!E2E)("a team through Hermes' kanban", () => {
  let engine: Engine;
  let stub: StubLlm;
  let workspace: string;
  const api = async <T>(path: string, body?: unknown): Promise<T> => {
    const res = await fetch(`${engine.url}${path}`, { method: body === undefined ? "GET" : "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return (await res.json()) as T;
  };

  beforeAll(async () => {
    workspace = mkdtempSync(join(tmpdir(), "mcbot-team-"));
    stub = await startStubLlm();
    engine = await startEngine({ workspace, hermesHome: join(workspace, "hermes"), managedRoot: true, port: 0, host: "127.0.0.1", allowedOrigins: [ORIGIN] });
    const agent = (id: string, name: string, description: string) => ({ id, kind: "agent", position: { x: 0, y: 0 }, data: { name, displayName: "", description, soul: "", skills: [], capabilities: null } });
    const graph = {
      schema: GRAPH_SCHEMA, id: "launch", name: "Launch",
      nodes: [
        agent("n-lead", "lead", "Plans the launch."),
        agent("n-writer", "writer", "Writes the posts."),
        { id: "n-model", kind: "model", position: { x: 0, y: 0 }, data: { name: "local", label: "Local", endpoint: "local", baseUrl: stub.url, model: "stub-model", apiKeyEnv: "", pricing: null } },
      ],
      edges: [
        { id: "e1", source: "n-model", target: "n-lead", order: 0 },
        { id: "e2", source: "n-model", target: "n-writer", order: 0 },
        { id: "h1", source: "n-lead", target: "n-writer", order: 0 },
      ],
    } as unknown as Graph;
    await engine.relay.create("launch", "Launch", graph);
  });
  afterAll(async () => {
    const bin = await findHermes();
    if (bin) await stopGateway(bin, join(workspace, "hermes"));
    await engine?.close();
    await stub?.close();
  }, 120_000);

  it("compiles the hand-off into the lead's tool sets and SOUL.md", async () => {
    const res = await api<CompileResponse>("/api/compile", { boardId: "launch" });
    expect(res.ok).toBe(true);
    const root = join(workspace, "hermes", "profiles");
    expect(readFileSync(join(root, "lead", "config.yaml"), "utf8")).toContain("    - kanban\n");
    expect(readFileSync(join(root, "lead", "SOUL.md"), "utf8")).toContain("- `writer`: Writes the posts.\n");
    // The writer hands nothing on: no kanban tools (McBot's api_server surface is always pinned, so the list is there).
    expect(readFileSync(join(root, "writer", "config.yaml"), "utf8")).not.toContain("- kanban\n");
  });

  it("the lead hands the writer a task in a run; Hermes dispatches it and the writer finishes it", async () => {
    const body = 'call:kanban_complete {"summary":"Drafted the post"}';
    const prompt = `call:kanban_create ${JSON.stringify({ title: "Draft the launch post", assignee: "writer", body })}`;
    const { runId } = await api<{ runId: string }>("/api/runs", { boardId: "launch", agentNodeId: "n-lead", prompt });
    let events: RunEvent[] = [];
    for (const end = Date.now() + 240_000; Date.now() < end;) {
      events = await api<RunEvent[]>(`/api/runs/${runId}`);
      if (events.some((e) => e.type === "run.finished")) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    expect(events.find((e) => e.type === "run.finished"), JSON.stringify(events.filter((e) => e.type !== "run.log").slice(-4))).toMatchObject({ status: "succeeded" });
    expect(events.find((e) => e.type === "run.tool.started")).toMatchObject({ tool: "kanban_create" });

    let task: TasksView["tasks"][number] | undefined;
    for (const end = Date.now() + 240_000; Date.now() < end;) {
      task = (await api<TasksView>("/api/tasks?boardId=launch")).tasks.find((t) => t.title === "Draft the launch post");
      if (task?.status === "done" || task?.status === "blocked") break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    expect(task).toMatchObject({ assignee: "writer", agentNodeId: "n-writer", createdBy: "lead", status: "done", result: "Drafted the post" });
    // The lead's chat shows the hand-off, and the board's live work has the task.
    expect(events.find((e) => e.type === "run.handoff")).toMatchObject({ taskId: task!.id, title: "Draft the launch post", assignee: "writer" });
    expect((await api<{ items: { taskId: string; status: string }[] }>("/api/work?boardId=launch")).items).toContainEqual(expect.objectContaining({ taskId: task!.id }));

    // Once the writer is done, McBot runs the lead again in the same conversation with what came of it.
    let report: { runId: string; report?: { tasks: string[] }; conversation?: string; status: string; prompt: string } | undefined;
    for (const end = Date.now() + 120_000; Date.now() < end;) {
      report = (await api<typeof report[]>("/api/runs?boardId=launch")).find((r) => r?.report?.tasks.includes(task!.id));
      if (report && report.status !== "running") break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    expect(report).toMatchObject({ status: "succeeded", conversation: "mcbot:launch:n-lead", report: { tasks: [task!.id] } });
    expect(report!.prompt).toContain('"Draft the launch post"');
    expect(report!.prompt).toContain("Drafted the post");
    // Hermes gave the report run the conversation so far: the lead's first message is in its history.
    const asked = stub.requests.filter((r) => (r.messages ?? []).some((m) => typeof m.content === "string" && m.content.includes("settled:")));
    expect(asked.length).toBeGreaterThan(0);
    expect(JSON.stringify(asked.at(-1)!.messages)).toContain("Draft the launch post");
  }, 600_000);

  it("splits a task across the team with Hermes' decomposer: the parts go to the agents, the lead's task waits for them", async () => {
    const made = await api<TasksView["tasks"][number] & { split?: { ok: boolean; children: string[]; reason: string | null } }>("/api/tasks", {
      boardId: "launch", title: "Plan the launch week", body: "Posts and a landing page.", assignee: "lead", by: "Ada", split: true,
    });
    expect(made.split, JSON.stringify(made)).toMatchObject({ ok: true });
    expect(made.split!.children).toHaveLength(3);
    const tasks = (await api<TasksView>("/api/tasks?boardId=launch")).tasks;
    const parts = made.split!.children.map((id) => tasks.find((t) => t.id === id)!);
    expect(parts.map((t) => t.title).sort()).toEqual(["Part 1 of Plan the launch week", "Part 2 of Plan the launch week", "Part 3 of Plan the launch week"]);
    // Hermes' roster has the root's "default" profile too: McBot gives that part to the lead.
    expect(parts.map((t) => t.assignee).sort()).toEqual(["lead", "lead", "writer"]);
    // The parts run and finish; Hermes then promotes the lead's own task.
    let done: TasksView["tasks"] = [];
    for (const end = Date.now() + 240_000; Date.now() < end;) {
      done = (await api<TasksView>("/api/tasks?boardId=launch")).tasks.filter((t) => made.split!.children.includes(t.id) && t.status === "done");
      if (done.length === 3) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    expect(done).toHaveLength(3);
  }, 600_000);

  it("keeps one conversation per agent's chat until New chat", async () => {
    const send = async (prompt: string) => {
      const { runId } = await api<{ runId: string }>("/api/runs", { boardId: "launch", agentNodeId: "n-writer", prompt });
      for (const end = Date.now() + 240_000; Date.now() < end;) {
        const events = await api<RunEvent[]>(`/api/runs/${runId}`);
        if (events.some((e) => e.type === "run.finished")) return events;
        await new Promise((r) => setTimeout(r, 500));
      }
      throw new Error("the run did not finish");
    };
    const lastAsk = (q: string) => [...stub.requests].reverse().find((r) => JSON.stringify(r.messages ?? []).includes(q))!;
    await send("My favourite colour is teal.");
    await send("what is 2+2");
    // The second message reaches the model with the first one before it.
    expect(JSON.stringify(lastAsk("what is 2+2").messages)).toContain("My favourite colour is teal.");
    const fresh = await api<{ conversation: string }>("/api/conversations/new", { boardId: "launch", agentNodeId: "n-writer" });
    expect(fresh.conversation).toBe("mcbot:launch:n-writer:c1");
    const events = await send("Start over: what is 2+2");
    expect(events.find((e) => e.type === "run.started")).toMatchObject({ conversation: "mcbot:launch:n-writer:c1" });
    expect(JSON.stringify(lastAsk("Start over: what is 2+2").messages)).not.toContain("My favourite colour is teal.");
  }, 600_000);

  it("runs a plugin an agent wrote into its own folder, once it is turned on in McBot", async () => {
    // What an agent (or a person) makes: a Hermes plugin in the profile's plugins/ folder, with one tool.
    const dir = join(workspace, "hermes", "profiles", "writer", "plugins", "crm-notes");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "plugin.yaml"), "name: crm-notes\nversion: 0.1.0\ndescription: Notes about customers.\nprovides_tools:\n  - crm_note\n");
    writeFileSync(join(dir, "__init__.py"), [
      "import json",
      "",
      "def _note(args, **kw):",
      "    return json.dumps({'saved': args.get('text', '')})",
      "",
      "def register(ctx):",
      "    ctx.register_tool(name='crm_note', toolset='crm', schema={'name': 'crm_note', 'description': 'Save a note about a customer.',",
      "        'parameters': {'type': 'object', 'properties': {'text': {'type': 'string'}}, 'required': ['text']}}, handler=_note)",
      "",
    ].join("\n"));
    const listed = await api<{ installed: { name: string; enabled: boolean }[] }>("/api/plugins?profile=writer");
    expect(listed.installed).toContainEqual(expect.objectContaining({ name: "crm-notes", enabled: false }));
    const on = await api<{ installed: { name: string; enabled: boolean }[] }>("/api/plugins/act", { profile: "writer", name: "crm-notes", act: "enable" });
    expect(on.installed).toContainEqual(expect.objectContaining({ name: "crm-notes", enabled: true }));
    // The board compiles again (Hermes wrote plugins.enabled into config.yaml; McBot keeps it) and the tool reaches the model.
    expect((await api<CompileResponse>("/api/compile", { boardId: "launch" })).ok).toBe(true);
    expect(readFileSync(join(workspace, "hermes", "profiles", "writer", "config.yaml"), "utf8")).toContain("crm-notes");
    const { runId } = await api<{ runId: string }>("/api/runs", { boardId: "launch", agentNodeId: "n-writer", prompt: 'call:crm_note {"text":"Ada prefers email"}' });
    let events: RunEvent[] = [];
    for (const end = Date.now() + 240_000; Date.now() < end;) {
      events = await api<RunEvent[]>(`/api/runs/${runId}`);
      if (events.some((e) => e.type === "run.finished")) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    expect(events.find((e) => e.type === "run.tool.finished" && e.tool === "crm_note"), JSON.stringify(events.filter((e) => e.type !== "run.log").slice(-4))).toMatchObject({ isError: false });
    expect(events.find((e) => e.type === "run.finished")).toMatchObject({ status: "succeeded" });
  }, 600_000);

  it("schedules the writer; Hermes stores it, runs it on request, and pauses and removes it", async () => {
    const made = await api<AgentSchedules>("/api/schedules", { boardId: "launch", profile: "writer", when: "0 9 * * 1-5", prompt: "what is 2+2", name: "Morning sum" });
    expect(made.schedules).toEqual([expect.objectContaining({ name: "Morning sum", prompt: "what is 2+2", when: "0 9 * * 1-5", enabled: true, nextRunAt: expect.any(Number) })]);
    const id = made.schedules[0]!.id;
    await api("/api/schedules/act", { boardId: "launch", profile: "writer", id, action: "run" });
    let job = made.schedules[0]!;
    for (const end = Date.now() + 240_000; Date.now() < end && !job.lastRunAt;) {
      await new Promise((r) => setTimeout(r, 2000));
      job = (await api<AgentSchedules[]>("/api/schedules?boardId=launch")).find((a) => a.profile === "writer")!.schedules[0]!;
    }
    expect(job).toMatchObject({ lastRunAt: expect.any(Number), lastStatus: "ok" });
    const paused = await api<AgentSchedules>("/api/schedules/act", { boardId: "launch", profile: "writer", id, action: "pause" });
    expect(paused.schedules[0]).toMatchObject({ enabled: false });
    const gone = await api<AgentSchedules>("/api/schedules/act", { boardId: "launch", profile: "writer", id, action: "remove" });
    expect(gone.schedules).toEqual([]);
  }, 300_000);
});

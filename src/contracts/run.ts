/**
 * Contract 3 of 3 — the run event shape (docs/BUILD.md §2.2.3).
 *
 * One JSON object per line in <workspace>/runs/<runId>.jsonl, and the same
 * objects on the engine's live event stream. Events are produced by the engine
 * from two sources only:
 *   - the Hermes process it spawned (exit code, stderr), and
 *   - `hermes chat --format stream-json` records on its stdout
 *     (system/init, text, tool_use, tool_result, result — see docs/HERMES.md).
 * After a run the engine reads that session's row from the profile's state.db
 * and emits `run.cost`.
 *
 * McBot's own Hermes runs through the gateway's runs API instead (engine/hermesRuns.ts), whose
 * events map to the same shapes, plus `run.approval` when Hermes asks the person before a risky
 * action and `run.approval.settled` once answered (added in v1, additively), and `run.question` when
 * the agent asks the person something (Hermes' clarify tool) with `run.question.settled` once it is
 * answered, skipped or timed out (added in v1, additively). `run.handoff` names a task the agent handed
 * a teammate (Hermes' `kanban_create`), and `run.started` says which conversation the run continues and,
 * for McBot's report-back runs, which finished tasks it brings back (added in v1, additively).
 */
import { z } from "zod";

export const RUN_EVENT_VERSION = 1;

export const TokensSchema = z.object({
  input: z.number().int().min(0),
  output: z.number().int().min(0),
  total: z.number().int().min(0),
  cacheRead: z.number().int().min(0),
  cacheWrite: z.number().int().min(0),
});
export type Tokens = z.infer<typeof TokensSchema>;

export const RunStatusSchema = z.enum(["queued", "running", "succeeded", "failed", "interrupted"]);
export type RunStatus = z.infer<typeof RunStatusSchema>;

const base = {
  v: z.literal(RUN_EVENT_VERSION),
  runId: z.string().min(1),
  /** 0-based, strictly increasing within a run. */
  seq: z.number().int().min(0),
  /** Unix epoch milliseconds. */
  ts: z.number().int(),
};

export const RunEventSchema = z.discriminatedUnion("type", [
  z.object({
    ...base,
    type: z.literal("run.started"),
    boardId: z.string(),
    agentNodeId: z.string(),
    profile: z.string(),
    prompt: z.string(),
    /** argv after the hermes executable, for reproducibility. */
    argv: z.array(z.string()),
    hermesHome: z.string(),
    cwd: z.string(),
    /** Someone who joined this computer (Share) started it: their member id and name. Absent: the host. */
    by: z.string().optional(),
    byName: z.string().optional(),
    /** The conversation it continues (Hermes' `X-Hermes-Session-Key`): one per agent's chat until "New chat". */
    conversation: z.string().optional(),
    /** McBot started it to bring back the work this agent handed out, once those tasks finished. */
    report: z.object({ tasks: z.array(z.string()) }).optional(),
  }),
  z.object({
    ...base,
    type: z.literal("run.session"),
    sessionId: z.string(),
    model: z.string(),
  }),
  z.object({ ...base, type: z.literal("run.text"), text: z.string() }),
  z.object({
    ...base,
    type: z.literal("run.tool.started"),
    tool: z.string(),
    input: z.unknown().optional(),
    /** Tool node whose MCP server owns this tool (mcp_<server>_<tool>), if any. */
    toolNodeId: z.string().nullable(),
  }),
  z.object({
    ...base,
    type: z.literal("run.tool.finished"),
    tool: z.string(),
    output: z.string(),
    durationMs: z.number().min(0),
    isError: z.boolean(),
    toolNodeId: z.string().nullable(),
  }),
  z.object({ ...base, type: z.literal("run.log"), stream: z.enum(["stderr", "stdout"]), line: z.string() }),
  z.object({
    ...base,
    type: z.literal("run.handoff"),
    /** The task it made on Hermes' board, and who it went to (a profile; null = nobody yet). */
    taskId: z.string(),
    title: z.string(),
    assignee: z.string().nullable(),
  }),
  z.object({
    ...base,
    type: z.literal("run.approval"),
    /** Hermes' prompt id and generation: what an answer must carry back. */
    promptId: z.string(),
    generation: z.number().int(),
    /** What it wants to do, and Hermes' reason for asking. */
    command: z.string(),
    description: z.string(),
    /** Subset of once | session | always | deny. */
    choices: z.array(z.string()),
  }),
  z.object({ ...base, type: z.literal("run.approval.settled"), promptId: z.string(), choice: z.string().nullable() }),
  z.object({
    ...base,
    type: z.literal("run.question"),
    /** Hermes' prompt id and generation: what an answer must carry back. */
    promptId: z.string(),
    generation: z.number().int(),
    question: z.string(),
    /** Its options (empty: a free answer); "(recommended)" marks Hermes' suggestion. */
    choices: z.array(z.string()),
    /** Any number of the options may be picked. */
    multiSelect: z.boolean(),
    /** Seconds before Hermes stops waiting and the agent goes on without an answer. */
    timeoutS: z.number().nullable(),
  }),
  z.object({ ...base, type: z.literal("run.question.settled"), promptId: z.string(), answer: z.string().nullable() }),
  z.object({
    ...base,
    type: z.literal("run.finished"),
    status: z.enum(["succeeded", "failed", "interrupted"]),
    exitCode: z.number().int().nullable(),
    text: z.string(),
    tokens: TokensSchema.nullable(),
    durationMs: z.number().min(0),
    sessionId: z.string().nullable(),
    error: z.string().nullable(),
  }),
  z.object({
    ...base,
    type: z.literal("run.cost"),
    sessionId: z.string(),
    model: z.string().nullable(),
    provider: z.string().nullable(),
    /** sessions.estimated_cost_usd from the profile's state.db (null = Hermes had no price). */
    reportedUsd: z.number().nullable(),
    /** sessions.cost_status, verbatim. */
    costStatus: z.string().nullable(),
    /** McBot estimate from the model node's pricing (null = no pricing set). */
    estimatedUsd: z.number().nullable(),
  }),
]);
export type RunEvent = z.infer<typeof RunEventSchema>;
export type RunEventType = RunEvent["type"];

/** Distributive Omit so each union member keeps its own fields. */
export type RunEventInput = RunEvent extends infer E
  ? E extends RunEvent
    ? Omit<E, "v" | "runId" | "seq" | "ts">
    : never
  : never;

/** A run folded from its events — what the Workflows/Agents/Cost tabs read. */
export interface RunSummary {
  runId: string;
  boardId: string;
  agentNodeId: string;
  profile: string;
  prompt: string;
  status: RunStatus;
  startedAt: number;
  finishedAt: number | null;
  sessionId: string | null;
  model: string | null;
  text: string;
  tokens: Tokens | null;
  toolCalls: number;
  toolErrors: number;
  error: string | null;
  reportedUsd: number | null;
  estimatedUsd: number | null;
  /** Hermes is waiting for the person to allow or deny this, right now. */
  approval: { promptId: string; command: string; description: string; choices: string[] } | null;
  /** The agent asked the person this and waits for the answer, right now (Hermes' clarify). */
  question?: { promptId: string; question: string; choices: string[]; multiSelect: boolean; timeoutS: number | null; at: number } | null;
  /** Who started it, when it wasn't the host (Share): member id and name. */
  by?: string;
  byName?: string;
  /** The conversation it continues; a change between two runs is a "New chat". */
  conversation?: string;
  /** A report-back run: the tasks whose results it brings back. */
  report?: { tasks: string[] };
  /** Tasks it handed teammates, in order (absent: none). */
  handoffs?: { taskId: string; title: string; assignee: string | null }[];
}

export function summarizeRun(events: readonly RunEvent[]): RunSummary | null {
  const start = events.find((e) => e.type === "run.started");
  if (!start || start.type !== "run.started") return null;
  const s: RunSummary = {
    runId: start.runId,
    boardId: start.boardId,
    agentNodeId: start.agentNodeId,
    profile: start.profile,
    prompt: start.prompt,
    status: "running",
    startedAt: start.ts,
    finishedAt: null,
    sessionId: null,
    model: null,
    text: "",
    tokens: null,
    toolCalls: 0,
    toolErrors: 0,
    error: null,
    reportedUsd: null,
    estimatedUsd: null,
    approval: null,
    question: null,
  };
  if (start.by) {
    s.by = start.by;
    s.byName = start.byName;
  }
  if (start.conversation) s.conversation = start.conversation;
  if (start.report) s.report = start.report;
  for (const e of events) {
    switch (e.type) {
      case "run.session":
        s.sessionId = e.sessionId;
        s.model = e.model;
        break;
      case "run.text":
        s.text += e.text;
        break;
      case "run.tool.started":
        s.toolCalls += 1;
        break;
      case "run.tool.finished":
        if (e.isError) s.toolErrors += 1;
        break;
      case "run.finished":
        s.approval = null;
        s.question = null;
        s.status = e.status;
        s.finishedAt = e.ts;
        s.text = e.text || s.text;
        s.tokens = e.tokens;
        s.error = e.error;
        s.sessionId = e.sessionId ?? s.sessionId;
        break;
      case "run.approval":
        s.approval = { promptId: e.promptId, command: e.command, description: e.description, choices: e.choices };
        break;
      case "run.approval.settled":
        if (s.approval?.promptId === e.promptId) s.approval = null;
        break;
      case "run.question":
        s.question = { promptId: e.promptId, question: e.question, choices: e.choices, multiSelect: e.multiSelect, timeoutS: e.timeoutS, at: e.ts };
        break;
      case "run.question.settled":
        if (s.question?.promptId === e.promptId) s.question = null;
        break;
      case "run.handoff":
        s.handoffs ??= [];
        if (!s.handoffs.some((h) => h.taskId === e.taskId)) s.handoffs.push({ taskId: e.taskId, title: e.title, assignee: e.assignee });
        break;
      case "run.cost":
        s.reportedUsd = e.reportedUsd;
        s.estimatedUsd = e.estimatedUsd;
        s.model = s.model ?? e.model;
        break;
      default:
        break;
    }
  }
  return s;
}

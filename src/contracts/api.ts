/**
 * Engine HTTP API response shapes (internal to McBot, not one of the three
 * contracts). Shared by engine/ and the UI.
 */
import type { CompileReport } from "./compile";
import type { Graph } from "./graph";

export interface Health {
  ok: true;
  version: string;
  workspace: string;
  hermesHome: string;
  /** True when the output root is McBot's own (so the engine may restart its gateway). */
  managedRoot: boolean;
  hermes: { found: boolean; path: string | null; kind?: "bundled" | "external" | null };
}

/** The Hermes McBot runs agents with. */
export interface HermesInfo {
  /** "bundled": McBot's own copy (hermes/, our fork); "external": an install found elsewhere. */
  kind: "bundled" | "external" | null;
  path: string | null;
  /** hermes/UPSTREAM.json: the upstream release our fork is based on (bundled only). */
  upstream: { url: string; commit: string; date: string } | null;
  /** HERMES_HOME of McBot's agents. */
  root: string;
  managedRoot: boolean;
  gateway: { running: boolean; pid: number | null };
  /** McBot's own Hermes is present (hermes/), whether or not it is prepared yet. */
  source: boolean;
  /** Running from the installed app (not from source): there is no `npm run cli`. */
  installed: boolean;
  /** Preparing McBot's own Hermes (first launch): its tools and dependencies. */
  setup: { state: "idle" | "running" | "done" | "failed"; lines: string[] };
}

/** "Report a problem": plain text the person copies into an issue; saved keys and the home folder hidden. */
export interface Diagnostics {
  text: string;
}

export interface BoardInfo {
  id: string;
  name: string;
}

/** A board saved as a file: where it went (null in the browser demo, which downloads it instead). */
export interface BoardExport {
  file: string;
  path: string | null;
  /** The path to show: the home folder as ~. */
  shown: string | null;
  graph: Graph;
}

export interface IssueView {
  level: "error" | "warning";
  message: string;
  nodeId?: string;
  edgeId?: string;
}

export type CompileResponse =
  | { ok: true; report: CompileReport; issues: IssueView[]; gateway: "restart-pending" | "unchanged" }
  | { ok: false; issues: IssueView[]; error: string };

export interface MemoryFileView {
  target: "memory" | "user";
  path: string;
  exists: boolean;
  entries: string[];
  chars: number;
  limit: number;
  sha256: string | null;
}

export interface AgentMemoryView {
  profile: string;
  nodeId: string;
  displayName: string;
  compiled: boolean;
  busy: boolean;
  memory: MemoryFileView;
  user: MemoryFileView;
}

export type CostSource = "hermes" | "estimate" | "none";

export interface CostRow {
  key: string;
  label: string;
  sessions: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  usd: number;
  /** Where `usd` came from: every session priced by Hermes, any estimated, or none priced. */
  source: CostSource;
}

export interface CostSession {
  id: string;
  profile: string;
  agentNodeId: string | null;
  model: string | null;
  baseUrl: string | null;
  startedAt: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  usd: number;
  source: CostSource;
  costStatus: string | null;
  runId: string | null;
  runStatus: string | null;
  /** Ran on a model on this computer: free (only time and power), never "unpriced". */
  local?: boolean;
}

/** One agent's spend today (UTC) against its daily budget. Only agents with a budget are listed. */
export interface BudgetStatus {
  profile: string;
  agentNodeId: string | null;
  limitUsd: number;
  spentTodayUsd: number;
  /** ok < 80%, warn from 80%, over from 100% of the limit. */
  state: "ok" | "warn" | "over";
  /** Some of today's sessions had no price, so the spend shown may be too low. */
  unpriced: boolean;
}

export interface CostReport {
  totals: { sessions: number; inputTokens: number; outputTokens: number; usd: number; runs: number; successfulRuns: number };
  /** Spend of McBot-launched runs ÷ successful ones; null when none succeeded. */
  costPerSuccessfulRun: number | null;
  /** Wall-clock seconds of McBot runs on local endpoints. Hermes does not report GPU time. */
  localInferenceSeconds: number;
  budgets: BudgetStatus[];
  byAgent: CostRow[];
  byModel: CostRow[];
  byDay: CostRow[];
  sessions: CostSession[];
}

/** A browsable place in the Files graph. */
export interface FsRoot {
  /** "profile:<agent>", "workspace:files" or "folder:<hash>" */
  id: string;
  kind: "profile" | "workspace" | "folder";
  name: string;
  path: string;
  /** Agent node for profile roots. */
  nodeId?: string;
}

export interface FsEntry {
  name: string;
  /** POSIX path relative to the root. */
  path: string;
  kind: "file" | "dir";
  bytes: number;
  /** Number of children for a directory (null when unreadable or a file). */
  children: number | null;
  /** Written by the McBot compiler (listed in the manifest). */
  owned: boolean;
}

export interface FsListing {
  root: string;
  path: string;
  entries: FsEntry[];
  truncated: number;
}

/** The folder picker: the folders inside one folder (names only, never files), host only. */
export interface FsBrowse {
  path: string;
  /** null at the top of the disk. */
  parent: string | null;
  dirs: { name: string; path: string }[];
  /** Home, Desktop, Documents, Downloads and the like that exist on this computer. */
  places: { name: string; path: string }[];
}

export interface FsPreview {
  path: string;
  bytes: number;
  text: string | null;
  reason?: string;
  /** sha256 of `text`: send it back to save (the code editor). */
  sha256?: string;
}

export interface LastCompile {
  report: CompileReport | null;
}

// ---- setup assistant ----

export type SetupKind = "personal" | "team" | "company";

/** What the setup assistant was told. Goes into agents' SOUL.md and USER.md memory. */
export interface SetupProfile {
  kind: SetupKind;
  name: string;
  company: string;
  about: string;
  role: string;
}

export interface SetupState {
  completed: boolean;
  profile: SetupProfile | null;
}

/** An OpenAI-compatible model server answering on this computer. */
export interface LocalServer {
  name: string;
  baseUrl: string;
  models: string[];
}

export interface SetupDetect {
  /** source: McBot's own Hermes is present but may still need preparing. */
  hermes: { found: boolean; path: string | null; kind?: "bundled" | "external" | null; source?: boolean };
  local: LocalServer[];
  /** Names of the API keys McBot holds (never the values). */
  secrets: string[];
}

// ---- tasks: Hermes' kanban (engine/kanban.ts) ----

/** Hermes' columns in its own order (hermes_cli/kanban_workflow.py DEFAULT_WORKFLOW), then archived. */
export const TASK_STATUSES = ["triage", "todo", "scheduled", "ready", "running", "blocked", "review", "done", "archived"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface TaskView {
  id: string;
  title: string;
  body: string;
  /** The Hermes profile it is assigned to; null = nobody yet. */
  assignee: string | null;
  /** That profile's agent on this board, when it has one. */
  agentNodeId: string | null;
  status: TaskStatus;
  priority: number;
  /** A profile, or the person who created it in McBot. */
  createdBy: string | null;
  /** Unix ms. */
  createdAt: number;
  startedAt: number | null;
  completedAt: number | null;
  /** What came of it: the task's result, else its latest attempt's summary. */
  result: string | null;
  /** The latest failure Hermes recorded. */
  error: string | null;
  /** Tasks this one waits for, and tasks that wait for it. */
  parents: string[];
  children: string[];
  comments: number;
  /** It keeps working until a check agrees it is done (Hermes' goal mode, `goal_mode`). */
  goal?: boolean;
}

export interface TaskComment {
  id: number;
  author: string;
  body: string;
  at: number;
}

/** One attempt: each time the dispatcher hands the task to its agent (task_runs). */
export interface TaskAttempt {
  id: number;
  profile: string | null;
  status: string;
  outcome: string | null;
  summary: string | null;
  error: string | null;
  startedAt: number;
  endedAt: number | null;
  /** The worker's last sign of life (task_runs.last_heartbeat_at), Unix ms. */
  heartbeatAt?: number | null;
}

/** A task's work so far, from its Hermes session in the assignee's state.db (engine/hermesData.ts readTaskWork). */
export interface TaskWork {
  /** Tool calls so far. */
  steps: number;
  /** The newest steps, oldest first: the tool and what it was called on (home folder as ~, tokens hidden). */
  recent: { tool: string; detail: string; at: number }[];
  /** What the agent last said, plain and short. */
  said: string | null;
  /** When it last did anything, Unix ms. */
  lastAt: number | null;
}

/** A task just split across the team (`POST /api/tasks` with `split`): the tasks it became, or why it stayed one. */
export interface SplitView {
  ok: boolean;
  children: string[];
  reason: string | null;
}

export interface TaskDetail extends TaskView {
  thread: TaskComment[];
  attempts: TaskAttempt[];
  /** What its agent has done on it so far (absent before the first attempt, or in a window that joined). */
  work?: TaskWork | null;
}

/** One of Hermes' official optional skills (hermes/optional-skills), installable per agent. */
export interface LibrarySkill {
  /** What `hermes skills install` takes: `official/<category>/<name>`. */
  id: string;
  name: string;
  category: string;
  description: string;
  tags: string[];
}

/** GET /api/skills: the library, and for one agent what Hermes keeps in its category folders. */
export interface SkillsView {
  library: LibrarySkill[];
  installed: string[];
  /** Hermes' bundled skills are seeded into this agent. */
  seeded: boolean;
  /** The agent's profile exists on disk (installing needs it). */
  compiled: boolean;
  /** Every skill on disk for this agent, with where it came from (added in 0.5; older engines omit it). */
  skills?: ProfileSkill[];
}

/** A skill found in the registries Hermes searches (`hermes skills search --json`). */
export interface SkillSearchResult {
  name: string;
  /** What `hermes skills install` takes. */
  identifier: string;
  source: string;
  trust: string;
  description: string;
}

/** One entry of Hermes' curated plugin catalog (hermes/plugin-catalog/<name>.yaml). */
export interface CatalogPlugin {
  name: string;
  title: string;
  /** The description's first sentence. */
  summary: string;
  description: string;
  category: string;
  /** official, verified, community… */
  tier: string;
  maintainer: string;
  repo: string;
  version: string;
  /** Empty = every platform. */
  platforms: string[];
  tools: number;
  hooks: number;
  /** Key variables it needs (save them in Settings → API keys). */
  needsKeys: string[];
}

/** A plugin installed in an agent (`hermes -p <agent> plugins list --json`). */
export interface InstalledPlugin {
  name: string;
  enabled: boolean;
  version: string;
  summary: string;
  /** bundled, catalog:<tier>@<sha>, git… */
  source: string;
}

/** A skill in an agent's profile. `learned`: written by the agent itself (or in Hermes), not by McBot's library or Hermes' seed. */
export interface ProfileSkill {
  name: string;
  /** Relative to the profile, e.g. `skills/web/link-lists/SKILL.md`. */
  path: string;
  category: string | null;
  description: string;
  origin: "learned" | "library" | "builtin";
  /** ISO time of the SKILL.md's last change. */
  modified: string;
}

export interface TasksView {
  tasks: TaskView[];
  /** Tasks only start while the gateway runs: its dispatcher hands ready tasks to their agents. */
  gateway: boolean;
}

/**
 * Work the team does outside McBot's own runs: Hermes' task board, where an agent works a task handed to it
 * in a session of its own (src/harness/teamWork.ts). Pushed live (`event: work`) so windows show it as it happens.
 */
export interface WorkItem {
  taskId: string;
  title: string;
  /** The agent doing it (its Hermes profile) and that agent's block on this board. */
  profile: string | null;
  agentNodeId: string | null;
  status: TaskStatus;
  /** Who handed it out: an agent's profile, or a person. */
  createdBy: string | null;
  /** When work on it started (running) or it was created, Unix ms. */
  startedAt: number | null;
  /** The newest step while it runs: the tool and what it was called on. */
  step: { tool: string; detail: string } | null;
  steps: number;
  /** When its agent last did anything, Unix ms. */
  lastAt: number | null;
  /** What came of it (done) or why it stopped (blocked). */
  result: string | null;
  completedAt: number | null;
}

export interface WorkView {
  boardId: string;
  items: WorkItem[];
}

/** An app agents built inside McBot (engine/apps.ts): a folder in the shared files' apps/. */
export interface AppInfo {
  id: string;
  name: string;
  /** An emoji or a letter or two (app.json `icon`), shown when the app has no icon.svg. */
  icon: string;
  description: string;
  /** It has an icon.svg: a one-colour glyph for the rail (`GET /api/apps/icon`). */
  glyph: boolean;
  /** When any of its files last changed (Unix ms): an open app reloads when it moves. */
  updatedAt: number;
}

export interface AppsView {
  apps: AppInfo[];
  /** Where the engine serves them: `<base>/<id>/index.html` (a secret per engine start). */
  base: string;
}

/** What a person can do to a task (each is one `hermes kanban` command). */
export type TaskAction =
  | { action: "comment"; text: string }
  | { action: "assign"; profile: string | null }
  | { action: "complete"; text?: string }
  | { action: "block"; text?: string }
  | { action: "unblock" }
  | { action: "changes"; text: string }
  | { action: "archive" };

// ---- schedules: Hermes' cron jobs, per agent (engine/schedules.ts) ----

export interface ScheduleView {
  id: string;
  name: string;
  prompt: string;
  /** As Hermes shows it: '0 9 * * 1-5', 'every 2h', … */
  when: string;
  enabled: boolean;
  state: string;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastStatus: string | null;
  lastError: string | null;
}

export interface AgentSchedules {
  agentNodeId: string;
  profile: string;
  schedules: ScheduleView[];
}

// ---- share on your network (engine/sharing.ts) ----

/** Who a share link lets in: teammates who edit and run the boards, or guests who only chat. */
export type ShareRole = "edit" | "chat";

export interface SharingView {
  on: boolean;
  /** Where teammates reach this computer: LAN address:port. */
  addresses: string[];
  port: number;
  /** Who links reach: people on this network, or anyone with the link. */
  reach: "network" | "internet";
  /** The address for anyone with the link: the host's own (`ownUrl`) or the quick tunnel's. */
  publicUrl: string | null;
  /** The host's own public address for the share port, when they have one. */
  ownUrl: string | null;
  /** The free Cloudflare quick tunnel behind "anyone with the link" (engine/tunnel.ts). */
  tunnel: { state: "off" | "starting" | "on" | "failed"; error: string | null };
  /** People can join in a web browser: this McBot serves its own app on the share port. */
  web: boolean;
  members: { id: string; name: string; joinedAt: number; lastSeen: number; role: ShareRole; boardId?: string; agents?: string[] }[];
  /** The teammates' link (Can edit), as before roles. */
  invite: { code: string; expiresAt: number } | null;
  /** The invite as a link people open or paste into Join (`http(s)://<address>/join?code=…`). */
  link?: string | null;
  /** Every live link: who it lets in and as what. */
  invites: { code: string; expiresAt: number; role: ShareRole; boardId?: string; agents?: string[]; link: string | null }[];
}

/** A member's own view of the computer they joined (`GET /api/guest`). */
export interface GuestView {
  /** Whose McBot this is. */
  host: string;
  role: ShareRole;
  name: string;
  /** A guest's board and the agents they may chat with (teammates: every board, see /api/boards). */
  boardId: string | null;
  agents: { id: string; name: string; displayName: string; description: string }[];
}

/** How a connector's sign-in for one agent went (`GET /api/connectors/login`). */
export interface SignInView {
  state: "none" | "waiting" | "done" | "failed";
  error: string | null;
  at: number | null;
}

/** McBot's newest published release against this one (`GET /api/update`). */
export interface UpdateView {
  current: string;
  latest: string | null;
  /** The release page on github.com (null when unknown). */
  url: string | null;
  available: boolean;
}

/** A saved login to a website (Passwords), without its password. */
export interface LoginView {
  id: string;
  url: string;
  host: string;
  username: string;
  note: string;
  updatedAt: number;
}

/** A GitHub repository (or a folder in it), read by Add from GitHub (engine/github.ts). */
export interface GitHubRepoView {
  owner: string;
  repo: string;
  ref: string | null;
  path: string;
  url: string;
  description: string;
  stars: number;
  license: string | null;
  language: string | null;
  /** What it is: a skill, an MCP server, a Hermes plugin, or a project. */
  kind: "skill" | "mcp" | "plugin" | "project";
  /** How to run it as an MCP server (a tool block's command and arguments). */
  mcp: { name: string; command: string; args: string[] } | null;
  /** What to hand Hermes: a skill's folder link, a plugin's owner/repo[/path]. */
  source: string;
}

// ---- learn from your work (engine/learn.ts, src/harness/learn.ts) ----

/** One agent's numbers in the Learn view. */
export interface LearnAgentView {
  agentNodeId: string;
  profile: string;
  name: string;
  /** How many checks grade its answers. */
  checks: number;
  conversations: number;
  up: number;
  down: number;
  /** Mean reward (0 to 1) of the conversations that have one. */
  reward: number | null;
  /** Conversations good enough to train on. */
  good: number;
}

export interface LearnView {
  agents: LearnAgentView[];
  /** Where datasets are written, the home folder as ~. */
  folder: string;
}

export interface LearnExport {
  file: string;
  path: string;
  shown: string;
  examples: number;
  /** The demo has no files: it gets the lines to download. */
  text?: string;
}


/** POST /api/knowledge/doc: a document read to text, its original kept in the shared files folder. */
export interface DocUpload {
  /** The name it was saved under (a second "plan.pdf" becomes "plan (2).pdf"). */
  name: string;
  text: string;
  bytes: number;
  /** The text was longer than a board keeps (DOC_TEXT_MAX) and was cut. */
  truncated: boolean;
  /** Where the original is, inside the shared files folder ("knowledge/plan.pdf"). */
  file: string;
}

/** GET/POST /api/train: a fine-tuning job in the cloud (engine/train.ts). */
export type TrainStatus = "validating" | "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface TrainJob {
  id: string;
  boardId: string;
  agentNodeId: string;
  profile: string;
  /** The provider as people know it ("OpenAI"), its OpenAI-compatible base URL and key variable. */
  provider: string;
  baseUrl: string;
  keyEnv: string;
  /** The model it starts from, and the one it made once it succeeded. */
  baseModel: string;
  model: string | null;
  /** The provider's own job id. */
  remoteId: string;
  status: TrainStatus;
  error: string | null;
  examples: number;
  /** The dataset sent, under <workspace>/datasets. */
  dataset: string;
  createdAt: number;
  updatedAt: number;
}

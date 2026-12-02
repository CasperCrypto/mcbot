import { ArrowUp, BookOpen, Check, ChevronRight, CircleDashed, Clock, Cpu, Hammer, KeyRound, ListChecks, Pause, Play, Plus, RotateCcw, Square, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { AgentSchedules, CostReport, TaskView } from "../../contracts/api";
import type { AgentNode } from "../../contracts/graph";
import type { RunEvent, RunSummary } from "../../contracts/run";
import { compileBoard, openHermesSetup, runAgent, stopRun } from "../actions";
import { engine, onKeysChanged } from "../lib/engine";
import { ago, plainLine, usd } from "../lib/format";
import { utcDay } from "../lib/series";
import { useBoard } from "../state/board";
import { useApp } from "../state/store";
import { AgentFace, Segmented } from "../ui";
import { NOTE_COLORS, briefHasContent, type Note } from "../../contracts/graph";
import { addNote } from "../../board/ydoc";
import { newId } from "../graph/defaults";
import { StickyNote } from "../notes/StickyNote";
import { useTasks } from "./TasksView";
import { ApprovalCard } from "../approvals/ApprovalCard";
import { QuestionCard } from "../approvals/QuestionCard";
import { agentsWithoutModel, chainOf, modelsOf } from "../lib/models";
import { useModelHealth } from "../lib/useModelHealth";
import { latestRunByAgent } from "../state/store";
import { REMOTE } from "../lib/engine";
import { Picker } from "../Picker";
import { agentLabel, agentOptions } from "../lib/agentOptions";
import { runError } from "../lib/runError";
import { stepOf } from "../lib/runStep";

const DAY = 86_400_000;


interface Item {
  key: string;
  at: number;
  face: ReactNode;
  title: string;
  sub: string;
  tone: "warn" | "fail" | "";
  action?: { label: string; icon: ReactNode; run: () => void };
  open: () => void;
}

function Ask({ agents }: { agents: AgentNode[] }) {
  const { boardId } = useBoard();
  const identity = useApp((s) => s.identity);
  const [agent, setAgent] = useState<string>(agents[0]?.id ?? "");
  const [mode, setMode] = useState<"ask" | "task">("ask");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!agents.some((a) => a.id === agent)) setAgent(agents[0]?.id ?? "");
  }, [agents, agent]);
  const chosen = agents.find((a) => a.id === agent);
  const send = async () => {
    if (!chosen || !text.trim() || busy) return;
    setBusy(true);
    try {
      if (mode === "ask") {
        const runId = await runAgent(boardId, chosen.id, text.trim());
        if (runId) {
          setText("");
          useApp.getState().openChat(chosen.id);
        }
      } else {
        const t = await engine.createTask(boardId, { title: text.trim().split("\n")[0]!.slice(0, 300), body: text.trim(), assignee: chosen.data.name, by: identity.name, goal: true });
        setText("");
        useApp.getState().toast({ kind: "ok", text: `Task added for ${chosen.data.displayName || chosen.data.name}`, action: { label: "Open", run: () => useApp.getState().showTask(t.id) } });
      }
    } catch (err) {
      useApp.getState().toast({ kind: "fail", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  if (agents.length === 0 || !chosen) return null;
  const who = agentLabel(chosen);
  return (
    <div className="composer dash-ask" data-testid="home-ask">
      <Picker className="ask-picker" label="Agent" tip="Who to ask" value={agent} onChange={setAgent} options={agentOptions(agents)} testId="home-ask-agent" />
      <textarea rows={1} value={text} onChange={(e) => setText(e.target.value)} data-testid="home-ask-input"
        placeholder={mode === "ask" ? `Ask ${who}…` : `Task for ${who}…`}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} />
      <div className="ask-mode"><Segmented value={mode} onChange={setMode} options={[{ value: "ask", label: "Ask" }, { value: "task", label: "Task" }]} /></div>
      <button className="send" aria-label="Send" disabled={!text.trim() || busy} onClick={() => void send()}><ArrowUp size={16} /></button>
    </div>
  );
}

/** One agent in the roster: face and name, a dot when it works, asks or is stuck; a click opens its chat. */
function RosterChip({ agent, live, step, failed, asks, noModel }: { agent: AgentNode; live: boolean; step: string; failed: boolean; asks: boolean; noModel: boolean }) {
  const state = asks ? "warn" : live ? "run" : noModel ? "warn" : failed ? "fail" : "idle";
  const tip = asks ? "Asks before acting" : live ? step : noModel ? "No model yet" : failed ? "Last run failed" : agent.data.description || "Chat";
  return (
    <button className="roster-chip" data-state={state} onClick={() => useApp.getState().openChat(agent.id)} onContextMenu={(e) => { e.preventDefault(); useApp.getState().editAgent(agent.id); }}
      data-tip={tip} data-testid="home-agent">
      <AgentFace seed={agent.data.name} size={26} status={live ? "running" : failed ? "failed" : undefined} />
      <span className="ellipsis">{agentLabel(agent)}</span>
      {state !== "idle" && <i className="roster-dot" aria-hidden />}
    </button>
  );
}

/** Hermes' schedule grammar ('every 2h', '0 9 * * *'): the common ones as presets. */
const WHEN = [
  { value: "every 1h", label: "Hourly" },
  { value: "0 9 * * *", label: "Daily 9:00" },
  { value: "0 9 * * 1-5", label: "Weekdays" },
  { value: "custom", label: "Custom" },
] as const;

function when(ts: number | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  const sameDay = d.toDateString() === new Date().toDateString();
  return `${sameDay ? "Today" : d.toLocaleDateString([], { weekday: "short" })} ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

function Schedules({ agents }: { agents: AgentNode[] }) {
  const { boardId } = useBoard();
  const [data, setData] = useState<AgentSchedules[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [profile, setProfile] = useState(agents[0]?.data.name ?? "");
  const [preset, setPreset] = useState<(typeof WHEN)[number]["value"]>("0 9 * * 1-5");
  const [custom, setCustom] = useState("");
  const [prompt, setPrompt] = useState("");
  const toast = useApp((s) => s.toast);
  useEffect(() => {
    let alive = true;
    const load = () => engine.schedules(boardId).then((d) => { if (alive) setData(d); }).catch(() => undefined);
    void load();
    const t = setInterval(load, 15_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [boardId]);
  const merge = (one: AgentSchedules) => setData((d) => [...(d ?? []).filter((x) => x.profile !== one.profile), one]);
  const run = async (f: () => Promise<AgentSchedules>) => {
    try {
      merge(await f());
      return true;
    } catch (err) {
      toast({ kind: "fail", text: (err as Error).message });
      return false;
    }
  };
  const add = async () => {
    const w = preset === "custom" ? custom.trim() : preset;
    if (!profile || !w || !prompt.trim()) return;
    if (await run(() => engine.createSchedule(boardId, { profile, when: w, prompt: prompt.trim(), name: prompt.trim().split("\n")[0]!.slice(0, 60) }))) {
      setPrompt("");
      setAdding(false);
    }
  };
  const jobs = (data ?? []).flatMap((a) => a.schedules.map((j) => ({ ...j, profile: a.profile })))
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity));
  const nameOf = (p: string) => agents.find((a) => a.data.name === p)?.data.displayName || p;
  return (
    <section className="hm-section" data-testid="home-schedules">
      <div className="hm-head">
        <h2>Up next</h2><span className="grow" />
        <button className="icon-btn sm" aria-label={adding ? "Close" : "New schedule"} data-tip={adding ? undefined : "New schedule"} onClick={() => setAdding(!adding)} data-testid="schedule-add">{adding ? <X size={13} /> : <Plus size={14} />}</button>
      </div>
      {adding && (
        <div className="stack schedule-form" style={{ gap: 10 }}>
          <Picker label="Agent" value={profile} onChange={setProfile} options={agentOptions(agents, (a) => a.data.name)} />
          <Segmented value={preset} onChange={setPreset} options={WHEN.map((w) => ({ value: w.value, label: w.label }))} />
          {preset === "custom" && <input className="mono" value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="every 2h · 30m · 0 9 * * 1" aria-label="Schedule" data-tip="'every 2h', '30m' (once), or a cron line" />}
          <textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="What to do each time" aria-label="What to do" data-testid="schedule-prompt" />
          <div className="row"><span className="grow" /><button className="btn sm primary" disabled={!prompt.trim() || (preset === "custom" && !custom.trim())} onClick={() => void add()} data-testid="schedule-create">Schedule</button></div>
        </div>
      )}
      {jobs.map((j) => (
        <div key={j.id} className="home-row schedule-row" data-enabled={j.enabled}>
          <div className="home-row-main" data-tip={j.lastError ?? undefined}>
            <AgentFace seed={j.profile} size={30} status={j.lastStatus === "error" ? "failed" : null} />
            <span className="grow" style={{ display: "grid", gap: 1 }}>
              <span className="title ellipsis">{j.name || j.prompt}</span>
              <span className="sub ellipsis">{nameOf(j.profile)} · {j.enabled ? (when(j.nextRunAt) || j.when) : "Paused"}</span>
            </span>
          </div>
          <span className="schedule-actions">
            <button className="icon-btn sm" aria-label="Run now" data-tip="Run now" onClick={() => void run(() => engine.actOnSchedule(boardId, j.profile, j.id, "run"))}><Play size={12} /></button>
            <button className="icon-btn sm" aria-label={j.enabled ? "Pause" : "Resume"} data-tip={j.enabled ? "Pause" : "Resume"} onClick={() => void run(() => engine.actOnSchedule(boardId, j.profile, j.id, j.enabled ? "pause" : "resume"))}>{j.enabled ? <Pause size={12} /> : <RotateCcw size={12} />}</button>
            <button className="icon-btn sm" aria-label="Remove" data-tip="Remove" onClick={() => void run(() => engine.actOnSchedule(boardId, j.profile, j.id, "remove"))}><Trash2 size={12} /></button>
          </span>
        </div>
      ))}
    </section>
  );
}

/** Pin a note for the team: on Home and on the board (left of everything, never over an agent). */
function useAddNote(): () => void {
  const { doc, graph } = useBoard();
  const identity = useApp((s) => s.identity);
  return () => {
    const left = Math.min(0, ...graph.nodes.map((n) => n.position.x)) - 300;
    const fromHome = (graph.notes ?? []).filter((n) => n.position.x === left).length;
    const note: Note = { id: newId("note"), text: "", color: NOTE_COLORS[(graph.notes?.length ?? 0) % 4]!, position: { x: Math.round(left), y: fromHome * 200 }, pinned: true, author: identity.name, at: Date.now() };
    addNote(doc, note);
    useApp.getState().setFreshNote(note.id);
  };
}

/** The board's pinned sticky notes, with + to pin one (an empty note shows only while it is being written). */
function Notes() {
  const { graph } = useBoard();
  const fresh = useApp((s) => s.freshNote);
  const add = useAddNote();
  const pinned = (graph.notes ?? []).filter((n) => n.pinned && (n.text.trim() || n.id === fresh)).sort((a, b) => b.at - a.at);
  return (
    <section className="hm-section" data-testid="home-notes" aria-label="Notes">
      <div className="hm-head">
        <h2>Notes</h2><span className="grow" />
        <button className="icon-btn sm" aria-label="Pin a note" data-tip="Pin a note for the team" onClick={add} data-testid="note-add"><Plus size={14} /></button>
      </div>
      {pinned.length > 0 && <div className="notes-grid hm-notes">{pinned.map((n) => <StickyNote key={n.id} note={n} />)}</div>}
    </section>
  );
}

export function HomeView() {
  const { boardId, graph } = useBoard();
  const identity = useApp((s) => s.identity);
  const runs = useApp((s) => s.runs);
  const events = useApp((s) => s.events);
  const drift = useApp((s) => s.drift);
  const { tasks } = useTasks(boardId, 4000);
  const [cost, setCost] = useState<CostReport | null>(null);
  const [keys, setKeys] = useState<string[] | null>(null);
  const health = useApp((s) => s.health);
  const agents = useMemo(() => graph.nodes.filter((n): n is AgentNode => n.kind === "agent"), [graph]);
  const nameOf = (profile: string | null) => {
    const a = agents.find((x) => x.data.name === profile);
    return a ? a.data.displayName || a.data.name : profile ?? "Nobody";
  };
  const finished = Object.values(runs).filter((r) => r.status !== "running").length;
  useEffect(() => {
    engine.cost(boardId).then(setCost).catch(() => undefined);
  }, [boardId, finished]);
  const [keysRev, setKeysRev] = useState(0);
  useEffect(() => {
    return onKeysChanged(() => setKeysRev((n) => n + 1));
  }, []);
  useEffect(() => {
    engine.secrets().then((r) => setKeys(r.names)).catch(() => setKeys(null));
  }, [boardId, graph, keysRev]);
  const noModel = agentsWithoutModel(graph);
  const modelHealth = useModelHealth(modelsOf(graph));
  const silent = modelsOf(graph).filter((m) => modelHealth[m.id] === "down" || modelHealth[m.id] === "missing");
  // "OpenRouter key", not "OPENROUTER_API_KEY": the model that needs it says whose it is.
  const keyOwner = (k: string) => modelsOf(graph).find((m) => m.data.apiKeyEnv === k)?.data.label || k;
  const missingKeys = [...new Set(modelsOf(graph).filter((m) => m.data.endpoint === "cloud" && m.data.apiKeyEnv && keys && !keys.includes(m.data.apiKeyEnv)).map((m) => m.data.apiKeyEnv))];

  const list = useMemo(() => Object.values(runs).sort((a, b) => b.startedAt - a.startedAt), [runs]);
  const live = list.filter((r) => r.status === "running");
  const working = (tasks ?? []).filter((t) => t.status === "running");
  const since = Date.now() - DAY;

  const app = useApp.getState();
  const act = async (t: TaskView, a: "complete" | "unblock") => {
    try {
      await engine.actOnTask(boardId, t.id, identity.name, { action: a });
    } catch (err) {
      app.toast({ kind: "fail", text: (err as Error).message });
    }
  };
  const retry = (r: RunSummary) => void runAgent(boardId, r.agentNodeId, r.prompt);

  // Needs you: one line each, one action.
  const inbox: Item[] = [
    ...(health && !health.hermes.found && !REMOTE ? [{
      key: "engine", at: Date.now(), face: <span className="tile sm agent"><Cpu size={14} /></span>, title: "The engine isn't ready", sub: "Prepare it once so agents can run", tone: "warn" as const,
      action: { label: "Prepare", icon: <Cpu size={12} />, run: () => app.openSettings("engine") }, open: () => app.openSettings("engine"),
    }] : []),
    ...(noModel.length ? [{
      key: "no-model", at: Date.now(), face: <span className="tile sm model"><Cpu size={14} /></span>,
      title: `${noModel.map((a) => a.data.displayName || a.data.name).slice(0, 3).join(", ")}${noModel.length > 3 ? ` and ${noModel.length - 3} more` : ""} ${noModel.length > 1 ? "have" : "has"} no model`, sub: "Agents need a model to think with", tone: "warn" as const,
      action: { label: "Add model", icon: <Plus size={12} />, run: () => app.openSettings("models") }, open: () => app.openSettings("models"),
    }] : []),
    ...silent.map((m): Item => ({
      key: `model-${m.id}`, at: Date.now(), face: <span className="tile sm model"><Cpu size={14} /></span>,
      title: modelHealth[m.id] === "down" ? `${m.data.label || m.data.name} isn't running` : `${m.data.label || m.data.name} doesn't have ${m.data.model}`,
      sub: modelHealth[m.id] === "down" ? `Nothing answers at ${m.data.baseUrl}` : "Pull the model, or pick one it has", tone: "warn",
      action: { label: "Fix", icon: <Cpu size={12} />, run: () => app.openSettings("models") }, open: () => app.openSettings("models"),
    })),
    ...missingKeys.map((k): Item => ({
      key: `key-${k}`, at: Date.now(), face: <span className="tile sm file"><KeyRound size={14} /></span>, title: `${keyOwner(k)} key isn't saved`, sub: `Its agents can't answer without ${k}`, tone: "warn",
      action: { label: "Add key", icon: <KeyRound size={12} />, run: () => app.openSettings("keys") }, open: () => app.openSettings("keys"),
    })),
    ...(drift ? [{
      key: "compile", at: Date.now(), face: <span className="tile sm agent"><Hammer size={14} /></span>, title: `${drift} file${drift > 1 ? "s" : ""} differ from the board`, sub: "Agents run what was last compiled", tone: "warn" as const,
      action: { label: "Compile", icon: <Hammer size={12} />, run: () => void compileBoard(boardId) }, open: () => app.setTab("graph"),
    }] : []),
    ...(cost?.budgets ?? []).filter((b) => b.state !== "ok").map((b): Item => ({
      key: `budget-${b.profile}`, at: Date.now(), face: <AgentFace seed={b.profile} size={30} status={b.state === "over" ? "failed" : undefined} />,
      title: `${nameOf(b.profile)} ${b.state === "over" ? "is over" : "is close to"} its daily budget`, sub: `${usd(b.spentTodayUsd)} of ${usd(b.limitUsd)} today`, tone: b.state === "over" ? "fail" : "warn",
      action: { label: "Cost", icon: <Clock size={12} />, run: () => app.setTab("cost") }, open: () => app.setTab("cost"),
    })),
    ...(tasks ?? []).filter((t) => t.status === "review").map((t): Item => ({
      key: t.id, at: t.startedAt ?? t.createdAt, face: <AgentFace seed={t.assignee ?? "task"} size={30} />, title: t.title, sub: `${nameOf(t.assignee)} asks for a review`, tone: "warn",
      action: { label: "Approve", icon: <Check size={12} />, run: () => void act(t, "complete") }, open: () => app.showTask(t.id),
    })),
    ...(tasks ?? []).filter((t) => t.status === "blocked").map((t): Item => ({
      key: t.id, at: t.createdAt, face: <AgentFace seed={t.assignee ?? "task"} size={30} status="failed" />, title: t.title, sub: t.error ?? `${nameOf(t.assignee)} is blocked`, tone: "fail",
      action: { label: "Unblock", icon: <RotateCcw size={12} />, run: () => void act(t, "unblock") }, open: () => app.showTask(t.id),
    })),
    ...(tasks ?? []).filter((t) => !t.assignee && t.status !== "done").map((t): Item => ({
      key: t.id, at: t.createdAt, face: <span className="tile sm agent"><CircleDashed size={14} /></span>, title: t.title, sub: "Nobody has it yet", tone: "",
      action: { label: "Assign", icon: <ListChecks size={12} />, run: () => app.showTask(t.id) }, open: () => app.showTask(t.id),
    })),
    ...(!briefHasContent(graph.brief) && !REMOTE ? [{
      key: "brief", at: 0, face: <span className="tile sm agent"><BookOpen size={14} /></span>, title: "Tell your agents about your business", sub: "Every agent reads it", tone: "" as const,
      action: { label: "Write it", icon: <BookOpen size={12} />, run: () => app.setKnowledgeOpen(true) }, open: () => app.setKnowledgeOpen(true),
    }] : []),
    ...list.filter((r) => r.status === "failed" && r.startedAt > since).slice(0, 5).map((r): Item => ({
      key: r.runId, at: r.finishedAt ?? r.startedAt, face: <AgentFace seed={r.profile} size={30} status="failed" />, title: r.prompt.split("\n")[0]!.slice(0, 120), sub: `${nameOf(r.profile)}: ${runError(r.error)}`, tone: "fail",
      action: { label: "Retry", icon: <RotateCcw size={12} />, run: () => retry(r) }, open: () => { app.selectRun(r.runId); app.setTab("workflows"); },
    })),
  ];

  // Finished lately: answers and done tasks, newest first.
  const recent = [
    ...list.filter((r) => r.status === "succeeded").slice(0, 6).map((r) => ({ key: r.runId, at: r.finishedAt ?? r.startedAt, profile: r.profile, title: plainLine(r.prompt), sub: plainLine(r.text), open: () => app.openChat(r.agentNodeId) })),
    ...(tasks ?? []).filter((t) => t.status === "done").slice(0, 6).map((t) => ({ key: t.id, at: t.completedAt ?? t.createdAt, profile: t.assignee ?? "task", title: t.title, sub: t.result ? plainLine(t.result) : "Done", open: () => app.showTask(t.id) })),
  ].sort((a, b) => b.at - a.at).slice(0, 6);

  const today = cost?.byDay.find((d) => d.key === utcDay(Date.now()));
  const asking = list.filter((r) => r.approval || r.question);
  const needs = inbox.length + asking.length;
  const latest = latestRunByAgent(runs);
  const busyTask = (profile: string) => working.find((t) => t.assignee === profile);

  return (
    <section className="main flush-left">
      <div className="scroll-page home" data-testid="home">
        <div className="home-inner hm">

          {agents.length === 0 ? (
            // An empty board: the first thing to do is the only thing shown big.
            <section className="widget home-start" data-testid="home-start">
              <h2>Start this board</h2>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <button className="btn primary" onClick={() => app.setTeamsOpen(true)}>Start with a team</button>
                <button className="btn" onClick={() => app.setNewAgentOpen(true)}><Plus size={13} /> New agent</button>
                <button className="btn ghost" onClick={() => void openHermesSetup()}>Open my Hermes setup</button>
              </div>
            </section>
          ) : (
            <>
              <Ask agents={agents} />
              <div className="roster" data-testid="home-roster">
                {agents.map((a) => {
                  const r = latest.get(a.id);
                  const run = live.find((x) => x.agentNodeId === a.id);
                  const task = busyTask(a.data.name);
                  return (
                    <RosterChip key={a.id} agent={a} live={!!run || !!task} step={run ? stepOf(events[run.runId]) : task ? task.title : ""}
                      failed={r?.status === "failed"} asks={!!r?.approval || !!r?.question} noModel={chainOf(graph, a.id).length === 0} />
                  );
                })}
                <button className="roster-chip add" onClick={() => app.setNewAgentOpen(true)} data-tip="New agent" aria-label="New agent" data-testid="home-tile-new"><Plus size={15} /></button>
                {today && today.usd > 0 && <button className="roster-more num" onClick={() => app.setTab("cost")} data-tip="Spent today" data-testid="home-spend">{usd(today.usd)}</button>}
                <button className="roster-more" onClick={() => app.setTab("graph")}>Board <ChevronRight size={12} /></button>
              </div>
            </>
          )}

          {needs > 0 && (
            <section className="hm-section" id="home-inbox" data-testid="home-inbox">
              <div className="hm-head"><h2>Needs you</h2><span className="hm-count num">{needs}</span></div>
              {asking.map((r) => (
                <div key={`ask-${r.runId}`} className="home-ask-row" data-testid="home-approval">
                  <div className="row" style={{ gap: 8, padding: "2px 2px 6px" }}>
                    <AgentFace seed={r.profile} size={22} status="running" />
                    <span className="title ellipsis grow">{nameOf(r.profile)} {r.approval ? "asks before acting" : "asks you"}</span>
                    <button className="btn sm ghost" onClick={() => app.openChat(r.agentNodeId)}>Open chat</button>
                  </div>
                  <ApprovalCard run={r} compact />
                  <QuestionCard run={r} compact />
                </div>
              ))}
              {inbox.map((i) => (
                <div key={i.key} className="home-row need-row" data-tone={i.tone}>
                  <button className="home-row-main" onClick={i.open} data-tip={i.sub} data-tip-side="top">
                    {i.face}
                    <span className="title ellipsis grow">{i.title}</span>
                  </button>
                  {i.action && <button className="btn sm" onClick={i.action.run}>{i.action.icon}{i.action.label}</button>}
                </div>
              ))}
            </section>
          )}

          {(live.length > 0 || working.length > 0) && (
            <section className="hm-section" data-testid="home-live">
              <div className="hm-head"><h2>At work</h2></div>
              {live.map((r) => (
                <div key={r.runId} className="home-row">
                  <button className="home-row-main" onClick={() => app.openChat(r.agentNodeId)}>
                    <AgentFace seed={r.profile} size={28} status="running" />
                    <span className="grow" style={{ display: "grid", gap: 1 }}>
                      <span className="title ellipsis">{r.prompt.split("\n")[0]}</span>
                      <span className="sub ellipsis">{nameOf(r.profile)} · {stepOf(events[r.runId])}</span>
                    </span>
                  </button>
                  <button className="icon-btn sm" aria-label={`Stop ${nameOf(r.profile)}`} data-tip="Stop" onClick={() => void stopRun(r.runId)}><Square size={10} /></button>
                </div>
              ))}
              {working.map((t) => (
                <div key={t.id} className="home-row">
                  <button className="home-row-main" onClick={() => app.showTask(t.id)}>
                    <AgentFace seed={t.assignee ?? "task"} size={28} status="running" />
                    <span className="grow" style={{ display: "grid", gap: 1 }}>
                      <span className="title ellipsis">{t.title}</span>
                      <span className="sub ellipsis">{nameOf(t.assignee)} · task</span>
                    </span>
                  </button>
                </div>
              ))}
            </section>
          )}

          {recent.length > 0 && (
            <section className="hm-section" data-testid="home-recent">
              <div className="hm-head"><h2>Recent</h2><span className="grow" /><button className="roster-more" onClick={() => app.setTab("workflows")}>All runs <ChevronRight size={12} /></button></div>
              {recent.map((r) => (
                <button key={r.key} className="home-row home-row-main" onClick={r.open}>
                  <AgentFace seed={r.profile} size={28} />
                  <span className="grow" style={{ display: "grid", gap: 1 }}>
                    <span className="title ellipsis">{r.title}</span>
                    <span className="sub ellipsis">{r.sub}</span>
                  </span>
                  <span className="faint num" style={{ fontSize: 12 }}>{ago(r.at)}</span>
                </button>
              ))}
            </section>
          )}

          {agents.length > 0 && (
            <div className="hm-pair">
              <Schedules agents={agents} />
              <Notes />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

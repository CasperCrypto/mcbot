import { applyFix } from "./DoctorSheet";
import type { Finding } from "../graph/doctor";
import { Activity, Check, LoaderCircle, ShieldAlert, Square, X } from "lucide-react";
import { QuestionCard } from "../approvals/QuestionCard";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { AgentSchedules, BudgetStatus, CostReport } from "../../contracts/api";
import type { RunSummary } from "../../contracts/run";
import { compileBoard, stopRun } from "../actions";
import { engine } from "../lib/engine";
import { usd } from "../lib/format";
import { agentsOf } from "../lib/models";
import { stepOf } from "../lib/runStep";
import { useTeamWork, workStep } from "../lib/teamWork";
import { utcDay } from "../lib/series";
import { useDismiss } from "../lib/presence";
import { useBoard } from "../state/board";
import { useApp } from "../state/store";
import { AgentFace, Kbd, PersonFace, clock, useNow } from "../ui";

/**
 * What McBot is doing, without a pill in the title bar (owner's decision, v8: the title bar holds the
 * workspace and Search only).
 *
 * `ActivityButton` sits at the foot of the rail and opens the Activity menu: one frosted sheet whose
 * sections are divided by hairlines, labels on the left and values on the right, as a menu-bar status
 * menu draws them: what needs you (approvals answered right there, questions), who works on what,
 * today's spend and runs with each daily budget as a thin bar, what runs next, what to fix, the team
 * chat's last word, recent notices, then plain menu items. A neutral count on the button says how many
 * things need you.
 *
 * `Toasts` are the moments: an agent asking before a risky action (Allow once / Deny right there), an
 * agent's question, a compile, a notice with its action, a new team message. They stack at the bottom
 * right and leave on their own (notices) or once answered (approvals).
 */

function useLatestMessage() {
  const { graph } = useBoard();
  const me = useApp((s) => s.identity.name);
  const last = (graph.messages ?? []).at(-1);
  const [fresh, setFresh] = useState<string | null>(null);
  const seen = useRef<string | null>(last?.id ?? null);
  useEffect(() => {
    if (!last || last.id === seen.current) return;
    seen.current = last.id;
    if (last.author === me && !last.agent) return;
    setFresh(last.id);
    const t = setTimeout(() => setFresh(null), 4500);
    return () => clearTimeout(t);
  }, [last, me]);
  return { last, fresh: fresh && last?.id === fresh ? last : null };
}

/** Today's spend, budgets and the next scheduled run, asked of the engine each time the menu opens. */
function useToday(open: boolean, boardId: string) {
  const [spent, setSpent] = useState<number | null>(null);
  const [budgets, setBudgets] = useState<BudgetStatus[]>([]);
  const [next, setNext] = useState<{ name: string; profile: string; at: number } | null>(null);
  useEffect(() => {
    if (!open || !boardId) return;
    let live = true;
    engine.cost(boardId).then((c: CostReport) => {
      if (!live) return;
      setSpent(c.byDay.find((d) => d.key === utcDay(Date.now()))?.usd ?? 0);
      setBudgets(c.budgets ?? []);
    }).catch(() => undefined);
    engine.schedules(boardId).then((all: AgentSchedules[]) => {
      const jobs = all.flatMap((a) => a.schedules.filter((j) => j.enabled && j.nextRunAt).map((j) => ({ name: j.name || j.prompt || "Scheduled run", profile: a.profile, at: j.nextRunAt! })));
      if (live) setNext(jobs.sort((a, b) => a.at - b.at)[0] ?? null);
    }).catch(() => undefined);
    return () => { live = false; };
  }, [open, boardId]);
  return { spent, budgets, next };
}

function when(ts: number): string {
  const d = new Date(ts);
  const sameDay = d.toDateString() === new Date().toDateString();
  return `${sameDay ? "" : `${d.toLocaleDateString([], { weekday: "short" })} `}${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

const answer = (r: RunSummary, choice: string) =>
  void engine.answerRun(r.runId, choice).catch((err: unknown) => useApp.getState().toast({ kind: "fail", text: String((err as Error).message ?? err) }));

/** The runs that are working, asking before acting, or asking a question. */
function useLive() {
  const runs = useApp((s) => s.runs);
  return useMemo(() => {
    const running = Object.values(runs).filter((r) => r.status === "running").sort((a, b) => a.startedAt - b.startedAt);
    return { running, asking: running.filter((r) => r.approval), questioning: running.filter((r) => r.question && !r.approval) };
  }, [runs]);
}

function useNameOf() {
  const { graph } = useBoard();
  const agents = agentsOf(graph);
  return (r: RunSummary) => {
    const a = agents.find((n) => n.id === r.agentNodeId);
    return a ? a.data.displayName || a.data.name : r.profile;
  };
}

function ActivityMenu({ anchor, findings, onClose }: { anchor: DOMRect | null; findings: Finding[]; onClose: () => void }) {
  const { graph, boardId, doc } = useBoard();
  const notices = useApp((s) => s.notices);
  const clearNotices = useApp((s) => s.clearNotices);
  const runs = useApp((s) => s.runs);
  const events = useApp((s) => s.events);
  const openChat = useApp((s) => s.openChat);
  const { running, asking, questioning } = useLive();
  // Work agents handed each other: Hermes runs it in sessions of its own (lib/teamWork.ts).
  const { busy } = useTeamWork();
  const now = useNow(running.length > 0 || busy.length > 0);
  const nameOf = useNameOf();
  const { last } = useLatestMessage();
  const { spent, budgets, next } = useToday(true, boardId);
  const problems = findings.filter((f) => f.level !== "tip");
  const midnight = new Date().setHours(0, 0, 0, 0);
  const runsToday = Object.values(runs).filter((r) => r.startedAt >= midnight).length;
  const agents = agentsOf(graph);
  const agentName = (profile: string) => {
    const a = agents.find((n) => n.data.name === profile);
    return a ? a.data.displayName || a.data.name : profile;
  };
  const go = (fn: () => void) => () => { onClose(); fn(); };
  const app = useApp.getState();

  const panel = useRef<HTMLDivElement>(null);
  useDismiss(true, onClose, panel);
  // Bottom-aligned with its button, to the right of the rail; it never runs off the top of the window.
  const style = anchor ? { left: anchor.right + 10, bottom: Math.max(12, window.innerHeight - anchor.bottom), maxHeight: anchor.bottom - 12 } : undefined;

  return createPortal(
    <div ref={panel} className="status-menu" role="dialog" aria-label="Activity" style={style} data-testid="activity-menu">
      {(asking.length > 0 || questioning.length > 0) && (
        <section className="sm-sec" data-testid="activity-needs">
          <h4 className="sm-title">Needs you</h4>
          {asking.map((r) => (
            <div key={r.runId} className="sm-ask">
              <div className="sm-line"><AgentFace seed={r.profile} size={20} status="running" /><b>{nameOf(r)}</b><span className="sm-dim">asks before acting</span></div>
              <code className="sm-cmd">{r.approval!.command || r.approval!.description}</code>
              <div className="sm-actions">
                <button className="btn sm primary" onClick={() => answer(r, "once")}>Allow once</button>
                <button className="btn sm" onClick={() => answer(r, "session")}>For this chat</button>
                <button className="btn sm ghost" onClick={() => answer(r, "deny")}>Deny</button>
              </div>
            </div>
          ))}
          {questioning.map((r) => (
            <div key={`q-${r.runId}`} className="sm-ask">
              <div className="sm-line"><AgentFace seed={r.profile} size={20} status="running" /><b>{nameOf(r)}</b><span className="sm-dim">asks you</span></div>
              <QuestionCard run={r} compact />
            </div>
          ))}
        </section>
      )}

      {(running.length > 0 || busy.length > 0) && (
        <section className="sm-sec" data-testid="activity-running">
          <h4 className="sm-title">At work</h4>
          {running.map((r) => (
            <div key={r.runId} className="sm-row">
              <AgentFace seed={r.profile} size={20} status="running" />
              <button className="sm-label link" onClick={go(() => openChat(r.agentNodeId))}>
                <b>{nameOf(r)}</b><span className="sm-dim ellipsis">{stepOf(events[r.runId])}</span>
              </button>
              <span className="sm-value num">{clock(now - r.startedAt)}</span>
              <button className="icon-btn sm" aria-label={`Stop ${nameOf(r)}`} data-tip="Stop" onClick={() => void stopRun(r.runId)}><Square size={10} /></button>
            </div>
          ))}
          {busy.map((w) => (
            <div key={w.taskId} className="sm-row" data-testid="activity-task">
              <AgentFace seed={w.profile ?? ""} size={20} status="running" />
              <button className="sm-label link" onClick={go(() => app.showTask(w.taskId))} data-tip={w.title}>
                <b>{w.profile ? agentName(w.profile) : "Someone"}</b><span className="sm-dim ellipsis">{w.title} · {workStep(w)}</span>
              </button>
              <span className="sm-value num">{w.startedAt ? clock(now - w.startedAt) : ""}</span>
            </div>
          ))}
        </section>
      )}

      <section className="sm-sec" data-testid="activity-today">
        <h4 className="sm-title">Today</h4>
        <div className="sm-row"><span className="sm-label">Spent</span><span className="sm-value num">{spent === null ? "…" : usd(spent)}</span></div>
        <div className="sm-row"><span className="sm-label">Runs</span><span className="sm-value num">{runsToday}</span></div>
        {budgets.map((b) => (
          <div key={b.profile} className="sm-meter" data-state={b.state}>
            <div className="sm-row"><span className="sm-label">{agentName(b.profile)}</span><span className="sm-value num">{usd(b.spentTodayUsd)} / {usd(b.limitUsd)}</span></div>
            <span className="sm-bar" aria-hidden><i style={{ width: `${Math.min(100, (b.spentTodayUsd / Math.max(b.limitUsd, 1e-9)) * 100)}%` }} /></span>
          </div>
        ))}
        {next && <div className="sm-row"><span className="sm-label">Next</span><span className="sm-value ellipsis">{when(next.at)} · {next.name}</span></div>}
      </section>

      {problems.length > 0 && (
        <section className="sm-sec" data-testid="activity-problems">
          <h4 className="sm-title">{problems.length === 1 ? "1 thing to fix" : `${problems.length} things to fix`}</h4>
          {problems.slice(0, 4).map((f) => (
            <div key={f.id} className="sm-row">
              <span className="sm-label ellipsis" data-tip={f.sub || undefined}>{f.title}</span>
              <button className="sm-link" onClick={go(() => applyFix(f, boardId, doc))}>{f.fix.label}</button>
            </div>
          ))}
        </section>
      )}

      {last && (
        <section className="sm-sec">
          <h4 className="sm-title">Team chat</h4>
          <button className="sm-row link" onClick={go(() => app.setTeamOpen(true))}>
            {last.agent ? <AgentFace seed={last.agent} size={20} /> : <PersonFace name={last.author} color={last.color || "#888"} size={20} />}
            <span className="sm-label"><b>{last.author}</b><span className="sm-dim ellipsis">{last.text}</span></span>
          </button>
        </section>
      )}

      {notices.length > 0 && (
        <section className="sm-sec" data-testid="activity-notices">
          <h4 className="sm-title"><span className="grow">Notices</span><button className="sm-link" onClick={() => clearNotices()}>Clear</button></h4>
          {notices.slice(0, 3).map((n) => (
            <div key={n.id} className="sm-row">
              {n.kind === "fail" ? <X size={13} className="sm-fail" /> : <Check size={13} className="sm-ok" />}
              <span className="sm-label ellipsis" data-tip={n.text}>{n.text}</span>
              {n.action && <button className="sm-link" onClick={go(() => n.action!.run())}>{n.action.label}</button>}
            </div>
          ))}
        </section>
      )}

      <section className="sm-sec sm-items">
        <button className="sm-item" onClick={go(() => app.setNewAgentOpen(true))}>New agent…</button>
        <button className="sm-item" onClick={go(() => app.setBuilder(true))}>Build a team…</button>
        <button className="sm-item" onClick={go(() => void compileBoard(boardId))}>Compile<span className="grow" /><Kbd>⌘S</Kbd></button>
        {problems.length > 0 && <button className="sm-item" onClick={go(() => app.setDoctorOpen(true))}>Check the harness…</button>}
        <button className="sm-item" onClick={go(() => app.setShareOpen(true))}>Invite…</button>
      </section>
    </div>,
    document.body,
  );
}

/** The rail's Activity button: a neutral count of what needs you; it opens the Activity menu. */
export function ActivityButton({ findings = [] }: { findings?: Finding[] }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const { running, asking, questioning } = useLive();
  const { busy } = useTeamWork();
  const atWork = running.length + busy.length;
  const errors = findings.filter((f) => f.level === "error").length;
  const needs = asking.length + questioning.length + errors;
  const close = useCallback(() => setOpen(false), []);
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => setAnchor(btn.current?.getBoundingClientRect() ?? null);
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open]);
  const tip = needs ? `${needs} need${needs === 1 ? "s" : ""} you` : atWork ? `${atWork} at work` : "Activity";
  return (
    <>
      <button ref={btn} className="rail-btn activity-btn" aria-haspopup="dialog" aria-expanded={open} aria-label="Activity" data-busy={atWork > 0 || undefined}
        data-dismiss-ignore data-tip={open ? undefined : tip} data-tip-side="right" onClick={() => setOpen(!open)} data-testid="activity">
        <Activity size={17} />
        {needs > 0 && <span className="badge quiet" data-testid="activity-count">{needs}</span>}
      </button>
      {open && <ActivityMenu anchor={anchor} findings={findings} onClose={close} />}
    </>
  );
}

/** The moments, bottom right: approvals and questions, a compile, a notice, a new team message. */
export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  const dismiss = useApp((s) => s.dismiss);
  const busy = useApp((s) => s.compileBusy);
  const tab = useApp((s) => s.tab);
  const chatAgentId = useApp((s) => s.chatAgentId);
  const openChat = useApp((s) => s.openChat);
  const { asking, questioning } = useLive();
  const nameOf = useNameOf();
  const { fresh } = useLatestMessage();
  // In the chat of the agent that asks, its own card is right there in the thread.
  const elsewhere = (r: RunSummary) => !(tab === "agents" && chatAgentId === r.agentNodeId);
  const toast = toasts.at(-1);
  const asks = asking.filter(elsewhere);
  const question = questioning.find(elsewhere);
  if (!asks.length && !question && !busy && !toast && !fresh) return null;
  return (
    <div className="toasts" aria-live="polite" data-testid="toasts">
      {asks.map((r) => (
        <div key={r.runId} className="toast toast-ask" data-testid="toast-approval">
          <div className="toast-line">
            <ShieldAlert size={14} className="toast-warn" />
            <button className="toast-text link" onClick={() => openChat(r.agentNodeId)}><b>{nameOf(r)}</b> asks before acting</button>
          </div>
          <code className="toast-cmd">{r.approval!.command || r.approval!.description}</code>
          <div className="toast-actions">
            <button className="btn sm primary" onClick={() => answer(r, "once")}>Allow once</button>
            <button className="btn sm ghost" onClick={() => answer(r, "deny")}>Deny</button>
          </div>
        </div>
      ))}
      {question && (
        <div className="toast" data-testid="toast-question">
          <div className="toast-line">
            <AgentFace seed={question.profile} size={20} status="running" />
            <span className="toast-text ellipsis"><b>{nameOf(question)}</b> asks: {question.question!.question}</span>
            <button className="btn sm" onClick={() => openChat(question.agentNodeId)}>Answer</button>
          </div>
        </div>
      )}
      {busy && <div className="toast"><div className="toast-line"><LoaderCircle size={14} className="spin-icon" /><span className="toast-text">Compiling…</span></div></div>}
      {toast && (
        <div className="toast" data-kind={toast.kind} data-testid="toast">
          <div className="toast-line">
            {toast.kind === "fail" ? <X size={14} className="toast-fail" /> : <Check size={14} className="toast-ok" />}
            <span className="toast-text">{toast.text}</span>
            {toast.action && <button className="btn sm" onClick={() => { toast.action!.run(); dismiss(toast.id); }}>{toast.action.label}</button>}
            <button className="icon-btn sm toast-close" aria-label="Dismiss" onClick={() => dismiss(toast.id)}><X size={12} /></button>
          </div>
        </div>
      )}
      {fresh && !toast && (
        <button className="toast link" onClick={() => useApp.getState().setTeamOpen(true)}>
          <div className="toast-line">
            {fresh.agent ? <AgentFace seed={fresh.agent} size={20} /> : <PersonFace name={fresh.author} color={fresh.color || "#888"} size={20} />}
            <span className="toast-text ellipsis"><b>{fresh.author}</b> {fresh.text}</span>
          </div>
        </button>
      )}
    </div>
  );
}

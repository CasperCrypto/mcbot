/**
 * The work an answer handed to teammates (Hermes' `kanban_create`, shown as `run.handoff`), live: who has
 * it and what they are doing now, how it ended. Hermes runs each in a session of its own; the team's work
 * comes from the board (lib/teamWork.ts). A task no longer in the live list (finished long ago, put away)
 * says only that it was handed out. One click opens the task.
 */
import { Check, CornerDownRight, LoaderCircle } from "lucide-react";
import type { WorkItem } from "../../contracts/api";
import { workStep } from "../lib/teamWork";
import { useApp } from "../state/store";
import { AgentFace } from "../ui";

function state(w: WorkItem | undefined): { text: string; tone: "run" | "ok" | "warn" | "" } {
  if (!w) return { text: "Handed off", tone: "" };
  if (w.status === "running") return { text: workStep(w), tone: "run" };
  if (w.status === "done") return { text: "Done", tone: "ok" };
  if (w.status === "blocked" || w.status === "review") return { text: workStep(w), tone: "warn" };
  return { text: workStep(w), tone: "" };
}

export function Handoffs({ handoffs, nameOf }: { handoffs: { taskId: string; title: string; assignee: string | null }[]; nameOf: (profile: string) => string }) {
  const work = useApp((s) => s.work);
  const showTask = useApp((s) => s.showTask);
  return (
    <div className="handoffs" data-testid="handoffs">
      {handoffs.map((h) => {
        const w = work.find((x) => x.taskId === h.taskId);
        const s = state(w);
        const who = h.assignee ?? w?.profile ?? null;
        return (
          <button key={h.taskId} className="handoff-row" data-tone={s.tone || undefined} onClick={() => showTask(h.taskId)} data-tip={w?.result ? w.result.slice(0, 280) : h.title} data-tip-side="top" data-testid="handoff">
            <CornerDownRight size={13} className="handoff-arrow" aria-hidden />
            <AgentFace seed={who ?? "task"} size={20} status={w?.status === "running" ? "running" : undefined} />
            <b>{who ? nameOf(who) : "Nobody yet"}</b>
            <span className="handoff-title ellipsis">{h.title || w?.title || h.taskId}</span>
            <span className="handoff-state">
              {s.tone === "run" ? <LoaderCircle size={12} className="spin-icon" aria-hidden /> : s.tone === "ok" ? <Check size={12} strokeWidth={3} aria-hidden /> : null}
              {s.text}
            </span>
          </button>
        );
      })}
    </div>
  );
}

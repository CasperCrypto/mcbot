/**
 * The team's work on Hermes' board as the app shows it: who is working on which task right now, and in
 * a few words what it is doing (src/harness/teamWork.ts makes the items; engine/teamWork.ts pushes them).
 */
import { useMemo } from "react";
import type { WorkItem } from "../../contracts/api";
import { useApp } from "../state/store";
import { toolLabel } from "./toolLabel";

/** What a task's agent is doing, in two or three words, like a run's step (lib/runStep.ts). */
export function workStep(w: WorkItem): string {
  switch (w.status) {
    case "running": return w.step ? toolLabel(w.step.tool) : "Starting";
    case "ready": case "todo": case "triage": return "Waiting to start";
    case "scheduled": return "Scheduled";
    case "blocked": return "Needs you";
    case "review": return "Waiting for review";
    case "done": return "Done";
    default: return w.status;
  }
}

/** Tasks being worked on now, oldest first, and the agents working on them (by node id). */
export function useTeamWork(): { busy: WorkItem[]; working: Set<string> } {
  const work = useApp((s) => s.work);
  return useMemo(() => {
    const busy = work.filter((w) => w.status === "running").sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
    return { busy, working: new Set(busy.flatMap((w) => (w.agentNodeId ? [w.agentNodeId] : []))) };
  }, [work]);
}

import type { SessionRunSummary } from "@lxe/protocol/session-status";
import type { SessionWaitingState } from "./session-waiting";

export type SessionRowStatuses = {
  statuses?: ReadonlyMap<string, SessionRunSummary>;
  waitingStates?: ReadonlyMap<string, SessionWaitingState>;
  statusUnavailable?: boolean;
  statusError?: string;
};

export function sessionRowState(id: string, { statuses, waitingStates, statusUnavailable, statusError }: SessionRowStatuses) {
  const summary = statuses?.get(id);
  const failure = statusError || summary?.error;
  const runState = statusUnavailable || failure || (statuses && !summary) ? "unavailable" : summary?.state ?? "idle";
  // An unavailable dot can coexist with a pending request. Stopping dismisses the badge.
  const waitingState = runState === "stopping" ? undefined : waitingStates?.get(id);
  const dotState = runState === "unavailable" ? runState : waitingState ?? runState;
  return { runState, waitingState, dotState, failure } as const;
}

type ActionInput = {
  pending: boolean;
  deleteBlocked: boolean;
  blank?: boolean;
  forking: boolean;
  state?: SessionRunSummary["state"];
  waiting: boolean;
};

export function sessionActionState({ pending, deleteBlocked, blank, forking, state, waiting }: ActionInput) {
  // Use the known run state even if the status indicator is temporarily unavailable.
  const busy = state === "running" || state === "stopping" || state === "queued";
  return {
    canPin: !pending,
    canRename: !pending && !blank,
    canDelete: !pending && !deleteBlocked,
    canFork: !pending && !deleteBlocked && !blank && !forking && !busy && !waiting,
  };
}

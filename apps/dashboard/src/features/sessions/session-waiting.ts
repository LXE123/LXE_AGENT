export type SessionWaitingState = "waiting_input" | "waiting_approval";

// The composer and the sidebar must point at the same request when both are pending.
export function pendingRequest({ hasApproval, hasQuestion }: { hasApproval: boolean; hasQuestion: boolean }) {
  if (hasApproval) return "approval";
  if (hasQuestion) return "question";
}

type Request = { session_id: string };

export function sessionWaitingStates(questions: readonly Request[] = [], approvals: readonly Request[] = []) {
  const questionIds = new Set(questions.map(item => item.session_id));
  const approvalIds = new Set(approvals.map(item => item.session_id));
  const states = new Map<string, SessionWaitingState>();
  for (const id of new Set([...questionIds, ...approvalIds])) {
    const request = pendingRequest({ hasApproval: approvalIds.has(id), hasQuestion: questionIds.has(id) });
    states.set(id, request === "approval" ? "waiting_approval" : "waiting_input");
  }
  return states;
}

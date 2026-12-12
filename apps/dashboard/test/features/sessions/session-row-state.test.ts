import { expect, test } from "bun:test";
import type { SessionRunSummary } from "@lxe/protocol/session-status";
import { composerMode } from "../../../src/features/sessions/composer/composer-state";
import { sessionActionState, sessionRowState } from "../../../src/features/sessions/session-row-state";
import { sessionWaitingStates } from "../../../src/features/sessions/session-waiting";

const request = { session_id: "a" };
const statuses = (state: SessionRunSummary["state"], error?: string) =>
  new Map([["a", { ...request, state, version: 1, error }]]);
const waitingStates = sessionWaitingStates([request], [request]);

test("approval wins in both the session list and the composer until the approval is resolved", () => {
  expect(composerMode({ runtimeReady: true, hasQuestion: true, hasApproval: true })).toBe("approval");
  expect(waitingStates.get("a")).toBe("waiting_approval");
  expect(sessionWaitingStates([request, request], [{ session_id: "b" }])).toEqual(new Map([
    ["a", "waiting_input"], ["b", "waiting_approval"],
  ]));
  expect(sessionWaitingStates().size).toBe(0);
});

test("the run dot yields to a request except while stopping or unavailable", () => {
  for (const state of ["idle", "queued", "running", "completed", "cancelled", "error", "unknown"] as const) {
    expect(sessionRowState("a", { statuses: statuses(state) }).dotState).toBe(state);
    expect(sessionRowState("a", { statuses: statuses(state), waitingStates }).dotState).toBe("waiting_approval");
  }
  expect(sessionRowState("a", { statuses: statuses("stopping"), waitingStates })).toMatchObject({
    dotState: "stopping", waitingState: undefined,
  });
  expect(sessionRowState("a", { statuses: statuses("running"), statusUnavailable: true, waitingStates }))
    .toMatchObject({ dotState: "unavailable", waitingState: "waiting_approval" });
});

test("a missing summary and a missing status source differ, and a sync failure retains its cause", () => {
  expect(sessionRowState("a", {}).dotState).toBe("idle");
  expect(sessionRowState("a", { statuses: new Map() }).dotState).toBe("unavailable");
  const failed = { statuses: statuses("running", "row error"), waitingStates };
  expect(sessionRowState("a", failed)).toMatchObject({ dotState: "unavailable", failure: "row error" });
  expect(sessionRowState("a", { ...failed, statusError: "sync failed" }).failure).toBe("sync failed");
});

const ready = { pending: false, deleteBlocked: false, forking: false, waiting: false };

test("forking and deleting a session have different availability rules", () => {
  expect(sessionActionState(ready)).toEqual({ canPin: true, canDelete: true, canRename: true, canFork: true });
  for (const state of ["queued", "running", "stopping"] as const) {
    expect(sessionActionState({ ...ready, state })).toMatchObject({ canDelete: true, canFork: false });
  }
  for (const reason of [{ waiting: true }, { forking: true }, { blank: true }]) {
    expect(sessionActionState({ ...ready, ...reason })).toMatchObject({ canDelete: true, canFork: false });
  }
  expect(sessionActionState({ ...ready, blank: true }).canRename).toBe(false);
  expect(sessionActionState({ ...ready, deleteBlocked: true })).toEqual({
    canPin: true, canDelete: false, canRename: true, canFork: false,
  });
  expect(sessionActionState({ ...ready, pending: true })).toEqual({
    canPin: false, canDelete: false, canRename: false, canFork: false,
  });
});

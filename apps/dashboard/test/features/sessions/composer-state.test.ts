import { expect, test } from "bun:test";
import { deriveComposerState } from "../../../src/features/sessions/composer/composer-state";

const initial = {
  runtimeReady: true, hasApproval: false, hasQuestion: false,
  activeState: undefined, hasQueued: false, sending: false, stopping: false,
  message: "", hasAttachments: false, preparingAttachments: false,
  modelSelectable: true, modelLoading: false, modelSetup: false, modelSaving: false, thinkingSaving: false,
};
function state(overrides: Partial<Parameters<typeof deriveComposerState>[0]> = {}) {
  return deriveComposerState({ ...initial, ...overrides });
}

test("a deleted personal key leaves drafts editable and explains the disabled send action", () => {
  const missing = { modelSelectable: false, missingPersonalKey: true, message: "existing draft" };
  expect(state(missing)).toMatchObject({ canEdit: true, canSend: false, canChangeModel: true, showMissingPersonalKey: true });
  expect(state({ ...missing, modelSetup: true })).toMatchObject({ showMissingPersonalKey: true, canSend: false });
  expect(state({ ...missing, modelSetup: true, message: "" }).showMissingPersonalKey).toBe(false);
  expect(state({ ...missing, missingPersonalKey: false }).showMissingPersonalKey).toBe(false);
});

test("a media key clarifies the missing chat model without blocking draft editing", () => {
  expect(state({ modelSetup: true, mediaKeysOnly: true, message: "draft" })).toMatchObject({
    placeholder: "chatModelUnavailable", canEdit: true, canSend: false,
  });
  expect(state({ mediaKeysOnly: true, message: "draft" })).toMatchObject({ placeholder: "placeholder", canSend: true });
});

test("idle and running use one action, and Enter can only send a draft", () => {
  expect(state()).toMatchObject({ action: "send", canSend: false, canStop: false });
  for (const work of [{ activeState: "running" as const }, { hasQueued: true }]) {
    expect(state(work)).toMatchObject({ action: "stop", canSend: false, canStop: true });
    for (const content of [{ message: "follow up" }, { hasAttachments: true }]) {
      expect(state({ ...work, ...content })).toMatchObject({ action: "send", canSend: true, canStop: false });
      expect(state({ ...work, ...content, modelLoading: true })).toMatchObject({ action: "send", canSend: false, canStop: false });
    }
    expect(state({ ...work, preparingAttachments: true })).toMatchObject({ action: "send", canSend: false });
  }
  expect(state({ activeState: "running" }).placeholder).toBe("steerPlaceholder");
  expect(state({ hasQueued: true }).placeholder).toBe("placeholder");
});

test("stopping prevents repeated stops but still accepts new drafts", () => {
  for (const work of [{ activeState: "stopping" as const }, { hasQueued: true, stopping: true }]) {
    expect(state(work)).toMatchObject({ action: "stop", canStop: false, actionBusy: true });
    expect(state({ ...work, hasAttachments: true })).toMatchObject({ action: "send", canSend: true, actionBusy: false });
  }
});

test("setup overrides a stale model and leaves drafting and model setup available", () => {
  expect(state({ modelSetup: true, message: "draft", activeState: "running" })).toMatchObject({
    canEdit: true, canAttach: true, canChangeModel: true, modelReady: false,
    placeholder: "modelUnavailable", action: "send", canSend: false, canStop: false,
  });
  expect(state({ modelSelectable: false, hasAttachments: true })).toMatchObject({
    canChangeModel: true, modelReady: false, canSend: false, canAttach: true,
  });
});

test("saving settings and submitting block another send without locking the editor", () => {
  for (const pending of [{ modelSaving: true }, { thinkingSaving: true }, { sending: true }]) {
    expect(state({ message: "draft", ...pending })).toMatchObject({
      canEdit: true, canAttach: !pending.sending, canChangeModel: false, canSend: false,
    });
  }
});

test("offline, approval and question take precedence over the normal composer", () => {
  const pending = { hasQuestion: true, activeState: "running" as const, message: "keep me" };
  const blocked = { canEdit: false, canAttach: false, canSend: false, canStop: false, canChangeModel: false };
  expect(state(pending)).toMatchObject({ ...blocked, mode: "question", action: null });
  expect(state({ ...pending, hasApproval: true })).toMatchObject({ ...blocked, mode: "approval", action: null });
  expect(state({ ...pending, hasApproval: true, runtimeReady: false })).toMatchObject({
    ...blocked, mode: "offline", placeholder: "runtimeUnavailable", modelReady: false, action: "send",
  });
});

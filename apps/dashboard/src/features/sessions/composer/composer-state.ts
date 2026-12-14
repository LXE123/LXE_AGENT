import type { DesktopConversationTurnPayload } from "../../../api/payloads";
import { pendingRequest } from "../session-waiting";

type ComposerContext = {
  runtimeReady: boolean;
  hasApproval: boolean;
  hasQuestion: boolean;
};

export function composerMode({ runtimeReady, hasApproval, hasQuestion }: ComposerContext) {
  if (!runtimeReady) return "offline";
  return pendingRequest({ hasApproval, hasQuestion }) ?? "compose";
}

type ComposerInput = ComposerContext & {
  activeState?: DesktopConversationTurnPayload["state"];
  hasQueued: boolean;
  /** Trimmed message, including any quotes. */
  message: string;
  hasAttachments: boolean;
  preparingAttachments: boolean;
  modelSetup: boolean;
  mediaKeysOnly?: boolean;
  missingPersonalKey?: boolean;
  modelLoading: boolean;
  modelSelectable: boolean;
  modelSaving: boolean;
  thinkingSaving: boolean;
  sending: boolean;
  stopping: boolean;
};

export function deriveComposerState(input: ComposerInput) {
  const mode = composerMode(input);
  const canEdit = mode === "compose";
  const hasDraft = Boolean(input.message) || input.hasAttachments;
  const hasWork = Boolean(input.activeState) || input.hasQueued;
  const modelReady = input.runtimeReady && !input.modelSetup && !input.modelLoading && input.modelSelectable;
  const saving = input.modelSaving || input.thinkingSaving;
  const stopPending = input.stopping || input.activeState === "stopping";

  // A blocked draft must never turn the send button into a stop button.
  const action = mode === "approval" || mode === "question" ? null
    : canEdit && hasWork && !hasDraft && !input.preparingAttachments ? "stop" : "send";
  const placeholder = mode === "offline" ? "runtimeUnavailable"
    : input.modelSetup ? (input.mediaKeysOnly ? "chatModelUnavailable" : "modelUnavailable")
    : input.activeState === "running" ? "steerPlaceholder" : "placeholder";

  return {
    mode, hasDraft, modelReady, placeholder, action, canEdit,
    showMissingPersonalKey: canEdit && !input.modelLoading && !input.modelSelectable
      && Boolean(input.missingPersonalKey) && (!input.modelSetup || hasDraft),
    canAttach: canEdit && !input.sending,
    canChangeModel: canEdit && !input.sending && !saving && !input.modelLoading,
    canSend: canEdit && modelReady && hasDraft && !saving && !input.sending && !input.preparingAttachments,
    canStop: action === "stop" && !stopPending,
    actionBusy: action === "stop" ? stopPending : action === "send" && input.sending,
  } as const;
}

export type ComposerState = ReturnType<typeof deriveComposerState>;

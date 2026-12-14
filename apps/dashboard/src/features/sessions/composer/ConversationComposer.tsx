import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { PendingApproval, PendingUserQuestion } from "@lxe/desktop-protocol";
import type { DesktopInputAttachmentPayload } from "../../../api/payloads";
import { useUiText } from "../../../shared/i18n";
import { InlineError } from "../../../shared/ui/feedback";
import { ComposerQuotes } from "../ComposerQuotes";
import { ReferenceComposer } from "../ReferenceComposer";
import { useComposerDraft } from "../composer-draft";
import { removeQuotes, useComposerQuotes, type ComposerQuoteAction } from "../composer-quotes";
import { composeQuotedMessage } from "../message-quotes";
import { ApprovalGate } from "../permissions";
import { useAutomationEditing } from "../use-automation-editing";
import { UserQuestionGate } from "../user-questions";
import { ComposerAttachments } from "./ComposerAttachments";
import { ComposerToolbar, type ComposerToolbarOptions } from "./ComposerToolbar";
import { deriveComposerState } from "./composer-state";
import { useAttachmentDraft, useComposerAttachments } from "./useComposerAttachments";

export function ConversationComposer({
  quoteRef, question, onQuestionAnswered, approvals = [], onApprovalChanged,
  runtimeReady, runtimeUnavailableMessage, onSend, onStop, ...toolbar
}: ComposerToolbarOptions & {
  approvals?: PendingApproval[];
  onApprovalChanged?: () => void;
  question?: PendingUserQuestion;
  onQuestionAnswered?: () => void;
  quoteRef?: RefObject<ComposerQuoteAction>;
  runtimeReady: boolean;
  runtimeUnavailableMessage: string;
  onSend: (text: string, attachments: DesktopInputAttachmentPayload[]) => Promise<void>;
  onStop: () => Promise<void>;
}) {
  const t = useUiText();
  const { conversationKey, activity, currentModel, modelSetup, modelLoading, modelSaving, thinkingSaving } = toolbar;
  const [text, setText, clearSentDraft] = useComposerDraft(conversationKey);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState("");
  const editorRef = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const draft = useAttachmentDraft(conversationKey, setError);
  const quotes = useComposerQuotes(conversationKey);
  const message = composeQuotedMessage(quotes, text).trim();
  const state = deriveComposerState({
    runtimeReady, hasQuestion: Boolean(question), hasApproval: approvals.length > 0,
    activeState: activity?.active?.state, hasQueued: Boolean(activity?.queued.length),
    message, hasAttachments: draft.items.length > 0, preparingAttachments: draft.pending > 0,
    modelSelectable: Boolean(currentModel?.selectable), modelSetup: Boolean(modelSetup),
    mediaKeysOnly: modelSetup?.mediaKeysOnly,
    missingPersonalKey: currentModel?.credential_source === "local" && currentModel.disabled_reason === "missing API key",
    modelLoading, modelSaving, thinkingSaving, sending, stopping,
  });
  const notice = state.showMissingPersonalKey ? t.conversation.missingPersonalKey : error;
  const files = useComposerAttachments(draft, state.canAttach, editorRef);
  useAutomationEditing(toolbar.permissionSessionId, runtimeReady && state.hasDraft);
  const placeholder = state.placeholder === "runtimeUnavailable" ? runtimeUnavailableMessage : t.conversation[state.placeholder];

  // A restored draft is already part of the conversation. Only newly inserted
  // chips should fade in, even when switching between two non-empty drafts.
  useLayoutEffect(() => {
    box.current?.querySelectorAll(".input-attachment-chip, .message-quote-row")
      .forEach(item => item.setAttribute("data-restored", ""));
  }, [conversationKey, state.mode]);

  const currentConversationKey = useRef(conversationKey);
  currentConversationKey.current = conversationKey;
  useEffect(() => { setError(""); }, [conversationKey]);

  const submit = async () => {
    if (!state.canSend) return;
    setSending(true);
    setError("");
    const target = conversationKey;
    try {
      const submitted = draft.items.map(({ attachment_id, name, size_bytes, media_type }) => ({ attachment_id, name, size_bytes, media_type }));
      await onSend(message, submitted);
      draft.sent(submitted.map((item) => item.attachment_id));
      clearSentDraft(target, text);
      removeQuotes(target, quotes.map(q => q.id));
      if (currentConversationKey.current !== target) return;
      if (editorRef.current) editorRef.current.style.height = "auto";
    } catch (cause) {
      if (currentConversationKey.current === target) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSending(false);
      if (currentConversationKey.current === target) editorRef.current?.focus();
    }
  };
  const stop = async () => {
    if (!state.canStop) return;
    setStopping(true);
    setError("");
    try {
      await onStop();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setStopping(false);
    }
  };

  return (
    <div className={`conversation-composer ${files.dragActive ? "drag-active" : ""}`}>
      <ApprovalGate key={conversationKey} requests={approvals} ready={runtimeReady} onChanged={onApprovalChanged}>
        {files.dragActive && <div className="conversation-drop-hint conversation-chrome-theme">{t.conversation.dropFiles}</div>}
        <div ref={box} className="conversation-compose-box conversation-chrome-theme">
          <UserQuestionGate request={state.mode === "question" ? question : undefined}
            conversationKey={runtimeReady ? conversationKey : "offline"} onAnswered={onQuestionAnswered}>
            {draft.items.length > 0 && <ComposerAttachments attachments={draft.items} onRemove={files.remove} />}
            {draft.pending > 0 && <span className="conversation-input-hint" role="status">{t.conversation.preparingAttachments}</span>}
            <ComposerQuotes session={conversationKey} quotes={quotes} quoteRef={quoteRef} editorRef={editorRef} disabled={!state.canEdit} />
            <ReferenceComposer ref={editorRef} session={conversationKey} value={text} onChange={setText}
              disabled={!state.canEdit} placeholder={placeholder}
              onPasteText={files.pasteText} onFiles={files.pasteFiles} onSubmit={submit} />
            <ComposerToolbar {...toolbar} state={state} onSelectFiles={files.selectFiles} onSubmit={submit} onStop={stop} />
          </UserQuestionGate>
        </div>
        {state.canEdit && notice ? <InlineError className="conversation-compose-error">{notice}</InlineError> : null}
      </ApprovalGate>
    </div>
  );
}

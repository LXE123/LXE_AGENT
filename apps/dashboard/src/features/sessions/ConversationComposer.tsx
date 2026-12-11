import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, ChevronDown, CircleHelp, Cloud, KeyRound, Paperclip, Square, X } from "lucide-react";
import type { PendingApproval, PendingUserQuestion, PermissionMode } from "@lxe/desktop-protocol";
import type {
  DesktopConversationActivityPayload,
  DesktopInputAttachmentPayload,
  ModelPayload,
  SessionDetailPayload,
} from "../../api/payloads";
import { formatCompactNumber, formatNumber } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { IconButton } from "../../shared/ui/button";
import { EmptyState, InlineError } from "../../shared/ui/feedback";
import { Menu, MenuItem, MenuItemRadio, MenuLabel, useMenu } from "../../shared/ui/menu";
import { Popover } from "../../shared/ui/popover";
import { ProviderBrandMark } from "../../shared/ui/provider-brand-mark";
import { Spinner } from "../../shared/ui/spinner";
import { Tooltip } from "../../shared/ui/tooltip";
import {
  conversationModelChoices,
  currentModelDisplayName,
  modelDisabledReasonLabel,
  modelThinkingLevelLabel,
} from "../models/model";
import { ReferenceComposer } from "./ReferenceComposer";
import { ComposerQuotes } from "./ComposerQuotes";
import { conversationAttachments, type ComposerAttachment } from "./attachment-draft";
import { useComposerDraft } from "./composer-draft";
import { removeQuotes, useComposerQuotes, type ComposerQuoteAction } from "./composer-quotes";
import { selectContextDisplay } from "./context-display";
import { DraftImageAttachment } from "./draft-image-attachment";
import { FileAttachmentIcon, FileAttachmentInfo } from "./file-attachment-display";
import { composeQuotedMessage } from "./message-quotes";
import { PastedTextPreview } from "./pasted-text-preview";
import { ApprovalGate, PermissionPicker } from "./permissions";
import { useAutomationEditing } from "./use-automation-editing";
import { UserQuestionGate } from "./user-questions";
import "./conversation-theme.css";

const FILE_EXTENSION_PATTERN = /\.([a-z0-9]{1,8})$/i;

export function fileExtensionLabel(name: string): string {
  const match = FILE_EXTENSION_PATTERN.exec(name.trim());
  return match?.[1] ? match[1].slice(0, 5).toUpperCase() : "FILE";
}

function InputAttachmentList({
  attachments,
  draft = false,
  onOpen,
  onRemove,
}: {
  attachments: ComposerAttachment[];
  draft?: boolean;
  onOpen?: (attachmentId: string) => Promise<void>;
  onRemove?: (attachmentId: string) => void;
}) {
  const t = useUiText();
  const [error, setError] = useState("");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const preview = draft && previewId ? attachments.find(item => item.attachment_id === previewId) : undefined;
  const open = async (attachmentId: string) => {
    if (!onOpen) return;
    setError("");
    try {
      await onOpen(attachmentId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  return (
    <div className={`turn-file-list input-attachment-list${draft ? " input-attachment-draft" : ""}`} role="group" aria-label={t.conversation.attachments}>
      {!draft ? <span className="turn-file-label">{t.conversation.attachments}</span> : null}
      {attachments.map((attachment) => {
        if (draft && attachment.media_type.startsWith("image/")) {
          return <DraftImageAttachment key={attachment.attachment_id} attachment={attachment} onRemove={onRemove} />;
        }
        const hasTextPreview = draft && attachment.pastedText !== undefined;
        const canOpen = hasTextPreview || Boolean(onOpen);
        return (
          <span className={`input-attachment-chip${draft ? " input-attachment-file" : ""}`} key={attachment.attachment_id}>
            <Tooltip content={canOpen ? t.conversation.openFile(attachment.name) : attachment.name}>
              <button
                aria-haspopup={hasTextPreview ? "dialog" : undefined}
                className="turn-file-chip"
                disabled={!canOpen}
                onClick={() => hasTextPreview ? setPreviewId(attachment.attachment_id) : void open(attachment.attachment_id)}
                type="button"
              >
                {draft ? <FileAttachmentIcon name={attachment.name} /> : <Paperclip size={ICON.sm} />}
                <FileAttachmentInfo name={attachment.name} />
              </button>
            </Tooltip>
            {onRemove ? (
              <IconButton
                size="sm" icon={X}
                label={t.conversation.removeAttachment(attachment.name)}
                className="input-attachment-remove"
                onClick={() => onRemove(attachment.attachment_id)} />
            ) : null}
          </span>
        );
      })}
      {preview?.pastedText !== undefined && (
        <PastedTextPreview name={preview.name} text={preview.pastedText} onClose={() => setPreviewId(null)} />
      )}
      {error ? <InlineError className="turn-file-error">{t.conversation.openFileFailed(error)}</InlineError> : null}
    </div>
  );
}

type ModelSetup = {
  signedIn: boolean;
  openSettings: (section: "account" | "base") => void;
};

export function ConversationModelPicker({
  current,
  disabled,
  loading,
  models,
  saving,
  setup,
  onChange,
}: {
  current: ModelPayload | null;
  disabled: boolean;
  loading: boolean;
  models: ModelPayload[];
  saving: boolean;
  setup?: ModelSetup;
  onChange: (provider: string, model: string, credentialSource: "local" | "cloud") => void;
}) {
  const t = useUiText();
  const { triggerProps, menuProps } = useMenu({ placement: "top-end" });
  const choices = useMemo(() => conversationModelChoices(models, t.models.credentialCloud), [models, t.models.credentialCloud]);
  const canChoose = current && choices.some(choice => choice.selectable);
  const triggerLabel = loading ? t.common.loading
    : setup ? t.models.setup
    : !current?.selectable ? (canChoose ? t.models.choose : t.models.pickerUnavailable)
    : current.credential_source === "cloud" ? t.models.credentialCloud : currentModelDisplayName(current);

  return (
    <div className="conversation-model-picker">
      <Tooltip content={!setup && canChoose ? t.models.effectiveNextTurn : null}>
        <button
          {...triggerProps}
          aria-label={!setup && current?.selectable ? `${t.models.currentModel}: ${triggerLabel}` : triggerLabel}
          className="composer-toolbar-control conversation-model-trigger"
          disabled={disabled || loading || (!setup && !canChoose)}
          type="button"
        >
          {!setup && current?.selectable && <ProviderBrandMark provider={current.provider} size={ICON.sm} />}
          <span className="conversation-model-name">{triggerLabel}</span>
          {setup && <ChevronDown aria-hidden size={ICON.xs} />}
          {saving ? <Spinner size="sm" /> : null}
        </button>
      </Tooltip>
      {setup ? (
        <Menu {...menuProps} label={t.models.setup}>
          <MenuLabel>{t.models.noneAvailable}</MenuLabel>
          <MenuItem icon={Cloud} onSelect={() => setup.openSettings("account")}>
            {setup.signedIn ? t.models.viewCloud : t.models.signInForCloud}
          </MenuItem>
          <MenuItem icon={KeyRound} onSelect={() => setup.openSettings("base")}>{t.models.setupPersonalKey}</MenuItem>
        </Menu>
      ) : <Menu {...menuProps} label={t.models.model} className="conversation-model-menu">
        <MenuLabel>{t.models.model}</MenuLabel>
        <div className="conversation-model-options">
          {choices.length ? choices.map(choice => {
            const selected = current?.provider === choice.provider && current.model === choice.model
              && current.credential_source === choice.credentialSource;
            return <MenuItemRadio key={`${choice.provider}:${choice.model}:${choice.credentialSource}`}
              checked={selected} disabled={saving || !choice.selectable}
              icon={<ProviderBrandMark provider={choice.provider} size={ICON.sm} />}
              description={choice.subtitle}
              detail={choice.credentialSource === "cloud" ? <Cloud aria-hidden size={ICON.sm} /> : undefined}
              title={!choice.selectable && choice.disabledReason ? modelDisabledReasonLabel(t, choice.disabledReason) : undefined}
              onSelect={() => { if (!selected) onChange(choice.provider, choice.model, choice.credentialSource); }}>
              {choice.title}
            </MenuItemRadio>;
          }) : <EmptyState layout="inline">{t.models.modelOptionUnavailable}</EmptyState>}
        </div>
        <p className="conversation-model-menu-footer">{t.models.effectiveNextTurn}</p>
      </Menu>}
    </div>
  );
}

function ConversationThinkingPicker({
  current,
  disabled,
  saving,
  onChange,
}: {
  current: ModelPayload | null;
  disabled: boolean;
  saving: boolean;
  onChange: (level: string) => void;
}) {
  const t = useUiText();
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const panelId = React.useId();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const levels = current?.thinking_levels ?? [];
  const selectedLevel = current?.thinking_state?.level || current?.thinking_default || levels[0] || "";
  const selectedLabel = current ? modelThinkingLevelLabel(current, selectedLevel) : "-";
  const editable = Boolean(current?.thinking_state?.editable && levels.length > 1);

  useLayoutEffect(() => {
    if (open) trackRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
  }, [open]);

  useEffect(() => {
    if (!editable) setOpen(false);
  }, [editable]);

  useEffect(() => {
    if (!open) setDragging(false);
  }, [open]);

  useEffect(() => {
    if (!dragging) setDragRatio(null);
  }, [dragging]);

  if (!current || levels.length === 0) return null;

  const selectedIndex = Math.max(0, levels.indexOf(selectedLevel));

  // Notches are pinned to the rail's two ends: the first level sits at 0% and
  // the last at 100%, so the extremes stay close to the track edges.
  const notchPosition = (index: number): number => (
    levels.length > 1 ? (index / (levels.length - 1)) * 100 : 50
  );

  // Keep the panel open while the user tries different levels.
  const applyLevel = (level: string) => {
    if (level !== selectedLevel) onChange(level);
  };

  const ratioAtClientX = (clientX: number): number | null => {
    const rail = trackRef.current;
    if (!rail || levels.length === 0) return null;
    const rect = rail.getBoundingClientRect();
    if (rect.width <= 0) return null;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  // While dragging, the knob tracks the pointer locally. Persisting only on
  // release avoids starting one request per pointer move and lets the gesture
  // reach its intended notch before the saving state disables the control.
  const slideToClientX = (event: React.PointerEvent<HTMLDivElement>): number | null => {
    if (disabled || saving) return null;
    const ratio = ratioAtClientX(event.clientX);
    if (ratio === null) return null;
    setDragRatio(ratio);
    return ratio;
  };

  const handleTrackPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || saving) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    slideToClientX(event);
  };

  const handleTrackPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    slideToClientX(event);
  };

  const cancelDragging = () => setDragging(false);

  const finishDragging = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const ratio = slideToClientX(event);
    setDragging(false);
    if (ratio === null) return;
    const level = levels[Math.round(ratio * (levels.length - 1))];
    if (level) applyLevel(level);
  };

  return (
    <div className="conversation-thinking-picker">
      <Tooltip content={editable ? t.models.thinkingEffectiveNextTurn : t.models.providerManaged}>
        <button
          aria-controls={panelId}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={`${t.models.thinkingEffort}: ${selectedLabel}`}
          className="composer-toolbar-control conversation-thinking-trigger"
          disabled={disabled || saving || !editable}
          popoverTarget={panelId}
          onClick={event => { event.preventDefault(); setOpen(!open); }}
          ref={setTrigger}
          type="button"
        >
          <span>{selectedLabel}</span>
          {saving ? <Spinner size="sm" /> : null}
        </button>
      </Tooltip>
      <Popover id={panelId} open={open} onOpenChange={setOpen} anchor={trigger} placement="top-end"
        aria-label={t.models.thinkingEffort} className="conversation-thinking-menu" role="dialog">
        <div className="conversation-thinking-content">
          <div className="conversation-thinking-heading">
            <span>
              {t.models.thinkingEffort} <strong>{selectedLabel}</strong>
            </span>
            <Tooltip content={<>{t.models.thinkingEffortHint}<br />{t.models.thinkingEffectiveNextTurn}</>}>
              <button aria-label={t.models.thinkingEffortHelp} className="conversation-thinking-help" type="button">
                <CircleHelp aria-hidden size={ICON.sm} />
              </button>
            </Tooltip>
          </div>
          <div aria-hidden className="conversation-thinking-scale-labels">
            <span>{t.models.faster}</span>
            <span>{t.models.smarter}</span>
          </div>
          <div
            className={dragging ? "conversation-thinking-levels dragging" : "conversation-thinking-levels"}
            onLostPointerCapture={cancelDragging}
            onPointerCancel={cancelDragging}
            onPointerDown={handleTrackPointerDown}
            onPointerMove={handleTrackPointerMove}
            onPointerUp={finishDragging}
          >
            <div className="conversation-thinking-cells" role="radiogroup" aria-label={t.models.thinkingEffort} ref={trackRef}>
              {levels.map((level, index) => {
                const selected = level === selectedLevel;
                const label = modelThinkingLevelLabel(current, level);
                return (
                  <Tooltip key={level} content={label}>
                    <button
                      aria-checked={selected}
                      aria-label={label}
                      className={selected ? "conversation-thinking-level selected" : "conversation-thinking-level"}
                      disabled={saving}
                      onClick={(event) => {
                        // Pointer activation is committed by finishDragging;
                        // detail=0 preserves keyboard and assistive activation.
                        if (event.detail === 0) applyLevel(level);
                      }}
                      role="radio"
                      style={{ left: `${notchPosition(index)}%` }}
                      type="button"
                    >
                      <span aria-hidden className="conversation-thinking-dot" />
                    </button>
                  </Tooltip>
                );
              })}
              <span
                aria-hidden
                className={dragging && dragRatio !== null
                  ? "conversation-thinking-knob dragging"
                  : "conversation-thinking-knob"}
                style={{
                  left: `${dragging && dragRatio !== null ? dragRatio * 100 : notchPosition(selectedIndex)}%`,
                }}
              />
            </div>
          </div>
        </div>
      </Popover>
    </div>
  );
}

const CONTEXT_RING_RADIUS = 8;
const CONTEXT_RING_CIRCUMFERENCE = 2 * Math.PI * CONTEXT_RING_RADIUS;

function ConversationContextMeter({
  detail,
  activity,
  currentModel,
}: {
  detail: SessionDetailPayload | null;
  activity: DesktopConversationActivityPayload | null;
  currentModel: ModelPayload | null;
}) {
  const t = useUiText();
  const [open, setOpen] = useState(false);
  const panelId = React.useId();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const { metrics, usage, restored } = selectContextDisplay(activity, detail);
  const total = metrics?.context_window_tokens
    || Math.max(0, Math.trunc(currentModel?.capabilities?.context_window_tokens ?? 0));

  useEffect(() => {
    if (total <= 0) setOpen(false);
  }, [total]);

  const used = metrics ? Math.min(total, metrics.context_tokens) : 0;
  const free = total - used;
  const ratio = total > 0 ? used / total : 0;
  const percent = metrics ? `${(ratio * 100).toFixed(ratio > 0 && ratio < 0.1 ? 1 : 0)}%` : t.conversation.contextMeter.noData;
  const label = t.conversation.contextMeter.trigger(percent);
  const rows: { key: string; label: string; value: number | null }[] = [
    { key: "fresh", label: t.conversation.contextMeter.freshInput, value: usage?.input_tokens ?? null },
    { key: "cache-read", label: t.conversation.contextMeter.cacheRead, value: usage?.cache_read_input_tokens ?? null },
    { key: "cache-write", label: t.conversation.contextMeter.cacheWrite, value: usage?.cache_creation_input_tokens ?? null },
    { key: "output", label: t.conversation.contextMeter.output, value: usage?.output_tokens ?? null },
  ];

  return (
    <div className="conversation-context-meter">
      <Tooltip content={metrics?.context_source ? `${t.conversation.contextMeter[metrics.context_source]} · ${percent}` : label}>
        <button
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-controls={panelId}
          aria-label={label}
          className="composer-toolbar-control conversation-context-trigger"
          data-level={ratio >= 0.9 ? "critical" : ratio >= 0.7 ? "warn" : "normal"}
          popoverTarget={panelId}
          onClick={event => { event.preventDefault(); setOpen(!open); }}
          ref={setTrigger}
          type="button"
        >
          <svg aria-hidden className="conversation-context-ring" viewBox="0 0 22 22">
            <circle className="conversation-context-ring-track" cx="11" cy="11" r={CONTEXT_RING_RADIUS} />
            <circle
              className="conversation-context-ring-value"
              cx="11"
              cy="11"
              r={CONTEXT_RING_RADIUS}
              strokeDasharray={CONTEXT_RING_CIRCUMFERENCE}
              strokeDashoffset={CONTEXT_RING_CIRCUMFERENCE * (1 - ratio)}
            />
          </svg>
        </button>
      </Tooltip>
      <Popover id={panelId} open={open} onOpenChange={setOpen} anchor={trigger} placement="top-end"
        aria-label={t.conversation.contextMeter.title} className="conversation-context-panel" role="dialog">
        <div className="conversation-context-content">
          <div className="conversation-context-panel-head">
            <span>{t.conversation.contextMeter.title}</span>
            <strong>
              {t.conversation.contextMeter.ratio(metrics ? formatCompactNumber(used) : "—", total > 0 ? formatCompactNumber(total) : "—")}
              <em>{percent}</em>
            </strong>
          </div>
          <div aria-hidden className="conversation-context-bar">
            <span style={{ width: `${Math.min(100, ratio * 100)}%` }} />
          </div>
          <dl className="conversation-context-rows">
            <div>
              <dt><i aria-hidden className="conversation-context-swatch used" />{t.conversation.contextMeter.used}</dt>
              <dd>{metrics ? formatNumber(used) : "—"}</dd>
            </div>
            <div>
              <dt><i aria-hidden className="conversation-context-swatch free" />{t.conversation.contextMeter.free}</dt>
              <dd>{metrics ? formatNumber(free) : "—"}</dd>
            </div>
          </dl>
          <div className="conversation-context-section">{restored ? t.conversation.contextMeter.latestTurnUsage : t.conversation.contextMeter.turnUsage}</div>
          <dl className="conversation-context-rows">
            {rows.map((row) => (
              <div key={row.key}>
                <dt>{row.label}</dt>
                <dd>{row.value === null ? "—" : formatNumber(row.value)}</dd>
              </div>
            ))}
          </dl>
          <small>{t.conversation.contextMeter.turnUsageHint}</small>
          <small>
            {metrics?.context_source ? t.conversation.contextMeter[metrics.context_source] : metrics ? t.conversation.contextMeter.snapshotHint : t.conversation.contextMeter.noData}
          </small>
        </div>
      </Popover>
    </div>
  );
}

export function ConversationComposer({
  quoteRef,
  permissionMode = "workspace-write", permissionSessionId,
  question, onQuestionAnswered, approvals = [], onApprovalChanged,
  contextDetail,
  activity,
  conversationKey,
  currentModel,
  modelSetup,
  modelLoading,
  models,
  modelSaving,
  thinkingSaving,
  runtimeReady,
  runtimeUnavailableMessage,
  onModelChange,
  onThinkingLevelChange,
  onSend,
  onStop,
}: {
  approvals?: PendingApproval[];
  onApprovalChanged?: () => void;
  question?: PendingUserQuestion;
  onQuestionAnswered?: () => void;
  permissionMode?: PermissionMode;
  permissionSessionId?: string;
  quoteRef?: React.RefObject<ComposerQuoteAction>;
  contextDetail: SessionDetailPayload | null;
  activity: DesktopConversationActivityPayload | null;
  conversationKey: string;
  currentModel: ModelPayload | null;
  modelSetup?: ModelSetup;
  modelLoading: boolean;
  models: ModelPayload[];
  modelSaving: boolean;
  thinkingSaving: boolean;
  runtimeReady: boolean;
  runtimeUnavailableMessage: string;
  onModelChange: (provider: string, model: string, credentialSource: "local" | "cloud") => void;
  onThinkingLevelChange: (level: string) => void;
  onSend: (text: string, attachments: DesktopInputAttachmentPayload[]) => Promise<void>;
  onStop: () => Promise<void>;
}) {
  const t = useUiText();
  const [text, setText, clearSentDraft] = useComposerDraft(conversationKey);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState("");
  const [, refreshAttachments] = useState(0);
  const callbacksRef = useRef({ t });
  callbacksRef.current = { t };
  const attachmentDraft = conversationAttachments(conversationKey, {
    changed: () => refreshAttachments((revision) => revision + 1),
    error: setError,
    discard: async (ids) => { await window.lxe?.desktop.discardConversationFiles(ids); },
    tooMany: () => callbacksRef.current.t.conversation.tooManyScreenshots,
  });
  const attachments = attachmentDraft.items;
  const quotes = useComposerQuotes(conversationKey);
  const composedText = composeQuotedMessage(quotes, text);
  const message = composedText.trim();
  const hasDraft = Boolean(message || attachments.length);
  useAutomationEditing(permissionSessionId, runtimeReady && hasDraft);
  const [dragActive, setDragActive] = useState(false);
  const textareaRef = useRef<HTMLDivElement>(null);
  const previousConversationKey = useRef(conversationKey);
  const currentConversationKey = useRef(conversationKey);
  currentConversationKey.current = conversationKey;
  const hasWork = Boolean(activity?.active || activity?.queued.length);
  const modelReady = runtimeReady && !modelLoading && !modelSetup && currentModel?.selectable;
  const sendBlocked = !modelReady || Boolean(question) || modelSaving || thinkingSaving || sending || attachmentDraft.pending > 0 || !hasDraft;
  const showStop = hasWork && (!modelReady || Boolean(question) || (!hasDraft && !attachmentDraft.pending));
  const placeholder = !runtimeReady ? runtimeUnavailableMessage
    : modelSetup ? t.conversation.modelUnavailable
    : activity?.active?.state === "running" ? t.conversation.steerPlaceholder : t.conversation.placeholder;
  const stopPending = stopping || activity?.active?.state === "stopping";
  const actionLabel = showStop
    ? stopPending ? t.conversation.stopping : t.conversation.stop
    : sending ? t.conversation.sending : t.conversation.send;
  const selectFiles = () => {
    setError("");
    return attachmentDraft.stage(async () => {
      if (!window.lxe) throw new Error(t.conversation.unavailable);
      return window.lxe.desktop.selectConversationFiles();
    });
  };
  const stageDroppedFiles = useCallback((files: File[]) => {
    if (!runtimeReady || question || sending || !textareaRef.current) return;
    setError("");
    return attachmentDraft.stage(async () => {
      if (!window.lxe) throw new Error(t.conversation.unavailable);
      return window.lxe.desktop.stageDroppedConversationFiles(files);
    });
  }, [attachmentDraft, runtimeReady, question, sending, t]);
  const removeAttachment = (attachmentId: string) => attachmentDraft.remove(attachmentId);
  useEffect(() => {
    if (previousConversationKey.current === conversationKey) return;
    previousConversationKey.current = conversationKey;
    setError("");
  }, [attachmentDraft, conversationKey]);
  useEffect(() => () => { attachmentDraft.callbacks.changed = () => {}; }, [attachmentDraft]);
  useEffect(() => {
    const dragOver = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      if (!runtimeReady || question || !textareaRef.current) {
        event.dataTransfer.dropEffect = "none";
        return;
      }
      event.dataTransfer.dropEffect = "copy";
      setDragActive(true);
    };
    const dragLeave = (event: DragEvent) => {
      if (event.relatedTarget === null) setDragActive(false);
    };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      setDragActive(false);
      if (!runtimeReady || question || !textareaRef.current) return;
      void stageDroppedFiles(Array.from(event.dataTransfer.files));
    };
    window.addEventListener("dragover", dragOver);
    window.addEventListener("dragleave", dragLeave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", dragOver);
      window.removeEventListener("dragleave", dragLeave);
      window.removeEventListener("drop", drop);
    };
  }, [runtimeReady, question, stageDroppedFiles]);
  const submit = async () => {
    if (sendBlocked) return;
    setSending(true);
    setError("");
    const target = conversationKey;
    try {
      const submitted = attachments.map(({ attachment_id, name, size_bytes, media_type }) => ({ attachment_id, name, size_bytes, media_type }));
      await onSend(message, submitted);
      attachmentDraft.sent(submitted.map((item) => item.attachment_id));
      clearSentDraft(target, text);
      removeQuotes(target, quotes.map(q => q.id));
      if (currentConversationKey.current !== target) return;
      if (textareaRef.current) textareaRef.current.style.height = "auto";
    } catch (cause) {
      if (currentConversationKey.current === target) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSending(false);
      if (currentConversationKey.current === target) textareaRef.current?.focus();
    }
  };
  const stop = async () => {
    if (!hasWork || stopPending) return;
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
    <div className={`conversation-composer ${dragActive ? "drag-active" : ""}`}>
      <ApprovalGate key={conversationKey} requests={approvals} ready={runtimeReady} onChanged={onApprovalChanged}>
      {dragActive ? <div className="conversation-drop-hint conversation-chrome-theme">{t.conversation.dropFiles}</div> : null}
      <div className="conversation-compose-box conversation-chrome-theme">
        <UserQuestionGate request={runtimeReady ? question : undefined} conversationKey={runtimeReady ? conversationKey : "offline"} onAnswered={onQuestionAnswered}>
        {attachments.length ? (
          <InputAttachmentList draft attachments={attachments} onRemove={sending ? undefined : removeAttachment} />
        ) : null}
        {attachmentDraft.pending > 0 ? <span className="conversation-input-hint" role="status">{t.conversation.preparingAttachments}</span> : null}
        <ComposerQuotes session={conversationKey} quotes={quotes} quoteRef={quoteRef} editorRef={textareaRef} disabled={!runtimeReady} />
        <ReferenceComposer ref={textareaRef} session={conversationKey} value={text} onChange={setText}
          disabled={!runtimeReady} placeholder={placeholder}
          onPasteText={pasted => {
            setError("");
            void attachmentDraft.stageText(pasted, t.conversation.pastedTextName, async (value, name) => {
              if (!window.lxe) throw new Error(t.conversation.unavailable);
              return window.lxe.desktop.stagePastedConversationText(value, name);
            });
          }}
          onSubmit={() => void submit()} onFiles={files => {
            if (!runtimeReady || sending) return;
            setError("");
            void attachmentDraft.stage(async () => {
              if (!window.lxe) throw new Error(t.conversation.unavailable);
              return window.lxe.desktop.stagePastedConversationFiles(files);
            });
          }} />
        </UserQuestionGate>
        <div className="conversation-compose-actions">
          <div className="conversation-compose-leading">
            <Tooltip content={t.conversation.addFiles}>
              <button
                aria-label={t.conversation.addFiles}
                className="composer-toolbar-control conversation-attach-button"
                disabled={!runtimeReady || sending}
                onClick={() => void selectFiles()}
                type="button"
              >
                <Paperclip size={ICON.md} strokeWidth={1.75} />
              </button>
            </Tooltip>
            <PermissionPicker key={conversationKey} sessionId={permissionSessionId ?? conversationKey} initialMode={permissionMode} ready={runtimeReady} />
          </div>
          <div className="conversation-compose-trailing">
            <ConversationContextMeter activity={activity} currentModel={modelReady ? currentModel : null} detail={contextDetail} />
            <ConversationModelPicker
              current={currentModel}
              setup={modelSetup}
              disabled={!runtimeReady || sending || modelSaving || thinkingSaving}
              loading={modelLoading}
              models={models}
              onChange={onModelChange}
              saving={modelSaving}
            />
            {modelReady && <ConversationThinkingPicker
              current={currentModel}
              disabled={!runtimeReady || sending || modelSaving || thinkingSaving}
              onChange={onThinkingLevelChange}
              saving={thinkingSaving}
            />}
            <Tooltip content={actionLabel}>
              <button
                aria-label={actionLabel}
                className="conversation-send-button"
                data-mode={showStop ? "stop" : "send"}
                disabled={showStop ? stopPending : sendBlocked}
                onClick={() => void (showStop ? stop() : submit())}
                type="button"
              >
                {(showStop ? stopPending : sending)
                  ? <Spinner size="md" />
                  : showStop
                    ? <Square aria-hidden fill="currentColor" size={ICON.sm} strokeWidth={0} />
                    : <ArrowUp aria-hidden size={ICON.md} strokeWidth={2} />}
              </button>
            </Tooltip>
          </div>
        </div>
      </div>
      {error ? <InlineError className="conversation-compose-error">{error}</InlineError> : null}
      </ApprovalGate>
    </div>
  );
}

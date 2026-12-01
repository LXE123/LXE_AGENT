import { ICON } from "../../shared/icon-size";
import { ForkMenu } from "./ForkMenu";
import { useConversationLinkMenu } from "./use-conversation-link-menu";
import { AppCaption } from "../../shared/app-frame";
import { useAutomationEditing } from "./use-automation-editing";
import { projectSessionTitle } from "../../api/session-titles";
import "./conversation-theme.css";
import "./session-tree.css";
import { sessionBranchPath, sessionTree, type SessionBranch } from "./session-tree";
import { Pencil } from "lucide-react";
import { ApprovalGate, PermissionPicker } from "./permissions";
import { ReferenceComposer } from "./ReferenceComposer";
import { UserReferenceText } from "./UserReferenceText";
import { UserMessagePreview } from "./UserMessagePreview";
import { FileAvailabilityBadge } from "../file-preview/FileFailure";
import { PreviewHeaderActions, usePreviewSidebar } from "../file-preview/Sidebar";
import { OpenFileButton } from "../file-preview/OpenFileButton";
import { UserQuestionGate } from "./user-questions";
import { questionAnswerSummary, UserQuestionSummary } from "./user-question-summary";
import type { PendingUserQuestion, PendingApproval, PermissionMode } from "@lxe/desktop-protocol";
import { PastedTextPreview } from "./pasted-text-preview";
import { conversationAttachments, type ComposerAttachment } from "./attachment-draft";
import { ComposerQuotes } from "./ComposerQuotes";
import { SelectionQuote } from "./SelectionQuote";
import { composeQuotedMessage } from "./message-quotes";
import { removeQuotes, useComposerQuotes, type ComposerQuoteAction } from "./composer-quotes";
import { useComposerDraft } from "./composer-draft";
import { SentAttachmentList } from "./sent-attachments";
import { FILE_TYPE_ICONS, FileAttachmentIcon, FileAttachmentInfo } from "./file-attachment-display";
import { selectContextDisplay } from "./context-display";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { StreamingMarkdown as MessageMarkdown } from "../../shared/ui/streaming-markdown";
import { OpenMarkdownFileContext } from "../../shared/ui/markdown";
import type { WorkspaceFileLink } from "../../shared/markdown";
import {
  ArrowUp,
  Brain,
  Cloud,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  Clock,
  Copy,
  FileText,
  FolderOpen,
  GitFork,
  Info,
  LoaderCircle,
  MoreVertical,
  PackageCheck,
  Paperclip,
  Plus,
  Search,
  Settings2,
  Square,
  Pin,
  PinOff,
  Trash2,
  UserRound,
  Wrench,
  X
} from "lucide-react";

import { EmptyState } from "../../shared/components";
import { copyTextToClipboard, displayText, isRecord, sanitizeForDisplay, shortText, splitContentBlocks } from "../../shared/content";
import {
  hasLiveToolOperationDetails,
  readerFacingMessageText,
  roleLabel,
  toolOperationArguments,
  toolOperationPresentation,
  toolOperations,
} from "./conversation";
import type { ToolOperation } from "./conversation";
import { formatCompactNumber, formatMessageTime, formatNumber } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import type {
  DesktopConversationActivityPayload,
  DesktopConversationStreamPayload,
  DesktopConversationTurnPayload,
  DesktopInputAttachmentPayload,
  ModelPayload,
  SessionArtifactPayload,
  SessionDetailPayload,
  SessionMessage,
  SessionPayload
} from "../../api/payloads";
import { CodeBlock, languageForPath } from "../../shared/ui/code-block";
import { useDialogFocus } from "../../shared/ui/use-dialog-focus";
import { ProviderBrandMark } from "../../shared/ui/provider-brand-mark";
import {
  conversationModelChoices,
  currentModelDisplayName,
  modelDisabledReasonLabel,
  modelThinkingLevelLabel,
} from "../models/model";
import { groupSidebarSessions } from "./model";
import type { ConversationDisplaySnapshot } from "./display-controller";
import { ConversationWindow } from "./virtual-window";
import { thinkingParagraphs, formatConversationDuration } from "./typography";
import { useProcessRows } from "./process";
import { DraftImageAttachment } from "./draft-image-attachment";
import { ImageViewGroup } from "./image-views";
import { groupImageViewRows } from "./image-view-groups";
import { conversationRows, type ConversationRow, type PendingMessage } from "./presentation";
import { ConversationWelcome } from "./welcome";

/** How close to the bottom still counts as "following the reply". */

export type PendingConversationMessage = PendingMessage;

function RoleBadge({ role }: { role: string }) {
  const t = useUiText();
  const normalized = roleLabel(role);
  const label = t.role[normalized as keyof typeof t.role] || normalized;
  const icon =
    normalized === "user" ? (
      <UserRound aria-hidden="true" size={ICON.sm} />
    ) : normalized === "assistant" ? (
      <Brain aria-hidden="true" size={ICON.sm} />
    ) : normalized === "tool" ? (
      <Wrench aria-hidden="true" size={ICON.sm} />
    ) : normalized === "system" ? (
      <Settings2 aria-hidden="true" size={ICON.sm} />
    ) : (
      <Info aria-hidden="true" size={ICON.sm} />
    );

  return (
    <span className={`role-badge role-${normalized}`}>
      {icon}
      <span>{label}</span>
    </span>
  );
}

function MessageMeta({
  createdAt,
  role,
  text,
  children,
}: {
  createdAt: number;
  role: "assistant" | "user";
  text: string;
  children?: React.ReactNode;
}) {
  const t = useUiText();
  const [copied, setCopied] = useState(false);
  const timestamp = formatMessageTime(createdAt);
  const copyLabel = copied ? t.common.copied : t.message.copyMessage;
  const handleCopy = async () => {
    try {
      await copyTextToClipboard(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  const copyButton = text ? (
    <button
      aria-label={copyLabel}
      className="message-meta-action message-meta-copy"
      onClick={handleCopy}
      title={copyLabel}
      type="button"
    >
      {copied ? <Check aria-hidden="true" size={ICON.sm} /> : <Copy aria-hidden="true" size={ICON.sm} />}
    </button>
  ) : null;
  const time = timestamp ? (
    <time dateTime={new Date(createdAt * 1000).toISOString()}>{timestamp}</time>
  ) : null;
  if (!copyButton && !time && !children) return null;
  return (
    <div className={`message-meta role-${role}`}>
      {role === "user" ? time : copyButton}
      {children}
      {role === "user" ? copyButton : time}
    </div>
  );
}

function StatTile({
  icon,
  label,
  value,
  tone = "neutral"
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  tone?: "neutral" | "green" | "blue" | "amber";
}) {
  return (
    <div className={`stat-tile stat-${tone}`}>
      <div className="stat-icon">{icon}</div>
      <div>
        <div className="stat-label">{label}</div>
        <div className="stat-value">{value}</div>
      </div>
    </div>
  );
}

function MessageBlock({ block, isStreaming = false }: { block: unknown; isStreaming?: boolean }) {
  const t = useUiText();
  if (!isRecord(block)) {
    return (
      <pre className="message-json">{shortText(sanitizeForDisplay(block))}</pre>
    );
  }
  const type = String(block.type || "unknown");
  if (type === "text") {
    return <MessageMarkdown text={String(block.text || "")} isStreaming={isStreaming} />;
  }
  if (type === "thinking") {
    return <ThinkingBlock block={block} />;
  }
  if (type === "redacted_thinking") {
    return <RedactedThinkingBlock />;
  }
  if (type === "tool_use" || type === "tool_call") {
    const input = block.input ?? block.arguments ?? {};
    const blockName = String(block.name || "");
    return (
      <div className="message-block tool-block">
        <div className="block-title">
          <Wrench size={ICON.sm} />
          <span>{blockName === "__tool_calls__" ? t.message.toolCalls : blockName || t.common.fallbackTool}</span>
          {block.id ? <code>{String(block.id)}</code> : null}
        </div>
        <pre className="message-json">{shortText(sanitizeForDisplay(input))}</pre>
      </div>
    );
  }
  if (type === "tool_result") {
    return <ToolResultBlock block={block} />;
  }
  if (type === "image" || type === "file") {
    return (
      <div className="message-block media-block">
        <div className="block-title">
          <FileText size={ICON.sm} />
          <span>{type} {t.common.block}</span>
        </div>
        <pre className="message-json">{shortText(sanitizeForDisplay(block))}</pre>
      </div>
    );
  }
  return (
    <div className="message-block">
      <div className="block-title">
        <Info size={ICON.sm} />
        <span>{type}</span>
      </div>
      <pre className="message-json">{shortText(sanitizeForDisplay(block))}</pre>
    </div>
  );
}

function ThinkingBlock({ block }: { block: Record<string, unknown> }) {
  const t = useUiText();
  const [expanded, setExpanded] = useState(false);
  const thinking = String(block.thinking || "").trim();
  const canExpand = Boolean(thinking);

  return (
    <div className="message-block thinking-block">
      <button
        aria-expanded={expanded}
        className="block-title block-title-split thinking-block-toggle"
        disabled={!canExpand}
        onClick={() => setExpanded((value) => !value)}
        type="button"
      >
        <div className="block-title-main">
          <Brain size={ICON.sm} />
          <span>{t.message.thinking}</span>
        </div>
      </button>
      {expanded && canExpand ? (
        <div className="thinking-block-body">
          <div className="message-text">{thinking}</div>
        </div>
      ) : null}
    </div>
  );
}

function RedactedThinkingBlock() {
  const t = useUiText();
  return (
    <div className="message-block thinking-block redacted">
      <div className="block-title">
        <Brain size={ICON.sm} />
        <span>{t.message.thinking}</span>
      </div>
      <div className="thinking-block-body">
        <div className="muted">{t.message.redactedThinking}</div>
      </div>
    </div>
  );
}

function ToolResultBlock({ block, language = "" }: { block: Record<string, unknown>; language?: string }) {
  const t = useUiText();
  const [copied, setCopied] = useState(false);
  // Pull the text out of the content blocks first. Stringifying the array turns
  // every real newline in the output into a literal \n and the result arrives
  // as one unreadable wall.
  const { text, residual } = splitContentBlocks(block.content ?? "");
  const resultText = text || (residual.length ? "" : displayText(block.content ?? ""));
  const residualText = residual.length
    ? displayText(sanitizeForDisplay(residual, { truncateStrings: false }))
    : "";
  const copyLabel = copied ? t.common.copied : t.message.copyResult;
  const truncation = isRecord(block.dashboard_truncation) ? block.dashboard_truncation : null;
  const originalBytes = Math.max(0, Number(truncation?.original_bytes) || 0);
  const previewBytes = Math.max(0, Number(truncation?.preview_bytes) || 0);

  const handleCopy = async () => {
    try {
      await copyTextToClipboard([resultText, residualText].filter(Boolean).join("\n"));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className={block.is_error ? "message-block result-block error" : "message-block result-block"}>
      <div className="block-title block-title-split">
        <div className="block-title-main">
          <PackageCheck size={ICON.sm} />
          <span>{block.is_error ? t.message.toolResultError : t.message.toolResult}</span>
        </div>
        <div className="tool-result-actions">
          {/* Correlating an id with the logs is a debugging need, not the
              headline the reader came for. */}
          {block.tool_call_id ? (
            <code className="tool-call-id" title={`${t.message.toolCallIdLabel}: ${String(block.tool_call_id)}`}>
              {String(block.tool_call_id)}
            </code>
          ) : null}
          <button className="tool-result-button" type="button" onClick={handleCopy}>
            {copied ? <CheckCircle2 size={ICON.sm} /> : <Copy size={ICON.sm} />}
            <span>{copyLabel}</span>
          </button>
        </div>
      </div>
      {truncation?.truncated === true ? (
        <div className="tool-result-truncation">
          {t.message.toolResultTruncated(formatNumber(previewBytes), formatNumber(originalBytes))}
        </div>
      ) : null}
      {resultText ? <CodeBlock className="tool-result-full" code={resultText} language={language} /> : null}
      {residualText ? <pre className="message-json tool-result-residual">{residualText}</pre> : null}
    </div>
  );
}

const COMPACT_TOOL_ARGUMENT_MAX_CHARS = 80;

/**
 * `timeout: 120` deserves a chip, not three lines of JSON. Long strings and
 * structured values stay in the detail flow so a pill never stretches around
 * a paragraph-sized payload.
 */
function ToolCallRest({ rest }: { rest: Record<string, unknown> }) {
  const t = useUiText();
  const entries = Object.entries(rest);
  const scalars = entries.filter(([, value]) =>
    value === null || ["string", "number", "boolean"].includes(typeof value));
  const compactScalars = scalars.filter(([, value]) =>
    typeof value !== "string" || value.length <= COMPACT_TOOL_ARGUMENT_MAX_CHARS);
  const longScalars = scalars.filter(([, value]) =>
    typeof value === "string" && value.length > COMPACT_TOOL_ARGUMENT_MAX_CHARS);
  const structured = Object.fromEntries(entries.filter(([key]) =>
    !scalars.some(([scalarKey]) => scalarKey === key)));
  const hasStructured = Object.keys(structured).length > 0;
  return (
    <div className="tool-call-rest">
      {compactScalars.length ? (
        <div className="tool-call-chips">
          {compactScalars.map(([key, value]) => (
            <span className="tool-call-chip" key={key}>
              <span className="tool-call-chip-key">{key}</span>
              <span className="tool-call-chip-value">{String(value)}</span>
            </span>
          ))}
        </div>
      ) : null}
      {longScalars.length ? (
        <div className="tool-call-long-values">
          {longScalars.map(([key, value]) => (
            <div className="tool-call-long-value" key={key}>
              <span className="tool-call-rest-label">{key}</span>
              <pre className="message-json">{String(value)}</pre>
            </div>
          ))}
        </div>
      ) : null}
      {hasStructured ? (
        <>
          <span className="tool-call-rest-label">{t.message.toolOtherArguments}</span>
          <pre className="message-json">{shortText(sanitizeForDisplay(structured))}</pre>
        </>
      ) : null}
    </div>
  );
}

/**
 * The call side of one operation: the value that describes it rendered as what
 * it is — a shell command as shell, a path as a path — with the remaining
 * arguments kept below rather than dropped.
 */
function ToolCallArguments({ operation, preview }: { operation: ToolOperation; preview?: LiveToolStep["input_block"] }) {
  const t = useUiText();
  const { primary, rest } = toolOperationArguments(operation);
  const restKeys = Object.keys(rest);
  const call = isRecord(operation.call) ? operation.call : undefined;
  const input = call?.input ?? call?.arguments;
  if (!preview && !primary && !restKeys.length && !isRecord(input)) return null;
  const script = operation.name === "codemode";
  // A cut-off JSON preview stays readable as text even when it cannot be parsed.
  const block = preview ?? (operation.action === "tool" && !script && isRecord(input)
    ? { language: "json", content: shortText(sanitizeForDisplay(input, { truncateStrings: false }), 16_000) }
    : undefined);
  const primaryLanguage = operation.action === "run"
    ? "bash"
    : script ? "javascript" : languageForPath(primary);
  const isPath = ["read", "edit", "write", "list", "send"].includes(operation.action);
  return (
    <div className="tool-call-args">
      <div className="block-title"><Wrench size={ICON.sm} /><span>{t.message.toolInput}</span></div>
      {block ? <CodeBlock code={block.content} language={block.language === "json" ? "json" : script ? "javascript" : ""} />
        : primary
        ? (isPath
          ? <div className="tool-call-path" title={primary}>{primary}</div>
          : <CodeBlock code={primary} language={primaryLanguage} />)
        : null}
      {!block && restKeys.length ? <ToolCallRest rest={rest} /> : null}
      {!block && !primary && !restKeys.length ? <code>{"{}"}</code> : null}
    </div>
  );
}

function MessageContent({ content, message, isStreaming = false }: { content: unknown; message: SessionMessage; isStreaming?: boolean }) {
  const t = useUiText();
  const toolCalls = message.tool_calls;
  return (
    <div className="message-content">
      {typeof content === "string" ? message.role === "user" ? <UserReferenceText text={content} skills={Array.isArray(message.invoked_skills) ? message.invoked_skills : []} /> : <MessageMarkdown text={content} isStreaming={isStreaming} /> : null}
      {Array.isArray(content) ? (
        <div className="message-block-list">
          {content.map((block, index) => (
            message.role === "user" && isRecord(block) && block.type === "text" ? <UserReferenceText key={index} text={String(block.text ?? "")} skills={Array.isArray(message.invoked_skills) ? message.invoked_skills : []} /> : <MessageBlock block={block} key={index} isStreaming={isStreaming} />
          ))}
        </div>
      ) : null}
      {content !== undefined && typeof content !== "string" && !Array.isArray(content) ? (
        <pre className="message-json">{shortText(sanitizeForDisplay(content))}</pre>
      ) : null}
      {toolCalls ? (
        <div className="message-block tool-block">
          <div className="block-title">
            <Wrench size={ICON.sm} />
            <span>{t.message.toolCalls}</span>
          </div>
          <pre className="message-json">{shortText(sanitizeForDisplay(toolCalls))}</pre>
        </div>
      ) : null}
    </div>
  );
}

function resultLanguage(operation: ToolOperation): string {
  return operation.action === "read" ? languageForPath(operation.target) : "";
}

function defaultToolOperationBody(operation: ToolOperation): React.ReactNode {
  const result = operation.result;
  return (
    <>
      <ToolCallArguments operation={operation} />
      {result === undefined
        ? null
        : isRecord(result) && (result.type === "tool_result" || result.content !== undefined)
          ? <ToolResultBlock block={result} language={resultLanguage(operation)} />
          : <MessageBlock block={result} />}
    </>
  );
}

type LiveToolStep = DesktopConversationStreamPayload["tool_steps"][number];

function liveToolOperations(steps: LiveToolStep[], call?: unknown): ToolOperation[] {
  return steps.map((step, index) => {
    const name = String(step.name || "tool");
    const argument = String(step.detail || "");
    return {
      key: `live-${step.id || `${name}-${index}`}`,
      name,
      argument,
      ...toolOperationPresentation(name, argument),
      status: step.status,
      expandable: hasLiveToolOperationDetails(step),
      call,
      result: step,
    };
  });
}

function LiveToolOperationBody({ operation }: { operation: ToolOperation }) {
  const step = operation.result as LiveToolStep;
  const language = resultLanguage(operation);
  return (
    <>
      <ToolCallArguments operation={operation} preview={step.input_block} />
      {step.result_block ? (
        <ToolResultBlock block={{ type: "tool_result", content: step.result_block.content }} language={language} />
      ) : null}
      {step.error_block ? (
        <ToolResultBlock block={{ type: "tool_result", content: step.error_block.content, is_error: true }} />
      ) : null}
    </>
  );
}

function TurnFileList({
  sessionId,
  files,
  onOpenFile,
  onRevealFile,
}: {
  sessionId?: string;
  files: SessionArtifactPayload[];
  onOpenFile: (artifactId: string) => Promise<void>;
  onRevealFile: (artifactId: string) => Promise<void>;
}) {
  const t = useUiText();
  const [errors, setErrors] = useState<Map<string, string>>(() => new Map());
  const [opening, setOpening] = useState<Set<string>>(() => new Set());
  // Both actions land in the same busy and error slots: only one of them runs
  // at a time per file, and either failure belongs on the same row.
  const run = async (artifactId: string, action: (id: string) => Promise<void>) => {
    setErrors((current) => {
      const next = new Map(current);
      next.delete(artifactId);
      return next;
    });
    setOpening((current) => new Set(current).add(artifactId));
    try {
      await action(artifactId);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setErrors((current) => new Map(current).set(artifactId, message));
    } finally {
      setOpening((current) => {
        const next = new Set(current);
        next.delete(artifactId);
        return next;
      });
    }
  };
  const panel = usePreviewSidebar();
  const open = (artifactId: string) => run(artifactId, id => panel && sessionId ? panel.open({ session_id: sessionId, kind: "artifact", id }, files.find(file => file.artifact_id === id)?.name) : onOpenFile(id));
  const reveal = (artifactId: string) => run(artifactId, onRevealFile);
  // The type marker stays on every row even when the whole set shares a type:
  // it doubles as the anchor the eye lands on, and without it the list reads as
  // a wall of text. It earns that by being quiet - the extension itself still
  // leaves the name, which is where the width was going.
  return (
    <section className="turn-file-section conversation-chrome-theme" aria-label={t.conversation.files(formatNumber(files.length))}>
      <div className="turn-file-grid">
        {files.map((file) => {
          const extension = fileExtensionLabel(file.name);
          const isOpening = opening.has(file.artifact_id);
          const error = errors.get(file.artifact_id) ?? "";
          return (
            <div className="turn-file-item" key={file.artifact_id}>
              <button
                aria-busy={isOpening}
                aria-label={t.conversation.openFile(file.name)}
                className="turn-file-card"
                disabled={isOpening}
                onClick={() => void open(file.artifact_id)}
                title={t.conversation.openFile(file.name)}
                type="button"
              >
                <span aria-hidden="true" className="turn-file-extension">
                  {FILE_TYPE_ICONS[extension]
                    ? <img alt="" draggable={false} src={FILE_TYPE_ICONS[extension]} />
                    : extension}
                </span>
                <span className="file-card-title"><span className="turn-file-name" title={file.name}>{file.name}</span>{panel && sessionId ? <FileAvailabilityBadge file={{ session_id: sessionId, kind: "artifact", id: file.artifact_id }} /> : null}</span>
                {isOpening
                  ? <LoaderCircle aria-hidden="true" className="conversation-spinner turn-file-action" size={ICON.sm} />
                  : null}
              </button>
              {/* Preview and native open are sibling buttons inside one card. */}
              {panel && sessionId ? <OpenFileButton file={{ session_id: sessionId, kind: "artifact", id: file.artifact_id }} /> : <button
                aria-label={t.conversation.revealFile(file.name)}
                className="turn-file-reveal"
                disabled={isOpening}
                onClick={() => void reveal(file.artifact_id)}
                title={t.conversation.revealFile(file.name)}
                type="button"
              >
                <FolderOpen aria-hidden="true" size={ICON.sm} />
              </button>}
              {error ? (
                <div className="turn-file-card-error" role="alert">{t.conversation.openFileFailed(error)}</div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

const FILE_EXTENSION_PATTERN = /\.([a-z0-9]{1,8})$/i;

function fileExtensionLabel(name: string): string {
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
            <button
              aria-haspopup={hasTextPreview ? "dialog" : undefined}
              className="turn-file-chip"
              disabled={!canOpen}
              onClick={() => hasTextPreview ? setPreviewId(attachment.attachment_id) : void open(attachment.attachment_id)}
              title={canOpen ? t.conversation.openFile(attachment.name) : attachment.name}
              type="button"
            >
              {draft ? <FileAttachmentIcon name={attachment.name} /> : <Paperclip size={ICON.sm} />}
              <FileAttachmentInfo name={attachment.name} />
            </button>
            {onRemove ? (
              <button
                aria-label={t.conversation.removeAttachment(attachment.name)}
                className="input-attachment-remove"
                onClick={() => onRemove(attachment.attachment_id)}
                type="button"
              >
                <X size={ICON.xs} />
              </button>
            ) : null}
          </span>
        );
      })}
      {preview?.pastedText !== undefined && (
        <PastedTextPreview name={preview.name} text={preview.pastedText} onClose={() => setPreviewId(null)} />
      )}
      {error ? <div className="turn-file-error" role="alert">{t.conversation.openFileFailed(error)}</div> : null}
    </div>
  );
}

export function ConversationModelPicker({
  current,
  disabled,
  loading,
  models,
  saving,
  onChange,
}: {
  current: ModelPayload | null;
  disabled: boolean;
  loading: boolean;
  models: ModelPayload[];
  saving: boolean;
  onChange: (provider: string, model: string, credentialSource: "local" | "cloud") => void;
}) {
  const t = useUiText();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const choices = useMemo(() => conversationModelChoices(models), [models]);
  const triggerLabel = loading
    ? t.common.loading
    : current?.credential_source === "cloud" ? "云端" : currentModelDisplayName(current) || t.models.modelOptionUnavailable;

  useEffect(() => {
    if (!open) return;
    const closeOnPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOnPointerDown);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnPointerDown);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const selectModel = (
    provider: string,
    model: string,
    credentialSource: "local" | "cloud",
  ) => {
    setOpen(false);
    if (current?.provider !== provider
      || current.model !== model
      || current.credential_source !== credentialSource) {
      onChange(provider, model, credentialSource);
    }
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  };

  return (
    <div className="conversation-model-picker" ref={rootRef}>
      <button
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`${t.models.currentModel}: ${triggerLabel}`}
        className="composer-toolbar-control conversation-model-trigger"
        disabled={disabled || loading || !current}
        onClick={() => setOpen((value) => !value)}
        ref={triggerRef}
        title={t.models.effectiveNextTurn}
        type="button"
      >
        <ProviderBrandMark provider={current?.provider} size={ICON.sm} />
        <span className="conversation-model-name">{triggerLabel}</span>
        {saving ? <LoaderCircle aria-hidden className="conversation-spinner" size={ICON.sm} /> : null}
      </button>
      {open ? (
        <div aria-label={t.models.model} className="conversation-model-menu conversation-model-selector-menu" role="menu">
          <div className="conversation-model-menu-heading">{t.models.model}</div>
          <div className="conversation-model-options">
            {choices.length ? choices.map((choice) => {
              const selected = current?.provider === choice.provider
                && current.model === choice.model
                && current.credential_source === choice.credentialSource;
              return (
                <button
                  aria-checked={selected}
                  className={selected ? "conversation-model-option selected" : "conversation-model-option"}
                  disabled={saving || !choice.selectable}
                  key={`${choice.provider}:${choice.model}:${choice.credentialSource}`}
                  onClick={() => selectModel(choice.provider, choice.model, choice.credentialSource)}
                  role="menuitemradio"
                  title={!choice.selectable && choice.disabledReason
                    ? modelDisabledReasonLabel(t, choice.disabledReason)
                    : undefined}
                  type="button"
                >
                  <ProviderBrandMark provider={choice.provider} size={ICON.md} />
                  <span className="conversation-model-option-copy">
                    <strong>{choice.title}</strong>
                    <span>{choice.subtitle}</span>
                  </span>
                  <span className="conversation-model-option-status">
                    {choice.credentialSource === "cloud" ? <Cloud aria-hidden size={ICON.sm} /> : null}
                    {selected ? <Check aria-hidden size={ICON.sm} /> : null}
                  </span>
                </button>
              );
            }) : (
              <div className="conversation-model-empty">{t.models.modelOptionUnavailable}</div>
            )}
          </div>
          <div className="conversation-model-menu-footer">
            <small>{t.models.effectiveNextTurn}</small>
          </div>
        </div>
      ) : null}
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
  const helpId = React.useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const levels = current?.thinking_levels ?? [];
  const selectedLevel = current?.thinking_state?.level || current?.thinking_default || levels[0] || "";
  const selectedLabel = current ? modelThinkingLevelLabel(current, selectedLevel) : "-";
  const editable = Boolean(current?.thinking_state?.editable && levels.length > 1);

  useEffect(() => {
    if (!open) return;
    const closeOnPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOnPointerDown);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnPointerDown);
      document.removeEventListener("keydown", closeOnEscape);
    };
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

  // Clicking or dragging on the track keeps the menu open so the knob can be
  // slid across notches; the menu still closes on outside pointerdown/Escape.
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
    <div className="conversation-thinking-picker" ref={rootRef}>
      <button
        aria-expanded={editable ? open : undefined}
        aria-haspopup={editable ? "menu" : undefined}
        aria-label={`${t.models.thinkingEffort}: ${selectedLabel}`}
        className="composer-toolbar-control conversation-thinking-trigger"
        disabled={disabled || saving || !editable}
        onClick={() => setOpen((value) => !value)}
        ref={triggerRef}
        title={editable ? t.models.thinkingEffectiveNextTurn : t.models.providerManaged}
        type="button"
      >
        <span>{selectedLabel}</span>
        {saving ? <LoaderCircle aria-hidden className="conversation-spinner" size={ICON.sm} /> : null}
      </button>
      {open ? (
        <div aria-label={t.models.thinkingEffort} className="conversation-thinking-menu" role="menu">
          <div className="conversation-thinking-heading">
            <span>
              {t.models.thinkingEffort} <strong>{selectedLabel}</strong>
            </span>
            <button
              aria-label={t.models.thinkingEffortHelp}
              aria-describedby={helpId}
              className="conversation-thinking-help"
              type="button"
            >
              <CircleHelp aria-hidden size={ICON.sm} />
              <span className="conversation-thinking-tooltip" id={helpId} role="tooltip">
                <span>{t.models.thinkingEffortHint}</span>
                <small>{t.models.thinkingEffectiveNextTurn}</small>
              </span>
            </button>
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
            <div className="conversation-thinking-cells" ref={trackRef}>
              {levels.map((level, index) => {
                const selected = level === selectedLevel;
                const label = modelThinkingLevelLabel(current, level);
                return (
                  <button
                    aria-checked={selected}
                    aria-label={label}
                    className={selected ? "conversation-thinking-level selected" : "conversation-thinking-level"}
                    disabled={saving}
                    key={level}
                    onClick={(event) => {
                      // Pointer activation is committed by finishDragging;
                      // detail=0 preserves keyboard and assistive activation.
                      if (event.detail === 0) applyLevel(level);
                    }}
                    role="menuitemradio"
                    style={{ left: `${notchPosition(index)}%` }}
                    title={label}
                    type="button"
                  >
                    <span aria-hidden className="conversation-thinking-dot" />
                  </button>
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
      ) : null}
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
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { metrics, usage, restored } = selectContextDisplay(activity, detail);
  const total = metrics?.context_window_tokens
    || Math.max(0, Math.trunc(currentModel?.capabilities?.context_window_tokens ?? 0));

  useEffect(() => {
    if (!open) return;
    const closeOnPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOnPointerDown);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnPointerDown);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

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
    <div className="conversation-context-meter" ref={rootRef}>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={label}
        className="composer-toolbar-control conversation-context-trigger"
        data-level={ratio >= 0.9 ? "critical" : ratio >= 0.7 ? "warn" : "normal"}
        onClick={() => setOpen((value) => !value)}
        ref={triggerRef}
        title={metrics?.context_source ? `${t.conversation.contextMeter[metrics.context_source]} · ${percent}` : label}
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
      {open ? (
        <div aria-label={t.conversation.contextMeter.title} className="conversation-context-panel" role="dialog">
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
      ) : null}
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
  const showStop = hasWork && (Boolean(question) || (!hasDraft && !attachmentDraft.pending));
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
    if (!runtimeReady || question || modelSaving || thinkingSaving || sending || attachmentDraft.pending > 0 || (!message && attachments.length === 0)) return;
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
          disabled={!runtimeReady} placeholder={runtimeReady ? (activity?.active?.state === "running" ? t.conversation.steerPlaceholder : t.conversation.placeholder) : runtimeUnavailableMessage}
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
            <button
              aria-label={t.conversation.addFiles}
              className="composer-toolbar-control conversation-attach-button"
              disabled={!runtimeReady || sending}
              onClick={() => void selectFiles()}
              title={t.conversation.addFiles}
              type="button"
            >
              <Paperclip size={ICON.md} strokeWidth={1.75} />
            </button>
            <PermissionPicker key={conversationKey} sessionId={permissionSessionId ?? conversationKey} initialMode={permissionMode} ready={runtimeReady} />
            {!runtimeReady ? <span className="conversation-input-hint">{runtimeUnavailableMessage}</span> : null}
          </div>
          <div className="conversation-compose-trailing">
            <ConversationContextMeter activity={activity} currentModel={currentModel} detail={contextDetail} />
            <ConversationModelPicker
              current={currentModel}
              disabled={!runtimeReady || sending || modelSaving || thinkingSaving}
              loading={modelLoading}
              models={models}
              onChange={onModelChange}
              saving={modelSaving}
            />
            <ConversationThinkingPicker
              current={currentModel}
              disabled={!runtimeReady || sending || modelSaving || thinkingSaving}
              onChange={onThinkingLevelChange}
              saving={thinkingSaving}
            />
            <button
              aria-label={actionLabel}
              className="conversation-send-button"
              data-mode={showStop ? "stop" : "send"}
              disabled={showStop
                ? stopPending
                : !runtimeReady || Boolean(question) || modelSaving || thinkingSaving || sending || attachmentDraft.pending > 0 || !hasDraft}
              onClick={() => void (showStop ? stop() : submit())}
              title={actionLabel}
              type="button"
            >
              {(showStop ? stopPending : sending)
                ? <LoaderCircle className="conversation-spinner" size={ICON.md} />
                : showStop
                  ? <Square aria-hidden fill="currentColor" size={ICON.sm} strokeWidth={0} />
                  : <ArrowUp aria-hidden size={ICON.md} strokeWidth={2} />}
            </button>
          </div>
        </div>
      </div>
      {error ? <div className="conversation-compose-error" role="alert">{error}</div> : null}
      </ApprovalGate>
    </div>
  );
}

function ConversationStatus({ row }: { row: ConversationRow }) {
  const t = useUiText();
  const active = row.status === "running" || row.status === "stopping";
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  const elapsedMs = active && row.startedAt && row.startedAt > 0 ? clock - row.startedAt : row.elapsedMs ?? 0;
  const phaseLabel = () => {
    switch (row.phase) {
      case "preparing_context": return t.conversation.preparingContext;
      case "waiting_model": return t.conversation.waitingModel;
      case "thinking": return t.conversation.thinking;
      case "running_tool": return t.conversation.runningTool;
      case "generating_answer": return t.conversation.generatingAnswer;
      default: return t.conversation.preparingContext;
    }
  };
  const label = row.status === "error" ? t.conversation.error : row.status === "cancelled" ? t.conversation.cancelled
    : row.status === "completed" ? t.conversation.completed
    : row.status === "stopping" ? t.conversation.stopping : phaseLabel();
  return <div aria-live={row.status === "error" ? "assertive" : "polite"} className={`live-progress-status conversation-chrome-theme state-${row.status}`}>
    {active ? <LoaderCircle className="conversation-spinner" size={ICON.sm} /> : null}
    <span className="live-progress-label">{row.kind === "process" && row.status === "completed" ? t.conversation.processCompleted(elapsedMs >= 1_000 ? formatConversationDuration(elapsedMs) : "") : label}</span>
    {elapsedMs >= 1_000 && !(row.kind === "process" && row.status === "completed") ? <span className="live-progress-elapsed">{formatConversationDuration(elapsedMs)}</span> : null}
  </div>;
}

export const UnifiedConversationRow = React.memo(function UnifiedConversationRow({ row, expanded, onToggle, onOpenFile, onRevealFile, onOpenAttachment, attachmentSessionId, onFork, forkDisabled }: {
  onFork?: (turnId?: string) => void; forkDisabled?: boolean;
  row: ConversationRow; expanded: boolean; onToggle: (id: string) => void;
  onOpenFile: (id: string) => Promise<void>; onRevealFile: (id: string) => Promise<void>; onOpenAttachment: (id: string) => Promise<void>;
  attachmentSessionId?: string;
}) {
  const t = useUiText();
  const stateLabel = row.status === "error" ? t.conversation.error : row.status === "cancelled" ? t.conversation.cancelled
    : row.status === "completed" ? t.conversation.completed : row.status === "queued" ? t.conversation.queued : row.status === "steering" ? t.conversation.steering : t.conversation.running;
  if (row.kind === "status") return <ConversationStatus row={row} />;
  if (row.kind === "compaction") {
    const count = row.message?.context_marker?.compacted_count;
    return <div className="conversation-compaction-marker conversation-chrome-theme">
      <span>{t.conversation.contextCompacted(typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : undefined)}</span>
    </div>;
  }
  if (row.kind === "answer_meta") return <div className="answer-footer">
    <MessageMeta role="assistant" text={row.answerMeta!.text} createdAt={row.answerMeta!.createdAt}>
      {onFork && row.answerMeta?.forkable && <ForkMenu placement="reply" disabled={!!forkDisabled} onFork={() => onFork(row.turnId)} />}
    </MessageMeta>
  </div>;
  if (row.kind === "process") return <button type="button" className="conversation-process-toggle conversation-chrome-theme"
    aria-expanded={expanded} onClick={() => onToggle(row.id)}>
    <ConversationStatus row={row} /><ChevronRight size={ICON.sm} style={{transform: expanded ? "rotate(90deg)" : undefined}} />
  </button>;
  if (row.kind === "artifacts") return <TurnFileList sessionId={attachmentSessionId} files={row.artifacts ?? []} onOpenFile={onOpenFile} onRevealFile={onRevealFile} />;
  if (row.kind === "image_views") return <ImageViewGroup rows={row.imageRows ?? []} sessionId={attachmentSessionId} />;
  if (row.kind === "tool") {
    const operation = row.operation ?? (row.liveTool ? liveToolOperations([row.liveTool], row.liveCall)[0] : undefined);
    if (!operation) return null;
    const answers = questionAnswerSummary(operation);
    if (answers) return <UserQuestionSummary items={answers} />;
    const StatusIcon = { pending: Clock, running: LoaderCircle, success: Check, error: CircleAlert, unconfirmed: CircleHelp }[operation.status];
    const statusLabel = t.message.toolStatuses[operation.status];
    return <section className="tool-turn-group embedded single conversation-chrome-theme"><ul className="tool-op-list"><li className={`tool-op state-${operation.status}`}>
      <button className="tool-op-summary" type="button" aria-expanded={expanded} onClick={() => onToggle(row.id)}>
        <span className="tool-op-name">{t.message.toolActions[operation.action]}</span><span className="tool-op-argument">{operation.target}</span>
        <span className="tool-status-icon" role="img" aria-label={statusLabel} title={statusLabel} data-tool-status={operation.status}>
          <StatusIcon aria-hidden="true" className={operation.status === "running" ? "conversation-spinner" : undefined} size={ICON.sm} />
        </span>
      </button>
      {expanded ? <div className="tool-op-body">{row.operation ? defaultToolOperationBody(operation) : <LiveToolOperationBody operation={operation} />}</div> : null}
    </li></ul></section>;
  }
  const isStreaming = row.status === "streaming";
  const message = row.message!;
  const blocks = Array.isArray(message.content) ? message.content : [];
  const thinking = blocks.length === 1 && isRecord(blocks[0]) && ["thinking", "redacted_thinking"].includes(String(blocks[0].type)) ? blocks[0] : undefined;
  if (thinking) {
    const paragraphs = thinkingParagraphs(String(thinking.thinking ?? ""));
    return <div className="process-message-content">
      {row.status === "error" ? <div className="process-thinking-text">{stateLabel}</div> : null}
      {paragraphs.length > 0 && <div className="process-thinking-paragraphs">{paragraphs.map((paragraph, index) => <div className="process-thinking-text" key={index}>{paragraph}</div>)}</div>}
      {thinking.redacted || thinking.type === "redacted_thinking" ? <div className="process-thinking-text redacted">{t.message.redactedThinking}</div> : null}
      {message.attachments?.length ? <InputAttachmentList attachments={message.attachments} onOpen={onOpenAttachment} /> : null}
    </div>;
  }
  if (row.presentation === "process" && message.role === "assistant") return <div className="timeline-text process-message-content">
    <MessageContent content={message.content} message={message} isStreaming={isStreaming} />
    {row.status === "error" ? <div role="status">{stateLabel}</div> : null}
    {message.attachments?.length ? <InputAttachmentList attachments={message.attachments} onOpen={onOpenAttachment} /> : null}
  </div>;
  if (message.role !== "user" && message.role !== "assistant") return <article className="message-card role-system"><RoleBadge role={message.role} /><MessageContent content={message.content} message={message} isStreaming={isStreaming} /></article>;
  const role = message.role;
  const deliveryStatus = role === "user" && ["sending", "queued", "steering", "cancelled"].includes(row.status ?? "")
    ? <div className="optimistic-message-state" role="status">{stateLabel}</div> : null;
  if (role === "user" && message.attachments?.length) {
    const text = readerFacingMessageText(message);
    return <div className="message-with-meta role-user has-sent-attachments conversation-chrome-theme">
      <SentAttachmentList attachments={message.attachments} sessionId={attachmentSessionId}
        ready={row.status !== "sending" && !row.error} onOpen={onOpenAttachment} />
      {text.trim() ? <article className="message-card role-user">
        <UserMessagePreview expanded={expanded} onToggle={() => onToggle(row.id)}>
          <UserReferenceText text={text} skills={Array.isArray(message.invoked_skills) ? message.invoked_skills : []} />
        </UserMessagePreview>
        {deliveryStatus}
      </article> : deliveryStatus}
      {row.error ? <div role="alert">{row.error}</div> : row.status === "error" ? <div role="status">{stateLabel}</div> : null}
      <MessageMeta createdAt={Number(message.created_at ?? row.createdAt / 1000)} role={role} text={text} />
    </div>;
  }
  const content = <MessageContent content={message.content} message={message} isStreaming={isStreaming} />;
  return <div className={`message-with-meta role-${role}${role === "user" ? " conversation-chrome-theme" : ""}`}>
    <article className={`message-card role-${role}${row.presentation === "final" ? " response-final-answer" : ""}${message.attachments?.length ? " has-attachments" : ""}`}>
      {role === "user" ? <UserMessagePreview expanded={expanded} onToggle={() => onToggle(row.id)}>{content}</UserMessagePreview> : content}
      {message.attachments?.length ? <InputAttachmentList attachments={message.attachments} onOpen={onOpenAttachment} /> : null}
      {row.error ? <div role="alert">{row.error}</div> : row.status === "error" ? <div role="status">{stateLabel}</div> : null}
      {deliveryStatus}
    </article>
    {row.presentation !== "final" ? <MessageMeta createdAt={Number(message.created_at ?? row.createdAt / 1000)} role={role} text={readerFacingMessageText(message)} /> : null}
  </div>;
}, (a, b) => a.expanded === b.expanded && a.onToggle === b.onToggle && a.onOpenFile === b.onOpenFile
  && a.onRevealFile === b.onRevealFile && a.onOpenAttachment === b.onOpenAttachment
  && a.onFork === b.onFork && a.forkDisabled === b.forkDisabled && a.attachmentSessionId === b.attachmentSessionId && JSON.stringify(a.row) === JSON.stringify(b.row));

export function SessionDetailView({
  onFork, forking,
  workspaceControl,
  question, onQuestionAnswered, approvals = [], onApprovalChanged,
  fallbackSession,
  detail,
  activity,
  currentModel,
  models,
  modelLoading,
  modelSaving,
  thinkingSaving,
  newConversation,
  runtimeReady,
  runtimeUnavailableMessage,
  loading,
  error,
  hasOlder,
  loadingOlder,
  loadOlderError,
  onLoadOlder,
  hasNewer = false, onLoadNewer = async () => undefined, onJumpToLatest = () => {}, onVisibleGroups = () => {},
  onModelChange,
  onThinkingLevelChange,
  onSend,
  onStop,
  onOpenFile,
  onRevealFile,
  onOpenAttachment,
  pendingMessages, display, onFollowingChange,
}: {
  onFork?: (turnId?: string) => void;
  forking?: boolean;
  workspaceControl?: React.ReactNode;
  approvals?: PendingApproval[];
  onApprovalChanged?: () => void;
  question?: PendingUserQuestion;
  onQuestionAnswered?: () => void;
  fallbackSession: SessionPayload | null;
  detail: SessionDetailPayload | null;
  activity: DesktopConversationActivityPayload | null;
  currentModel: ModelPayload | null;
  models: ModelPayload[];
  modelLoading: boolean;
  modelSaving: boolean;
  thinkingSaving: boolean;
  newConversation: boolean;
  runtimeReady: boolean;
  runtimeUnavailableMessage: string;
  loading: boolean;
  error: string;
  hasOlder: boolean;
  loadingOlder: boolean;
  loadOlderError: string;
  onLoadOlder: () => Promise<SessionDetailPayload | undefined>;
  hasNewer?: boolean;
  onLoadNewer?: () => Promise<SessionDetailPayload | undefined>;
  onJumpToLatest?: () => void;
  onVisibleGroups?: (groups: string[]) => void;
  onModelChange: (provider: string, model: string, credentialSource: "local" | "cloud") => void;
  onThinkingLevelChange: (level: string) => void;
  onSend: (text: string, attachments: DesktopInputAttachmentPayload[]) => Promise<void>;
  onStop: () => Promise<void>;
  onOpenFile: (artifactId: string) => Promise<void>;
  onRevealFile: (artifactId: string) => Promise<void>;
  onOpenAttachment: (attachmentId: string) => Promise<void>;
  pendingMessages: PendingConversationMessage[];
  display?: ConversationDisplaySnapshot;
  onFollowingChange?: (following: boolean) => void;
}) {
  const t = useUiText();
  const rawSession = detail?.session || fallbackSession;
  const session = rawSession ? projectSessionTitle(rawSession) : rawSession;
  const messages = detail?.messages || [];
  const sessionKey = display?.viewKey ?? session?.session_id ?? "new";
  const messageSessionId = display?.sessionId || session?.session_id;
  const panel = usePreviewSidebar();
  const openPreview = panel?.session === messageSessionId ? panel?.open : undefined;
  const directory = session?.session_id === messageSessionId ? session?.workspace.directory : undefined;
  const openMarkdownFile = useMemo(() => {
    if (!messageSessionId || !openPreview) return null;
    return { directory, sessionId: messageSessionId, open({ kind, path, line, endLine }: WorkspaceFileLink) {
      void openPreview({ session_id: messageSessionId, kind, path }, undefined, "sidebar", line, endLine);
    } };
  }, [messageSessionId, openPreview, directory]);
  const rows = display?.rows ?? conversationRows(messages,
    [activity?.latest, activity?.active, ...(activity?.queued ?? [])].filter((turn): turn is DesktopConversationTurnPayload => Boolean(turn)), pendingMessages);
  const bodyRef = useRef<HTMLDivElement>(null);
  const quoteRef = useRef<ComposerQuoteAction>(null);
  const linkMenu = useConversationLinkMenu({
    quote: quoteRef,
    rows, sessionId: messageSessionId, directory, openFile: openMarkdownFile?.open,
    openBrowser: panel?.session === messageSessionId ? panel?.openBrowser : undefined,
    fork: runtimeReady && !forking ? onFork : undefined, activeTurn: activity?.active?.turn_id,
  });
  const process = useProcessRows(groupImageViewRows(rows), sessionKey);
  const [expandedRows, setExpandedRows] = useState<Map<string, boolean>>(() => new Map());
  useEffect(() => { setExpandedRows(new Map()); }, [sessionKey]);
  const toggleRow = useCallback((id: string) => setExpandedRows((current) => new Map(current).set(id, !current.get(id))), []);
  const title = newConversation ? t.conversation.newTitle : session?.title || t.sessions.title;
  return (
    <div className="session-detail conversation-view">
      <AppCaption kind="title"><header className="conversation-header">
        {/* Keep title and actions in the two grid columns; a third sibling
            would create another row in the native title bar. */}
        <div className="conversation-header-copy">
          {newConversation ? workspaceControl : <h2 title={title}>{title}</h2>}
        </div>
        <div className="conversation-header-actions">
          {newConversation ? null : workspaceControl}
          {!newConversation && onFork && <ForkMenu disabled={!runtimeReady || !!forking || !detail?.has_forkable_turn
            || !!activity?.active || !!activity?.queued.length || pendingMessages.some(item => !item.error)}
            onFork={() => onFork()} />}
          <PreviewHeaderActions />
        </div>
      </header></AppCaption>
      <div className="conversation-body" ref={bodyRef} onContextMenu={linkMenu.show}>
        {linkMenu.error && <div className="conversation-compose-error" role="alert">{linkMenu.error}</div>}
        <OpenMarkdownFileContext.Provider value={openMarkdownFile}>
          <ConversationWindow key={sessionKey} rows={process.rows} hasOlder={hasOlder} hasNewer={hasNewer}
            connection={display?.connection} jumpVersion={display?.jump} onFollowingChange={onFollowingChange}
            followingIntent={display?.following} historyTarget={display?.historyTarget}
            loadOlder={onLoadOlder} loadNewer={onLoadNewer} jumpToLatest={onJumpToLatest} onVisibleGroups={onVisibleGroups}
            pageError={loadOlderError || display?.error || error} retryLatest={!loadOlderError}
            empty={loading || display?.loadState === "loading" ? <EmptyState label={t.sessionDetail.loading} />
              : error || display?.error ? <EmptyState label={t.common.errorPrefix(t.sessionDetail.errorLabel, display?.error || error)} />
              : newConversation ? <ConversationWelcome enabled={runtimeReady} /> : <div className="conversation-empty" role="status">{t.sessionDetail.empty}</div>}
            renderRow={(row) => <UnifiedConversationRow row={row} expanded={row.kind === "process" ? process.states.get(row.id)?.expanded ?? false : expandedRows.get(row.id) ?? false} onToggle={row.kind === "process" ? process.toggle : toggleRow}
              onFork={onFork} forkDisabled={!!forking || !runtimeReady || row.turnId === activity?.active?.turn_id}
              onOpenFile={onOpenFile} onRevealFile={onRevealFile} onOpenAttachment={onOpenAttachment} attachmentSessionId={messageSessionId} />} />
        </OpenMarkdownFileContext.Provider>
        {messageSessionId && runtimeReady && !question && !approvals.length &&
          <SelectionQuote key={sessionKey} root={bodyRef} quoteRef={quoteRef} />}
        <div className="conversation-composer-dock">
          <ConversationComposer
            quoteRef={quoteRef}
            permissionSessionId={session?.session_id ?? ""}
            permissionMode={session?.permission_mode ?? "workspace-write"}
            approvals={approvals} onApprovalChanged={onApprovalChanged}
            question={question}
            onQuestionAnswered={onQuestionAnswered}
            contextDetail={detail}
            activity={activity}
            conversationKey={sessionKey}
            currentModel={currentModel}
            modelLoading={modelLoading}
            models={models}
            modelSaving={modelSaving}
            thinkingSaving={thinkingSaving}
            onModelChange={onModelChange}
            onThinkingLevelChange={onThinkingLevelChange}
            runtimeReady={runtimeReady}
            runtimeUnavailableMessage={runtimeUnavailableMessage}
            onSend={onSend}
            onStop={onStop}
          />
        </div>
      </div>
    </div>
  );
}

function SessionActionsMenu({
  anchor,
  deletingBlocked,
  error,
  pending,
  session,
  onClose,
  onDelete,
  onPin,
  onRename,
  onFork,
  forkDisabled = false,
}: {
  anchor: HTMLElement;
  deletingBlocked: boolean;
  error: string;
  pending: boolean;
  session: SessionPayload;
  onClose: (restoreFocus?: boolean) => void;
  onDelete: () => void;
  onPin: () => void;
  onRename?: () => void;
  onFork?: () => void;
  forkDisabled?: boolean;
}) {
  const t = useUiText();
  const menuRef = useRef<HTMLDivElement>(null);
  const rect = anchor.getBoundingClientRect();
  const width = 150;
  const estimatedHeight = (error ? 147 : 116) + (onFork ? 32 : 0);
  const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width));
  const top = rect.bottom + 5 + estimatedHeight <= window.innerHeight
    ? rect.bottom + 5
    : Math.max(8, rect.top - estimatedHeight - 5);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      menuRef.current?.querySelector<HTMLButtonElement>("[role='menuitem']:not(:disabled)")?.focus();
    });
    const pointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !menuRef.current?.contains(target) && !anchor.contains(target)) {
        onClose(false);
      }
    };
    document.addEventListener("pointerdown", pointerDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", pointerDown);
    };
  }, [anchor, onClose]);

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>("[role='menuitem']:not(:disabled)") ?? [])];
    if (!items.length) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "Home" ? 0
      : event.key === "End" ? items.length - 1
        : event.key === "ArrowDown" ? (current + 1 + items.length) % items.length
          : (current - 1 + items.length) % items.length;
    items[next]?.focus();
  }

  return createPortal(
    <div
      aria-label={t.sessions.actionsFor(session.title || t.common.unnamedSession)}
      className="session-actions-menu conversation-chrome-theme"
      onKeyDown={handleKeyDown}
      ref={menuRef}
      role="menu"
      style={{ left, top, width }}
    >
      {onRename && !session.blank ? <button disabled={pending} onClick={onRename} role="menuitem" type="button"><Pencil size={ICON.xs} /><span>{t.sessions.rename}</span></button> : null}
      {onFork && <button disabled={pending || forkDisabled} onClick={onFork} role="menuitem" type="button"><GitFork size={ICON.xs} /><span>{t.sessions.createBranch}</span></button>}
      <button disabled={pending} onClick={onPin} role="menuitem" type="button">
        {session.pinned_at > 0 ? <PinOff size={ICON.xs} /> : <Pin size={ICON.xs} />}
        <span>{session.pinned_at > 0 ? t.sessions.unpin : t.sessions.pin}</span>
      </button>
      <button
        className="danger"
        disabled={pending || deletingBlocked}
        onClick={onDelete}
        role="menuitem"
        type="button"
      >
        <Trash2 size={ICON.xs} />
        <span>{t.sessions.delete}</span>
      </button>
      {error ? <p className="session-actions-error" role="alert">{error}</p> : null}
    </div>,
    document.body,
  );
}

function SessionDeleteDialog({
  error,
  pending,
  session,
  onCancel,
  onConfirm,
}: {
  error: string;
  pending: boolean;
  session: SessionPayload;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useUiText();
  const dialogRef = useDialogFocus<HTMLElement>(true, onCancel);
  const title = session.title || t.common.unnamedSession;
  return createPortal(
    <div className="session-delete-backdrop session-delete-confirm-backdrop conversation-chrome-theme">
      <section
        aria-labelledby="session-delete-title"
        aria-describedby="session-delete-description session-delete-note"
        aria-modal="true"
        aria-busy={pending}
        className="session-delete-dialog session-delete-confirm-dialog"
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
      >
        <h2 id="session-delete-title">{t.sessions.deleteTitle}</h2>
        <p id="session-delete-description">{t.sessions.deletePrompt(title)}</p>
        <p id="session-delete-note" className="session-delete-note">{t.sessions.deleteNote}</p>
        {error ? <p className="session-delete-error" role="alert">{error}</p> : null}
        <footer>
          <button disabled={pending} onClick={onCancel} type="button">{t.sessions.cancelDelete}</button>
          <button className="danger" disabled={pending} onClick={onConfirm} type="button">
            {pending ? <LoaderCircle className="conversation-spinner" size={ICON.sm} /> : null}
            <span>{pending ? t.sessions.deleting : t.sessions.deleteConfirm}</span>
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}

export const SessionsIndex = React.memo(function SessionsIndex({
  embedded = false,
  sessions,
  query,
  searchOpen,
  searchFocusKey = 0,
  initialLoading,
  loadingMore,
  error,
  hasMore,
  loadMoreError,
  selectedSessionId,
  onQueryChange,
  onSearchClose,
  onLoadMore,
  onNew,
  onOpen,
  onPin,
  onRenameSession,
  onForkSession,
  forking = false,
  onDelete,
  onTransientInteractionChange,
  visible = true,
  deleteBlockedSessionIds = [],
  statuses,
  waitingSessionIds,
  statusUnavailable = false,
  statusError = "",
}: {
  embedded?: boolean;
  sessions: SessionPayload[];
  query: string;
  searchOpen: boolean;
  searchFocusKey?: number;
  initialLoading: boolean;
  loadingMore: boolean;
  error: string;
  hasMore: boolean;
  loadMoreError: string;
  selectedSessionId: string;
  onQueryChange: (value: string) => void;
  onSearchClose: () => void;
  onLoadMore: () => void;
  onNew: () => void;
  onOpen: (session: SessionPayload) => void;
  onRenameSession?: (session: SessionPayload) => void;
  onForkSession?: (session: SessionPayload) => Promise<void>;
  forking?: boolean;
  onPin: (session: SessionPayload, pinned: boolean) => Promise<void>;
  onDelete: (session: SessionPayload) => Promise<void>;
  onTransientInteractionChange?: (active: boolean) => void;
  visible?: boolean;
  deleteBlockedSessionIds?: readonly string[];
  statuses?: ReadonlyMap<string,import("@lxe/protocol/session-status").SessionRunSummary>;
  waitingSessionIds?: ReadonlySet<string>;
  statusUnavailable?: boolean;
  statusError?: string;
}) {
  const t = useUiText();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const sessionListRef = useRef<HTMLDivElement>(null);
  const trimmedQuery = query.trim();
  const emptyLabel = trimmedQuery ? t.sessions.emptySearch : embedded ? t.workspaces.empty : t.sessions.empty;
  const showTable = sessions.length > 0;
  const [menu, setMenu] = useState<{ anchor: HTMLElement; session: SessionPayload } | null>(null);
  const [confirmation, setConfirmation] = useState<SessionPayload | null>(null);
  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState("");
  const blockedIds = useMemo(() => new Set(deleteBlockedSessionIds), [deleteBlockedSessionIds]);
  const searching = Boolean(trimmedQuery);
  const { pinned: pinnedSessions, recent: recentSessions } = useMemo(() => groupSidebarSessions(sessions, searching), [sessions, searching]);
  const trees = useMemo(() => ({ pinned: sessionTree(pinnedSessions, sessions), recent: sessionTree(recentSessions, sessions) }), [pinnedSessions, recentSessions, sessions]);
  const [collapsedBranches, setCollapsedBranches] = useState<ReadonlySet<string>>(() => new Set());
  const selectedPath = JSON.stringify(sessionBranchPath([...trees.pinned, ...trees.recent], selectedSessionId).slice(0, -1));
  useEffect(() => {
    const ancestors = JSON.parse(selectedPath) as string[];
    setCollapsedBranches(previous => {
      if (!ancestors.some(id => previous.has(id))) return previous;
      const next = new Set(previous);
      for (const id of ancestors) next.delete(id);
      return next;
    });
  }, [selectedSessionId, selectedPath]);
  const transientInteractionActive = Boolean(menu);

  useEffect(() => {
    onTransientInteractionChange?.(transientInteractionActive);
    return () => {
      if (transientInteractionActive) onTransientInteractionChange?.(false);
    };
  }, [onTransientInteractionChange, transientInteractionActive]);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen, searchFocusKey]);

  function maybeLoadMore() {
    const list = sessionListRef.current;
    if (embedded || !list || initialLoading || loadingMore || !hasMore || loadMoreError) {
      return;
    }
    const distanceToBottom = list.scrollHeight - list.scrollTop - list.clientHeight;
    if (distanceToBottom <= 80) {
      onLoadMore();
    }
  }

  useEffect(() => {
    maybeLoadMore();
  }, [sessions.length, initialLoading, loadingMore, hasMore, loadMoreError]);

  const closeMenu = useCallback((restoreFocus = true) => {
    setMenu((current) => {
      if (restoreFocus) current?.anchor.focus();
      return null;
    });
    setActionError("");
  }, []);

  useEffect(() => {
    if (visible) return;
    closeMenu(false);
  }, [closeMenu, visible]);

  async function pinSelected() {
    if (!menu || actionPending) return;
    setActionPending(true);
    setActionError("");
    try {
      await onPin(menu.session, menu.session.pinned_at <= 0);
      closeMenu();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setActionPending(false);
    }
  }

  async function deleteConfirmed() {
    if (!confirmation || actionPending) return;
    setActionPending(true);
    setActionError("");
    try {
      await onDelete(confirmation);
      setConfirmation(null);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setActionPending(false);
    }
  }

  const renderSession = (session: SessionPayload, guides: readonly boolean[] = [], branch?: SessionBranch) => {
    const selected = selectedSessionId === session.session_id;
    const sessionTitle = session.title || t.common.unnamedSession;
    const menuOpen = menu?.session.session_id === session.session_id;
    const summary=statuses?.get(session.session_id);
    const failure=statusError||summary?.error;
    const state=statusUnavailable||failure||statuses&&!summary?"unavailable":summary?.state === "stopping" ? "stopping" : waitingSessionIds?.has(session.session_id) ? "waiting_input" : summary?.state??"idle";
    const statusLabel=failure?`${t.sessionStatus.syncError}: ${failure}`:t.sessionStatus[state];
    const hasBranches = Boolean(branch?.children.length);
    const expanded = !collapsedBranches.has(session.session_id);
    const branchesId = `session-branches-${session.session_id}`;
    return (
      <div className={`session-index-item${selected ? " active" : ""}${menuOpen ? " menu-open" : ""}${hasBranches ? " has-branches" : ""}`}
        key={session.session_id} data-session-id={session.session_id}
        style={{ "--session-branch-depth": guides.length } as React.CSSProperties}
        onClick={event => { if (event.target === event.currentTarget) onOpen(session); }}>
        {guides.length > 0 && <span className="session-branch-guides" aria-hidden="true">
          {guides.map((continues, index) => <span key={index}
            className={`session-branch-guide${continues ? " through" : index === guides.length - 1 ? " elbow" : ""}`} />)}
        </span>}
        <button
          aria-current={selected ? "page" : undefined}
          aria-label={`${sessionTitle} · ${statusLabel}`}
          className="session-index-open"
          title={sessionTitle}
          type="button"
          onClick={() => onOpen(session)}
        >
          <span className="session-index-icon" data-session-state={state} role="img" aria-label={statusLabel} title={statusLabel} />
          <span className="primary-cell" onDoubleClick={event => { if (session.blank) return; event.preventDefault(); onRenameSession?.(session); }}>{sessionTitle}{trimmedQuery ? <small className="session-workspace-result" title={session.workspace.directory}>{session.workspace.directory}</small> : null}</span>
        </button>
        {hasBranches && <button type="button" className="session-branch-toggle" aria-expanded={expanded}
          aria-controls={branchesId} aria-label={expanded ? t.sessions.collapseBranches(sessionTitle) : t.sessions.expandBranches(sessionTitle)}
          title={expanded ? t.sessions.collapseBranches(sessionTitle) : t.sessions.expandBranches(sessionTitle)}
          onClick={() => setCollapsedBranches(previous => {
            const next = new Set(previous);
            if (expanded) next.add(session.session_id); else next.delete(session.session_id);
            return next;
          })}>
          {expanded ? <ChevronDown size={ICON.xs} aria-hidden="true" /> : <ChevronRight size={ICON.xs} aria-hidden="true" />}
        </button>}
        <button
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          aria-label={t.sessions.actionsFor(sessionTitle)}
          className="session-index-actions"
          onClick={(event) => {
            event.stopPropagation();
            setActionError("");
            setMenu(menuOpen ? null : { anchor: event.currentTarget, session });
          }}
          title={t.sessions.actionsFor(sessionTitle)}
          type="button"
        >
          <MoreVertical size={ICON.md} />
        </button>
      </div>
    );
  };

  const renderBranch = (branch: SessionBranch, guides: readonly boolean[] = []): React.ReactNode => (
    <React.Fragment key={branch.session.session_id}>
      {renderSession(branch.session, guides, branch)}
      {branch.children.length > 0 && <div className="session-branch-children" id={`session-branches-${branch.session.session_id}`}
        hidden={collapsedBranches.has(branch.session.session_id)}>
        {branch.children.map((child, index) => renderBranch(child, [...guides, index < branch.children.length - 1]))}
      </div>}
    </React.Fragment>
  );

  return (
    <div className="session-index-panel">
      {!embedded ? <button className="session-new-button" type="button" onClick={onNew} aria-label={t.sessions.newConversationAria}>
        <Plus size={ICON.md} />
        <span>{t.sessions.newConversation}</span>
      </button> : null}
      {searchOpen ? (
        <div className="search-box">
          <Search size={ICON.md} />
          <input
            ref={searchInputRef}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder={t.sessions.searchPlaceholder}
            aria-label={t.sessions.searchAria}
          />
          <button
            aria-label={t.sessions.closeSearch}
            className="session-search-close"
            onClick={onSearchClose}
            type="button"
          >
            <X size={ICON.sm} />
          </button>
        </div>
      ) : null}
      {error ? <EmptyState label={t.common.errorPrefix(t.sessions.errorLabel, error)} /> : null}
      {!showTable && initialLoading && !error ? <EmptyState label={t.sessions.loading} /> : null}
      {!showTable && !initialLoading && !error ? (
        embedded && !searchOpen ? <div className="workspace-empty">{emptyLabel}</div> : <EmptyState label={emptyLabel} />
      ) : null}
      {showTable ? (
        <div
          className={embedded && searchOpen ? "session-index-list sidebar-scroll-area" : "session-index-list"}
          onScroll={() => {
            closeMenu(false);
            maybeLoadMore();
          }}
          ref={sessionListRef}
        >
          {trimmedQuery ? <div className="session-index-heading">{t.sessions.searchResults(formatNumber(sessions.length))}</div> : null}
          {pinnedSessions.length > 0 ? (
            <div className="session-index-heading">{t.sessions.pinned}</div>
          ) : null}
          {trees.pinned.map(branch => renderBranch(branch))}
          {!embedded && !trimmedQuery && recentSessions.length > 0 ? (
            <div className="session-index-heading">{t.sessions.recent}</div>
          ) : null}
          {trimmedQuery ? recentSessions.map(session => renderSession(session)) : trees.recent.map(branch => renderBranch(branch))}
          {loadingMore ? (
            <span aria-label={t.common.loading} className="sessions-load-more-indicator" role="status">
              <LoaderCircle aria-hidden="true" className="conversation-spinner" size={ICON.sm} />
            </span>
          ) : null}
          {loadMoreError ? (
            <div className="session-load-more-error">{t.common.errorPrefix(t.sessions.errorLabel, loadMoreError)}</div>
          ) : null}
          {embedded && hasMore ? <button type="button" className="workspace-load-more" disabled={loadingMore} onClick={onLoadMore}>{t.workspaces.loadMore}</button> : null}
        </div>
      ) : null}
      {menu ? (
        <SessionActionsMenu
          anchor={menu.anchor}
          deletingBlocked={blockedIds.has(menu.session.session_id)}
          error={actionError}
          pending={actionPending}
          session={menu.session}
          onClose={closeMenu}
          onDelete={() => {
            if (blockedIds.has(menu.session.session_id)) return;
            setConfirmation(menu.session);
            closeMenu(false);
          }}
          onPin={() => void pinSelected()}
          onRename={onRenameSession ? () => { const session = menu.session; closeMenu(); onRenameSession(session); } : undefined}
          onFork={onForkSession ? () => { const session = menu.session; closeMenu(); void onForkSession(session); } : undefined}
          forkDisabled={forking || !!menu.session.blank || blockedIds.has(menu.session.session_id)
            || ["running", "stopping", "queued"].includes(statuses?.get(menu.session.session_id)?.state ?? "")
            || waitingSessionIds?.has(menu.session.session_id)}
        />
      ) : null}
      {confirmation ? (
        <SessionDeleteDialog
          error={actionError}
          pending={actionPending}
          session={confirmation}
          onCancel={() => {
            if (actionPending) return;
            setConfirmation(null);
            setActionError("");
          }}
          onConfirm={() => void deleteConfirmed()}
        />
      ) : null}
    </div>
  );
});

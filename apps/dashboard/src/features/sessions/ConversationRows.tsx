import React, { useEffect, useState } from "react";
import { Check, ChevronRight, CircleAlert, Copy, FolderOpen } from "lucide-react";
import type { ToolDisplayBlock, ToolStep } from "../../api/payloads";
import { queryError, useArtifactThumbnailQuery } from "../../api/queries";
import { copyTextToClipboard, isRecord, splitContentBlocks } from "../../shared/content";
import { formatMessageTime, formatNumber } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { IconButton } from "../../shared/ui/button";
import { CodeBlock, languageForPath } from "../../shared/ui/code-block";
import { InlineError } from "../../shared/ui/feedback";
import { Spinner } from "../../shared/ui/spinner";
import { StreamingMarkdown as MessageMarkdown } from "../../shared/ui/streaming-markdown";
import { Tooltip } from "../../shared/ui/tooltip";
import { FileAvailabilityBadge } from "../file-preview/FileFailure";
import { OpenFileButton } from "../file-preview/OpenFileButton";
import { usePreviewSidebar } from "../file-preview/Sidebar";
import { fileExtensionLabel } from "./ConversationComposer";
import { ForkMenu } from "./ForkMenu";
import { UserMessagePreview } from "./UserMessagePreview";
import { UserReferenceText } from "./UserReferenceText";
import { toolOperationPresentation } from "./conversation";
import { FILE_TYPE_ICONS } from "./file-attachment-display";
import { ImageViewGroup } from "./image-views";
import type { ConversationArtifact, ConversationRow } from "./presentation";
import { SentAttachmentList } from "./sent-attachments";
import { formatConversationDuration, thinkingParagraphs } from "./typography";
import { questionAnswerSummary, UserQuestionSummary } from "./user-question-summary";
import "./conversation-theme.css";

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
  const timestamp = formatMessageTime(createdAt / 1000);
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
    <IconButton
      size="sm" icon={copied ? Check : Copy}
      label={copyLabel}
      className="message-meta-action message-meta-copy"
      onClick={handleCopy} />
  ) : null;
  const time = timestamp ? (
    <time dateTime={new Date(createdAt).toISOString()}>{timestamp}</time>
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

function ToolResultBlock({ block, language = "" }: { block: ToolDisplayBlock; language?: string }) {
  const t = useUiText();
  let code = block.content;
  let syntax = block.language === "json" ? "json" : language;
  let residual = "";
  // A bounded JSON preview may contain text blocks mixed with structured output.
  if (block.language === "json") {
    try {
      const value: unknown = JSON.parse(code);
      if (Array.isArray(value)) {
        const parts = splitContentBlocks(value);
        if (parts.text) {
          code = parts.text;
          syntax = language;
          if (parts.residual.length) residual = JSON.stringify(parts.residual, null, 2);
        }
      }
    } catch { /* Truncated previews carry their marker in the display text. */ }
  }
  return code && <>
    <CodeBlock className="tool-result-full" code={code} language={syntax}
      copyLabel={t.message.copyResult} copyText={residual ? code + "\n" + residual : undefined} />
    {residual && <pre className="message-json tool-result-residual">{residual}</pre>}
  </>;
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
          <pre className="message-json">{JSON.stringify(structured, null, 2)}</pre>
        </>
      ) : null}
    </div>
  );
}

function ToolCallArguments({ step }: { step: ToolStep }) {
  const t = useUiText();
  const block = step.input_block;
  if (!block) return null;
  if (step.name === "exec" && block.language === "json") {
    try {
      const input: unknown = JSON.parse(block.content);
      if (isRecord(input) && typeof input.command === "string") {
        const { command, ...rest } = input;
        return <div className="tool-call-args">
          {(command !== step.detail || /[\r\n]/.test(command) || command.length > COMPACT_TOOL_ARGUMENT_MAX_CHARS) &&
            <CodeBlock code={command} language="bash" copyLabel={t.message.copyCode} />}
          {Object.keys(rest).length > 0 && <ToolCallRest rest={rest} />}
        </div>;
      }
    } catch { /* Preserve incomplete display JSON verbatim. */ }
  }
  const language = block.language === "json" ? "json" : step.name === "codemode" ? "javascript" : "";
  return <CodeBlock code={block.content} language={language} copyLabel={t.message.copyCode} />;
}

function ToolExecutionBody({ step }: { step: ToolStep }) {
  return <>
    <ToolCallArguments step={step} />
    {step.result_block && <ToolResultBlock block={step.result_block} language={step.name === "read" ? languageForPath(step.detail) : ""} />}
    {step.error_block && <ToolResultBlock block={step.error_block} />}
  </>;
}

function GeneratedImage({ sessionId, file, onOpen, opening }: {
  sessionId: string; file: ConversationArtifact; onOpen(): void; opening: boolean;
}) {
  const t = useUiText();
  const thumbnail = useArtifactThumbnailQuery(sessionId, file.artifact_id);
  return <>
    <button type="button" className="turn-generated-image" aria-label={t.conversation.openFile(file.name)}
      aria-busy={opening || thumbnail.isFetching} disabled={opening} onClick={onOpen}>
      {thumbnail.data ? <img src={thumbnail.data.data_url} alt={file.name} /> :
        thumbnail.isFetching ? <Spinner size="sm" /> : file.name}
    </button>
    {thumbnail.error && <InlineError>{queryError(thumbnail.error)}</InlineError>}
  </>;
}

function TurnFileList({
  sessionId,
  files,
  onOpenFile,
  onRevealFile,
}: {
  sessionId?: string;
  files: ConversationArtifact[];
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
  const open = (file: ConversationArtifact) => run(file.artifact_id, id => panel && sessionId
    ? panel.open({ session_id: sessionId, kind: "artifact", id }, file.name, file.generatedImage ? "sidebar" : "dialog")
    : onOpenFile(id));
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
          const showImage = file.generatedImage && sessionId;
          return (
            <div className={showImage ? "turn-generated-item" : "turn-file-item"} key={file.artifact_id}>
              {showImage ? <GeneratedImage sessionId={sessionId} file={file} opening={isOpening} onOpen={() => void open(file)} /> :
              <Tooltip content={t.conversation.openFile(file.name)}>
                <button
                  aria-busy={isOpening}
                  aria-label={t.conversation.openFile(file.name)}
                  className="turn-file-card"
                  disabled={isOpening}
                  onClick={() => void open(file)}
                  type="button"
                >
                  <span aria-hidden="true" className="turn-file-extension">
                    {FILE_TYPE_ICONS[extension]
                      ? <img alt="" draggable={false} src={FILE_TYPE_ICONS[extension]} />
                      : extension}
                  </span>
                  <span className="file-card-title"><span className="turn-file-name" title={file.name}>{file.name}</span>{panel && sessionId ? <FileAvailabilityBadge file={{ session_id: sessionId, kind: "artifact", id: file.artifact_id }} /> : null}</span>
                  {isOpening
                    ? <Spinner size="sm" className="turn-file-action" />
                    : null}
                </button>
              </Tooltip>}
              {/* Preview and native open are sibling buttons inside one card. */}
              {panel && sessionId ? <OpenFileButton file={{ session_id: sessionId, kind: "artifact", id: file.artifact_id }} /> : <IconButton
                size="sm" icon={FolderOpen}
                label={t.conversation.revealFile(file.name)}
                className="turn-file-reveal"
                disabled={isOpening}
                onClick={() => void reveal(file.artifact_id)} />}
              {error ? (
                <InlineError className="turn-file-card-error">{t.conversation.openFileFailed(error)}</InlineError>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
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
      case "compacting_context": return t.conversation.compactingContext;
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
    {active ? <Spinner size="sm" /> : null}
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
    const count = row.item?.kind === "compaction" ? row.item.compacted_count : undefined;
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
    if (row.item?.kind !== "tool") return null;
    const step = row.item.tool;
    const { action, target } = toolOperationPresentation(step);
    const answers = questionAnswerSummary(step);
    if (answers) return <UserQuestionSummary items={answers} />;
    const StatusIcon = { running: null, success: Check, error: CircleAlert }[step.status];
    const statusLabel = t.message.toolStatuses[step.status];
    return <section className="tool-turn-group conversation-chrome-theme"><ul className="tool-op-list"><li className={`tool-op state-${step.status}`}>
      <button className="tool-op-summary" type="button" aria-expanded={expanded} onClick={() => onToggle(row.id)}>
        <span className="tool-op-name">{t.message.toolActions[action]}</span>
        <span className="tool-op-argument" title={action === "tool" ? target : step.detail}>{target}</span>
        <Tooltip content={statusLabel}>
          <span className="tool-status-icon" role="img" aria-label={statusLabel} data-tool-status={step.status}>
            {StatusIcon ? <StatusIcon aria-hidden="true" size={ICON.sm} /> : <Spinner size="sm" />}
          </span>
        </Tooltip>
      </button>
      {expanded ? <div className="tool-op-body"><ToolExecutionBody step={step} /></div> : null}
    </li></ul></section>;
  }
  const item = row.item;
  if (!item) return null;
  if (item.kind === "error") return <InlineError>{item.message}</InlineError>;
  if (item.kind === "thinking") return <div className="process-message-content">
    {item.status === "error" && <div className="process-thinking-text">{stateLabel}</div>}
    {!!item.text.trim() && <div className="process-thinking-paragraphs">{thinkingParagraphs(item.text).map((paragraph, index) =>
      <div className="process-thinking-text" key={index}>{paragraph}</div>)}</div>}
    {item.redacted_count > 0 && <div className="process-thinking-text redacted">{t.message.redactedThinking}</div>}
  </div>;
  if (item.kind === "text") {
    const body = <div className="message-content"><div className="message-block-list"><MessageMarkdown text={item.text} isStreaming={item.status === "streaming"} /></div></div>;
    if (item.presentation === "process") return <div className="timeline-text process-message-content">{body}
      {item.status === "error" && <div role="status">{stateLabel}</div>}</div>;
    return <div className="message-with-meta role-assistant"><article className="message-card role-assistant response-final-answer">{body}</article></div>;
  }
  if (item.kind !== "user") return null;
  const delivery = ["sending", "queued", "steering", "cancelled"].includes(row.status ?? "")
    ? <div className="optimistic-message-state" role="status">{stateLabel}</div> : null;
  const attachments = !!item.attachments?.length;
  return <div className={`message-with-meta role-user conversation-chrome-theme${attachments ? " has-sent-attachments" : ""}`}>
    {attachments && <SentAttachmentList attachments={item.attachments!} sessionId={attachmentSessionId}
      ready={row.status !== "sending" && !row.error} onOpen={onOpenAttachment} />}
    {item.text.trim() || !attachments ? <article className="message-card role-user">
      <UserMessagePreview expanded={expanded} onToggle={() => onToggle(row.id)}>
        <UserReferenceText text={item.text} sessionId={attachmentSessionId} />
      </UserMessagePreview>{delivery}
    </article> : delivery}
    {row.error ? <InlineError>{row.error}</InlineError> : row.status === "error" && <div role="status">{stateLabel}</div>}
    <MessageMeta createdAt={item.created_at} role="user" text={item.text} />
  </div>;
}, (a, b) => a.expanded === b.expanded && a.onToggle === b.onToggle && a.onOpenFile === b.onOpenFile
  && a.onRevealFile === b.onRevealFile && a.onOpenAttachment === b.onOpenAttachment
  && a.onFork === b.onFork && a.forkDisabled === b.forkDisabled && a.attachmentSessionId === b.attachmentSessionId && (a.row === b.row || JSON.stringify(a.row) === JSON.stringify(b.row)));

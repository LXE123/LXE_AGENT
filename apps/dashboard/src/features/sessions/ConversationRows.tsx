import React from "react";
import { replaceEqualDeep } from "@tanstack/react-query";
import { useUiText } from "../../shared/i18n";
import { InlineError } from "../../shared/ui/feedback";
import { displayToolStep } from "./conversation";
import { ForkMenu } from "./ForkMenu";
import { ImageViewGroup } from "./image-views";
import type { ConversationRow } from "./presentation";
import { AssistantMessageRow } from "./rows/AssistantMessageRow";
import { MessageMeta } from "./rows/MessageMeta";
import { ConversationStatus } from "./rows/ProcessRow";
import { ThinkingRow } from "./rows/ThinkingRow";
import { ToolCallRow } from "./rows/ToolCallRow";
import { TurnFileList } from "./rows/TurnFileList";
import { UserMessageRow } from "./rows/UserMessageRow";
import "./conversation-theme.css";

interface ConversationRowProps {
  row: ConversationRow;
  expanded: boolean;
  onToggle: (id: string) => void;
  onOpenFile: (id: string) => Promise<void>;
  onRevealFile: (id: string) => Promise<void>;
  onOpenAttachment: (id: string) => Promise<void>;
  attachmentSessionId?: string;
  onFork?: (turnId?: string) => void;
  forkDisabled?: boolean;
}

export function sameConversationRowProps(a: ConversationRowProps, b: ConversationRowProps) {
  // Streaming can recreate the row while sharing its item. Skip shared subtrees
  // but still detect changes to tool results or metadata under the same row id.
  return a.expanded === b.expanded && a.onToggle === b.onToggle
    && a.onOpenFile === b.onOpenFile && a.onRevealFile === b.onRevealFile
    && a.onOpenAttachment === b.onOpenAttachment && a.attachmentSessionId === b.attachmentSessionId
    && a.onFork === b.onFork && a.forkDisabled === b.forkDisabled
    && replaceEqualDeep(a.row, b.row) === a.row;
}

export const UnifiedConversationRow = React.memo(function UnifiedConversationRow({
  row, expanded, onToggle, onOpenFile, onRevealFile, onOpenAttachment, attachmentSessionId, onFork, forkDisabled,
}: ConversationRowProps) {
  const t = useUiText();
  if (row.kind === "status") return <ConversationStatus row={row} />;
  if (row.kind === "compaction") {
    const count = row.item?.kind === "compaction" ? row.item.compacted_count : undefined;
    return <div className="conversation-compaction-marker conversation-chrome-theme">
      <span>{t.conversation.contextCompacted(typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : undefined)}</span>
    </div>;
  }
  if (row.kind === "answer_meta") return <div className="answer-footer">
    <MessageMeta role="assistant" text={row.answerMeta!.text} createdAt={row.answerMeta!.createdAt} elapsedMs={row.elapsedMs}>
      {onFork && row.answerMeta?.forkable && <ForkMenu placement="reply" disabled={!!forkDisabled} onFork={() => onFork(row.turnId)} />}
    </MessageMeta>
  </div>;
  if (row.kind === "artifacts") return <TurnFileList sessionId={attachmentSessionId} files={row.artifacts ?? []} onOpenFile={onOpenFile} onRevealFile={onRevealFile} />;
  if (row.kind === "image_views") return <ImageViewGroup rows={row.imageRows ?? []} sessionId={attachmentSessionId}
    standalone={row.standaloneStep} expanded={expanded} onToggle={() => onToggle(row.id)} />;
  if (row.kind === "tool") {
    return row.item?.kind === "tool"
      ? <ToolCallRow step={displayToolStep(row.item.tool, row.status)} standalone={row.standaloneStep}
        expanded={expanded} onToggle={() => onToggle(row.id)} />
      : null;
  }

  const item = row.item;
  if (!item) return null;
  if (item.kind === "error") return <InlineError>{item.message}</InlineError>;
  const stateLabel = row.status === "error" ? t.conversation.error : row.status === "cancelled" ? t.conversation.cancelled
    : row.status === "completed" ? t.conversation.completed : row.status === "queued" ? t.conversation.queued : row.status === "steering" ? t.conversation.steering : t.conversation.running;
  if (item.kind === "thinking") return <ThinkingRow items={row.thinkingParts ?? [item]} standalone={row.standaloneStep}
    expanded={expanded} onToggle={() => onToggle(row.id)} />;
  if (item.kind === "text") return <AssistantMessageRow item={item} stateLabel={stateLabel} />;
  if (item.kind !== "user") return null;
  return <UserMessageRow item={item} status={row.status} error={row.error} stateLabel={stateLabel}
    expanded={expanded} onToggle={() => onToggle(row.id)}
    attachmentSessionId={attachmentSessionId} onOpenAttachment={onOpenAttachment} />;
}, sameConversationRowProps);

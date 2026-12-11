import type { ConversationItem } from "../../../api/payloads";
import { InlineError } from "../../../shared/ui/feedback";
import { UserMessagePreview } from "../UserMessagePreview";
import { UserReferenceText } from "../UserReferenceText";
import { SentAttachmentList } from "../sent-attachments";
import { MessageMeta } from "./MessageMeta";

export function UserMessageRow({
  item, status, error, stateLabel, expanded, onToggle, attachmentSessionId, onOpenAttachment,
}: {
  item: Extract<ConversationItem, { kind: "user" }>;
  status?: string;
  error?: string;
  stateLabel: string;
  expanded: boolean;
  onToggle: () => void;
  attachmentSessionId?: string;
  onOpenAttachment: (id: string) => Promise<void>;
}) {
  const delivery = ["sending", "queued", "steering", "cancelled"].includes(status ?? "")
    ? <div className="optimistic-message-state" role="status">{stateLabel}</div> : null;
  const attachments = !!item.attachments?.length;
  return <div className={`message-with-meta role-user conversation-chrome-theme${attachments ? " has-sent-attachments" : ""}`}>
    {attachments && <SentAttachmentList attachments={item.attachments!} sessionId={attachmentSessionId}
      ready={status !== "sending" && !error} onOpen={onOpenAttachment} />}
    {item.text.trim() || !attachments ? <article className="message-card role-user">
      <UserMessagePreview expanded={expanded} onToggle={onToggle}>
        <UserReferenceText text={item.text} sessionId={attachmentSessionId} />
      </UserMessagePreview>{delivery}
    </article> : delivery}
    {error ? <InlineError>{error}</InlineError> : status === "error" && <div role="status">{stateLabel}</div>}
    <MessageMeta createdAt={item.created_at} role="user" text={item.text} />
  </div>;
}

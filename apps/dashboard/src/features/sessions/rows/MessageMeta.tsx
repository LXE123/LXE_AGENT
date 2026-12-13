import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { copyTextToClipboard } from "../../../shared/content";
import { formatMessageTime } from "../../../shared/format";
import { useUiText } from "../../../shared/i18n";
import { IconButton } from "../../../shared/ui/button";
import { formatConversationDuration } from "../typography";

export function MessageMeta({
  createdAt,
  elapsedMs,
  role,
  text,
  children,
}: {
  createdAt: number;
  elapsedMs?: number;
  role: "assistant" | "user";
  text: string;
  children?: ReactNode;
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
  const duration = elapsedMs !== undefined && (
    <span className="message-meta-duration">
      {time && <span aria-hidden="true">· </span>}{t.conversation.replyDuration(formatConversationDuration(elapsedMs))}
    </span>
  );
  if (!copyButton && !time && !children && !duration) return null;
  return (
    <div className={`message-meta role-${role}`}>
      {role === "user" ? time : copyButton}
      {children}
      {role === "user" ? copyButton : time}
      {duration}
    </div>
  );
}

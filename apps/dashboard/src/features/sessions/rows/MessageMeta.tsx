import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { copyTextToClipboard } from "../../../shared/content";
import { formatMessageTime } from "../../../shared/format";
import { useUiText } from "../../../shared/i18n";
import { IconButton } from "../../../shared/ui/button";

export function MessageMeta({
  createdAt,
  role,
  text,
  children,
}: {
  createdAt: number;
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
  if (!copyButton && !time && !children) return null;
  return (
    <div className={`message-meta role-${role}`}>
      {role === "user" ? time : copyButton}
      {children}
      {role === "user" ? copyButton : time}
    </div>
  );
}

import type { ConversationItem } from "../../../api/payloads";
import { useUiText } from "../../../shared/i18n";
import { thinkingParagraphs } from "../typography";

export function ThinkingRow({ item, stateLabel }: {
  item: Extract<ConversationItem, { kind: "thinking" }>;
  stateLabel: string;
}) {
  const t = useUiText();
  return <div className="process-message-content">
    {item.status === "error" && <div className="process-thinking-text">{stateLabel}</div>}
    {!!item.text.trim() && <div className="process-thinking-paragraphs">{thinkingParagraphs(item.text).map((paragraph, index) =>
      <div className="process-thinking-text" key={index}>{paragraph}</div>)}</div>}
    {item.redacted_count > 0 && <div className="process-thinking-text redacted">{t.message.redactedThinking}</div>}
  </div>;
}

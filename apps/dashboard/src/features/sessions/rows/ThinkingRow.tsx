import { Fragment } from "react";
import { useUiText } from "../../../shared/i18n";
import type { ThinkingItem } from "../presentation";
import { liveThinkingPreview, thinkingParagraphs, thinkingPreview } from "../typography";
import { ProcessCard } from "./ProcessCard";

export function ThinkingRow({ items, standalone, expanded, onToggle }: {
  items: readonly ThinkingItem[];
  standalone?: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const t = useUiText();
  const status = items.some(item => item.status === "error") ? "error"
    : items.at(-1)?.status === "streaming" ? "running" : undefined;
  const preview = expanded ? "" : status === "running" ? liveThinkingPreview(items) : thinkingPreview(items);
  return <ProcessCard kind="thinking" label={t.message.thinking} expanded={expanded} onToggle={onToggle}
    standalone={standalone} preview={preview} status={status}>
    <ThinkingBody items={items} />
  </ProcessCard>;
}

function ThinkingBody({ items }: { items: readonly ThinkingItem[] }) {
  const t = useUiText();
  return <span className="process-thinking-paragraphs">
    {items.map(item => <Fragment key={item.id}>
      {item.status === "error" && <span className="process-thinking-text">{t.conversation.error}</span>}
      {thinkingParagraphs(item.text).map((paragraph, index) =>
        <span className="process-thinking-text" key={index}>{paragraph}</span>)}
      {item.redacted_count > 0 && <span className="process-thinking-text redacted">{t.message.redactedThinking}</span>}
    </Fragment>)}
  </span>;
}

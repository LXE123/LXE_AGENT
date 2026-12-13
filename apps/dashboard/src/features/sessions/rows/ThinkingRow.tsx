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
  return <div className="process-thinking-paragraphs">
    {items.map(item => <Fragment key={item.id}>
      {item.status === "error" && <div className="process-thinking-text">{t.conversation.error}</div>}
      {thinkingParagraphs(item.text).map((paragraph, index) =>
        <div className="process-thinking-text" key={index}>{paragraph}</div>)}
      {item.redacted_count > 0 && <div className="process-thinking-text redacted">{t.message.redactedThinking}</div>}
    </Fragment>)}
  </div>;
}

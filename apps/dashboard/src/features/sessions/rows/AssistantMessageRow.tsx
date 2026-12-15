import type { ConversationItem } from "../../../api/payloads";
import { StreamingMarkdown as MessageMarkdown } from "../../../shared/ui/streaming-markdown";

export function AssistantMessageRow({ item, stateLabel }: {
  item: Extract<ConversationItem, { kind: "text" }>;
  stateLabel: string;
}) {
  const body = <div className="message-content"><div className="message-block-list"><MessageMarkdown text={item.text} isStreaming={item.status === "streaming"} /></div></div>;
  if (item.presentation === "process") return <div className="timeline-text process-message-content">{body}
    {item.status === "error" && <div role="status">{stateLabel}</div>}</div>;
  return <div className="message-with-meta role-assistant"><article className="message-card role-assistant response-final-answer">{body}</article></div>;
}

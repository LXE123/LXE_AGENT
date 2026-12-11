import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useUiText } from "../../../shared/i18n";
import { ICON } from "../../../shared/icon-size";
import { Spinner } from "../../../shared/ui/spinner";
import type { ConversationRow } from "../presentation";
import { formatConversationDuration } from "../typography";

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

export function ProcessRow({ row, expanded, onToggle }: {
  row: ConversationRow;
  expanded: boolean;
  onToggle: (id: string) => void;
}) {
  if (row.kind === "status") return <ConversationStatus row={row} />;
  return <button type="button" className="conversation-process-toggle conversation-chrome-theme"
    aria-expanded={expanded} onClick={() => onToggle(row.id)}>
    <ConversationStatus row={row} /><ChevronRight size={ICON.sm} style={{transform: expanded ? "rotate(90deg)" : undefined}} />
  </button>;
}

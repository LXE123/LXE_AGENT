import { Fragment, useEffect, useState } from "react";
import { useUiText } from "../../../shared/i18n";
import type { ConversationRow } from "../presentation";
import { formatConversationDuration } from "../typography";
import { ProcessChevron } from "./ProcessCard";
import { ImageViewThumbnail } from "../image-views";

export function ConversationStatus({ row }: { row: ConversationRow }) {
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
    : row.status === "stopping" ? t.conversation.stopping : phaseLabel();
  return <div aria-live={row.status === "error" ? "assertive" : "polite"} className={`live-progress-status conversation-chrome-theme state-${row.status}`}>
    <span className="live-progress-label">{label}</span>
    {elapsedMs >= 1_000 && <span className="live-progress-elapsed">{formatConversationDuration(elapsedMs)}</span>}
  </div>;
}

function ToolBatchSummary({ batch }: { batch: NonNullable<ConversationRow["toolBatch"]> }) {
  const { message, conversation } = useUiText();
  const separator = message.toolBatchSeparator;
  return <>
    <span className="tool-batch-copy"><span>
      {batch.actions.map(({ action, count, target }, index) => <Fragment key={action}>
        {index > 0 && separator}
        {action === "images" ? conversation.viewedImages(count)
          : target ? <>{message.toolActions[action]} <bdi>{target}</bdi></> : message.toolBatchCounts[action](count)}
      </Fragment>)}
      {batch.more > 0 && separator + message.toolBatchMore(batch.more)}
    </span></span>
    {batch.failures > 0 && <span className="tool-batch-failures">{message.toolBatchFailures(batch.failures)}</span>}
  </>;
}

export function ToolBatchToggle({ batch, onToggle }: {
  batch: NonNullable<ConversationRow["toolBatch"]>;
  onToggle: () => void;
}) {
  const t = useUiText();
  const images = batch.expanded ? [] : batch.images;
  const hidden = Math.max(0, images.length - 3);
  const toggle = <button type="button" className="tool-batch-toggle tool-summary-toggle conversation-chrome-theme"
    aria-description={batch.running ? t.message.toolStatuses.running : undefined}
    data-running={batch.running && !batch.expanded ? true : undefined}
    aria-expanded={batch.expanded} onClick={onToggle}>
    <ToolBatchSummary batch={batch} />
    <ProcessChevron expanded={batch.expanded} />
    {hidden > 0 && <span className="image-view-more">+{hidden}</span>}
  </button>;
  if (!batch.images.length) return toggle;
  // Keep the focused toggle mounted when the thumbnails move to the detail rows.
  return <div className={images.length ? "tool-batch-with-images" : undefined}>
    {toggle}
    {images.slice(hidden).map((view, offset) =>
      <ImageViewThumbnail key={view.view_id} selection={{ views: images, index: hidden + offset }} />)}
  </div>;
}

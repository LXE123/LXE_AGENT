import { Fragment, useContext, useEffect, useState } from "react";
import { useUiText } from "../../../shared/i18n";
import { ProgressCompanion } from "../../../shared/ui/brand-mark";
import { CompanionLanding } from "../companion-flight";
import type { ConversationProgress, ConversationRow } from "../presentation";
import { formatConversationDuration } from "../typography";
import { ProcessChevron, ProcessSweep } from "./ProcessCard";
import { ImageViewThumbnail } from "../image-views";

type ToolBatch = NonNullable<ConversationRow["toolBatch"]>;

function ElapsedTime({ startedAt, elapsedMs }: ConversationProgress) {
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    if (!startedAt || startedAt <= 0) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  const elapsed = startedAt && startedAt > 0 ? clock - startedAt : elapsedMs ?? 0;
  return elapsed >= 1_000 ? <span className="live-progress-elapsed" role="timer">{formatConversationDuration(elapsed)}</span> : null;
}

export function ConversationStatus({ row, currentTool }: { row: ConversationProgress; currentTool?: ToolBatch["currentTool"] }) {
  const t = useUiText();
  const land = useContext(CompanionLanding);
  const active = row.status === "running" || row.status === "stopping";
  const phaseLabel = () => {
    switch (row.phase) {
      case "preparing_context": return t.conversation.preparingContext;
      case "compacting_context": return t.conversation.compactingContext;
      case "waiting_model": return t.conversation.waitingModel;
      case "thinking": return t.conversation.thinking;
      case "running_tool": {
        const action = currentTool?.action;
        if (currentTool?.target && (action === "read" || action === "write" || action === "edit")) {
          return <>{t.conversation.fileProgress[action]} <bdi>{currentTool.target}</bdi></>;
        }
        return t.conversation.runningTool;
      }
      case "generating_answer": return t.conversation.generatingAnswer;
      default: return t.conversation.preparingContext;
    }
  };
  const label = row.status === "error" ? t.conversation.error : row.status === "cancelled" ? t.conversation.cancelled
    : row.status === "stopping" ? t.conversation.stopping : phaseLabel();
  return <span ref={active ? land : undefined} className={`live-progress-status conversation-chrome-theme state-${row.status}`}>
    {active && <ProgressCompanion running={row.status === "running"} />}
    <ProcessSweep active={active} label>
      <span className="live-progress-copy" aria-live={row.status === "error" ? "assertive" : "polite"}>
        <span className="live-progress-label">{label}</span>
      </span>
    </ProcessSweep>
    <ElapsedTime startedAt={active ? row.startedAt : undefined} elapsedMs={row.elapsedMs} />
  </span>;
}

function ToolBatchSummary({ batch }: { batch: ToolBatch }) {
  const { message, conversation } = useUiText();
  const separator = message.toolBatchSeparator;
  return <>
    {batch.progress ? <ConversationStatus row={batch.progress} currentTool={batch.currentTool} /> :
      <ProcessSweep active={batch.running && !batch.expanded}>
        <span className="tool-batch-copy"><span>
          {batch.actions.map(({ action, count, target }, index) => <Fragment key={action}>
            {index > 0 && separator}
            {action === "images" ? conversation.viewedImages(count)
              : target ? <>{message.toolActions[action]} <bdi>{target}</bdi></> : message.toolBatchCounts[action](count)}
          </Fragment>)}
          {batch.more > 0 && separator + message.toolBatchMore(batch.more)}
        </span></span>
      </ProcessSweep>}
    {batch.failures > 0 && <span className="tool-batch-failures">{message.toolBatchFailures(batch.failures)}</span>}
  </>;
}

export function ToolBatchToggle({ batch, onToggle }: {
  batch: ToolBatch;
  onToggle: () => void;
}) {
  const t = useUiText();
  const images = batch.expanded ? [] : batch.images;
  const hidden = Math.max(0, images.length - 3);
  const toggle = <button type="button" className="tool-batch-toggle tool-summary-toggle conversation-chrome-theme"
    aria-description={batch.running && !batch.progress ? t.message.toolStatuses.running : undefined}
    data-running={batch.running && !batch.expanded && !batch.progress ? true : undefined}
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

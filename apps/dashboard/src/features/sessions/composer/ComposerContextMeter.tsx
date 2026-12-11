import React, { useEffect, useState } from "react";
import type { DesktopConversationActivityPayload, ModelPayload, SessionDetailPayload } from "../../../api/payloads";
import { formatCompactNumber, formatNumber } from "../../../shared/format";
import { useUiText } from "../../../shared/i18n";
import { Popover } from "../../../shared/ui/popover";
import { Tooltip } from "../../../shared/ui/tooltip";
import { selectContextDisplay } from "../context-display";

const CONTEXT_RING_RADIUS = 8;
const CONTEXT_RING_CIRCUMFERENCE = 2 * Math.PI * CONTEXT_RING_RADIUS;

export function ComposerContextMeter({
  detail,
  activity,
  currentModel,
}: {
  detail: SessionDetailPayload | null;
  activity: DesktopConversationActivityPayload | null;
  currentModel: ModelPayload | null;
}) {
  const t = useUiText();
  const [open, setOpen] = useState(false);
  const panelId = React.useId();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const { metrics, usage, restored } = selectContextDisplay(activity, detail);
  const total = metrics?.context_window_tokens
    || Math.max(0, Math.trunc(currentModel?.capabilities?.context_window_tokens ?? 0));

  useEffect(() => {
    if (total <= 0) setOpen(false);
  }, [total]);

  const used = metrics ? Math.min(total, metrics.context_tokens) : 0;
  const free = total - used;
  const ratio = total > 0 ? used / total : 0;
  const percent = metrics ? `${(ratio * 100).toFixed(ratio > 0 && ratio < 0.1 ? 1 : 0)}%` : t.conversation.contextMeter.noData;
  const label = t.conversation.contextMeter.trigger(percent);
  const rows: { key: string; label: string; value: number | null }[] = [
    { key: "fresh", label: t.conversation.contextMeter.freshInput, value: usage?.input_tokens ?? null },
    { key: "cache-read", label: t.conversation.contextMeter.cacheRead, value: usage?.cache_read_input_tokens ?? null },
    { key: "cache-write", label: t.conversation.contextMeter.cacheWrite, value: usage?.cache_creation_input_tokens ?? null },
    { key: "output", label: t.conversation.contextMeter.output, value: usage?.output_tokens ?? null },
  ];

  return (
    <div className="conversation-context-meter">
      <Tooltip content={metrics?.context_source ? `${t.conversation.contextMeter[metrics.context_source]} · ${percent}` : label}>
        <button
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-controls={panelId}
          aria-label={label}
          className="composer-toolbar-control conversation-context-trigger"
          data-level={ratio >= 0.9 ? "critical" : ratio >= 0.7 ? "warn" : "normal"}
          popoverTarget={panelId}
          onClick={event => { event.preventDefault(); setOpen(!open); }}
          ref={setTrigger}
          type="button"
        >
          <svg aria-hidden className="conversation-context-ring" viewBox="0 0 22 22">
            <circle className="conversation-context-ring-track" cx="11" cy="11" r={CONTEXT_RING_RADIUS} />
            <circle
              className="conversation-context-ring-value"
              cx="11"
              cy="11"
              r={CONTEXT_RING_RADIUS}
              strokeDasharray={CONTEXT_RING_CIRCUMFERENCE}
              strokeDashoffset={CONTEXT_RING_CIRCUMFERENCE * (1 - ratio)}
            />
          </svg>
        </button>
      </Tooltip>
      <Popover id={panelId} open={open} onOpenChange={setOpen} anchor={trigger} placement="top-end"
        aria-label={t.conversation.contextMeter.title} className="conversation-context-panel" role="dialog">
        <div className="conversation-context-content">
          <div className="conversation-context-panel-head">
            <span>{t.conversation.contextMeter.title}</span>
            <strong>
              {t.conversation.contextMeter.ratio(metrics ? formatCompactNumber(used) : "—", total > 0 ? formatCompactNumber(total) : "—")}
              <em>{percent}</em>
            </strong>
          </div>
          <div aria-hidden className="conversation-context-bar">
            <span style={{ width: `${Math.min(100, ratio * 100)}%` }} />
          </div>
          <dl className="conversation-context-rows">
            <div>
              <dt><i aria-hidden className="conversation-context-swatch used" />{t.conversation.contextMeter.used}</dt>
              <dd>{metrics ? formatNumber(used) : "—"}</dd>
            </div>
            <div>
              <dt><i aria-hidden className="conversation-context-swatch free" />{t.conversation.contextMeter.free}</dt>
              <dd>{metrics ? formatNumber(free) : "—"}</dd>
            </div>
          </dl>
          <div className="conversation-context-section">{restored ? t.conversation.contextMeter.latestTurnUsage : t.conversation.contextMeter.turnUsage}</div>
          <dl className="conversation-context-rows">
            {rows.map((row) => (
              <div key={row.key}>
                <dt>{row.label}</dt>
                <dd>{row.value === null ? "—" : formatNumber(row.value)}</dd>
              </div>
            ))}
          </dl>
          <small>{t.conversation.contextMeter.turnUsageHint}</small>
          <small>
            {metrics?.context_source ? t.conversation.contextMeter[metrics.context_source] : metrics ? t.conversation.contextMeter.snapshotHint : t.conversation.contextMeter.noData}
          </small>
        </div>
      </Popover>
    </div>
  );
}

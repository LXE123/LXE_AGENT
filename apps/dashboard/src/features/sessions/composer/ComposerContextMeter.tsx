import React, { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { contextCategories, validContextBreakdown, type ContextDisplayUsage } from "@lxe/protocol/context-display";
import type { DesktopConversationActivityPayload, ModelPayload, SessionDetailPayload } from "../../../api/payloads";
import { useUiText } from "../../../shared/i18n";
import { ICON } from "../../../shared/icon-size";
import { formatCacheHitRate, totalInputTokens } from "../../../shared/token-usage";
import { useExitPresence } from "../../../shared/ui/use-exit-presence";
import { Popover } from "../../../shared/ui/popover";
import { Tooltip } from "../../../shared/ui/tooltip";
import { UsageNumber } from "../../../shared/ui/usage-number";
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
  const panel = useExitPresence<HTMLDivElement>(open);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const display = selectContextDisplay(activity, detail);
  const { metrics } = display;
  const total = metrics?.context_window_tokens
    || Math.max(0, Math.trunc(currentModel?.capabilities?.context_window_tokens ?? 0));

  useEffect(() => {
    if (total <= 0) setOpen(false);
  }, [total]);

  const used = metrics ? Math.min(total, metrics.context_tokens) : 0;
  const ratio = total > 0 ? used / total : 0;
  const percent = metrics ? `${(ratio * 100).toFixed(ratio > 0 && ratio < 0.1 ? 1 : 0)}%` : t.conversation.contextMeter.noData;
  const label = t.conversation.contextMeter.trigger(percent);

  return (
    <div className="conversation-context-meter">
      <Tooltip content={open ? null : label}>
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
      <Popover ref={panel.ref} id={panelId} open={open} onOpenChange={setOpen} anchor={trigger} placement="top-end"
        aria-label={t.conversation.contextMeter.title} className="conversation-context-panel" role="dialog">
        {panel.present && <ContextDetails {...display} total={total} used={used} percent={percent} />}
      </Popover>
    </div>
  );
}

const displayedCategories = contextCategories.filter(key => key !== "tool_results");
type Segment = typeof displayedCategories[number] | "used" | "free" | "reserved" | "available";
type Part = { key: Segment; value: number | null };

function ContextDetails({ metrics, usage, restored, total, used, percent }: ReturnType<typeof selectContextDisplay> & {
  total: number; used: number; percent: string;
}) {
  const t = useUiText().conversation.contextMeter;
  const [highlight, setHighlight] = useState<Segment | null>(null);
  const parts = metrics?.context_breakdown;
  const groups: Part[][] = validContextBreakdown(parts, used, total)
    ? [displayedCategories.map(key => ({
        key,
        value: key === "messages" ? parts.messages + parts.tool_results : parts[key],
      })),
      [{ key: "reserved", value: parts.reserved }, { key: "available", value: total - used - parts.reserved }]]
    : [[{ key: "used", value: metrics ? used : null }, { key: "free", value: metrics ? total - used : null }]];
  return (
    <div className="conversation-context-content">
      <h3>{t.title}</h3>
      <div className="conversation-context-panel-head">
        <strong>{metrics ? t.usedPercent(percent) : t.noData}</strong>
        <span><UsageNumber value={metrics ? used : null} /> / <UsageNumber value={total || null} /></span>
      </div>
      <div aria-hidden className="conversation-context-bar">
        {groups.flat().map(({ key, value }) => value ? <span key={key} data-part={key}
          data-dim={highlight !== null && highlight !== key || undefined} style={{ flexGrow: value }} /> : null)}
      </div>
      {groups.map((rows, index) => (
        <dl className="conversation-context-rows" key={index} aria-label={index === 0 && parts ? t.breakdown : undefined}>
          {rows.map(({ key, value }) => (
            <div key={key} data-part={key} onPointerEnter={() => setHighlight(key)} onPointerLeave={() => setHighlight(null)}
              onFocus={() => setHighlight(key)} onBlur={() => setHighlight(null)}>
              <dt><i aria-hidden />{t[key]}</dt>
              <dd><UsageNumber value={value} /></dd>
              <dd>{value === null || !total ? "—" : `${(value / total * 100).toFixed(1)}%`}</dd>
            </div>
          ))}
        </dl>
      ))}
      <TurnCache usage={usage} restored={restored} />
    </div>
  );
}

function TurnCache({ usage, restored }: { usage: ContextDisplayUsage | null; restored: boolean }) {
  const t = useUiText().conversation.contextMeter;
  return (
    <details className="conversation-context-cache">
      <summary>
        {restored ? t.latestCache : t.turnCache}
        <ChevronRight aria-hidden size={ICON.sm} />
        <strong>{usage ? formatCacheHitRate(usage) : "—"}</strong>
      </summary>
      <dl>
        <div><dt>{t.totalInput}</dt><dd><UsageNumber value={usage ? totalInputTokens(usage) : null} /></dd></div>
        <div><dt>{t.cacheRead}</dt><dd><UsageNumber value={usage?.cache_read_input_tokens ?? null} /></dd></div>
        <div><dt>{t.cacheWrite}</dt><dd><UsageNumber value={usage?.cache_creation_input_tokens ?? null} /></dd></div>
        <div><dt>{t.freshInput}</dt><dd><UsageNumber value={usage?.input_tokens ?? null} /></dd></div>
        <div><dt>{t.output}</dt><dd><UsageNumber value={usage?.output_tokens ?? null} /></dd></div>
      </dl>
    </details>
  );
}

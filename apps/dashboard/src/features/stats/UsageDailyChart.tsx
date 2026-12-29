import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { ActivityPeriod } from "@lxe/desktop-protocol";
import { formatNumber } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import { animateTransition, useMotion } from "../../shared/motion";
import { SegmentedControl } from "../../shared/ui/choice";
import { UsageNumber } from "../../shared/ui/usage-number";
import { chartTicks, fillDailyRange, type DailyPoint } from "./usage-chart-model";
import { formatCacheHitRate } from "../../shared/token-usage";

const FLIP_DURATION_MS = 380;

type ChartTip = { anchor: HTMLButtonElement; entry: DailyPoint };

function DailyTooltip({ tip, label, detailsId }: { tip: ChartTip; label: string; detailsId: string }) {
  const { usage } = useUiText();
  const ref = useRef<HTMLDivElement>(null);
  const { anchor, entry: { day, value, tokens } } = tip;
  const compact = usage.formatCount(value);
  const exact = formatNumber(value);

  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const gap = 8;
      const above = rect.top - box.offsetHeight - gap;
      const left = above >= gap ? x - box.offsetWidth / 2
        : x < window.innerWidth / 2 ? rect.right + gap : rect.left - box.offsetWidth - gap;
      const top = above >= gap ? above : rect.top;
      box.style.left = `${Math.max(gap, Math.min(left, window.innerWidth - box.offsetWidth - gap))}px`;
      box.style.top = `${Math.max(gap, Math.min(top, window.innerHeight - box.offsetHeight - gap))}px`;
    };
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [anchor]);

  return <div ref={ref} className="usage-chart-tooltip" role="tooltip">
    <strong>{day}</strong>
    <span>
      <i className="usage-legend-dot" />
      {label}
      <b>{compact}</b>
      {compact !== exact && <small>({exact})</small>}
    </span>
    {tokens && <div className="usage-chart-breakdown" id={detailsId}>
      <span>{usage.cacheHitRate}<b>{formatCacheHitRate(tokens)}</b></span>
      <span>{usage.nonCached}<b>{usage.formatCount(tokens.input_tokens)}</b></span>
      <span>{usage.output}<b>{usage.formatCount(tokens.output_tokens)}</b></span>
      <span>{usage.cacheRead}<b>{usage.formatCount(tokens.cache_read_input_tokens)}</b></span>
      <span>{usage.cacheWrite}<b>{usage.formatCount(tokens.cache_creation_input_tokens)}</b></span>
    </div>}
  </div>;
}

function UsageDailyChart({
  daily,
  days,
  label,
  endDay,
  mode
}: {
  daily: DailyPoint[];
  days: number;
  label: string;
  endDay: string;
  mode: "bars" | "line";
}) {
  const t = useUiText();
  const motion = useMotion();
  const [tip, setTip] = useState<ChartTip | null>(null);
  const detailsId = useId();
  const [chartWidth, setChartWidth] = useState(0);
  const [focusedDay, setFocusedDay] = useState<string | null>(null);
  const chartRef = useRef<HTMLDivElement | null>(null);
  const previousRectsRef = useRef<Map<string, { left: number; width: number }> | null>(null);
  const lastDaysRef = useRef(days);
  const filled = useMemo(() => fillDailyRange(daily, days, endDay), [daily, days, endDay]);
  const tabStop = filled.findIndex((entry) => entry.day === focusedDay);
  useLayoutEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const observer = new ResizeObserver(([entry]) => setChartWidth(entry.contentRect.width));
    observer.observe(chart);
    return () => observer.disconnect();
  }, [daily.length > 0]);
  useLayoutEffect(() => { setTip(null); }, [days, mode, daily, label]);
  const { max, ticks } = chartTicks(
    Math.max(1, ...filled.map((entry) => entry.value))
  );
  const polylineRef = useRef<SVGPolylineElement | null>(null);
  const previousLineRef = useRef<{
    count: number;
    max: number;
    byDay: Map<string, { index: number; value: number }>;
  } | null>(null);
  const renderedPointsRef = useRef<[number, number][] | null>(null);

  useLayoutEffect(() => {
    // FLIP: columns that survive a range change slide to their new positions.
    const chart = chartRef.current;
    if (!chart) return;
    const columns = Array.from(chart.querySelectorAll<HTMLElement>("[data-day]"));
    const daysChanged = lastDaysRef.current !== days;
    // Column positions depend only on the day count, so data-only updates
    // (placeholder swap, background refetch) never move them: skip measuring
    // while a slide is in flight, and never cut the slide short for them.
    if (!daysChanged && columns.some((column) => column.getAnimations().length > 0)) return;
    if (daysChanged) {
      // getBoundingClientRect() includes in-flight transforms; jump any running
      // slide to its end state first so measurements reflect final layout only.
      for (const column of columns) {
        for (const animation of column.getAnimations()) animation.finish();
      }
    }
    const nextRects = new Map<string, { left: number; width: number }>();
    for (const column of columns) {
      const rect = column.getBoundingClientRect();
      nextRects.set(column.dataset.day ?? "", { left: rect.left, width: rect.width });
    }
    const previousRects = previousRectsRef.current;
    previousRectsRef.current = nextRects;
    lastDaysRef.current = days;
    if (!daysChanged || !previousRects || !motion) return;
    for (const column of columns) {
      const day = column.dataset.day ?? "";
      const previous = previousRects.get(day);
      const next = nextRects.get(day);
      if (!previous || !next) continue;
      const deltaX = previous.left - next.left;
      const scaleX = next.width > 0.5 ? previous.width / next.width : 1;
      if (Math.abs(deltaX) < 0.5 && Math.abs(scaleX - 1) < 0.01) continue;
      animateTransition(column,
        [
          { transform: `translateX(${deltaX}px) scaleX(${scaleX})`, transformOrigin: "left center" },
          { transform: "translateX(0px) scaleX(1)", transformOrigin: "left center" }
        ],
        { duration: FLIP_DURATION_MS, easing: "cubic-bezier(0.22, 0.68, 0.26, 1)" }
      );
    }
  }, [filled, days, motion]);

  useLayoutEffect(() => {
    // Morph the line between layouts: shared days glide from their old
    // coordinates to the new ones, days missing before rise from the baseline.
    if (mode !== "line") {
      previousLineRef.current = null;
      renderedPointsRef.current = null;
      return;
    }
    const next = {
      count: filled.length,
      max,
      byDay: new Map(
        filled.map((entry, index) => [entry.day, { index, value: entry.value }])
      )
    };
    const nextFinal = filled.map((entry, index): [number, number] => [
      ((index + 0.5) / next.count) * 100,
      100 - (entry.value / next.max) * 100
    ]);
    const previous = previousLineRef.current;
    previousLineRef.current = next;
    const line = polylineRef.current;
    if (!previous || !line || !motion) {
      if (!motion) {
        // A cancelled morph may have overwritten the points React last rendered.
        line?.setAttribute("points", nextFinal.map(point => point.join(",")).join(" "));
        previousLineRef.current = null;
      }
      renderedPointsRef.current = nextFinal;
      return;
    }
    // A same-width retarget (placeholder swap on first visit, refetch) keeps
    // going from the on-screen mid-flight points instead of restarting.
    const rendered = renderedPointsRef.current;
    const sameCount = previous.count === next.count;
    const start = filled.map((entry, index): [number, number] => {
      if (sameCount && rendered?.[index]) return rendered[index];
      const old = previous.byDay.get(entry.day);
      return old
        ? [((old.index + 0.5) / previous.count) * 100, 100 - (old.value / previous.max) * 100]
        : [((index + 0.5) / next.count) * 100, 100];
    });
    let raf = 0;
    const startTime = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - startTime) / FLIP_DURATION_MS);
      const eased = 1 - (1 - progress) ** 3;
      const current = start.map(([startX, startY], index): [number, number] => {
        const [endX, endY] = nextFinal[index];
        return [startX + (endX - startX) * eased, startY + (endY - startY) * eased];
      });
      line.setAttribute("points", current.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(" "));
      renderedPointsRef.current = current;
      if (progress < 1) raf = requestAnimationFrame(step);
    };
    step(startTime);
    return () => cancelAnimationFrame(raf);
  }, [filled, mode, max, motion]);

  if (!daily.length) {
    return null;
  }
  const labelCount = Math.min(filled.length, Math.max(2, Math.min(15, Math.floor(chartWidth / 56))));
  // Always label the endpoints, even when the window is not divisible by the tick interval.
  const labelIndices = new Set(Array.from({ length: labelCount }, (_, i) =>
    Math.round(i * (filled.length - 1) / Math.max(1, labelCount - 1))));
  const barMaxWidth = days <= 7 ? 24 : days <= 30 ? 16 : 8;
  // Column centers in percent of the chart width, so the SVG overlay can use a
  // squashed 100x100 viewBox and still land on the right day.
  const linePoints = (values: number[]) =>
    values
      .map((value, index) => {
        const x = (((index + 0.5) / values.length) * 100).toFixed(3);
        const y = (100 - (value / max) * 100).toFixed(3);
        return `${x},${y}`;
      })
      .join(" ");
  const points = linePoints(filled.map((entry) => entry.value));
  const moveFocus = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = event.key === "ArrowRight" ? Math.min(index + 1, filled.length - 1)
      : event.key === "ArrowLeft" ? Math.max(index - 1, 0)
      : event.key === "Home" ? 0
      : event.key === "End" ? filled.length - 1 : null;
    if (event.key === "Escape") setTip(null);
    if (next === null) return;
    event.preventDefault();
    chartRef.current?.querySelectorAll<HTMLButtonElement>("[data-day]")[next]?.focus();
  };
  return (
    <div className="usage-chart-body">
      <div className="usage-chart-yaxis">
        <span style={{ bottom: "0%" }}>0</span>
        {ticks.map((tick, index) => (
          <span key={tick} style={{ bottom: `${((index + 1) / ticks.length) * 100}%` }}>
            <UsageNumber value={tick} />
          </span>
        ))}
      </div>
      <div className="usage-chart" data-dense={chartWidth / days < 40 || undefined} role="group" aria-label={t.usage.dailyTitle} ref={chartRef}>
        {filled.map((entry, index) => (
          <button
            className="usage-chart-day"
            type="button"
            data-day={entry.day}
            key={entry.day}
            tabIndex={index === (tabStop < 0 ? filled.length - 1 : tabStop) ? 0 : -1}
            aria-label={`${entry.day}, ${label}: ${formatNumber(entry.value)}`}
            aria-describedby={entry.tokens && tip?.entry === entry ? detailsId : undefined}
            onFocus={(event) => { setFocusedDay(entry.day); setTip({ anchor: event.currentTarget, entry }); }}
            onBlur={() => setTip(null)}
            onClick={(event) => setTip({ anchor: event.currentTarget, entry })}
            onKeyDown={(event) => moveFocus(event, index)}
            onMouseEnter={(event) => setTip({ anchor: event.currentTarget, entry })}
            onMouseLeave={() => setTip(null)}
          >
            <span className="usage-chart-bars" aria-hidden="true">
              {mode === "bars" ? (
                <span
                  className="usage-chart-bar"
                  style={{
                    height: `${Math.max(entry.value > 0 ? 2 : 0, (entry.value / max) * 100)}%`,
                    maxWidth: barMaxWidth,
                    animationDelay: `${Math.min(index * 14, 420)}ms`
                  }}
                />
              ) : null}
            </span>
            <span className="usage-chart-label" aria-hidden="true">
              {labelIndices.has(index) ? entry.day.slice(5) : ""}
            </span>
          </button>
        ))}
      </div>
      {mode === "line" ? (
        <>
          <svg
            aria-hidden="true"
            className="usage-chart-lines"
            preserveAspectRatio="none"
            viewBox="0 0 100 100"
          >
            <polyline
              points={points}
              ref={polylineRef}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {days <= 30 ? (
            <div aria-hidden="true" className="usage-chart-points">
              {filled.map((entry, index) => {
                const x = ((index + 0.5) / filled.length) * 100;
                return (
                  <i
                    key={entry.day}
                    className="usage-chart-point"
                    style={{ left: `${x}%`, top: `${100 - (entry.value / max) * 100}%` }}
                  />
                );
              })}
            </div>
          ) : null}
        </>
      ) : null}
      {tip && <DailyTooltip tip={tip} label={label} detailsId={detailsId} />}
    </div>
  );
}

export type ChartMode = "bars" | "line";

export type ChartControls = {
  mode: ChartMode;
  onModeChange: (mode: ChartMode) => void;
};

export function UsageChartSection({ period, daily, label, mode, onModeChange }: ChartControls & {
  period: ActivityPeriod;
  daily: DailyPoint[];
  label: string;
}) {
  const { usage: t } = useUiText();
  return (
    <section className="usage-section usage-chart-section">
      <div className="usage-chart-head">
        <h3>{t.dailyTitle}</h3>
        <SegmentedControl size="sm" className="usage-chart-side" label={t.chartModeAria} value={mode}
          options={[{ value: "bars", label: t.chartModeBars }, { value: "line", label: t.chartModeLine }]}
          onChange={onModeChange} />
      </div>
      <UsageDailyChart daily={daily} days={period.days} endDay={period.end_day} mode={mode} label={label} />
    </section>
  );
}

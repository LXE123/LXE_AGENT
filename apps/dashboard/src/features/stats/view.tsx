import type { ReactNode } from "react";
import {
  ArrowDownToLine, ArrowUpFromLine, BookOpen, CalendarDays, CheckCircle2, Clock, Coins,
  Database, Files, Images, Layers, MessagesSquare, MousePointerClick, Timer, TriangleAlert, Wrench,
  type LucideIcon,
} from "lucide-react";
import type { useActivityQuery } from "../../api/queries";
import { formatDate, formatDurationMs, formatNumber } from "../../shared/format";
import { ICON } from "../../shared/icon-size";
import { useUiText } from "../../shared/i18n";
import { observeActivity } from "../../shared/motion";
import { UsageChartSection, type ChartControls } from "./UsageDailyChart";
import { ImageUsageTable } from "./ImageUsageTable";
import { DaysTable, ModelsTable, ToolsTable, SkillsTable } from "./ActivityTables";

const SKELETON_BAR_HEIGHTS = [42, 68, 30, 82, 56, 74, 46, 88, 60, 36, 70, 52];

export function StatsSkeleton() {
  const t = useUiText();
  return (
    <div ref={observeActivity} className="usage-page usage-skeleton" aria-busy="true" aria-label={t.usage.loading}>
      <div className="usage-summary-strip">
        {Array.from({ length: 4 }, (_, index) => (
          <div className="usage-skel-cell" key={index}>
            <span className="usage-skel-block usage-skel-label" />
            <span className="usage-skel-block usage-skel-value" />
          </div>
        ))}
      </div>
      <div className="usage-section usage-skel-chart">
        <span className="usage-skel-block usage-skel-title" />
        <div className="usage-skel-bars">
          {SKELETON_BAR_HEIGHTS.map((height, index) => (
            <span
              className="usage-skel-bar"
              key={index}
              style={{ height: `${height}%`, animationDelay: `${index * 70}ms` }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

type ActivityData = NonNullable<ReturnType<typeof useActivityQuery>["data"]>;
type Metric = { label: string; value: number | string; icon: LucideIcon; danger?: boolean };

function Summary({ metrics }: { metrics: Metric[] }) {
  const { usage } = useUiText();
  return <div className="usage-summary-strip" data-count={metrics.length} aria-label={usage.title}>
    {metrics.map(({ label, value, icon: Icon, danger }) => {
      const display = typeof value === "number" ? formatNumber(value) : value;
      return <div className={danger ? "usage-summary-item tone-danger" : "usage-summary-item"} key={label}>
        <span className="usage-summary-label"><Icon size={ICON.sm} aria-hidden="true" />{label}</span>
        <strong className="usage-summary-value" title={display}>{display}</strong>
      </div>;
    })}
  </div>;
}

function Details({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return <section className="usage-details">
    <div className="usage-details-head"><h3>{title}</h3><span>{hint}</span></div>
    {children}
  </section>;
}

function sum<K extends string>(rows: ReadonlyArray<Record<K, number>>, key: K) {
  return rows.reduce((total, row) => total + row[key], 0);
}

export function StatsView({ data, ...chart }: { data: ActivityData } & ChartControls) {
  const { usage: t, stats } = useUiText();
  switch (data.tab) {
    case "overview": {
      const { totals } = data;
      return <>
        <Summary metrics={[
          { label: t.totalsTurns, value: totals.turns, icon: MessagesSquare },
          { label: t.activeDays, value: totals.active_days, icon: CalendarDays },
          { label: t.totalsErrorTurns, value: totals.error_turns, icon: TriangleAlert, danger: totals.error_turns > 0 },
          { label: t.totalsToolCalls, value: totals.tool_calls, icon: Wrench },
        ]} />
        <UsageChartSection<typeof data.daily[number]> data={data} {...chart} metrics={[
          { value: "turns", label: t.totalsTurns }, { value: "error_turns", label: t.totalsErrorTurns },
          { value: "tool_calls", label: t.totalsToolCalls },
        ]} />
        <Details title={t.dailyDetails} hint={t.overviewHint}><DaysTable rows={data.daily} /></Details>
      </>;
    }
    case "models": {
      const { items } = data;
      return <>
        <Summary metrics={[
          { label: stats.apiCalls, value: sum(items, "llm_calls"), icon: MousePointerClick },
          { label: t.totalsTokens, value: sum(items, "total_tokens"), icon: Coins },
          { label: t.nonCached, value: sum(items, "input_tokens"), icon: ArrowDownToLine },
          { label: t.output, value: sum(items, "output_tokens"), icon: ArrowUpFromLine },
          { label: t.cacheRead, value: sum(items, "cache_read_input_tokens"), icon: Database },
          { label: t.cacheWrite, value: sum(items, "cache_creation_input_tokens"), icon: Layers },
        ]} />
        <UsageChartSection<typeof data.daily[number]> data={data} {...chart} metrics={[
          { value: "total_tokens", label: t.totalsTokens }, { value: "llm_calls", label: stats.apiCalls },
          { value: "input_tokens", label: t.nonCached }, { value: "output_tokens", label: t.output },
          { value: "cache_read_input_tokens", label: t.cacheRead }, { value: "cache_creation_input_tokens", label: t.cacheWrite },
        ]} />
        <Details title={t.modelsTable} hint={t.modelsHint}><ModelsTable rows={items} /></Details>
      </>;
    }
    case "images": {
      const { totals } = data;
      return <>
        <Summary metrics={[
          { label: t.generatedImages, value: totals.generated_images, icon: Images },
          { label: t.inputImages, value: totals.input_images, icon: Files },
          { label: stats.apiCalls, value: totals.calls, icon: MousePointerClick },
          { label: t.columnAvgDuration, value: formatDurationMs(totals.duration_ms / totals.calls), icon: Timer },
        ]} />
        <UsageChartSection<typeof data.daily[number]> data={data} {...chart} metrics={[
          { value: "generated_images", label: t.generatedImages }, { value: "input_images", label: t.inputImages },
          { value: "calls", label: stats.apiCalls },
        ]} />
        <Details title={t.imagesTable} hint={t.imagesHint}><ImageUsageTable rows={data.items} /></Details>
      </>;
    }
    case "tools": {
      const calls = sum(data.items, "calls");
      const errors = sum(data.items, "errors");
      return <>
        <Summary metrics={[
          { label: t.totalsToolCalls, value: calls, icon: Wrench },
          { label: t.columnErrors, value: errors, icon: TriangleAlert, danger: errors > 0 },
          { label: t.successRate, value: calls ? `${Number(((calls - errors) * 100 / calls).toFixed(2))}%` : "—", icon: CheckCircle2 },
          { label: t.columnAvgDuration, value: calls ? formatDurationMs(sum(data.items, "duration_ms") / calls) : "—", icon: Timer },
        ]} />
        <UsageChartSection<typeof data.daily[number]> data={data} {...chart} metrics={[
          { value: "calls", label: t.columnCalls }, { value: "errors", label: t.columnErrors },
        ]} />
        <Details title={t.toolsTable} hint={t.toolsHint}><ToolsTable rows={data.items} /></Details>
      </>;
    }
    case "skills": {
      const { items } = data;
      const last = items.reduce((time, item) => Math.max(time, item.last_used_at), 0);
      return <>
        <Summary metrics={[
          { label: t.uses, value: sum(items, "uses"), icon: MousePointerClick },
          { label: t.totalsReads, value: sum(items, "activations"), icon: BookOpen },
          { label: t.skillCount, value: items.length, icon: Layers },
          { label: t.lastActivity, value: formatDate(last), icon: Clock },
        ]} />
        <UsageChartSection<typeof data.daily[number]> data={data} {...chart} metrics={[
          { value: "uses", label: t.uses }, { value: "activations", label: t.totalsReads },
        ]} />
        <Details title={t.skillsTable} hint={t.skillsHint}><SkillsTable rows={items} /></Details>
      </>;
    }
  }
}

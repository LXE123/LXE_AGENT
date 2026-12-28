import { observeActivity } from "../../shared/motion";
import { EmptyState } from "../../shared/ui/feedback";
import { SegmentedControl } from "../../shared/ui/choice";
import { Table } from "../../shared/ui/table";
import { Notice } from "../../shared/ui/notice";
import { useState } from "react";
import { Inbox, BookOpen, Coins, Images, MessagesSquare, TriangleAlert, Wrench } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { ICON } from "../../shared/icon-size";
import {
  queryError,
  useSkillStatsQuery,
  useStatsOverviewQuery,
  useToolStatsQuery,
} from "../../api/queries";
import { FailureCount } from "../../shared/components";
import { formatDate, formatDurationMs, formatNumber } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import { UsageChartSection } from "./UsageDailyChart";
import { ImageUsageTable } from "./ImageUsageTable";

export const USAGE_RANGE_OPTIONS = [7, 30, 90];

const SKELETON_BAR_HEIGHTS = [42, 68, 30, 82, 56, 74, 46, 88, 60, 36, 70, 52];

function StatsSkeleton() {
  const t = useUiText();
  return (
    <div ref={observeActivity} className="usage-page usage-skeleton" aria-busy="true" aria-label={t.usage.loading}>
      <span className="usage-skel-block usage-skel-range" />
      <div className="usage-summary-strip">
        {Array.from({ length: 6 }, (_, index) => (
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

export function StatsView({ enabled = true }: { enabled?: boolean }) {
  const t = useUiText();
  const [days, setDays] = useState(30);
  const [chartMode, setChartMode] = useState<"bars" | "line">("bars");
  const overviewQuery = useStatsOverviewQuery(days, enabled);
  const skillStatsQuery = useSkillStatsQuery(days, enabled);
  const toolStatsQuery = useToolStatsQuery(days, enabled);
  const overview = overviewQuery.data;
  const skillStats = skillStatsQuery.data?.items ?? [];
  const toolStats = toolStatsQuery.data?.items ?? [];
  const loading = !overview
    && (overviewQuery.isPending || skillStatsQuery.isPending || toolStatsQuery.isPending);
  const firstError = overviewQuery.error || skillStatsQuery.error || toolStatsQuery.error;
  const error = !overview ? queryError(firstError) : "";
  const backgroundError = [overviewQuery, skillStatsQuery, toolStatsQuery]
    .find((current) => current.isRefetchError)?.error;
  const refreshing = [overviewQuery, skillStatsQuery, toolStatsQuery]
    .some((current) => current.isFetching && !current.isPending);

  if (!enabled) {
    return <EmptyState icon={Inbox}>{t.conversation.unavailable}</EmptyState>;
  }
  if (loading) {
    return <StatsSkeleton />;
  }
  if (error) {
    return <Notice tone="danger">{t.common.errorPrefix(t.usage.errorLabel, error)}</Notice>;
  }
  const rangeControl = (
    <SegmentedControl className="usage-range" label={t.usage.rangeAria} value={String(days)}
      options={USAGE_RANGE_OPTIONS.map(option => ({ value: String(option), label: t.usage.rangeDays(String(option)) }))}
      onChange={value => setDays(Number(value))} />
  );
  if (!overview || (!overview.totals.turns && !overview.images?.length)) {
    return (
      <div className="usage-page">
        {rangeControl}
        <EmptyState icon={Inbox}>{t.usage.empty}</EmptyState>
      </div>
    );
  }

  const totals = overview.totals;
  const dangerTone = (value: number) => (value > 0 ? "tone-danger" : "tone-zero");
  const totalCards: Array<{ label: string; value: string; tone: string; icon: LucideIcon }> = [
    { label: t.usage.totalsTurns, value: formatNumber(totals.turns), tone: "", icon: MessagesSquare },
    { label: t.usage.totalsErrorTurns, value: formatNumber(totals.error_turns), tone: dangerTone(totals.error_turns), icon: TriangleAlert },
    { label: t.usage.totalsToolCalls, value: formatNumber(totals.tool_calls), tone: "", icon: Wrench },
    { label: t.usage.totalsReads, value: formatNumber(totals.skill_activations ?? 0), tone: "", icon: BookOpen },
    { label: t.usage.totalsTokens, value: formatNumber(totals.input_tokens + totals.output_tokens), tone: "", icon: Coins },
    { label: t.usage.generatedImages, value: formatNumber(totals.generated_images ?? 0), tone: "", icon: Images },
  ];

  return (
    <div className="usage-page">
      {backgroundError ? (
        <Notice tone="danger" className="dashboard-query-notice">
          {t.common.errorPrefix(t.errors.api, queryError(backgroundError))}
        </Notice>
      ) : refreshing ? (
        <div className="dashboard-refresh-indicator" role="status">{t.common.updating}</div>
      ) : null}
      {rangeControl}

      <div className="usage-summary-strip" aria-label={t.usage.title}>
        {totalCards.map((card) => (
          <div className={card.tone ? `usage-summary-item ${card.tone}` : "usage-summary-item"} key={card.label}>
            <span className="usage-summary-label">
              <card.icon size={ICON.sm} strokeWidth={2} aria-hidden="true" />
              {card.label}
            </span>
            <strong className="usage-summary-value">{card.value}</strong>
          </div>
        ))}
      </div>

      <UsageChartSection daily={overview.daily} days={days} chartMode={chartMode} setChartMode={setChartMode} />

      <div className="usage-breakdowns">
        {overview.images?.length ? (
          <ImageUsageTable rows={overview.images} total={totals.generated_images ?? 0} />
        ) : null}
        {skillStats.length ? (
          <details className="usage-section usage-breakdown">
            <summary>
              <span>{t.usage.skillsTitle}</span>
              <small>{t.common.countItems(formatNumber(skillStats.length), t.usage.skillsTitle)}</small>
            </summary>
            <Table label={t.usage.skillsTitle} minWidth={720} stickyHeader maxHeight={360}>
              <thead>
                <tr>
                  <th scope="col">{t.usage.columnName}</th>
                  <th scope="col" data-numeric>{t.usage.columnActivations}</th>
                  <th scope="col">{t.usage.columnLastUsed}</th>
                </tr>
              </thead>
              <tbody>
                {skillStats.map((skill) => (
                  <tr key={skill.name}>
                    <td title={skill.name}>{t.skillDisplayName(skill.name, skill.name_zh)}</td>
                    <td data-numeric>{formatNumber(skill.activations)}</td>
                    <td>{formatDate(skill.last_used_at)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </details>
        ) : null}

        {toolStats.length ? (
          <details className="usage-section usage-breakdown">
            <summary>
              <span>{t.usage.toolsTitle}</span>
              <small>{t.common.countItems(formatNumber(toolStats.length), t.usage.toolsTitle)}</small>
            </summary>
            <Table label={t.usage.toolsTitle} minWidth={720} stickyHeader maxHeight={360}>
              <thead>
                <tr>
                  <th scope="col">{t.usage.columnName}</th>
                  <th scope="col" data-numeric>{t.usage.columnCalls}</th>
                  <th scope="col" data-numeric>{t.usage.columnErrors}</th>
                  <th scope="col" data-numeric>{t.usage.columnTurns}</th>
                  <th scope="col" data-numeric>{t.usage.columnAvgDuration}</th>
                  <th scope="col">{t.usage.columnLastUsed}</th>
                </tr>
              </thead>
              <tbody>
                {toolStats.map((tool) => (
                  <tr key={tool.name}>
                    <td>{tool.name}</td>
                    <td data-numeric>{formatNumber(tool.calls)}</td>
                    <td data-numeric><FailureCount value={tool.errors} /></td>
                    <td data-numeric>{formatNumber(tool.turns)}</td>
                    <td data-numeric>{formatDurationMs(tool.calls > 0 ? tool.duration_ms / tool.calls : 0)}</td>
                    <td>{formatDate(tool.last_used_at)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </details>
        ) : null}
      </div>
    </div>
  );
}

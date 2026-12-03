import { Notice } from "../../shared/ui/notice";
import { LoadingState } from "../../shared/ui/feedback";
import { SegmentedControl } from "../../shared/ui/choice";
import { useMemo, useState } from "react";
import type { CSSProperties } from "react";
import "./conversation-theme.css";

import { formatCompactNumber, formatNumber } from "../../shared/format";
import { queryError, useStatsOverviewQuery } from "../../api/queries";
import { usageSummary } from "../stats/summary";
import { useUiText } from "../../shared/i18n";
import type { UiText } from "../../shared/i18n";
import type { HeatmapCell, UsageSummary } from "../stats/summary";

type Range = "7" | "30" | "90";

// The graph is not a view of the selected range: it always shows the same
// stretch of history, so switching the range moves the numbers without the
// picture underneath them jumping to a different shape.
//
// Twenty-six whole weeks. The width is fixed by the tile row above, so the day
// count is what sets the cell size: more days means smaller cells and a shorter
// panel, and a multiple of seven keeps the last column from ending ragged.
const HEATMAP_DAYS = 26 * 7;

// Seven rows means a column is a week, and the count drives the aspect ratio
// that keeps a day square as the column resizes.
const HEATMAP_ROWS = 7;

function Heatmap({ cells }: { cells: HeatmapCell[] }) {
  const t = useUiText();
  const columns = Math.max(1, Math.ceil(cells.length / HEATMAP_ROWS));
  return (
    <div
      aria-label={t.welcome.heatmapAria}
      className="welcome-heatmap"
      role="img"
      style={{ "--heatmap-columns": columns } as CSSProperties}
    >
      {cells.map((cell) => (
        <span
          className="welcome-heatmap-cell"
          data-level={cell.level}
          key={cell.day}
          title={t.welcome.heatmapDay(cell.day, formatNumber(cell.turns))}
        />
      ))}
    </div>
  );
}

function metricCards(t: UiText, summary: UsageSummary): { label: string; value: string }[] {
  return [
    { label: t.welcome.turns, value: formatCompactNumber(summary.turns) },
    { label: t.usage.totalsReads, value: formatCompactNumber(summary.reads) },
    { label: t.welcome.toolCalls, value: formatCompactNumber(summary.toolCalls) },
    { label: t.welcome.activeDays, value: t.welcome.days(formatNumber(summary.activeDays)) },
    { label: t.welcome.currentStreak, value: t.welcome.days(formatNumber(summary.currentStreak)) },
    {
      label: t.welcome.peakHour,
      value: summary.peakHour === null
        ? "—"
        : t.welcome.hour(`${summary.peakHour}`.padStart(2, "0")),
    },
  ];
}

export function ConversationWelcome({ enabled = true }: { enabled?: boolean }) {
  const t = useUiText();
  const [range, setRange] = useState<Range>("30");
  const overviewQuery = useStatsOverviewQuery(Number(range), enabled);
  const historyQuery = useStatsOverviewQuery(HEATMAP_DAYS, enabled);
  const summary = useMemo(() => usageSummary(overviewQuery.data), [overviewQuery.data]);
  const history = useMemo(() => usageSummary(historyQuery.data), [historyQuery.data]);
  const error = queryError(overviewQuery.error || historyQuery.error);

  return (
    <section className="conversation-welcome">
      <header className="welcome-heading">
        <div>
          <h2>{t.welcome.greetingAnonymous}</h2>
          <p>{t.welcome.subtitle}</p>
        </div>
      </header>

      <div className="welcome-panel conversation-chrome-theme">
        <div className="welcome-panel-head">
          <span className="welcome-panel-title">{t.nav.usage}</span>
          <SegmentedControl size="sm" label={t.welcome.rangeAria} value={range}
            options={[{ value: "7", label: t.welcome.range7 }, { value: "30", label: t.welcome.range30 }, { value: "90", label: t.welcome.range90 }]}
            onChange={setRange} />
        </div>

        {error ? (
          <Notice tone="danger">{error}</Notice>
        ) : !summary ? (
          <LoadingState>{t.welcome.loading}</LoadingState>
        ) : (
          <div className="welcome-body">
            <dl className="welcome-metrics">
              {metricCards(t, summary).map((card) => (
                <div key={card.label}>
                  <dt>{card.label}</dt>
                  <dd title={card.value}>{card.value}</dd>
                </div>
              ))}
            </dl>
            {history ? <Heatmap cells={history.heatmap} /> : null}
          </div>
        )}
      </div>
    </section>
  );
}

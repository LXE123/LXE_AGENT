import { useState } from "react";
import { Inbox } from "lucide-react";
import { queryError, useActivityQuery, type ActivityTab, type UsageSource } from "../../api/queries";
import { formatNumber } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import { SegmentedControl } from "../../shared/ui/choice";
import { EmptyState } from "../../shared/ui/feedback";
import { Notice } from "../../shared/ui/notice";
import { Tabs } from "../../shared/ui/tabs";
import { StatsSkeleton, StatsView } from "./view";
import type { ChartMode } from "./UsageDailyChart";
import "./activity.css";

export function ActivityPage({ enabled }: { enabled: boolean }) {
  const t = useUiText();
  const u = t.usage;
  const [tab, setTab] = useState<ActivityTab>("models");
  const [days, setDays] = useState(30);
  const [source, setSource] = useState<UsageSource>("all");
  const [mode, setMode] = useState<ChartMode>("bars");
  const { summary, detail } = useActivityQuery(tab, days, source, enabled);
  const totals = summary.data;
  const data = detail.data;
  const period = data ?? totals;
  const error = summary.error ?? detail.error;
  // A new record may arrive between refreshes. Match the selected total
  // to the visible series, keeping the other two totals from the summary.
  const tokens = data?.tab === "models" ? data.daily.reduce((sum, row) => sum + row.total_tokens, 0)
    : tab === "models" && source !== "all" ? undefined : totals?.total_tokens;
  const uses = data?.tab === "skills" ? data.daily.reduce((sum, row) => sum + row.uses, 0) : totals?.skill_uses;
  const images = data?.tab === "images" ? data.totals.generated_images
    : tab === "images" && source !== "all" ? undefined : totals?.generated_images;

  function metric(id: ActivityTab, label: string, value: number | undefined, unit = "") {
    const short = value === undefined ? "—" : u.formatCount(value);
    const exact = value === undefined ? "—" : formatNumber(value);
    return {
      id, label,
      tooltip: short === exact ? undefined : [exact, unit].filter(Boolean).join(" "),
      adornment: <span className="usage-summary-value">
        <strong>{short}</strong>
        {value !== undefined && unit && <small>{unit}</small>}
      </span>,
    };
  }

  return (
    <section className="workspace-view">
      <header className="workspace-view-header">
        <h1>{t.nav.activity}</h1>
        <div className="usage-period">
          {period && <span>{period.start_day} – {period.end_day}</span>}
          <SegmentedControl className="usage-range" label={u.rangeAria} value={String(days)}
            options={[7, 30, 90].map(option => ({ value: String(option), label: u.rangeDays(String(option)) }))}
            onChange={value => setDays(Number(value))} />
        </div>
      </header>
      <div className="workspace-view-content">
        <Tabs<ActivityTab> variant="metrics" label={u.title} value={tab}
          onValueChange={value => { setTab(value); setSource("all"); }}
          items={[
            metric("models", u.tokensTitle, tokens),
            metric("skills", u.skillsTitle, uses, u.skillUnit(uses)),
            metric("images", u.imagesTitle, images, u.imageUnit(images)),
          ]}>
          <div className="usage-page">
            {tab !== "skills" && <div className="usage-source">
              <span>{u.source}</span>
              <SegmentedControl size="sm" label={u.source} value={source} onChange={setSource}
                options={[{ value: "all", label: u.all }, { value: "company", label: u.company }, { value: "personal", label: u.personal },
                  { value: "unknown", label: u.unknown }]} />
            </div>}
            {error ? <Notice tone="danger">
              {t.common.errorPrefix(u.errorLabel, queryError(error))}
            </Notice> : summary.isRefetching || detail.isRefetching
              ? <div className="dashboard-refresh-indicator" role="status">{t.common.updating}</div> : null}
            {!enabled ? <EmptyState icon={Inbox}>{t.conversation.unavailable}</EmptyState>
              : detail.isPending ? <StatsSkeleton />
              : data && <StatsView key={tab} data={data} mode={mode} onModeChange={setMode} />}
          </div>
        </Tabs>
      </div>
    </section>
  );
}

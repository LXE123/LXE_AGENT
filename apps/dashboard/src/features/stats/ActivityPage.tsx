import { useState } from "react";
import { Inbox } from "lucide-react";
import { queryError, useActivityQuery, type ActivityTab, type ImageSource } from "../../api/queries";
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
  const [tab, setTab] = useState<ActivityTab>("overview");
  const [days, setDays] = useState(30);
  const [source, setSource] = useState<ImageSource>("all");
  const [mode, setMode] = useState<ChartMode>("bars");
  const [metrics, setMetrics] = useState<Partial<Record<ActivityTab, string>>>({});
  const query = useActivityQuery(tab, days, source, enabled);
  const data = query.data;

  return (
    <section className="workspace-view">
      <header className="workspace-view-header">
        <h1>{t.nav.activity}</h1>
        <div className="usage-period">
          {data && <span>{u.localDays} · {data.start_day} – {data.end_day}</span>}
          <SegmentedControl className="usage-range" label={u.rangeAria} value={String(days)}
            options={[7, 30, 90].map(option => ({ value: String(option), label: u.rangeDays(String(option)) }))}
            onChange={value => setDays(Number(value))} />
        </div>
      </header>
      <div className="workspace-view-content">
        <Tabs<ActivityTab> label={u.title} value={tab} onValueChange={setTab} items={[
          { id: "overview", label: u.overview }, { id: "models", label: u.modelsTitle },
          { id: "images", label: u.imagesTitle }, { id: "tools", label: u.toolsTitle }, { id: "skills", label: u.skillsTitle },
        ]}>
          <div className="usage-page">
            {tab === "images" && <div className="usage-source">
              <span>{u.source}</span>
              <SegmentedControl size="sm" label={u.source} value={source} onChange={setSource}
                options={[{ value: "all", label: u.all }, { value: "company", label: u.company }, { value: "personal", label: u.personal }]} />
            </div>}
            {query.error ? <Notice tone="danger">
              {t.common.errorPrefix(u.errorLabel, queryError(query.error))}
            </Notice> : query.isRefetching ? <div className="dashboard-refresh-indicator" role="status">{t.common.updating}</div> : null}
            {!enabled ? <EmptyState icon={Inbox}>{t.conversation.unavailable}</EmptyState>
              : query.isPending ? <StatsSkeleton />
              : data && (data.daily.length
                ? <StatsView key={tab} data={data} mode={mode} onModeChange={setMode}
                    selected={metrics[tab] ?? ""} onSelect={value => setMetrics(current => ({ ...current, [tab]: value }))} />
                : <EmptyState icon={Inbox}>{u.empty}</EmptyState>)}
          </div>
        </Tabs>
      </div>
    </section>
  );
}

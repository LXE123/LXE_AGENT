import type { ReactNode } from "react";
import { Inbox } from "lucide-react";
import type { useActivityQuery } from "../../api/queries";
import { useUiText } from "../../shared/i18n";
import { observeActivity } from "../../shared/motion";
import { EmptyState } from "../../shared/ui/feedback";
import { UsageChartSection, type ChartControls } from "./UsageDailyChart";
import { ImageUsageTable } from "./ImageUsageTable";
import { ModelsTable, SkillsTable } from "./ActivityTables";

const SKELETON_BAR_HEIGHTS = [42, 68, 30, 82, 56, 74, 46, 88, 60, 36, 70, 52];

export function StatsSkeleton() {
  const t = useUiText();
  return (
    <div ref={observeActivity} className="usage-page usage-skeleton" aria-busy="true" aria-label={t.usage.loading}>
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

type ActivityData = NonNullable<ReturnType<typeof useActivityQuery>["detail"]["data"]>;

function Details({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return <section className="usage-details">
    <div className="usage-details-head"><h3>{title}</h3><span>{hint}</span></div>
    {children}
  </section>;
}

export function StatsView({ data, ...chart }: { data: ActivityData } & ChartControls) {
  const { usage: t } = useUiText();
  const empty = <EmptyState icon={Inbox}>{t.empty}</EmptyState>;
  if (!data.daily.length) return empty;
  switch (data.tab) {
    case "models":
      return <>
        <UsageChartSection {...chart} period={data} label={t.tokensTitle}
          daily={data.daily.map(row => ({ day: row.day, value: row.total_tokens, tokens: row }))} />
        <Details title={t.modelsTable} hint={t.modelsHint}><ModelsTable rows={data.items} /></Details>
      </>;
    case "skills": {
      const rows = data.items.filter(item => item.uses > 0);
      if (!rows.length) return empty;
      return <>
        <UsageChartSection {...chart} period={data} label={t.skillsTitle}
          daily={data.daily.map(row => ({ day: row.day, value: row.uses }))} />
        <Details title={t.skillsTable} hint={t.skillsHint}><SkillsTable rows={rows} /></Details>
      </>;
    }
    case "images":
      return <>
        <UsageChartSection {...chart} period={data} label={t.generatedImages}
          daily={data.daily.map(row => ({ day: row.day, value: row.generated_images }))} />
        <Details title={t.imagesTable} hint={t.imagesHint}><ImageUsageTable rows={data.items} /></Details>
      </>;
  }
}

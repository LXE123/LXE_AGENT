import { useEffect, useMemo, useState } from "react";
import type { ModelPayload } from "../../api/payloads";
import { formatNumber } from "../../shared/format";
import { useUiText } from "../../shared/i18n";
import { ICON } from "../../shared/icon-size";
import { EmptyState } from "../../shared/ui/feedback";
import { CredentialSourceIcon, ModelProviderCard } from "./ModelProviderCard";
import { groupModelsByProvider, reconcileShowcaseSelections, type CredentialSource, type ShowcaseProviderGroup } from "./model";

function ModelSourceSection({
  groups, current, source, title, hint,
}: {
  groups: ShowcaseProviderGroup[];
  current: ModelPayload | null;
  source: CredentialSource;
  title: string;
  hint: string;
}) {
  const t = useUiText();
  const [showcaseSelections, setShowcaseSelections] = useState<Record<string, string>>(() =>
    reconcileShowcaseSelections(groups, current));
  useEffect(() => {
    setShowcaseSelections(existing => reconcileShowcaseSelections(groups, current, existing));
  }, [current, groups]);

  return (
    <section className="models-source-section" data-model-source={source} aria-labelledby={`models-${source}-title`}>
      <header className="models-source-heading">
        <div className="models-source-heading-row">
          <h2 id={`models-${source}-title`}><CredentialSourceIcon source={source} size={ICON.lg} />{title}</h2>
          <p className="models-source-counts">
            <span><strong>{formatNumber(groups.length)}</strong> {t.models.providers}</span>
            <span><strong>{formatNumber(groups.reduce((count, group) => count + group.variants.length, 0))}</strong> {t.models.variants}</span>
          </p>
        </div>
        <p>{hint}</p>
      </header>
      {source === "cloud" && groups.length === 0 ? (
        <EmptyState role="status">{t.models.cloudModelsEmpty}</EmptyState>
      ) : null}
      <div className="grid-list models-grid models-showcase-grid">
        {groups.map(group => (
          <ModelProviderCard key={group.key} group={group} current={current} title={title}
            selection={showcaseSelections[group.key]}
            onSelect={model => setShowcaseSelections(existing => ({ ...existing, [group.key]: model }))} />
        ))}
      </div>
    </section>
  );
}

export function ModelsView({ models, current }: { models: ModelPayload[]; current: ModelPayload | null }) {
  const t = useUiText();
  const sections = useMemo(() => {
    const groups = groupModelsByProvider(models);
    return (["cloud", "local"] as const).map(source => ({ source, groups: groups.filter(group => group.credentialSource === source) }));
  }, [models]);
  const titles = { cloud: t.models.cloudModels, local: t.models.localModels };
  return (
    <div className="models-page models-showcase-page">
      {sections.map(({ source, groups }) => <ModelSourceSection key={source} source={source} groups={groups} current={current}
        title={titles[source]} hint={source === "cloud" ? t.models.cloudModelsHint : t.models.localModelsHint} />)}
    </div>
  );
}

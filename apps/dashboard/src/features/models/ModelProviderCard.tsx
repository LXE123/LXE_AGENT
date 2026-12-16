import { Tooltip } from "../../shared/ui/tooltip";
import { EmptyState } from "../../shared/ui/feedback";
import { Field, Select } from "../../shared/ui/field";
import { Check, Cloud, HardDrive, Sparkles } from "lucide-react";

import { Badge } from "../../shared/ui/badge";
import { ICON } from "../../shared/icon-size";
import { formatCompactNumber, formatNumber } from "../../shared/format";
import { ProviderBrandMark } from "../../shared/ui/provider-brand-mark";
import {
  isCurrentProvider,
  modelDisabledReasonLabel,
  modelThinkingLevelLabel,
  modelWithOption,
} from "./model";
import { useUiText } from "../../shared/i18n";
import type { CredentialSource, ShowcaseProviderGroup } from "./model";
import type { UiText } from "../../shared/i18n";
import type { ModelPayload } from "../../api/payloads";

function CompactTokenMetric({ value }: { value: number }) {
  const exactValue = formatNumber(value);
  return (
    <dd aria-label={exactValue} title={exactValue}>
      {formatCompactNumber(value)}
    </dd>
  );
}

export function CredentialSourceIcon({ source, size }: { source: CredentialSource; size: number }) {
  return source === "cloud" ? <Cloud aria-hidden size={size} /> : <HardDrive aria-hidden size={size} />;
}

function credentialSourceName(t: UiText, source: CredentialSource): string {
  return source === "cloud" ? t.models.credentialCloud : t.models.credentialLocal;
}

function CredentialChip({ model }: { model: ModelPayload }) {
  const t = useUiText();
  const source = model.credential_source;
  const configured = source === "cloud" ? model.selectable : model.configured;
  return (
    <Tooltip content={source === "cloud" ? t.models.credentialCloudHint : t.models.credentialLocalHint}>
      <span role="group" aria-label={credentialSourceName(t, source)} tabIndex={0} className="model-source-chip" data-source={source}>
        <CredentialSourceIcon source={source} size={ICON.xs} />
        {credentialSourceName(t, source)}
        <span className={`model-source-chip-state ${configured ? "configured" : "unconfigured"}`}>
          {source === "cloud"
            ? configured ? t.models.available : t.models.unavailable
            : configured ? t.models.configured : t.models.unconfigured}
        </span>
      </span>
    </Tooltip>
  );
}

function ThinkingSpec({ model, current }: { model: ModelPayload; current: boolean }) {
  const t = useUiText();
  const levels = model.thinking_levels || [];
  const activeLevel = current ? model.thinking_state?.level : "";
  const managed = model.capabilities.supports_thinking
    && model.thinking_request_style === "provider-managed"
    && levels.length === 0;
  return (
    <div className="model-showcase-thinking">
      <div className="model-showcase-thinking-label">
        <Sparkles aria-hidden size={ICON.sm} />
        <span>{t.models.thinking}</span>
      </div>
      {!model.capabilities.supports_thinking ? (
        <span className="model-showcase-readout">{t.common.notSupported}</span>
      ) : managed ? (
        <span className="model-showcase-readout">{t.models.providerManaged}</span>
      ) : levels.length ? (
        <div className="model-showcase-thinking-levels" aria-label={t.models.thinkingEffort}>
          {levels.map((level) => (
            <span
              aria-current={activeLevel === level ? "true" : undefined}
              className={activeLevel === level ? "active" : undefined}
              key={level}
            >
              {modelThinkingLevelLabel(model, level)}
            </span>
          ))}
        </div>
      ) : (
        <span className="model-showcase-readout">{t.common.yes}</span>
      )}
    </div>
  );
}

export function ModelProviderCard({ group, current, selection, title, onSelect }: {
  group: ShowcaseProviderGroup;
  current: ModelPayload | null;
  selection?: string;
  title: string;
  onSelect: (model: string) => void;
}) {
  const t = useUiText();
  const { provider, credentialSource, label } = group;
  const providerActive = isCurrentProvider(group, current);
  const displayedVariant = group.variants.find(variant => variant.option.model === selection) ?? group.variants[0];
  const displayedOption = displayedVariant?.option;
  const isCurrent = providerActive && current?.model === displayedOption?.model;
  const displayedModel = displayedVariant
    ? modelWithOption(displayedVariant.model, displayedVariant.option, isCurrent ? current?.thinking_state : undefined)
    : null;
  const selectId = `model-showcase-select-${credentialSource}-${provider}`;
  return (
    <article
      aria-current={providerActive ? "true" : undefined}
      className={`item-card model-card model-showcase-card ${providerActive ? "item-active" : ""}`}
      data-provider={provider}
      data-credential-source={credentialSource}
    >
      <div className="model-card-header">
        <div className="item-heading">
          <div className="item-icon"><ProviderBrandMark provider={provider} size={ICON.xl} /></div>
          <div className="model-heading-copy">
            <h3>{label}</h3>
            <span>{displayedModel?.api_style}</span>
          </div>
        </div>
        {providerActive ? <Badge tone="accent" icon={Check} className="model-current-badge">{t.models.inUse}</Badge> : null}
      </div>
      {displayedModel ? <div className="model-showcase-provider-state"><CredentialChip model={displayedModel} /></div> : null}
      <div className="model-showcase-variants">
        {displayedModel && displayedOption ? (
          <section aria-current={isCurrent ? "true" : undefined} className={`model-showcase-variant ${isCurrent ? "current" : ""}`}>
            <header className="model-showcase-variant-header">
              <Field id={selectId} label={t.models.displayVariant}>
                <Select
                  aria-label={`${title} · ${label} · ${t.models.displayVariant}`}
                  disabled={group.variants.length < 2}
                  onChange={event => onSelect(event.currentTarget.value)}
                  value={displayedOption.model}
                >
                  {group.variants.map(variant => (
                    <option key={variant.option.model} value={variant.option.model}>
                      {variant.option.display_name ?? variant.option.model}{providerActive && current?.model === variant.option.model ? ` · ${t.models.current}` : ""}
                    </option>
                  ))}
                </Select>
              </Field>
              {isCurrent ? <Badge tone="accent" icon={Check} className="model-variant-current">{t.models.current}</Badge> : null}
            </header>
            {credentialSource === "cloud" && !displayedModel.selectable ? (
              <p className="model-showcase-unavailable" role="status">
                {modelDisabledReasonLabel(t, displayedModel.disabled_reason, displayedModel.disabled_code) || t.models.unavailable}
              </p>
            ) : null}
            <dl className="model-showcase-metrics">
              <div><dt>{t.models.context}</dt><CompactTokenMetric value={displayedModel.capabilities.context_window_tokens} /></div>
              <div><dt>{t.models.output}</dt><CompactTokenMetric value={displayedModel.capabilities.max_tokens ?? displayedModel.capabilities.max_output_tokens ?? 0} /></div>
              <div><dt>{t.models.vision}</dt><dd className={displayedModel.capabilities.supports_vision ? "metric-positive" : undefined}>{displayedModel.capabilities.supports_vision ? t.common.yes : t.common.no}</dd></div>
            </dl>
            <ThinkingSpec current={isCurrent} model={displayedModel} />
          </section>
        ) : <EmptyState>{t.models.modelOptionUnavailable}</EmptyState>}
      </div>
    </article>
  );
}

import type { Language } from "../../shared/i18n";
import { useUiText } from "../../shared/i18n";
import { Field, Select } from "../../shared/ui/field";
import { CloudModelCache } from "../cloud-model-cache";
import { DesktopSectionHeading } from "../settings-section-heading";
import { UsagePanel } from "../usage-panel";
import type { DesktopSettings } from "../use-desktop-settings";
import { ModelCredentials } from "./model-credentials";

const mediaOptions = [
  { id: "image", kind: "image", provider: "volcengine", model: "Seedream 5.5" },
  { id: "openai_image", kind: "image", provider: "openai", model: "GPT Image 2.6" },
  { id: "video", kind: "video", provider: "bailian", model: "HappyWan" },
] as const;

export function ModelsSection({ settings, language }: { settings: DesktopSettings; language: Language }) {
  const t = useUiText().desktop;
  const { cloud, setup, desktop } = settings;
  const access = cloud.native_access;
  return (
    <section className="desktop-settings-section desktop-models-panel">
      <DesktopSectionHeading title={t.sectionTitles.models} headingRef={settings.sectionHeadingRef}
        description={t.base.description} />
      <div className="desktop-setting-row">
        <div className="desktop-setting-copy"><strong>{t.sectionTitles.cloud}</strong></div>
        <span>{access ? t.cloud.nativeAccess.models[access.model_status] : t.cloudStates[cloud.connection]}</span>
      </div>
      <div className="desktop-field-grid">
        {mediaOptions.map(({ id, kind, provider, model }) => {
          const personal = setup.local_model_providers.some(info =>
            info.provider === provider && info.configured && info.capabilities.includes(kind));
          const company = access?.status === "connected" && !cloud.account_expired && access.media?.includes(id);
          const current = setup.media_sources?.[id] ?? (personal ? "local" : company ? "cloud" : "");
          const label = t.base[kind] + " · " + model;
          const unavailable = " · " + t.base.mediaUnavailable;
          return <Field key={id} layout="row" label={label}>
            <Select aria-label={label} value={current}
              disabled={settings.saving || settings.selectingMedia || (!company && !personal)}
              onChange={e => void settings.actions.selectMediaSource(id, e.target.value as "cloud" | "local")}>
              {!current && <option disabled value="">{t.base.mediaUnconfigured}</option>}
              <option value="cloud" disabled={!company}>{t.base.mediaCompany}{!company && unavailable}</option>
              <option value="local" disabled={!personal}>{t.base.mediaPersonal}{!personal && unavailable}</option>
            </Select>
          </Field>;
        })}
      </div>
      <ModelCredentials settings={settings} />
      <UsagePanel key={settings.appGeneration} desktop={desktop} language={language} />
      <details className="desktop-models-advanced">
        <summary>{t.settings.advanced}</summary>
        <div className="desktop-local-auth-path" data-setting="storage" tabIndex={-1}>
          <span>{t.base.localAuthPath}</span>
          <code title={setup.local_auth_path}>{setup.local_auth_path}</code>
        </div>
        {access && <CloudModelCache />}
      </details>
    </section>
  );
}

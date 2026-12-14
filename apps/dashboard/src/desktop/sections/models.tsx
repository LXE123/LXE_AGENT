import type { Language } from "../../shared/i18n";
import { useUiText } from "../../shared/i18n";
import { Field, Select } from "../../shared/ui/field";
import { CloudModelCache } from "../cloud-model-cache";
import { DesktopSectionHeading } from "../settings-section-heading";
import { UsagePanel } from "../usage-panel";
import type { DesktopSettings } from "../use-desktop-settings";
import { ModelCredentials } from "./model-credentials";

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
        {(["image", "video"] as const).map(kind => {
          const en = language === "en";
          const personal = setup.local_model_providers.filter(info => info.configured && info.capabilities.includes(kind));
          const company = access?.status === "connected" && !cloud.account_expired && access.media?.includes(kind);
          const current = setup.media_sources?.[kind] ?? (personal.length ? "local" : company ? "cloud" : "");
          const missing = en ? "Unavailable" : "暂不可用";
          const model = kind === "image" ? "Seedream 5.5" : "HappyWan";
          return <Field key={kind} layout="row" label={t.base[kind]}>
            <Select aria-label={t.base[kind]} value={current}
              disabled={settings.saving || settings.selectingMedia || (!company && !personal.length)}
              onChange={e => void settings.actions.selectMediaSource(kind, e.target.value as "cloud" | "local")}>
              {!current && <option disabled value="">{en ? "No key configured" : "未配置密钥"}</option>}
              <option value="cloud" disabled={!company}>{en ? "Company" : "公司云端"} · {model}{!company && " · " + missing}</option>
              <option value="local" disabled={!personal.length}>{en ? "Personal" : "个人配置"} · {personal.map(info => info.label).join(" / ") || missing}</option>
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

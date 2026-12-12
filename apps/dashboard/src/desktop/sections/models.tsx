import type { Language } from "../../shared/i18n";
import { useUiText } from "../../shared/i18n";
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

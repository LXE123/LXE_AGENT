import type { Language } from "../../shared/i18n";
import { useUiText } from "../../shared/i18n";
import { Badge } from "../../shared/ui/badge";
import { Button } from "../../shared/ui/button";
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
  const syncing = access?.status === "checking" || access?.status === "pending";
  return (
    <section className="desktop-settings-section desktop-models-panel">
      <DesktopSectionHeading title={t.sectionTitles.models} headingRef={settings.sectionHeadingRef}
        description={t.base.description} />
      <div className="desktop-setting-row">
        <div className="desktop-setting-copy"><strong>{t.base.cloudChat}</strong></div>
        <span>{access ? t.cloud.nativeAccess.models[access.model_status] : t.cloudStates[cloud.connection]}</span>
      </div>
      <div className="desktop-field-grid desktop-media-list">
        {mediaOptions.map(({ id, kind, provider, model }) => {
          const personal = setup.local_model_providers.some(info =>
            info.provider === provider && info.configured && info.capabilities.includes(kind));
          const company = access?.status === "connected" && !cloud.account_expired && access.media?.includes(id);
          const paused = !syncing && !company && access?.paused_media?.includes(id);
          const status = syncing ? t.cloud.nativeAccess.models.pending
            : company ? t.base.mediaCompany : paused ? t.base.mediaPaused
            : personal ? t.base.mediaPersonal : t.base.mediaUnconfigured;
          const label = t.base[kind] + " · " + model;
          return <div key={id} className="desktop-setting-row">
            <div className="desktop-setting-copy"><strong>{label}</strong></div>
            <div className="desktop-media-status">
              <Badge tone={company ? "success" : paused ? "warning" : "neutral"}>
                {status}
              </Badge>
              {paused && personal && <Button size="sm" disabled={settings.saving || settings.confirmingMedia}
                aria-label={t.base.usePersonalMedia + " · " + model}
                onClick={() => settings.actions.requestPersonalMedia(id, model)}>
                {t.base.usePersonalMedia}
              </Button>}
            </div>
          </div>;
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

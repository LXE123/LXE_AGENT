import { Field, Input } from "../../shared/ui/field";
import { useUiText } from "../../shared/i18n";
import type { DesktopSettings } from "../use-desktop-settings";
import { SettingsSectionForm } from "../settings-section-form";
import { DesktopSectionHeading } from "../settings-section-heading";
import { desktopSettingsSectionStatus } from "../settings-model";
import { IntegrationIssues, integrationStatusTone } from "./integration-issues";

export function FeishuSection({ settings }: { settings: DesktopSettings }) {
  const t = useUiText();
  const { form, setup, sectionHeadingRef: headingRef, actions } = settings;
  const status = desktopSettingsSectionStatus(t.desktop, "feishu", setup);
  return (
    <section className="desktop-settings-section">
      <DesktopSectionHeading
        badge={status}
        badgeTone={integrationStatusTone(setup.feishu.managed, setup.feishu.configured)}
        description={t.desktop.feishu.description}
        headingRef={headingRef}
        title={t.desktop.sectionTitles.feishu}
      />
      <SettingsSectionForm settings={settings} section="feishu">
        <IntegrationIssues issues={setup.feishu.issues} />
        <div className="desktop-field-grid">
          <Field layout="row" label="App ID">
            <Input
              data-setting="app-id" autoComplete="off"
              onChange={(event) => actions.updateForm({ feishuAppId: event.target.value })}
              value={form.feishuAppId}
            />
          </Field>
          <Field layout="row" label={<>{t.desktop.feishu.appSecret}{setup.feishu.app_secret_configured ? t.desktop.keepBlankSuffix : ""}</>}>
            <Input
              data-setting="app-secret" autoComplete="new-password"
              onChange={(event) => actions.updateForm({ feishuAppSecret: event.target.value })}
              placeholder={setup.feishu.app_secret_configured ? t.desktop.storedPlaceholder : t.desktop.feishu.appSecretPlaceholder}
              type="password"
              value={form.feishuAppSecret}
            />
          </Field>
        </div>
      </SettingsSectionForm>
    </section>
  );
}

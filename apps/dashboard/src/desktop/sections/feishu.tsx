import { Trash2 } from "lucide-react";
import { Button } from "../../shared/ui/button";
import { Field, Input } from "../../shared/ui/field";
import { useUiText } from "../../shared/i18n";
import type { DesktopSettings } from "../use-desktop-settings";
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
      <div className="desktop-integration-fields">
        <IntegrationIssues issues={setup.feishu.issues} />
        <div className="desktop-field-grid">
          <Field layout="row" label="App ID">
            <Input
              autoComplete="off"
              onChange={(event) => actions.updateForm({ feishuAppId: event.target.value })}
              value={form.feishuAppId}
            />
          </Field>
          <Field layout="row" label={<>{t.desktop.feishu.appSecret}{setup.feishu.app_secret_configured ? t.desktop.keepBlankSuffix : ""}</>}>
            <Input
              autoComplete="new-password"
              onChange={(event) => actions.updateForm({ feishuAppSecret: event.target.value })}
              placeholder={setup.feishu.app_secret_configured ? t.desktop.storedPlaceholder : t.desktop.feishu.appSecretPlaceholder}
              type="password"
              value={form.feishuAppSecret}
            />
          </Field>
        </div>
        {setup.feishu.managed ? (
          <Button icon={Trash2} className="desktop-clear-integration" onClick={() => actions.clearIntegration("feishu")}>
            {t.desktop.clearIntegration}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

import { Field, Input } from "../../shared/ui/field";
import { Badge } from "../../shared/ui/badge";
import { Notice } from "../../shared/ui/notice";
import { useUiText } from "../../shared/i18n";
import { FeishuOwnerPanel } from "../feishu-owner-panel";
import type { DesktopSettings } from "../use-desktop-settings";
import { SettingsSectionForm } from "../settings-section-form";
import { DesktopSectionHeading } from "../settings-section-heading";
import { IntegrationIssues } from "./integration-issues";

export function FeishuSection({ settings }: { settings: DesktopSettings }) {
  const t = useUiText().desktop;
  const { form, setup, health, feishu, sectionHeadingRef: headingRef, actions } = settings;
  const { configured, managed, app_id } = setup.feishu;
  const showOwner = configured && !feishu.dirty;
  return (
    <section className="desktop-settings-section">
      <DesktopSectionHeading
        description={showOwner ? t.feishu.description : t.feishu.setupHint}
        headingRef={headingRef}
        title={t.sectionTitles.feishu}
      />
      <SettingsSectionForm settings={settings} section="feishu"
        saveLabels={{ submit: t.feishu.saveAndConnect, saving: t.feishu.connecting }}>
        <div className="desktop-feishu-heading">
          <h4>{t.feishu.credentials}</h4>
          {(feishu.dirty || configured || managed) && (
            <Badge tone={feishu.dirty || !configured ? "warning" : "neutral"} size="md">
              {feishu.dirty ? t.unsavedChanges : configured ? t.feishu.saved : t.sectionStatus.incomplete}
            </Badge>
          )}
        </div>
        <IntegrationIssues issues={setup.feishu.issues} />
        <div className="desktop-field-grid">
          <Field layout="row" label="App ID" error={feishu.dirty && feishu.invalidAppId ? t.feishu.invalidAppId : undefined}>
            <Input
              data-setting="app-id" autoComplete="off" spellCheck={false} placeholder="cli_…" disabled={settings.saving}
              onChange={(event) => actions.updateForm({ feishuAppId: event.target.value })}
              value={form.feishuAppId}
            />
          </Field>
          <Field layout="row" label={t.feishu.appSecret}
            hint={feishu.switchingApp && !form.feishuAppSecret.trim() ? t.feishu.newSecret : undefined}>
            <Input
              data-setting="app-secret" autoComplete="new-password" disabled={settings.saving}
              onChange={(event) => actions.updateForm({ feishuAppSecret: event.target.value })}
              placeholder={feishu.keepSecret
                ? (app_id ? t.feishu.savedSecretHint : t.feishu.environmentSecretHint)
                : t.feishu.appSecretPlaceholder}
              type="password"
              value={form.feishuAppSecret}
            />
          </Field>
        </div>
        {showOwner && (health.gateway === "ready"
          ? <FeishuOwnerPanel key={app_id} appId={app_id} />
          : <Notice tone={feishu.retry ? "danger" : "neutral"}>{health.message || t.feishu.owner.unavailable}</Notice>)}
      </SettingsSectionForm>
    </section>
  );
}

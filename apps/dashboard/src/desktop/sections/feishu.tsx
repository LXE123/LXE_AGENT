import { User, Check, Users } from "lucide-react";
import { useFeishuOwnerQuery } from "../../api/queries";
import { Button } from "../../shared/ui/button";
import { ICON } from "../../shared/icon-size";
import { feishuEditor } from "../settings-model";
import { Field, Input } from "../../shared/ui/field";
import { Badge } from "../../shared/ui/badge";
import { Notice } from "../../shared/ui/notice";
import { useUiText } from "../../shared/i18n";
import { FeishuGroups } from "../feishu-groups";
import { FeishuOwnerPanel } from "../feishu-owner-panel";
import type { DesktopSettings } from "../use-desktop-settings";
import { SettingsSectionForm } from "../settings-section-form";
import { DesktopSectionHeading } from "../settings-section-heading";
import { IntegrationIssues } from "./integration-issues";

function BotRow({ role, settings }: { role: "personal" | "team"; settings: DesktopSettings }) {
  const t = useUiText().desktop;
  const bot = settings.feishu.bots.find(item => item.role === role);
  const appId = bot?.app_id ?? "";
  const configured = Boolean(bot?.configured);
  const enabled = configured && settings.health.gateway === "ready";
  const status = useFeishuOwnerQuery(appId, enabled);
  const owner = enabled ? status.data : undefined;
  const selected = settings.form.feishuRole === role;
  const failed = enabled && (owner?.connection_state === "failed" || status.isError);
  return (
    <Button className="desktop-feishu-bot" variant="ghost" size="lg" icon={role === "team" ? Users : User} aria-pressed={selected}
      disabled={settings.saving || settings.feishu.dirty}
      onClick={() => settings.actions.updateForm(feishuEditor(appId, role))}>
      <span className="desktop-feishu-bot-name">
        <strong>{t.feishu[role]}</strong>
        {appId && <span>{owner?.bot_name || appId}</span>}
      </span>
      <Badge tone={failed ? "danger" : owner?.available ? "success" : "neutral"}>
        {!bot ? t.sectionStatus.unconfigured : !configured ? t.sectionStatus.incomplete : failed ? t.feishu.owner.failed : owner?.available
          ? t.feishu.connected : enabled ? t.feishu.connecting : t.feishu.disconnected}
      </Badge>
      {selected && <Check size={ICON.sm} aria-hidden="true" />}
    </Button>
  );
}

export function FeishuSection({ settings }: { settings: DesktopSettings }) {
  const t = useUiText().desktop;
  const { form, health, feishu, sectionHeadingRef: headingRef, actions } = settings;
  const { configured, managed, app_id } = feishu.saved;
  const team = form.feishuRole === "team";
  const showOwner = configured && !feishu.dirty;
  return (
    <section className="desktop-settings-section">
      <DesktopSectionHeading
        description={team ? t.feishu.teamHint : t.feishu.personalHint}
        headingRef={headingRef}
        title={t.sectionTitles.feishu}
      />
      <div className="desktop-feishu-bots">
        <div className="desktop-feishu-list">
          <BotRow role="personal" settings={settings} />
          <BotRow role="team" settings={settings} />
        </div>
      </div>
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
        <IntegrationIssues issues={feishu.saved.issues} />
        {feishu.switchingApp && !feishu.duplicate && <Notice tone="warning">{t.feishu.replace}</Notice>}
        <div className="desktop-field-grid">
          <Field layout="row" label="App ID" error={feishu.duplicate ? t.feishu.duplicate : feishu.dirty && feishu.invalidAppId ? t.feishu.invalidAppId : undefined}>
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
          ? <>
            <FeishuOwnerPanel key={app_id} appId={app_id} team={team} />
            {team && <FeishuGroups key={"groups-" + app_id} appId={app_id} />}
          </>
          : <Notice tone={feishu.retry ? "danger" : "neutral"}>{health.message || t.feishu.owner.unavailable}</Notice>)}
      </SettingsSectionForm>
    </section>
  );
}

import type { DesktopHealth, DesktopLogProfile, DesktopLogRetentionDays } from "@lxe/desktop-protocol";
import { ExternalLink } from "lucide-react";
import { Button } from "../../shared/ui/button";
import { Field, Select } from "../../shared/ui/field";
import { Notice } from "../../shared/ui/notice";
import { Card } from "../../shared/ui/surface";
import { useUiText } from "../../shared/i18n";
import type { DesktopSettings } from "../use-desktop-settings";
import { SettingsSectionForm } from "../settings-section-form";
import { DesktopSectionHeading } from "../settings-section-heading";
import { desktopLoggingSinkView } from "../settings-model";

function LoggingSinkCard({
  label,
  status,
}: {
  label: string;
  status: DesktopHealth["logging"]["agent_cli"];
}) {
  const t = useUiText();
  const view = desktopLoggingSinkView(t.desktop, status);
  return (
    <Card padding="sm"><div className={`desktop-logging-sink state-${view.tone}`}>
      <div>
        <span>{label}</span>
        <strong>{view.label}</strong>
      </div>
      {status?.file_path ? <code title={status.file_path}>{status.file_path}</code> : null}
      {status?.last_error ? <p>{status.last_error}</p> : null}
    </div></Card>
  );
}

export function LoggingSection({ settings }: { settings: DesktopSettings }) {
  const t = useUiText();
  const { form, health, setup, sectionHeadingRef: headingRef, actions } = settings;
  return (
    <section className="desktop-settings-section">
      <DesktopSectionHeading
        description={t.desktop.logging.description}
        headingRef={headingRef}
        title={t.desktop.sectionTitles.logging}
      />
      <SettingsSectionForm settings={settings} section="logging">
        <div className="desktop-field-grid">
          <Field layout="row" label={t.desktop.logging.profile}>
            <Select data-setting="profile" onChange={(event) => actions.updateForm({ logProfile: event.target.value as DesktopLogProfile })} value={form.logProfile}>
              <option value="off">{t.desktop.logProfiles.off}</option>
              <option value="standard">{t.desktop.logProfiles.standard}</option>
              <option value="diagnostic">{t.desktop.logProfiles.diagnostic}</option>
            </Select>
          </Field>
          <Field layout="row" label={t.desktop.logging.retention}>
            <Select data-setting="retention"
              disabled={form.logProfile === "off"}
              onChange={(event) => actions.updateForm({ logRetentionDays: Number(event.target.value) as DesktopLogRetentionDays })}
              value={form.logRetentionDays}
            >
              {[3, 7, 14, 30].map((days) => <option key={days} value={days}>{t.desktop.logging.retentionDays(String(days))}</option>)}
            </Select>
          </Field>
        </div>
        {form.logProfile === "diagnostic" ? (
          <Notice tone="warning">{t.desktop.logging.diagnosticWarning}</Notice>
        ) : null}
      </SettingsSectionForm>
      <div className="desktop-logging-sinks">
        <LoggingSinkCard label="Desktop / Gateway" status={health.logging.desktop} />
        <LoggingSinkCard label="agent-cli" status={health.logging.agent_cli} />
      </div>
      <Card padding="sm"><div className="desktop-log-directory" data-setting="logs" tabIndex={-1}>
        <div><span>{t.desktop.logging.directory}</span><code>{setup.logging.directory}</code></div>
        <Button icon={ExternalLink} onClick={actions.openLogsDirectory}>{t.desktop.logging.openDirectory}</Button>
      </div></Card>
    </section>
  );
}

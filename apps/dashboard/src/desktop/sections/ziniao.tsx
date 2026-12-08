import { useEffect, useEffectEvent, useState } from "react";
import type { DesktopZiniaoApp, DesktopZiniaoVersion } from "@lxe/desktop-protocol";
import { FolderOpen, Trash2 } from "lucide-react";
import { Button, IconButton } from "../../shared/ui/button";
import { Field, Input, Select } from "../../shared/ui/field";
import { useUiText } from "../../shared/i18n";
import type { DesktopSettings } from "../use-desktop-settings";
import { DesktopSectionHeading } from "../settings-section-heading";
import { desktopSettingsSectionStatus, selectZiniaoAppCandidate } from "../settings-model";
import { IntegrationIssues, integrationStatusTone } from "./integration-issues";

export function ZiniaoSection({ settings }: { settings: DesktopSettings }) {
  const t = useUiText();
  const { form, setup, desktop, sectionHeadingRef: headingRef, actions } = settings;
  const { platform } = desktop;
  const [candidates, setCandidates] = useState<DesktopZiniaoApp[] | null>(null);
  const [manualScans, setManualScans] = useState(0);
  const applyCandidate = (app: DesktopZiniaoApp) => actions.updateForm({ ziniaoAppPath: app.path, ziniaoVersion: app.version });
  const readForm = useEffectEvent(() => form);
  const finishScan = useEffectEvent((apps: DesktopZiniaoApp[], initial: typeof form) => {
    setCandidates(apps);
    if (form.ziniaoAppPath !== initial.ziniaoAppPath || form.ziniaoVersion !== initial.ziniaoVersion) return;
    const candidate = selectZiniaoAppCandidate({ apps, form, saved: setup.ziniao, platform, manual: manualScans > 0 });
    if (candidate) applyCandidate(candidate);
  });
  useEffect(() => {
    let active = true;
    const initial = readForm();
    async function scan() {
      let apps: DesktopZiniaoApp[] = [];
      try {
        apps = await desktop.detectZiniaoApps();
      } catch (error) {
        console.warn("ZiNiao detection IPC failed", error);
      }
      if (active) finishScan(apps, initial);
    }
    void scan();
    return () => { active = false; };
  }, [desktop, manualScans]);

  const status = desktopSettingsSectionStatus(t.desktop, "ziniao", setup);
  return (
    <section className="desktop-settings-section">
      <DesktopSectionHeading
        badge={status}
        badgeTone={integrationStatusTone(setup.ziniao.managed, setup.ziniao.configured)}
        description={t.desktop.ziniao.description}
        headingRef={headingRef}
        title={t.desktop.sectionTitles.ziniao}
      />
      <div className="desktop-integration-fields">
        <IntegrationIssues issues={setup.ziniao.issues} />
        <div className="desktop-field-grid">
          <Field layout="row" label={t.desktop.ziniao.company}>
            <Input
              onChange={(event) => actions.updateForm({ ziniaoCompany: event.target.value })}
              placeholder={t.desktop.ziniao.company}
              value={form.ziniaoCompany}
            />
          </Field>
          <Field layout="row" label={t.desktop.ziniao.account}>
            <Input
              autoComplete="username"
              onChange={(event) => actions.updateForm({ ziniaoUsername: event.target.value })}
              placeholder={t.desktop.ziniao.accountPlaceholder}
              value={form.ziniaoUsername}
            />
          </Field>
          <Field layout="row" label={<>{t.desktop.ziniao.password}{setup.ziniao.password_configured ? t.desktop.keepBlankSuffix : ""}</>}>
            <Input
              autoComplete="new-password"
              onChange={(event) => actions.updateForm({ ziniaoPassword: event.target.value })}
              placeholder={setup.ziniao.password_configured ? t.desktop.storedPlaceholder : t.desktop.ziniao.passwordPlaceholder}
              type="password"
              value={form.ziniaoPassword}
            />
          </Field>
          <Field layout="row" label={t.desktop.ziniao.appVersion}>
            <Select
              disabled={platform === "darwin"}
              onChange={(event) => actions.updateForm({ ziniaoVersion: event.target.value as DesktopZiniaoVersion })}
              value={platform === "darwin" ? "v6" : form.ziniaoVersion}
            >
              <option value="v6">v6</option>
              {platform !== "darwin" ? <option value="v5">v5</option> : null}
            </Select>
          </Field>
          <Field layout="row" label={t.desktop.ziniao.appPath} hint={candidates?.length === 0 ? t.desktop.ziniao.notDetected : undefined}>
            <span className="desktop-path-input desktop-ziniao-app-input">
              <Input
                onChange={(event) => actions.updateForm({ ziniaoAppPath: event.target.value })}
                placeholder={platform === "darwin" ? t.desktop.ziniao.appPathPlaceholderMac : t.desktop.ziniao.appPathPlaceholderWindows}
                value={form.ziniaoAppPath}
              />
              <Button loading={candidates === null} onClick={() => {
                setCandidates(null);
                setManualScans(count => count + 1);
              }}>{t.desktop.ziniao.detectApp}</Button>
              <IconButton variant="secondary" size="lg" icon={FolderOpen} onClick={actions.selectZiniaoApp} label={t.desktop.ziniao.selectApp} />
            </span>
            {candidates?.filter(app => app.path !== form.ziniaoAppPath || app.version !== form.ziniaoVersion).map(app => (
              <div className="desktop-ziniao-candidate" key={app.path}>
                <span>{t.desktop.ziniao.detectedApp(app.path, app.version)}</span>
                <Button size="sm" onClick={() => applyCandidate(app)}>{t.desktop.ziniao.useApp}</Button>
              </div>
            ))}
          </Field>
        </div>
        <details className="desktop-ziniao-advanced">
          <summary>{t.desktop.ziniao.advanced}</summary>
          <Field layout="row" label={t.desktop.ziniao.webdriverPath} optional>
            <span className="desktop-path-input">
              <Input
                onChange={(event) => actions.updateForm({ ziniaoWebDriverPath: event.target.value })}
                placeholder={setup.ziniao.webdriver_default_path}
                value={form.ziniaoWebDriverPath}
              />
              <IconButton variant="secondary" size="lg" icon={FolderOpen} onClick={actions.selectZiniaoWebDriverDirectory} label={t.desktop.ziniao.selectWebdriver} />
            </span>
          </Field>
        </details>
        {setup.ziniao.managed ? (
          <Button icon={Trash2} className="desktop-clear-integration" onClick={() => actions.clearIntegration("ziniao")}>
            {t.desktop.clearIntegration}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

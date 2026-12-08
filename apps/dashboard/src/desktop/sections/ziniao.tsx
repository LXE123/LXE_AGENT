import type { DesktopZiniaoVersion } from "@lxe/desktop-protocol";
import { FolderOpen, Trash2 } from "lucide-react";
import { Button, IconButton } from "../../shared/ui/button";
import { Field, Input, Select } from "../../shared/ui/field";
import { useUiText } from "../../shared/i18n";
import type { DesktopSettings } from "../use-desktop-settings";
import { DesktopSectionHeading } from "../settings-section-heading";
import { desktopSettingsSectionStatus } from "../settings-model";
import { IntegrationIssues, integrationStatusTone } from "./integration-issues";

export function ZiniaoSection({ settings }: { settings: DesktopSettings }) {
  const t = useUiText();
  const { form, setup, desktop: { platform }, sectionHeadingRef: headingRef, actions } = settings;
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
          <Field layout="row" label={t.desktop.ziniao.appPath}>
            <span className="desktop-path-input">
              <Input
                onChange={(event) => actions.updateForm({ ziniaoAppPath: event.target.value })}
                placeholder={platform === "darwin" ? t.desktop.ziniao.appPathPlaceholderMac : t.desktop.ziniao.appPathPlaceholderWindows}
                value={form.ziniaoAppPath}
              />
              <IconButton variant="secondary" size="lg" icon={FolderOpen} onClick={actions.selectZiniaoApp} label={t.desktop.ziniao.selectApp} />
            </span>
          </Field>
          <Field layout="row" label={t.desktop.ziniao.webdriverPath}>
            <span className="desktop-path-input">
              <Input
                onChange={(event) => actions.updateForm({ ziniaoWebDriverPath: event.target.value })}
                placeholder={t.desktop.ziniao.webdriverPlaceholder}
                value={form.ziniaoWebDriverPath}
              />
              <IconButton variant="secondary" size="lg" icon={FolderOpen} onClick={actions.selectZiniaoWebDriverDirectory} label={t.desktop.ziniao.selectWebdriver} />
            </span>
          </Field>
        </div>
        {setup.ziniao.managed ? (
          <Button icon={Trash2} className="desktop-clear-integration" onClick={() => actions.clearIntegration("ziniao")}>
            {t.desktop.clearIntegration}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

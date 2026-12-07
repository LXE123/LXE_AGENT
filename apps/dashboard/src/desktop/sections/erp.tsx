import { Trash2 } from "lucide-react";
import { Button } from "../../shared/ui/button";
import { Field, Input } from "../../shared/ui/field";
import { useUiText } from "../../shared/i18n";
import type { DesktopSettings } from "../use-desktop-settings";
import { DesktopSectionHeading } from "../settings-section-heading";
import { desktopSettingsSectionStatus } from "../settings-model";
import { IntegrationIssues, integrationStatusTone } from "./integration-issues";

export function ErpSection({ settings }: { settings: DesktopSettings }) {
  const t = useUiText();
  const { form, setup, activeErp: activeSection, sectionHeadingRef: headingRef, actions } = settings;
  if (activeSection === "mabangTms") {
    const labels = t.desktop.mabangTms;
    return (
      <section className="desktop-settings-section">
        <DesktopSectionHeading badge={desktopSettingsSectionStatus(t.desktop, "mabangTms", setup)}
          badgeTone={integrationStatusTone(setup.mabangTms.managed, setup.mabangTms.configured)}
          description={labels.description} headingRef={headingRef} title={t.desktop.sectionTitles.mabangTms} />
        <div className="desktop-integration-fields">
          <IntegrationIssues issues={setup.mabangTms.issues} />
          <div className="desktop-field-grid">
            <Field layout="row" label={labels.account}>
              <Input autoComplete="username" value={form.mabangTmsAccount} onChange={event => actions.updateForm({ mabangTmsAccount: event.target.value })} />
            </Field>
            <Field layout="row" label={<>{labels.password}{setup.mabangTms.password_configured ? t.desktop.keepBlankSuffix : ""}</>}>
              <Input type="password" autoComplete="new-password" value={form.mabangTmsPassword}
                placeholder={setup.mabangTms.password_configured ? t.desktop.storedPlaceholder : ""}
                onChange={event => actions.updateForm({ mabangTmsPassword: event.target.value })} />
            </Field>
          </div>
          {setup.mabangTms.managed ? <Button icon={Trash2} className="desktop-clear-integration" onClick={() => actions.clearIntegration("mabangTms")}>{t.desktop.clearIntegration}</Button> : null}
        </div>
      </section>
    );
  }

  if (activeSection === "yacang") {
    const labels = t.desktop.yacang;
    return (
      <section className="desktop-settings-section">
        <DesktopSectionHeading badge={desktopSettingsSectionStatus(t.desktop, "yacang", setup)}
          badgeTone={integrationStatusTone(setup.yacang.managed, setup.yacang.configured)}
          description={labels.description} headingRef={headingRef} title={t.desktop.sectionTitles.yacang} />
        <div className="desktop-integration-fields">
          <IntegrationIssues issues={setup.yacang.issues} />
          <div className="desktop-field-grid">
            <Field layout="row" label={labels.mobile}>
              <Input autoComplete="username" value={form.yacangMobile} onChange={event => actions.updateForm({ yacangMobile: event.target.value })} />
            </Field>
            <Field layout="row" label={<>{labels.password}{setup.yacang.password_configured ? t.desktop.keepBlankSuffix : ""}</>}>
              <Input type="password" autoComplete="new-password" value={form.yacangPassword}
                placeholder={setup.yacang.password_configured ? t.desktop.storedPlaceholder : ""}
                onChange={event => actions.updateForm({ yacangPassword: event.target.value })} />
            </Field>
          </div>
          {setup.yacang.managed ? <Button icon={Trash2} className="desktop-clear-integration" onClick={() => actions.clearIntegration("yacang")}>{t.desktop.clearIntegration}</Button> : null}
        </div>
      </section>
    );
  }

  if (activeSection === "shangman") {
    const labels = t.desktop.shangman;
    return (
      <section className="desktop-settings-section">
        <DesktopSectionHeading badge={desktopSettingsSectionStatus(t.desktop, "shangman", setup)}
          badgeTone={integrationStatusTone(setup.shangman.managed, setup.shangman.configured)}
          description={labels.description} headingRef={headingRef} title={t.desktop.sectionTitles.shangman} />
        <div className="desktop-integration-fields">
          <IntegrationIssues issues={setup.shangman.issues} />
          <div className="desktop-field-grid">
            <Field layout="row" label={labels.tenantId}>
              <Input value={form.shangmanTenantId} onChange={event => actions.updateForm({ shangmanTenantId: event.target.value })} />
            </Field>
            <Field layout="row" label={labels.username}>
              <Input autoComplete="username" value={form.shangmanUsername} onChange={event => actions.updateForm({ shangmanUsername: event.target.value })} />
            </Field>
            <Field layout="row" label={<>{labels.password}{setup.shangman.password_configured ? t.desktop.keepBlankSuffix : ""}</>}>
              <Input type="password" autoComplete="new-password" value={form.shangmanPassword}
                placeholder={setup.shangman.password_configured ? t.desktop.storedPlaceholder : ""}
                onChange={event => actions.updateForm({ shangmanPassword: event.target.value })} />
            </Field>
          </div>
          {setup.shangman.managed ? <Button icon={Trash2} className="desktop-clear-integration" onClick={() => actions.clearIntegration("shangman")}>{t.desktop.clearIntegration}</Button> : null}
        </div>
      </section>
    );
  }

  const status = desktopSettingsSectionStatus(t.desktop, "mabang", setup);
  return (
    <section className="desktop-settings-section">
      <DesktopSectionHeading
        badge={status}
        badgeTone={integrationStatusTone(setup.mabang.managed, setup.mabang.configured)}
        description={t.desktop.mabang.description}
        headingRef={headingRef}
        title={t.desktop.sectionTitles.mabang}
      />
      <div className="desktop-integration-fields">
        <IntegrationIssues issues={setup.mabang.issues} />
        <div className="desktop-field-grid">
          <Field layout="row" label={t.desktop.mabang.account}>
            <Input
              autoComplete="username"
              onChange={(event) => actions.updateForm({ mabangAccount: event.target.value })}
              value={form.mabangAccount}
            />
          </Field>
          <Field layout="row" label={<>{t.desktop.mabang.password}{setup.mabang.password_configured ? t.desktop.keepBlankSuffix : ""}</>}>
            <Input
              autoComplete="new-password"
              onChange={(event) => actions.updateForm({ mabangPassword: event.target.value })}
              placeholder={setup.mabang.password_configured ? t.desktop.storedPlaceholder : t.desktop.mabang.passwordPlaceholder}
              type="password"
              value={form.mabangPassword}
            />
          </Field>
        </div>
        {setup.mabang.managed ? (
          <Button icon={Trash2} className="desktop-clear-integration" onClick={() => actions.clearIntegration("mabang")}>
            {t.desktop.clearIntegration}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

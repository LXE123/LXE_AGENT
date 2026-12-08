import type { ReactNode } from "react";
import { useUiText } from "../shared/i18n";
import { BrandMark } from "../shared/ui/brand-mark";
import { Button } from "../shared/ui/button";
import { desktopSettingsSectionHasForm } from "./settings-model";
import type { DesktopSettings } from "./use-desktop-settings";

export function OnboardingScreen({ settings, frameClassName, dragRegion, children, overlays }: {
  settings: DesktopSettings;
  frameClassName: string;
  dragRegion: ReactNode;
  children: ReactNode;
  overlays: ReactNode;
}) {
  const t = useUiText();
  const { activeSettingsSection, saving, credentialBusy, actions } = settings;
  return (
    <main className={`desktop-onboarding ${frameClassName}`} data-lxe-root-state="setup">
      {dragRegion}
      <form className="desktop-onboarding-card desktop-settings-surface" onSubmit={actions.save}>
        <div className="desktop-onboarding-header">
          <div className="desktop-onboarding-mark"><BrandMark title="LXE Agent" /></div>
          <div>
            <p className="desktop-eyebrow">{t.desktop.onboarding.eyebrow}</p>
            <h1>{t.desktop.onboarding.title}</h1>
            <p className="desktop-onboarding-copy">{t.desktop.onboarding.copy}</p>
          </div>
        </div>
        {children}
        <footer className="desktop-onboarding-footer">
          <span>{activeSettingsSection === "account" ? t.desktop.onboarding.footerAccount : activeSettingsSection === "appearance"
            ? t.desktop.onboarding.footerAppearance
            : activeSettingsSection === "cloud"
              ? t.desktop.onboarding.footerCloud
              : t.desktop.onboarding.footerBase}</span>
          <Button
            size="lg"
            className="desktop-onboarding-skip"
            disabled={saving || credentialBusy}
            onClick={actions.dismissOnboarding}
          >
            {t.desktop.onboarding.defer}
          </Button>
          {desktopSettingsSectionHasForm(activeSettingsSection) ? (
            <Button variant="primary" size="lg" className="desktop-primary-button" disabled={saving || credentialBusy} type="submit">
              {saving ? t.desktop.onboarding.starting : t.desktop.onboarding.submit}
            </Button>
          ) : null}
        </footer>
      </form>
      {overlays}
    </main>
  );
}

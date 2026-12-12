import type { ReactNode } from "react";
import type { DesktopCloudState, DesktopHealth } from "@lxe/desktop-protocol";
import { useUiText } from "../shared/i18n";
import { LoadingState } from "../shared/ui/feedback";
import { Notice } from "../shared/ui/notice";
import { Toast } from "../shared/ui/toast";
import { WindowsTitlebar } from "./windows-titlebar";
import { hasOnlyMediaKeys } from "./model-access";
import { OnboardingScreen } from "./onboarding-screen";
import {
  DesktopSettingsDialog,
  DesktopSettingsOverlays,
  DesktopSettingsWorkspace,
  type DesktopSettingsPreferences,
} from "./settings-dialog";
import type { DesktopSettingsSection } from "./settings-model";
import { useDesktopSettings } from "./use-desktop-settings";
import "./settings-theme.css";

export { DesktopCloudPanel } from "./cloud-panel";

export function DesktopShell({ children, ...preferences }: DesktopSettingsPreferences & {
  children: (context: {
    cloud: DesktopCloudState;
    health: DesktopHealth;
    mediaKeysOnly: boolean;
    openSettings: (section?: DesktopSettingsSection) => void;
  }) => ReactNode;
}) {
  const t = useUiText();
  const settings = useDesktopSettings();
  if (settings.status === "fatal") {
    return <main className="desktop-loading" data-lxe-root-state="fatal">{t.desktop.preloadUnavailable}</main>;
  }

  const { desktop } = settings;
  const frameClassName = `desktop-window-frame desktop-platform-${desktop.platform}`;
  const dragRegion = <div aria-hidden className="desktop-window-drag-region" />;
  if (settings.status === "loading") {
    return (
      <main className={`desktop-loading ${frameClassName}`} data-lxe-root-state="loading">
        {dragRegion}
        {settings.error ? <Notice tone="danger">{settings.error}</Notice> : <LoadingState>{t.desktop.loading}</LoadingState>}
      </main>
    );
  }

  if (settings.onboarding) {
    return <OnboardingScreen settings={settings} frameClassName={frameClassName} dragRegion={dragRegion}
      onContinue={settings.actions.dismissOnboarding} />;
  }

  const { cloud, health, notice, appGeneration, settingsOpen, actions } = settings;
  const { openSettings } = actions;
  return (
    <div className={frameClassName} data-lxe-root-state="ready">
      {dragRegion}
      {desktop.platform === "win32" ? <WindowsTitlebar language={preferences.language} onAction={action => {
        if (!action) return;
        if (!settingsOpen) openSettings();
        if (action === "check-updates") actions.requestUpdateCheck();
      }} /> : null}
      <div key={appGeneration}>{children({ cloud, health, openSettings, mediaKeysOnly: hasOnlyMediaKeys(settings.setup.local_model_providers) })}</div>
      {notice && !settingsOpen ? (
        <Toast key={`notice-${notice.id}`} tone="success" duration={notice.autoDismissMs ?? null} dismissLabel={t.desktop.closeNotice}
          onDismiss={actions.dismissNotice}>{notice.message}</Toast>
      ) : null}
      {settingsOpen && <DesktopSettingsDialog settings={settings}>
        <DesktopSettingsWorkspace settings={settings} preferences={preferences} />
      </DesktopSettingsDialog>}
      <DesktopSettingsOverlays settings={settings} />
    </div>
  );
}

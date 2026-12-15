import type { ReactNode } from "react";
import { X } from "lucide-react";
import type { DashboardFontSize, DashboardTheme } from "../shared/appearance";
import { useUiText, type Language } from "../shared/i18n";
import { IconButton } from "../shared/ui/button";
import { Dialog } from "../shared/ui/dialog";
import { useExitPresence } from "../shared/ui/use-exit-presence";
import { SettingsFeedback } from "./settings-section-form";
import { desktopSettingsSectionHasForm } from "./settings-model";
import { CloudBindingDialog } from "./cloud-panel";
import { DesktopConfirmationDialog } from "./confirmation-dialog";
import { LogisticsConfirmation } from "./logistics-settings-panel";
import { DesktopSettingsNavigation } from "./settings-navigation";
import { SETTINGS_PAGES } from "./settings-pages";
import type { DesktopSettings } from "./use-desktop-settings";

export interface DesktopSettingsPreferences {
  fontSize: DashboardFontSize;
  language: Language;
  onFontSizeChange: (fontSize: DashboardFontSize) => void;
  onLanguageChange: (language: Language) => void;
  onThemeChange: (theme: DashboardTheme) => void;
  theme: DashboardTheme;
}

export function DesktopSettingsWorkspace({ settings, preferences }: {
  settings: DesktopSettings;
  preferences: DesktopSettingsPreferences;
}) {
  const { desktop, form, baseline, enrollmentDraft, setup, health, cloud, saving, activeSettingsSection, actions, logistics } = settings;
  const t = useUiText();
  const { Panel } = SETTINGS_PAGES[activeSettingsSection];
  const logisticsSummary = typeof desktop.getLogisticsSettings === "function"
    ? logistics.state ? t.desktop.logistics.count(logistics.state.profiles.length) : t.desktop.logistics.unknown
    : undefined;
  return (
    <div className="desktop-settings-workspace">
      <DesktopSettingsNavigation
        activeSection={activeSettingsSection}
        baseline={baseline}
        form={form}
        fontSize={preferences.fontSize}
        health={health}
        cloud={cloud}
        enrollmentDraft={enrollmentDraft}
        onSelect={actions.selectSettingsSection}
        setup={setup}
        logisticsSummary={logisticsSummary}
        logisticsDirty={logistics.dirty}
      />
      <div className="desktop-settings-content">
        <fieldset className="desktop-settings-fieldset" disabled={saving}>
          <Panel settings={settings} preferences={preferences} />
        </fieldset>
        {!desktopSettingsSectionHasForm(activeSettingsSection) && activeSettingsSection !== "models" && <SettingsFeedback settings={settings} />}
      </div>
    </div>
  );
}

export function DesktopSettingsDialog({ settings, children }: { settings: DesktopSettings; children: ReactNode }) {
  const t = useUiText();
  const { actions, closeBlocked: busy, settingsOpen } = settings;
  const surface = useExitPresence<HTMLDialogElement>(settingsOpen);
  if (!surface.present) return null;
  return (
    <Dialog bare open={settingsOpen} ref={surface.ref} className="desktop-settings-modal desktop-settings-theme" aria-label={t.desktop.settingsTitle}
      busy={busy} onClose={actions.closeSettings}>
      <IconButton icon={X} label={t.desktop.closeSettings} className="desktop-close-button desktop-settings-dismiss"
        disabled={busy} onClick={actions.closeSettings} />
      {children}
    </Dialog>
  );
}

export function DesktopSettingsOverlays({ settings }: { settings: DesktopSettings }) {
  const t = useUiText();
  const { settingsOpen, confirmation, cloudBindingDialogOpen, cloudActivating, cloud,
    cloudEnrollment, cloudEnrollmentError, cloudPassword, actions } = settings;
  return <>
    {settings.logisticsLeavePending ? (
      <LogisticsConfirmation title={t.desktop.logistics.discardTitle} description={t.desktop.logistics.discardDescription}
        onCancel={actions.cancelLogisticsLeave} onConfirm={actions.confirmLogisticsLeave} />
    ) : null}
    {confirmation ? (
      <DesktopConfirmationDialog
        settingsTheme={settingsOpen}
        confirmation={confirmation}
        onCancel={actions.cancelConfirmation}
        onConfirm={actions.confirmPendingAction}
      />
    ) : null}
    {cloudBindingDialogOpen ? (
      <CloudBindingDialog
        settingsTheme={settingsOpen}
        activating={cloudActivating}
        cloud={cloud}
        enrollment={cloudEnrollment}
        error={cloudEnrollmentError}
        onActivate={actions.activateCloudEnrollment}
        onCancel={actions.closeCloudBindingDialog}
        onPasswordChange={actions.setCloudPassword}
        onSelect={actions.selectCloudEnrollment}
        password={cloudPassword}
      />
    ) : null}
  </>;
}

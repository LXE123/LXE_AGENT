import type { ReactNode } from "react";
import { X } from "lucide-react";
import type { DashboardFontSize, DashboardTheme } from "../shared/appearance";
import { useUiText, type Language } from "../shared/i18n";
import { IconButton } from "../shared/ui/button";
import { Dialog } from "../shared/ui/dialog";
import { Notice } from "../shared/ui/notice";
import { DesktopAppearancePanel } from "./appearance-panel";
import { CloudBindingDialog, DesktopCloudPanel } from "./cloud-panel";
import { DesktopConfirmationDialog } from "./confirmation-dialog";
import { ErpSettingsTabs } from "./erp-settings-tabs";
import { BaseSection } from "./sections/base";
import { ErpSection } from "./sections/erp";
import { FeishuSection } from "./sections/feishu";
import { LoggingSection } from "./sections/logging";
import { ZiniaoSection } from "./sections/ziniao";
import { DesktopSettingsNavigation } from "./settings-navigation";
import { DesktopStatusPanel } from "./status-panel";
import { UsagePanel } from "./usage-panel";
import type { DesktopSettings } from "./use-desktop-settings";

export interface DesktopSettingsPreferences {
  fontSize: DashboardFontSize;
  language: Language;
  onFontSizeChange: (fontSize: DashboardFontSize) => void;
  onLanguageChange: (language: Language) => void;
  onThemeChange: (theme: DashboardTheme) => void;
  theme: DashboardTheme;
}

function SettingsSection({ settings, preferences }: {
  settings: DesktopSettings;
  preferences: DesktopSettingsPreferences;
}) {
  const { desktop, form, baseline, cloud, sectionHeadingRef, activeErp, cloudActivating, cloudEnrollment,
    cloudPassword, cloudEnrollmentError, actions } = settings;
  const { language } = preferences;
  switch (settings.activeSettingsSection) {
    case "account":
      return (
        <DesktopCloudPanel
          desktop={desktop}
          activating={cloudActivating}
          cloud={cloud}
          enrollment={cloudEnrollment}
          headingRef={sectionHeadingRef}
          onActivate={actions.activateCloudEnrollment}
          onOpenDestination={actions.openCloudDestination}
          onPasswordChange={actions.setCloudPassword}
          onPrepareDependencies={actions.prepareCloudDependencies}
          onRetry={actions.retryCloudConnection}
          onRefreshContext={() => { void actions.queryCloudContext(); }}
          onConfirmDevice={() => { void actions.queryCloudContext(true); }}
          onSelect={actions.selectCloudEnrollment}
          onSwitchBinding={actions.openCloudBindingDialog}
          password={cloudPassword}
          enrollmentError={cloudEnrollmentError}
        />
      );
    case "appearance":
      return <DesktopAppearancePanel {...preferences} headingRef={sectionHeadingRef} />;
    case "usage":
      return <UsagePanel desktop={desktop} headingRef={sectionHeadingRef} language={language} />;
    case "erp":
      return (
        <ErpSettingsTabs active={activeErp} baseline={baseline} form={form} onSelect={actions.selectErp}>
          <ErpSection settings={settings} />
        </ErpSettingsTabs>
      );
    case "ziniao":
      return <ZiniaoSection settings={settings} />;
    case "feishu":
      return <FeishuSection settings={settings} />;
    case "logging":
      return <LoggingSection settings={settings} />;
    case "base":
    case "status":
      return <BaseSection settings={settings} />;
  }
}

export function DesktopSettingsWorkspace({ settings, preferences }: {
  settings: DesktopSettings;
  preferences: DesktopSettingsPreferences;
}) {
  const { form, baseline, enrollmentDraft, setup, health, cloud, saving, restarting, activeSettingsSection,
    sectionHeadingRef, notice, error, actions } = settings;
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
      />
      <div className="desktop-settings-content">
        {activeSettingsSection === "status" ? (
          <DesktopStatusPanel
            headingRef={sectionHeadingRef}
            health={health}
            onRestart={actions.restart}
            restarting={restarting}
            updateCheckRequest={settings.updateCheckRequest}
          />
        ) : (
          <fieldset className="desktop-settings-fieldset" disabled={saving}>
            <SettingsSection settings={settings} preferences={preferences} />
          </fieldset>
        )}
        {notice ? (
          <Notice tone="success" className="desktop-settings-feedback" onDismiss={notice.dismissible ? actions.dismissNotice : undefined}>
            {notice.message}
          </Notice>
        ) : null}
        {error ? <Notice tone="danger" className="desktop-settings-feedback">{error}</Notice> : null}
      </div>
    </div>
  );
}

export function DesktopSettingsDialog({ settings, children }: { settings: DesktopSettings; children: ReactNode }) {
  const t = useUiText();
  const { actions, closeBlocked: busy } = settings;
  return (
    <Dialog bare className="desktop-settings-modal desktop-settings-theme" aria-label={t.desktop.settingsTitle}
      busy={busy} onClose={actions.closeSettings}>
      <IconButton icon={X} label={t.desktop.closeSettings} className="desktop-close-button desktop-settings-dismiss"
        disabled={busy} onClick={actions.closeSettings} />
      {children}
    </Dialog>
  );
}

export function DesktopSettingsOverlays({ settings }: { settings: DesktopSettings }) {
  const { settingsOpen, confirmation, cloudBindingDialogOpen, cloudActivating, cloud,
    cloudEnrollment, cloudEnrollmentError, cloudPassword, actions } = settings;
  return <>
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

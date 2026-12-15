import type { ComponentType } from "react";
import { Activity, Brain, Feather, Globe, Info, Palette, ScrollText, Settings2, Store, Truck, UserRound, type LucideIcon } from "lucide-react";
import { DesktopAboutPanel } from "./about-panel";
import { DesktopAppearancePanel } from "./appearance-panel";
import { DesktopCloudPanel } from "./cloud-panel";
import { ErpSettingsTabs } from "./erp-settings-tabs";
import { LogisticsSettingsPanel } from "./logistics-settings-panel";
import { GeneralSection } from "./sections/general";
import { ModelsSection } from "./sections/models";
import { ErpSection } from "./sections/erp";
import { FeishuSection } from "./sections/feishu";
import { LoggingSection } from "./sections/logging";
import { ZiniaoSection } from "./sections/ziniao";
import { DesktopStatusPanel } from "./status-panel";
import type { DesktopSettingsPreferences } from "./settings-dialog";
import type { DesktopSettingsSection } from "./settings-model";
import type { DesktopSettings } from "./use-desktop-settings";

interface PageProps {
  settings: DesktopSettings;
  preferences: DesktopSettingsPreferences;
}

function AccountSection({ settings }: PageProps) {
  const { desktop, cloud, sectionHeadingRef, cloudActivating, cloudEnrollment,
    cloudPassword, cloudEnrollmentError, actions } = settings;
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
      onCancelEnrollment={actions.cancelEnrollment}
      password={cloudPassword}
      enrollmentError={cloudEnrollmentError}
    />
  );
}

function ErpAccounts({ settings }: PageProps) {
  return (
    <ErpSettingsTabs active={settings.activeErp} baseline={settings.baseline} form={settings.form} onSelect={settings.actions.selectErp}>
      <ErpSection settings={settings} />
    </ErpSettingsTabs>
  );
}

export const SETTINGS_PAGES = {
  general: { group: "preferencesGroup", icon: Settings2, Panel: GeneralSection },
  appearance: { group: "preferencesGroup", icon: Palette, Panel: ({ settings, preferences }) =>
    <DesktopAppearancePanel {...preferences} headingRef={settings.sectionHeadingRef} /> },
  account: { group: "modelsGroup", icon: UserRound, Panel: AccountSection },
  models: { group: "modelsGroup", icon: Brain, Panel: ({ settings, preferences }) =>
    <ModelsSection settings={settings} language={preferences.language} /> },
  ziniao: { group: "integrationsGroup", icon: Globe, Panel: ZiniaoSection },
  erp: { group: "integrationsGroup", icon: Store, Panel: ErpAccounts },
  logistics: { group: "integrationsGroup", icon: Truck, Panel: ({ settings }) =>
    <LogisticsSettingsPanel controller={settings.logistics} headingRef={settings.sectionHeadingRef} /> },
  feishu: { group: "integrationsGroup", icon: Feather, Panel: FeishuSection },
  status: { group: "computerGroup", icon: Activity, Panel: ({ settings }) =>
    <DesktopStatusPanel headingRef={settings.sectionHeadingRef} health={settings.health} onRestart={settings.actions.restart}
      restarting={settings.restarting} /> },
  logging: { group: "computerGroup", icon: ScrollText, Panel: LoggingSection },
  about: { group: "computerGroup", icon: Info, Panel: ({ settings }) =>
    <DesktopAboutPanel headingRef={settings.sectionHeadingRef} version={settings.health?.version}
      updateCheckRequest={settings.updateCheckRequest} /> },
} as const satisfies Record<DesktopSettingsSection, {
  group: "preferencesGroup" | "modelsGroup" | "integrationsGroup" | "computerGroup";
  icon: LucideIcon;
  Panel: ComponentType<PageProps>;
}>;

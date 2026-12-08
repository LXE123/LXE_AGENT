import { useState, type ReactNode } from "react";
import { Activity, Cloud, Feather, Globe, Languages, Palette, ScrollText, Search, Settings2, Store, Truck, UserRound, Wallet, X, type LucideIcon } from "lucide-react";
import type { DesktopCloudState, DesktopHealth, DesktopSetupState } from "@lxe/desktop-protocol";
import type { DashboardFontSize, DashboardTheme } from "../shared/appearance";
import { useUiText, type Language, type UiText } from "../shared/i18n";
import { ICON } from "../shared/icon-size";
import { Button, IconButton } from "../shared/ui/button";
import { Dialog } from "../shared/ui/dialog";
import { EmptyState } from "../shared/ui/feedback";
import { LanguageSwitch } from "../shared/ui/language-switch";
import { Notice } from "../shared/ui/notice";
import { Tooltip } from "../shared/ui/tooltip";
import { AccountPanel } from "./account-panel";
import { DesktopAppearancePanel } from "./appearance-panel";
import { CloudBindingDialog, DesktopCloudPanel } from "./cloud-panel";
import { DesktopConfirmationDialog } from "./confirmation-dialog";
import { ErpSettingsTabs } from "./erp-settings-tabs";
import { LogisticsConfirmation, LogisticsSettingsPanel } from "./logistics-settings-panel";
import { BaseSection } from "./sections/base";
import { ErpSection } from "./sections/erp";
import { FeishuSection } from "./sections/feishu";
import { LoggingSection } from "./sections/logging";
import { ZiniaoSection } from "./sections/ziniao";
import {
  desktopSettingsForm, desktopSettingsSectionHasForm, desktopSettingsSectionIsDirty, desktopSettingsSectionStatus,
  type DesktopSettingsFormValue, type DesktopSettingsSection,
} from "./settings-model";
import { DesktopStatusPanel } from "./status-panel";
import { UpdateControl } from "./update-control";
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

const fontSizeLabel = (text: UiText["desktop"], fontSize: DashboardFontSize): string =>
  text.fontSizeOptions[fontSize].label;

function DesktopSettingsNavigation({
  activeSection,
  baseline,
  form,
  health,
  fontSize,
  language,
  setup,
  cloud,
  showStatus,
  logisticsSummary,
  logisticsDirty,
  onLanguageChange,
  onSelect,
}: {
  activeSection: DesktopSettingsSection;
  baseline: DesktopSettingsFormValue;
  form: DesktopSettingsFormValue;
  health: DesktopHealth | null;
  fontSize: DashboardFontSize;
  language: Language;
  setup: DesktopSetupState;
  cloud: DesktopCloudState;
  showStatus: boolean;
  logisticsSummary?: string;
  logisticsDirty: boolean;
  onLanguageChange: (language: Language) => void;
  onSelect: (section: DesktopSettingsSection) => void;
}) {
  const t = useUiText();
  const [search, setSearch] = useState("");
  const query = search.trim().toLocaleLowerCase();
  const groups: Array<{ label: string; items: Array<[DesktopSettingsSection, string, string, LucideIcon]> }> = [
    { label: t.desktop.preferencesGroup, items: [
      ["appearance", t.desktop.sectionTitles.appearance, t.desktop.fontSizeStatus(fontSizeLabel(t.desktop, fontSize)), Palette],
      ...(showStatus ? [["account", t.desktop.sectionTitles.account, "", UserRound] as [DesktopSettingsSection, string, string, LucideIcon]] : []),
      ["base", t.desktop.sectionTitles.base, desktopSettingsSectionStatus(t.desktop, "base", setup), Settings2],
      ["cloud", t.desktop.sectionTitles.cloud, cloud.device_context ? t.desktop.cloud.permission.status[cloud.permission_status] : t.desktop.cloudStates[cloud.connection], Cloud],
      ["usage", t.desktop.sectionTitles.usage, t.desktop.usage.availableBalance, Wallet],
    ] },
    { label: t.desktop.integrationsGroup, items: [
      ["ziniao", t.desktop.sectionTitles.ziniao, desktopSettingsSectionStatus(t.desktop, "ziniao", setup), Globe],
      ["erp", t.desktop.sectionTitles.erp, desktopSettingsSectionStatus(t.desktop, "erp", setup), Store],
      ...(logisticsSummary === undefined ? [] : [["logistics", t.desktop.sectionTitles.logistics, logisticsSummary, Truck] as [DesktopSettingsSection, string, string, LucideIcon]]),
      ["feishu", t.desktop.sectionTitles.feishu, desktopSettingsSectionStatus(t.desktop, "feishu", setup), Feather],
    ] },
    { label: t.desktop.computerGroup, items: [
      ...(showStatus ? [["status", t.desktop.sectionTitles.status, t.home.componentStates[health?.gateway ?? "starting"], Activity] as [DesktopSettingsSection, string, string, LucideIcon]] : []),
      ["logging", t.desktop.sectionTitles.logging, desktopSettingsSectionStatus(t.desktop, "logging", setup), ScrollText],
    ] },
  ];
  const filteredGroups = groups.map(group => ({ ...group, items: group.items.filter(([, label, status]) =>
    `${group.label} ${label} ${status}`.toLocaleLowerCase().includes(query)) })).filter(group => group.items.length > 0);
  const item = (section: DesktopSettingsSection, label: string, status: string, Icon: LucideIcon) => {
    const dirty = section === "logistics" ? logisticsDirty : desktopSettingsSectionIsDirty(section, form, baseline);
    const active = activeSection === section;
    return (
      <Tooltip key={section} content={status ? `${label} · ${status}` : label}>
        <button
          aria-current={active ? "page" : undefined}
          className={`desktop-settings-nav-item${active ? " active" : ""}`}
          onClick={() => onSelect(section)}
          type="button"
        >
          <Icon aria-hidden size={ICON.md} />
          <span>
            <strong>{label}</strong>
            {status && <small>{status}</small>}
          </span>
          {dirty ? (
            <Tooltip content={t.desktop.unsavedChanges}><i role="img" aria-label={t.desktop.unsavedChanges} className="desktop-settings-dirty-dot" /></Tooltip>
          ) : null}
        </button>
      </Tooltip>
    );
  };

  return (
    <nav aria-label={t.desktop.menuAria} className="desktop-settings-nav">
      {showStatus ? <h2 className="desktop-settings-nav-title" id="desktop-settings-title">{t.desktop.settingsTitle}</h2> : null}
      {showStatus ? <div className="desktop-settings-search">
        <Search aria-hidden size={ICON.md} />
        <input aria-label={t.desktop.searchSettings} placeholder={t.desktop.searchSettings}
          value={search} onChange={event => setSearch(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} type="search" />
        {search ? <IconButton size="sm" icon={X} label={t.desktop.clearSearch} onClick={() => setSearch("")} /> : null}
      </div> : null}
      <div className="desktop-settings-nav-list">
        {filteredGroups.map(group => <div className="desktop-settings-nav-section" key={group.label}>
          <p className="desktop-settings-nav-group">{group.label}</p>
          {group.items.map(args => item(...args))}
        </div>)}
        {filteredGroups.length === 0 ? <EmptyState layout="inline" className="desktop-settings-search-empty" role="status">{t.desktop.noSettingsFound}</EmptyState> : null}
      </div>
      <div className="desktop-settings-nav-footer">
        <div className="desktop-settings-language">
          <span><Languages aria-hidden size={ICON.sm} />{t.desktop.interfaceLanguage}</span>
          <LanguageSwitch language={language} onLanguageChange={onLanguageChange} />
        </div>
      </div>
    </nav>
  );
}

function SettingsSection({ settings, preferences, baseline }: {
  settings: DesktopSettings;
  preferences: DesktopSettingsPreferences;
  baseline: DesktopSettingsFormValue;
}) {
  const { desktop, form, cloud, sectionHeadingRef, activeErp, cloudActivating, cloudEnrollment,
    cloudPassword, cloudEnrollmentError, actions } = settings;
  const { fontSize, language, onFontSizeChange, onThemeChange, theme } = preferences;
  switch (settings.activeSettingsSection) {
    case "cloud":
      return (
        <DesktopCloudPanel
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
    case "account":
      return <AccountPanel desktop={desktop} headingRef={sectionHeadingRef} />;
    case "appearance":
      return (
        <DesktopAppearancePanel
          fontSize={fontSize}
          headingRef={sectionHeadingRef}
          onFontSizeChange={onFontSizeChange}
          onThemeChange={onThemeChange}
          theme={theme}
        />
      );
    case "usage":
      return <UsagePanel desktop={desktop} headingRef={sectionHeadingRef} language={language} />;
    case "logistics":
      return <LogisticsSettingsPanel controller={settings.logistics} headingRef={sectionHeadingRef} />;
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
  const { desktop, form, setup, health, cloud, saving, onboarding, restarting, activeSettingsSection,
    sectionHeadingRef, notice, error, actions, logistics } = settings;
  const t = useUiText();
  const { fontSize, language, onLanguageChange } = preferences;
  const baseline = desktopSettingsForm(setup);
  const logisticsSummary = typeof desktop.getLogisticsSettings === "function"
    ? logistics.state ? t.desktop.logistics.count(logistics.state.profiles.length) : t.desktop.logistics.unknown
    : undefined;
  return (
    <div className="desktop-settings-workspace">
      <DesktopSettingsNavigation
        activeSection={activeSettingsSection}
        baseline={baseline}
        form={form}
        fontSize={fontSize}
        health={health}
        cloud={cloud}
        language={language}
        onLanguageChange={onLanguageChange}
        onSelect={actions.selectSettingsSection}
        setup={setup}
        showStatus={!onboarding}
        logisticsSummary={logisticsSummary}
        logisticsDirty={logistics.dirty}
      />
      <div className="desktop-settings-content">
        {!onboarding && activeSettingsSection === "status" ? (
          <DesktopStatusPanel
            headingRef={sectionHeadingRef}
            health={health}
            onRestart={actions.restart}
            restarting={restarting}
          />
        ) : (
          <fieldset className="desktop-settings-fieldset" disabled={saving}>
            <SettingsSection settings={settings} preferences={preferences} baseline={baseline} />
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
  const { health, saving, credentialBusy, updateCheckRequest, activeSettingsSection, actions } = settings;
  return (
    <Dialog bare className="desktop-settings-modal desktop-settings-theme" aria-label={t.desktop.settingsTitle}
      onClose={actions.closeSettings} form={{ onSubmit: actions.save }}>
      <IconButton icon={X} label={t.desktop.closeSettings} className="desktop-close-button desktop-settings-dismiss" onClick={actions.closeSettings} />
      {children}
      <footer>
        <div className="desktop-version-updates">
          <span className="desktop-version">{health?.version ? `v${health.version}` : "—"}</span>
          <UpdateControl manual checkRequest={updateCheckRequest} />
        </div>
        {desktopSettingsSectionHasForm(activeSettingsSection) ? (
          <Button variant="primary" size="lg" className="desktop-primary-button" disabled={saving || credentialBusy} type="submit">
            {saving ? t.desktop.settings.saving : t.desktop.settings.submit}
          </Button>
        ) : null}
      </footer>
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

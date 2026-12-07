import { Card, CardLink } from "../shared/ui/surface";
import { Tooltip } from "../shared/ui/tooltip";
import { EmptyState, LoadingState } from "../shared/ui/feedback";
import { SegmentedControl } from "../shared/ui/choice";
import { Field, Input, Select } from "../shared/ui/field";
import { Toast } from "../shared/ui/toast";
import { Notice } from "../shared/ui/notice";
import { Button, IconButton } from "../shared/ui/button";
import { Badge, type BadgeTone } from "../shared/ui/badge";
import { ICON } from "../shared/icon-size";
import { NativeCloudPanel } from "./native-cloud-panel";
import { WindowsTitlebar } from "./windows-titlebar";
import { AccountPanel } from "./account-panel";
import { UsagePanel } from "./usage-panel";
import { ErpSettingsTabs } from "./erp-settings-tabs";
import { DeviceContextPanel } from "./device-context-panel";
import "./settings-theme.css";
import { useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Activity, AlertTriangle, Cloud, ExternalLink, Feather, FileKey2, FolderOpen, Globe, Languages, Palette, RotateCcw, ScrollText, Search, Settings2, ShieldCheck, Store, Trash2, UserRound, Wallet, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type {
  DesktopCloudDestination,
  DesktopCloudEnrollmentSelection,
  DesktopCloudState,
  DesktopHealth,
  DesktopModelProvider,
  DesktopLogProfile,
  DesktopLogRetentionDays,
  DesktopSetupInput,
  DesktopSetupState,
  DesktopZiniaoVersion,
} from "@lxe/desktop-protocol";
import { UpdateControl } from "./update-control";
import { BrandMark } from "../shared/ui/brand-mark";
import { useUiText } from "../shared/i18n";
import type { Language, UiText } from "../shared/i18n";
import type { DashboardFontSize, DashboardTheme } from "../shared/appearance";
import { LanguageSwitch } from "../shared/ui/language-switch";
import { ConfirmDialog, Dialog } from "../shared/ui/dialog";
import {
  desktopSuccessNotice,
  type DesktopNoticeState,
} from "./notice-model";
import {
  initialOnboardingDismissed,
  storeOnboardingDismissed,
} from "./onboarding-preference";
import {
  desktopSettingsForm,
  desktopSettingsFormAfterClear,
  desktopYacangCredentialsChanged,
  type DesktopIntegrationName,
  type ErpIntegrationName,
  desktopCloudBindingSwitchAvailable,
  desktopCloudShortcutAvailable,
  desktopLoggingSinkView,
  desktopSettingsSectionIsDirty,
  desktopSettingsSectionStatus,
  type DesktopSettingsFormValue,
  type DesktopSettingsSection,
  type DesktopSettingsFormSection,
} from "./settings-model";

type Provider = DesktopModelProvider;
type IntegrationName = DesktopIntegrationName;
type SetupForm = DesktopSettingsFormValue;
type DesktopConfirmation =
  | { kind: "diagnostic" }
  | { kind: "clear-integration"; integration: IntegrationName; label: string }
  | { kind: "delete-local-model"; provider: Provider; label: string };
const setupForm = desktopSettingsForm;

const FONT_SIZE_VALUES: ReadonlyArray<DashboardFontSize> = ["small", "standard", "large"];
const THEME_VALUES: ReadonlyArray<DashboardTheme> = ["system", "light", "dark"];

const fontSizeLabel = (text: UiText["desktop"], fontSize: DashboardFontSize): string =>
  text.fontSizeOptions[fontSize].label;

const integrationStatusTone = (managed: boolean, configured: boolean): BadgeTone =>
  configured ? "success" : managed ? "warning" : "neutral";

const hasText = (...values: string[]): boolean => values.some((value) => value.trim().length > 0);

function IntegrationIssues({ issues }: { issues: string[] }) {
  if (issues.length === 0) return null;
  return (
    <Notice tone="warning">
      <ul>{issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
    </Notice>
  );
}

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
  onLanguageChange,
  onSelect,
}: {
  activeSection: DesktopSettingsSection;
  baseline: SetupForm;
  form: SetupForm;
  health: DesktopHealth | null;
  fontSize: DashboardFontSize;
  language: Language;
  setup: DesktopSetupState;
  cloud: DesktopCloudState;
  showStatus: boolean;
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
    const dirty = desktopSettingsSectionIsDirty(section, form, baseline);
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

export function DesktopCloudPanel({
  activating,
  cloud,
  enrollment,
  headingRef,
  password,
  onActivate,
  onOpenDestination,
  onPasswordChange,
  onPrepareDependencies,
  onRetry,
  onRefreshContext,
  onConfirmDevice,
  onSelect,
  onSwitchBinding,
  enrollmentError,
}: {
  activating: boolean;
  cloud: DesktopCloudState;
  enrollment: DesktopCloudEnrollmentSelection | null;
  headingRef: RefObject<HTMLHeadingElement | null>;
  password: string;
  onActivate: () => void;
  onOpenDestination: (destination: DesktopCloudDestination) => void;
  onPasswordChange: (value: string) => void;
  onPrepareDependencies: () => void;
  onRetry: () => void;
  onRefreshContext: () => void;
  onConfirmDevice: () => void;
  onSelect: () => void;
  onSwitchBinding: () => void;
  enrollmentError: string;
}) {
  const t = useUiText();
  const connected = cloud.connection === "connected";
  const nativeConnected = cloud.native_access?.status === "connected";
  const supported = cloud.connection !== "unsupported";
  const dependenciesReady = cloud.dependency_state === "ready"
    || cloud.dependency_state === "not_required";
  const dependenciesInstalling = cloud.dependency_state === "installing_homebrew"
    || cloud.dependency_state === "installing_wireguard_tools";
  const shortcuts: Array<{
    admin?: boolean;
    description: string;
    destination: DesktopCloudDestination;
    icon: LucideIcon;
    label: string;
  }> = [
    {
      destination: "agent_dashboard",
      icon: Activity,
      label: t.desktop.cloud.shortcuts.agentTitle,
      description: t.desktop.cloud.shortcuts.agentDescription,
    },
    {
      destination: "erp_dashboard",
      icon: Store,
      label: t.desktop.cloud.shortcuts.erpTitle,
      description: t.desktop.cloud.shortcuts.erpDescription,
    },
    {
      admin: true,
      destination: "admin_dashboard",
      icon: ShieldCheck,
      label: t.desktop.cloud.shortcuts.adminTitle,
      description: t.desktop.cloud.shortcuts.adminDescription,
    },
  ];
  const deviceIdentity = [cloud.device_name.trim(), cloud.vpn_ip.trim()].filter(Boolean).join(" · ");
  return (
    <section className="desktop-settings-section desktop-cloud-panel">
      <DesktopSectionHeading
        badge={!cloud.configured && !cloud.device_context?.device
          ? supported
            ? t.desktop.cloud.unconfiguredBadge
            : t.desktop.cloud.unsupportedBadge
          : undefined}
        description={t.desktop.cloud.description}
        headingRef={headingRef}
        title={t.desktop.sectionTitles.cloud}
      />
      <NativeCloudPanel cloud={cloud} />
      <h3 className="desktop-cloud-permission-heading">{t.desktop.cloud.permission.enrollmentTitle}</h3>
      {!cloud.configured && nativeConnected ? <p className="desktop-form-hint">{t.desktop.cloud.permission.enrollmentUnconfigured}</p> : null}
      {!cloud.configured && !nativeConnected ? <p className="desktop-form-hint">{t.desktop.cloud.permission.enrollmentHint}</p> : null}
      {supported && !dependenciesReady ? (
        <Notice tone={cloud.dependency_error ? "danger" : "warning"} title={t.desktop.cloud.dependencies.title} action={
          <Button icon={Settings2} disabled={activating || dependenciesInstalling} onClick={onPrepareDependencies}>
            {dependenciesInstalling
              ? t.desktop.cloud.dependencies.installing
              : cloud.dependency_state === "homebrew_missing"
                ? t.desktop.cloud.dependencies.installHomebrew
                : cloud.dependency_state === "error"
                  ? t.desktop.cloud.dependencies.retry
                  : t.desktop.cloud.dependencies.installWireGuard}
          </Button>
        }>
          {t.desktop.cloud.dependencies.states[cloud.dependency_state]}
          {cloud.dependency_error && <div>{cloud.dependency_error}</div>}
        </Notice>
      ) : null}
      {cloud.configured ? (
        <div className={`desktop-cloud-overview ${cloud.connection}`}>
          <span className="desktop-cloud-overview-icon"><Cloud aria-hidden size={ICON.lg} /></span>
          <div aria-live="polite" className="desktop-cloud-overview-copy">
            <strong>{connected ? t.desktop.cloud.connected : cloud.connection === "migrating" ? t.desktop.cloudStates.migrating : cloud.last_error || t.desktop.cloud.checking}</strong>
            {deviceIdentity ? <span>{deviceIdentity}</span> : null}
          </div>
          <div className="desktop-cloud-overview-actions">
            {!connected ? (
              <Button icon={RotateCcw} className="desktop-binding-action" disabled={activating} onClick={onRetry}>
                {window.lxe?.desktop.platform === "darwin"
                  ? t.desktop.cloud.reconnect
                  : t.desktop.cloud.retry}
              </Button>
            ) : null}
            {desktopCloudBindingSwitchAvailable(cloud) ? (
              <Button icon={FileKey2} className="desktop-binding-action" disabled={activating} onClick={onSwitchBinding}>
                {t.desktop.cloud.switchBinding}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {!supported && !nativeConnected ? (
        <p className="desktop-form-hint">{t.desktop.cloud.unsupportedHint}</p>
      ) : supported && !cloud.configured && dependenciesReady ? (
        <div className="desktop-cloud-activation">
          <Button size="lg" icon={FileKey2} className="desktop-path-button" disabled={activating} onClick={onSelect}>
            <span>{enrollment?.file_name || t.desktop.cloud.selectEnrollment}</span>
          </Button>
          <Field label={t.desktop.cloud.oneTimePassword}>
            <Input
              autoComplete="off"
              disabled={activating}
              onChange={(event) => onPasswordChange(event.target.value)}
              placeholder={t.desktop.cloud.passwordPlaceholder}
              type="password"
              value={password}
            />
          </Field>
          <Button
            variant="primary" size="lg" icon={Cloud}
            className="desktop-primary-button desktop-cloud-activate"
            disabled={activating || !enrollment || password.trim().length < 12}
            onClick={onActivate}
          >
            {activating ? t.desktop.cloud.activating : t.desktop.cloud.activate}
          </Button>
        </div>
      ) : null}
      {!cloud.configured && (enrollmentError || cloud.last_error) ? (
        <Notice tone="danger">{enrollmentError || cloud.last_error}</Notice>
      ) : null}
      {cloud.configured || cloud.device_context?.device ? (
        <div className="desktop-cloud-shortcuts">
          <div className="desktop-cloud-shortcuts-heading">
            <div>
              <strong>{t.desktop.cloud.shortcuts.title}</strong>
              <span>{t.desktop.cloud.shortcuts.description}</span>
            </div>
            {!nativeConnected ? (
              <span className="desktop-cloud-shortcuts-unavailable">
                {t.desktop.cloud.shortcuts.unavailable}
              </span>
            ) : null}
          </div>
          <div className="desktop-cloud-shortcuts-grid">
            {shortcuts.filter((shortcut) =>
              desktopCloudShortcutAvailable(shortcut.destination, cloud)
            ).map((shortcut) => {
              const Icon = shortcut.icon;
              return (
                <Card key={shortcut.destination} padding="sm" variant="raised">
                  <CardLink data-destination={shortcut.destination}
                    aria-label={`${shortcut.label}: ${shortcut.description}`}
                    disabled={!nativeConnected}
                    onClick={() => onOpenDestination(shortcut.destination)}
                  >
                    <span className="desktop-cloud-shortcut">
                      <Icon aria-hidden size={ICON.lg} />
                      <span className="desktop-cloud-shortcut-copy">
                        <strong>
                          {shortcut.label}
                          {shortcut.admin ? (
                            <Badge tone="accent">{t.desktop.cloud.shortcuts.adminBadge}</Badge>
                          ) : null}
                        </strong>
                        <span>{shortcut.description}</span>
                      </span>
                      <ExternalLink aria-hidden className="desktop-cloud-shortcut-open" size={ICON.md} />
                    </span>
                  </CardLink>
                </Card>
              );
            })}
          </div>
        </div>
      ) : null}
      <h3 className="desktop-cloud-permission-heading">{t.desktop.cloud.permission.contextTitle}</h3>
      <DeviceContextPanel cloud={cloud} busy={activating} onRefresh={onRefreshContext} onConfirm={onConfirmDevice} />
    </section>
  );
}

function DesktopSectionHeading({
  badge,
  badgeTone,
  description,
  headingRef,
  title,
}: {
  badge?: string;
  badgeTone?: BadgeTone;
  description: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
  title: string;
}) {
  return (
    <div className="desktop-section-heading">
      <div>
        <h3 ref={headingRef} tabIndex={-1}>{title}</h3>
        <p>{description}</p>
      </div>
      {badge ? <Badge tone={badgeTone} size="md">{badge}</Badge> : null}
    </div>
  );
}

function DesktopStatusPanel({
  health,
  headingRef,
  restarting,
  onRestart,
}: {
  health: DesktopHealth | null;
  headingRef: RefObject<HTMLHeadingElement | null>;
  restarting: boolean;
  onRestart: () => void;
}) {
  const t = useUiText();
  const hasHealthError = health
    ? [health.gateway, health.agent_cli, health.lxeskill].includes("error")
    : false;
  return (
    <section className="desktop-settings-section desktop-status-panel">
      <DesktopSectionHeading
        description={t.desktop.status.description}
        headingRef={headingRef}
        title={t.desktop.sectionTitles.status}
      />
      <div className="desktop-health-grid">
        {([
          ["Gateway", health?.gateway],
          ["agent-cli", health?.agent_cli],
          ["lxeskill", health?.lxeskill],
        ] as const).map(([label, value]) => (
          <div className={`desktop-health-card state-${value ?? "stopped"}`} key={label}>
            <span>{label}</span>
            <strong><i aria-hidden="true" className="desktop-health-dot" />{t.home.componentStates[value ?? "stopped"]}</strong>
          </div>
        ))}
      </div>
      {health?.message && hasHealthError ? <Notice tone="danger">{health.message}</Notice> : null}
      <div className="desktop-maintenance-panel">
        <div className="desktop-maintenance-heading">
          <div>
            <strong>{t.desktop.status.maintenance}</strong>
            <span>{t.desktop.status.maintenanceHint}</span>
          </div>
          <Button size="lg" icon={RotateCcw} className="desktop-restart-button" disabled={restarting} onClick={onRestart}>
            {restarting ? t.desktop.status.restarting : t.desktop.status.restart}
          </Button>
        </div>
        {health ? (
          <details className="desktop-diagnostics">
            <summary>{t.desktop.status.directories}</summary>
            <dl>
              <div><dt>{t.desktop.status.resourceRoot}</dt><dd>{health.resource_root}</dd></div>
              <div><dt>{t.desktop.status.dataRoot}</dt><dd>{health.data_root}</dd></div>
              <div><dt>{t.desktop.status.workspaceRoot}</dt><dd>{health.workspace_root}</dd></div>
            </dl>
          </details>
        ) : null}
      </div>
    </section>
  );
}

function DesktopAppearancePanel({
  fontSize,
  headingRef,
  onFontSizeChange,
  onThemeChange,
  theme,
}: {
  fontSize: DashboardFontSize;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onFontSizeChange: (fontSize: DashboardFontSize) => void;
  onThemeChange: (theme: DashboardTheme) => void;
  theme: DashboardTheme;
}) {
  const t = useUiText();
  return (
    <section className="desktop-settings-section desktop-appearance-panel">
      <DesktopSectionHeading
        description={t.desktop.appearance.description}
        headingRef={headingRef}
        title={t.desktop.sectionTitles.appearance}
      />
      <div className="desktop-setting-row">
        <div className="desktop-setting-copy"><strong>{t.desktop.appearance.themeAria}</strong><p>{t.desktop.appearance.themeHint}</p></div>
        <SegmentedControl className="desktop-appearance-options" label={t.desktop.appearance.themeAria} value={theme}
          options={THEME_VALUES.map(value => {
            const { label, description } = t.desktop.themeOptions[value];
            return { value, label, title: description };
          })}
          onChange={onThemeChange} />
      </div>
      <div className="desktop-setting-row">
        <div className="desktop-setting-copy"><strong>{t.desktop.appearance.fontSizeAria}</strong><p>{t.desktop.appearance.fontSizeHint}</p></div>
        <SegmentedControl className="desktop-appearance-options" label={t.desktop.appearance.fontSizeAria} value={fontSize}
          options={FONT_SIZE_VALUES.map(value => {
            const { label, description } = t.desktop.fontSizeOptions[value];
            return { value, label, title: description };
          })}
          onChange={onFontSizeChange} />
      </div>
    </section>
  );
}

function DesktopSettingsForm({
  onboarding,
  activeSection,
  credentialBusy,
  form,
  health,
  headingRef,
  saving,
  setup,
  platform,
  onChange,
  onDeleteLocalCredential,
  onSaveLocalCredential,
  onSelectWorkspace,
  onSelectZiniaoApp,
  onSelectZiniaoWebDriverDirectory,
  onOpenLogsDirectory,
  onClearIntegration,
}: {
  onboarding: boolean;
  activeSection: DesktopSettingsFormSection;
  credentialBusy: boolean;
  form: SetupForm;
  health: DesktopHealth;
  headingRef: RefObject<HTMLHeadingElement | null>;
  saving: boolean;
  setup: DesktopSetupState;
  platform: "win32" | "darwin" | "linux";
  onChange: (patch: Partial<SetupForm>) => void;
  onDeleteLocalCredential: (provider: Provider) => void;
  onSaveLocalCredential: () => void;
  onSelectWorkspace: () => void;
  onSelectZiniaoApp: () => void;
  onSelectZiniaoWebDriverDirectory: () => void;
  onOpenLogsDirectory: () => void;
  onClearIntegration: (name: IntegrationName) => void;
}) {
  const t = useUiText();
  if (activeSection === "base") {
    const selectedProvider = setup.local_model_providers.find(
      (provider) => provider.provider === form.localProvider,
    );
    const selectedProviderConfigured = selectedProvider?.configured === true;
    const credentials = (
      <div className="desktop-local-model-card">
        <div className="desktop-local-model-heading">
          <div>
            <strong>{t.desktop.base.localCredentials}</strong>
            <span>{t.desktop.base.localCredentialsDescription}</span>
          </div>
          <Badge tone={selectedProviderConfigured ? "success" : "neutral"}>
            {selectedProviderConfigured ? t.desktop.base.configured : t.desktop.base.notConfigured}
          </Badge>
        </div>
        <div className="desktop-field-grid">
          <Field layout="row" label={t.desktop.base.provider}>
            <Select
              disabled={credentialBusy}
              value={form.localProvider}
              onChange={(event) => onChange({ localProvider: event.target.value as Provider, localApiKey: "" })}
            >
              {setup.local_model_providers.map(({ provider, label }) => (
                <option key={provider} value={provider}>{label}</option>
              ))}
            </Select>
          </Field>
          <Field layout="row" label={t.desktop.base.apiKey}>
            <Input
              autoComplete="new-password"
              disabled={credentialBusy}
              onChange={(event) => onChange({ localApiKey: event.target.value })}
              placeholder={t.desktop.base.apiKeyPlaceholder}
              type="password"
              value={form.localApiKey}
            />
          </Field>
        </div>
        <div className="desktop-local-model-actions">
          <Button
            size="lg" icon={FileKey2}
            className="desktop-primary-button"
            disabled={credentialBusy || form.localApiKey.trim().length === 0}
            onClick={onSaveLocalCredential}
          >
            {credentialBusy ? t.desktop.base.savingLocalKey : t.desktop.base.saveLocalKey}
          </Button>
          {selectedProviderConfigured ? (
            <Button
              size="lg" icon={Trash2}
              className="desktop-local-model-delete"
              disabled={credentialBusy}
              onClick={() => onDeleteLocalCredential(form.localProvider)}
            >
              {t.desktop.base.deleteLocalKey}
            </Button>
          ) : null}
        </div>
        <p className="desktop-form-hint desktop-local-model-warning"><AlertTriangle size={ICON.sm} />{t.desktop.base.plaintextWarning}</p>
        <div className="desktop-local-auth-path">
          <span>{t.desktop.base.localAuthPath}</span>
          <code title={setup.local_auth_path}>{setup.local_auth_path}</code>
        </div>
        {setup.local_auth_error ? <Notice tone="danger">{setup.local_auth_error}</Notice> : null}
      </div>
    );
    return (
      <section className="desktop-settings-section">
        <DesktopSectionHeading
          badge={t.desktop.base.badge}
          description={t.desktop.base.description}
          headingRef={headingRef}
          title={t.desktop.sectionTitles.base}
        />
        {onboarding ? <Card className="desktop-local-model-container">{credentials}</Card> : credentials}
        <div className="desktop-field-grid">
          <Field layout="row" label={t.desktop.base.workspace}>
            <span className="desktop-path-input">
              <Input onChange={(event) => onChange({ workspaceRoot: event.target.value })} value={form.workspaceRoot} />
              <IconButton variant="secondary" size="lg" icon={FolderOpen} onClick={onSelectWorkspace} label={t.desktop.base.selectFolder} />
            </span>
          </Field>
        </div>
      </section>
    );
  }

  if (activeSection === "ziniao") {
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
                onChange={(event) => onChange({ ziniaoCompany: event.target.value })}
                placeholder={t.desktop.ziniao.company}
                value={form.ziniaoCompany}
              />
            </Field>
            <Field layout="row" label={t.desktop.ziniao.account}>
              <Input
                autoComplete="username"
                onChange={(event) => onChange({ ziniaoUsername: event.target.value })}
                placeholder={t.desktop.ziniao.accountPlaceholder}
                value={form.ziniaoUsername}
              />
            </Field>
            <Field layout="row" label={<>{t.desktop.ziniao.password}{setup.ziniao.password_configured ? t.desktop.keepBlankSuffix : ""}</>}>
              <Input
                autoComplete="new-password"
                onChange={(event) => onChange({ ziniaoPassword: event.target.value })}
                placeholder={setup.ziniao.password_configured ? t.desktop.storedPlaceholder : t.desktop.ziniao.passwordPlaceholder}
                type="password"
                value={form.ziniaoPassword}
              />
            </Field>
            <Field layout="row" label={t.desktop.ziniao.appVersion}>
              <Select
                disabled={platform === "darwin"}
                onChange={(event) => onChange({ ziniaoVersion: event.target.value as DesktopZiniaoVersion })}
                value={platform === "darwin" ? "v6" : form.ziniaoVersion}
              >
                <option value="v6">v6</option>
                {platform !== "darwin" ? <option value="v5">v5</option> : null}
              </Select>
            </Field>
            <Field layout="row" label={t.desktop.ziniao.appPath}>
              <span className="desktop-path-input">
                <Input
                  onChange={(event) => onChange({ ziniaoAppPath: event.target.value })}
                  placeholder={platform === "darwin" ? t.desktop.ziniao.appPathPlaceholderMac : t.desktop.ziniao.appPathPlaceholderWindows}
                  value={form.ziniaoAppPath}
                />
                <IconButton variant="secondary" size="lg" icon={FolderOpen} onClick={onSelectZiniaoApp} label={t.desktop.ziniao.selectApp} />
              </span>
            </Field>
            <Field layout="row" label={t.desktop.ziniao.webdriverPath}>
              <span className="desktop-path-input">
                <Input
                  onChange={(event) => onChange({ ziniaoWebDriverPath: event.target.value })}
                  placeholder={t.desktop.ziniao.webdriverPlaceholder}
                  value={form.ziniaoWebDriverPath}
                />
                <IconButton variant="secondary" size="lg" icon={FolderOpen} onClick={onSelectZiniaoWebDriverDirectory} label={t.desktop.ziniao.selectWebdriver} />
              </span>
            </Field>
          </div>
          {setup.ziniao.managed ? (
            <Button icon={Trash2} className="desktop-clear-integration" onClick={() => onClearIntegration("ziniao")}>
              {t.desktop.clearIntegration}
            </Button>
          ) : null}
        </div>
      </section>
    );
  }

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
              <Input autoComplete="username" value={form.mabangTmsAccount} onChange={event => onChange({ mabangTmsAccount: event.target.value })} />
            </Field>
            <Field layout="row" label={<>{labels.password}{setup.mabangTms.password_configured ? t.desktop.keepBlankSuffix : ""}</>}>
              <Input type="password" autoComplete="new-password" value={form.mabangTmsPassword}
                placeholder={setup.mabangTms.password_configured ? t.desktop.storedPlaceholder : ""}
                onChange={event => onChange({ mabangTmsPassword: event.target.value })} />
            </Field>
          </div>
          {setup.mabangTms.managed ? <Button icon={Trash2} className="desktop-clear-integration" onClick={() => onClearIntegration("mabangTms")}>{t.desktop.clearIntegration}</Button> : null}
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
              <Input autoComplete="username" value={form.yacangMobile} onChange={event => onChange({ yacangMobile: event.target.value })} />
            </Field>
            <Field layout="row" label={<>{labels.password}{setup.yacang.password_configured ? t.desktop.keepBlankSuffix : ""}</>}>
              <Input type="password" autoComplete="new-password" value={form.yacangPassword}
                placeholder={setup.yacang.password_configured ? t.desktop.storedPlaceholder : ""}
                onChange={event => onChange({ yacangPassword: event.target.value })} />
            </Field>
          </div>
          {setup.yacang.managed ? <Button icon={Trash2} className="desktop-clear-integration" onClick={() => onClearIntegration("yacang")}>{t.desktop.clearIntegration}</Button> : null}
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
              <Input value={form.shangmanTenantId} onChange={event => onChange({ shangmanTenantId: event.target.value })} />
            </Field>
            <Field layout="row" label={labels.username}>
              <Input autoComplete="username" value={form.shangmanUsername} onChange={event => onChange({ shangmanUsername: event.target.value })} />
            </Field>
            <Field layout="row" label={<>{labels.password}{setup.shangman.password_configured ? t.desktop.keepBlankSuffix : ""}</>}>
              <Input type="password" autoComplete="new-password" value={form.shangmanPassword}
                placeholder={setup.shangman.password_configured ? t.desktop.storedPlaceholder : ""}
                onChange={event => onChange({ shangmanPassword: event.target.value })} />
            </Field>
          </div>
          {setup.shangman.managed ? <Button icon={Trash2} className="desktop-clear-integration" onClick={() => onClearIntegration("shangman")}>{t.desktop.clearIntegration}</Button> : null}
        </div>
      </section>
    );
  }

  if (activeSection === "mabang") {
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
                onChange={(event) => onChange({ mabangAccount: event.target.value })}
                value={form.mabangAccount}
              />
            </Field>
            <Field layout="row" label={<>{t.desktop.mabang.password}{setup.mabang.password_configured ? t.desktop.keepBlankSuffix : ""}</>}>
              <Input
                autoComplete="new-password"
                onChange={(event) => onChange({ mabangPassword: event.target.value })}
                placeholder={setup.mabang.password_configured ? t.desktop.storedPlaceholder : t.desktop.mabang.passwordPlaceholder}
                type="password"
                value={form.mabangPassword}
              />
            </Field>
          </div>
          {setup.mabang.managed ? (
            <Button icon={Trash2} className="desktop-clear-integration" onClick={() => onClearIntegration("mabang")}>
              {t.desktop.clearIntegration}
            </Button>
          ) : null}
        </div>
      </section>
    );
  }

  if (activeSection === "feishu") {
    const status = desktopSettingsSectionStatus(t.desktop, "feishu", setup);
    return (
      <section className="desktop-settings-section">
        <DesktopSectionHeading
          badge={status}
          badgeTone={integrationStatusTone(setup.feishu.managed, setup.feishu.configured)}
          description={t.desktop.feishu.description}
          headingRef={headingRef}
          title={t.desktop.sectionTitles.feishu}
        />
        <div className="desktop-integration-fields">
          <IntegrationIssues issues={setup.feishu.issues} />
          <div className="desktop-field-grid">
            <Field layout="row" label="App ID">
              <Input
                autoComplete="off"
                onChange={(event) => onChange({ feishuAppId: event.target.value })}
                value={form.feishuAppId}
              />
            </Field>
            <Field layout="row" label={<>{t.desktop.feishu.appSecret}{setup.feishu.app_secret_configured ? t.desktop.keepBlankSuffix : ""}</>}>
              <Input
                autoComplete="new-password"
                onChange={(event) => onChange({ feishuAppSecret: event.target.value })}
                placeholder={setup.feishu.app_secret_configured ? t.desktop.storedPlaceholder : t.desktop.feishu.appSecretPlaceholder}
                type="password"
                value={form.feishuAppSecret}
              />
            </Field>
          </div>
          {setup.feishu.managed ? (
            <Button icon={Trash2} className="desktop-clear-integration" onClick={() => onClearIntegration("feishu")}>
              {t.desktop.clearIntegration}
            </Button>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <section className="desktop-settings-section">
      <DesktopSectionHeading
        description={t.desktop.logging.description}
        headingRef={headingRef}
        title={t.desktop.sectionTitles.logging}
      />
      <div className="desktop-field-grid">
        <Field layout="row" label={t.desktop.logging.profile}>
          <Select onChange={(event) => onChange({ logProfile: event.target.value as DesktopLogProfile })} value={form.logProfile}>
            <option value="off">{t.desktop.logProfiles.off}</option>
            <option value="standard">{t.desktop.logProfiles.standard}</option>
            <option value="diagnostic">{t.desktop.logProfiles.diagnostic}</option>
          </Select>
        </Field>
        <Field layout="row" label={t.desktop.logging.retention}>
          <Select
            disabled={form.logProfile === "off"}
            onChange={(event) => onChange({ logRetentionDays: Number(event.target.value) as DesktopLogRetentionDays })}
            value={form.logRetentionDays}
          >
            {[3, 7, 14, 30].map((days) => <option key={days} value={days}>{t.desktop.logging.retentionDays(String(days))}</option>)}
          </Select>
        </Field>
      </div>
      {form.logProfile === "diagnostic" ? (
        <Notice tone="warning">{t.desktop.logging.diagnosticWarning}</Notice>
      ) : null}
      <div className="desktop-logging-sinks">
        <LoggingSinkCard label="Desktop / Gateway" status={health.logging.desktop} />
        <LoggingSinkCard label="agent-cli" status={health.logging.agent_cli} />
      </div>
      <Card padding="sm"><div className="desktop-log-directory">
        <div><span>{t.desktop.logging.directory}</span><code>{setup.logging.directory}</code></div>
        <Button icon={ExternalLink} onClick={onOpenLogsDirectory}>{t.desktop.logging.openDirectory}</Button>
      </div></Card>
    </section>
  );
}

function CloudBindingDialog({
  settingsTheme,
  activating,
  cloud,
  enrollment,
  error,
  password,
  onActivate,
  onCancel,
  onPasswordChange,
  onSelect,
}: {
  settingsTheme: boolean;
  activating: boolean;
  cloud: DesktopCloudState;
  enrollment: DesktopCloudEnrollmentSelection | null;
  error: string;
  password: string;
  onActivate: () => void;
  onCancel: () => void;
  onPasswordChange: (value: string) => void;
  onSelect: () => void;
}) {
  const t = useUiText();
  const currentDevice = [cloud.device_name.trim(), cloud.vpn_ip.trim()].filter(Boolean).join(" · ");
  return <Dialog size="md" className={`desktop-cloud-binding-dialog${settingsTheme ? " desktop-settings-theme" : ""}`}
    title={t.desktop.cloud.bindingDialog.title} eyebrow={t.desktop.cloud.bindingDialog.eyebrow}
    description={t.desktop.cloud.bindingDialog.description} closeLabel={t.desktop.cloud.bindingDialog.cancelAria}
    busy={activating} onClose={onCancel} footer={<>
      <Button size="lg" disabled={activating} onClick={onCancel}>{t.desktop.cancel}</Button>
      <Button
        variant="primary" size="lg" icon={Cloud}
        className="desktop-primary-button"
        disabled={activating || !enrollment || password.trim().length < 12}
        onClick={onActivate}
      >
        {activating
          ? t.desktop.cloud.bindingDialog.switching
          : window.lxe?.desktop.platform === "darwin"
            ? t.desktop.cloud.bindingDialog.confirmMac
            : t.desktop.cloud.bindingDialog.confirm}
      </Button>
    </>}>
    <div className="desktop-cloud-binding-fields">
      <Card padding="sm"><div className="desktop-cloud-binding-current">
        <span>{t.desktop.cloud.bindingDialog.currentDevice}</span>
        <strong>{currentDevice || cloud.device_id}</strong>
      </div></Card>
      <Notice tone="warning">
        {window.lxe?.desktop.platform === "darwin"
          ? t.desktop.cloud.bindingDialog.warningMac
          : t.desktop.cloud.bindingDialog.warning}
      </Notice>
      <div className="desktop-cloud-activation">
        <Button size="lg" icon={FileKey2} className="desktop-path-button" disabled={activating} onClick={onSelect}>
          <span>{enrollment?.file_name || t.desktop.cloud.selectEnrollment}</span>
        </Button>
        <Field label={t.desktop.cloud.oneTimePassword}>
          <Input
            autoComplete="off"
            disabled={activating}
            onChange={(event) => onPasswordChange(event.target.value)}
            placeholder={t.desktop.cloud.passwordPlaceholder}
            type="password"
            value={password}
          />
        </Field>
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </div>
  </Dialog>;
}

function DesktopConfirmationDialog({
  settingsTheme,
  confirmation,
  onCancel,
  onConfirm,
}: {
  settingsTheme: boolean;
  confirmation: DesktopConfirmation;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useUiText();
  const diagnostic = confirmation.kind === "diagnostic";
  const deletingKey = confirmation.kind === "delete-local-model";
  const title = diagnostic
    ? t.desktop.confirm.diagnosticTitle
    : deletingKey
      ? t.desktop.confirm.deleteKeyTitle(confirmation.label)
      : t.desktop.confirm.clearTitle(confirmation.label);
  const description = diagnostic
    ? t.desktop.confirm.diagnosticDescription
    : deletingKey
      ? t.desktop.confirm.deleteKeyDescription
      : t.desktop.confirm.clearDescription(confirmation.label);
  return <ConfirmDialog className={`desktop-confirm-dialog${settingsTheme ? " desktop-settings-theme" : ""}`}
    title={title} description={description} tone={diagnostic ? "primary" : "danger"}
    confirmLabel={diagnostic ? t.desktop.confirm.diagnosticConfirm : deletingKey ? t.desktop.confirm.deleteKeyConfirm : t.desktop.confirm.clearConfirm}
    cancelLabel={t.desktop.cancel} onCancel={onCancel} onConfirm={onConfirm} />;
}

export function DesktopShell({
  children,
  fontSize,
  language,
  onFontSizeChange,
  onLanguageChange,
  onThemeChange,
  theme,
}: {
  children: (context: {
    cloud: DesktopCloudState;
    health: DesktopHealth;
    openSettings: (section?: DesktopSettingsSection) => void;
    setupComplete: boolean;
  }) => ReactNode;
  fontSize: DashboardFontSize;
  language: Language;
  onFontSizeChange: (fontSize: DashboardFontSize) => void;
  onLanguageChange: (language: Language) => void;
  onThemeChange: (theme: DashboardTheme) => void;
  theme: DashboardTheme;
}) {
  const queryClient = useQueryClient();
  const t = useUiText();
  const desktop = window.lxe?.desktop;
  const [setup, setSetup] = useState<DesktopSetupState | null>(null);
  const [onboardingDismissed, setOnboardingDismissed] = useState(
    () => initialOnboardingDismissed(),
  );
  const [health, setHealth] = useState<DesktopHealth | null>(null);
  const [cloud, setCloud] = useState<DesktopCloudState | null>(null);
  const [form, setForm] = useState<SetupForm | null>(null);
  const [activeErp, setActiveErp] = useState<ErpIntegrationName>("mabangTms");
  const [activeSettingsSection, setActiveSettingsSection] = useState<DesktopSettingsSection>("cloud");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [updateCheckRequest, setUpdateCheckRequest] = useState(0);
  const [saving, setSaving] = useState(false);
  const [credentialBusy, setCredentialBusy] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [cloudActivating, setCloudActivating] = useState(false);
  const [cloudEnrollment, setCloudEnrollment] = useState<DesktopCloudEnrollmentSelection | null>(null);
  const [cloudPassword, setCloudPassword] = useState("");
  const [cloudBindingDialogOpen, setCloudBindingDialogOpen] = useState(false);
  const [cloudEnrollmentError, setCloudEnrollmentError] = useState("");
  const [confirmation, setConfirmation] = useState<DesktopConfirmation | null>(null);
  const [notice, setNotice] = useState<DesktopNoticeState | null>(null);
  const [error, setError] = useState("");
  const [appGeneration, setAppGeneration] = useState(0);
  const sectionHeadingRef = useRef<HTMLHeadingElement>(null);
  const noticeSequence = useRef(0);
  const setupComplete = useRef<boolean | null>(null);
  const showSuccessNotice = (message: string): void => {
    noticeSequence.current += 1;
    setNotice(desktopSuccessNotice(noticeSequence.current, message));
  };
  const closeSettings = (): void => {
    setConfirmation(null);
    setCloudBindingDialogOpen(false);
    setCloudEnrollment(null);
    setCloudPassword("");
    setCloudEnrollmentError("");
    setSettingsOpen(false);
    setUpdateCheckRequest(0);
  };

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    void Promise.all([desktop.getSetupState(), desktop.getHealth(), desktop.getCloudState()]).then(([
      nextSetup,
      nextHealth,
      nextCloud,
    ]) => {
      if (cancelled) return;
      setSetup(nextSetup);
      setupComplete.current = nextSetup.complete;
      setHealth(nextHealth);
      setCloud(nextCloud);
      setForm(setupForm(nextSetup));
    }).catch((cause: unknown) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
    });
    const unsubscribeHealth = desktop.onStatusChanged((nextHealth) => {
      if (cancelled) return;
      setHealth(nextHealth);
      void desktop.getSetupState().then((nextSetup) => {
        if (cancelled) return;
        const completeChanged = setupComplete.current !== nextSetup.complete;
        setupComplete.current = nextSetup.complete;
        setSetup(nextSetup);
        if (completeChanged) setForm(setupForm(nextSetup));
      }).catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      });
    });
    const unsubscribeCloud = desktop.onCloudStateChanged((nextCloud) => {
      if (!cancelled) setCloud(nextCloud);
    });
    return () => {
      cancelled = true;
      unsubscribeCloud();
      unsubscribeHealth();
    };
  }, [desktop]);

  const inlineNotice = settingsOpen || (!setup?.complete && !onboardingDismissed);
  useEffect(() => {
    if (!inlineNotice || !notice?.autoDismissMs) return;
    const noticeId = notice.id;
    const timer = window.setTimeout(() => {
      setNotice((current) => current?.id === noticeId ? null : current);
    }, notice.autoDismissMs);
    return () => window.clearTimeout(timer);
  }, [notice, inlineNotice]);

  useEffect(() => {
    if (!setup?.complete) return;
    storeOnboardingDismissed();
    setOnboardingDismissed(true);
  }, [setup?.complete]);

  if (!desktop) {
    return <main className="desktop-loading" data-lxe-root-state="fatal">{t.desktop.preloadUnavailable}</main>;
  }
  const frameClassName = `desktop-window-frame desktop-platform-${desktop.platform}`;
  const dragRegion = <div aria-hidden className="desktop-window-drag-region" />;
  if (!setup || !form || !health || !cloud) {
    return (
      <main className={`desktop-loading ${frameClassName}`} data-lxe-root-state="loading">
        {dragRegion}
        {error ? <Notice tone="danger">{error}</Notice> : <LoadingState>{t.desktop.loading}</LoadingState>}
      </main>
    );
  }

  const updateForm = (patch: Partial<SetupForm>): void => setForm((current) => current ? { ...current, ...patch } : current);
  const refreshSetup = async (next: DesktopSetupState, clearedIntegration?: IntegrationName): Promise<void> => {
    queryClient.clear();
    setupComplete.current = next.complete;
    setSetup(next);
    setForm((current) => current && clearedIntegration
      ? desktopSettingsFormAfterClear(current, next, clearedIntegration)
      : setupForm(next));
    setHealth(await desktop.getHealth());
    setAppGeneration((value) => value + 1);
  };
  const refreshCredentialSetup = async (next: DesktopSetupState): Promise<void> => {
    queryClient.clear();
    setupComplete.current = next.complete;
    setSetup(next);
    setForm((current) => current ? { ...current, localApiKey: "" } : setupForm(next));
    setHealth(await desktop.getHealth());
    setAppGeneration((value) => value + 1);
  };
  const selectWorkspace = async (): Promise<void> => {
    const selected = await desktop.selectWorkspace();
    if (selected) updateForm({ workspaceRoot: selected });
  };
  const selectZiniaoApp = async (): Promise<void> => {
    const selected = await desktop.selectZiniaoApp();
    if (selected) updateForm({ ziniaoAppPath: selected });
  };
  const selectZiniaoWebDriverDirectory = async (): Promise<void> => {
    const selected = await desktop.selectZiniaoWebDriverDirectory();
    if (selected) updateForm({ ziniaoWebDriverPath: selected });
  };
  const selectCloudEnrollment = async (): Promise<void> => {
    setCloudEnrollmentError("");
    try {
      const selection = await desktop.selectCloudEnrollment();
      if (selection) setCloudEnrollment(selection);
    } catch (cause) {
      setCloudEnrollmentError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const activateCloudEnrollment = async (): Promise<void> => {
    if (!cloudEnrollment) return;
    const switchingBinding = cloudBindingDialogOpen;
    setCloudActivating(true);
    setCloudEnrollmentError("");
    try {
      const nextCloud = await desktop.activateCloudEnrollment({
        enrollment_id: cloudEnrollment.enrollment_id,
        password: cloudPassword,
      });
      setCloud(nextCloud);
      if (nextCloud.configured) {
        setCloudEnrollment(null);
        setCloudPassword("");
        setCloudBindingDialogOpen(false);
        showSuccessNotice(switchingBinding
          ? nextCloud.connection === "connected"
            ? t.desktop.cloud.bindingDialog.switchedConnected(nextCloud.device_name)
            : t.desktop.cloud.bindingDialog.switchedRetry(nextCloud.device_name)
          : nextCloud.connection === "connected"
            ? t.desktop.cloud.activatedConnected
            : t.desktop.cloud.activatedRetry);
      }
    } catch (cause) {
      setCloud(await desktop.getCloudState());
      setCloudEnrollmentError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setCloudActivating(false);
    }
  };
  const openCloudBindingDialog = (): void => {
    setError("");
    setCloudEnrollment(null);
    setCloudPassword("");
    setCloudEnrollmentError("");
    setCloudBindingDialogOpen(true);
  };
  const closeCloudBindingDialog = (): void => {
    if (cloudActivating) return;
    setCloudBindingDialogOpen(false);
    setCloudEnrollment(null);
    setCloudPassword("");
    setCloudEnrollmentError("");
  };
  const retryCloudConnection = async (): Promise<void> => {
    setCloudActivating(true);
    setError("");
    try {
      setCloud(await desktop.retryCloudConnection());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setCloudActivating(false);
    }
  };
  const queryCloudContext = async (confirm = false): Promise<void> => {
    setCloudActivating(true);
    setError("");
    try { setCloud(await (confirm ? desktop.confirmCloudDevice() : desktop.refreshCloudContext())); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setCloudActivating(false); }
  };
  const prepareCloudDependencies = async (): Promise<void> => {
    setCloudActivating(true);
    setCloudEnrollmentError("");
    try {
      setCloud(await desktop.prepareCloudDependencies());
    } catch (cause) {
      setCloudEnrollmentError(cause instanceof Error ? cause.message : String(cause));
      setCloud(await desktop.getCloudState());
    } finally {
      setCloudActivating(false);
    }
  };
  const openCloudDestination = async (destination: DesktopCloudDestination): Promise<void> => {
    if (cloud.native_access?.status !== "connected") return;
    setError("");
    try {
      await desktop.openCloudDestination(destination);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const baseInput = (): DesktopSetupInput => ({
    workspace_root: form.workspaceRoot,
    logging: { profile: form.logProfile, retention_days: form.logRetentionDays },
  });
  const formInput = (): DesktopSetupInput => {
    const ziniaoTouched = hasText(
      form.ziniaoCompany,
      form.ziniaoUsername,
      form.ziniaoPassword,
      form.ziniaoAppPath,
      form.ziniaoWebDriverPath,
    ) || setup.ziniao.configured;
    const mabangTmsTouched = hasText(form.mabangTmsAccount, form.mabangTmsPassword) || setup.mabangTms.configured;
    const yacangTouched = desktopYacangCredentialsChanged(form, setup);
    const shangmanTouched = hasText(form.shangmanTenantId, form.shangmanUsername, form.shangmanPassword) || setup.shangman.configured;
    const mabangTouched = hasText(form.mabangAccount, form.mabangPassword) || setup.mabang.configured;
    const feishuTouched = hasText(form.feishuAppId, form.feishuAppSecret) || setup.feishu.configured;
    return {
      ...baseInput(),
      ...(ziniaoTouched ? {
        ziniao: {
          action: "save" as const,
          company: form.ziniaoCompany,
          username: form.ziniaoUsername,
          ...(form.ziniaoPassword ? { password: form.ziniaoPassword } : {}),
          app_version: desktop.platform === "darwin" ? "v6" : form.ziniaoVersion,
          app_path: form.ziniaoAppPath,
          webdriver_path: form.ziniaoWebDriverPath,
        },
      } : {}),
      ...(mabangTmsTouched ? {
        mabangTms: { action: "save" as const, account: form.mabangTmsAccount,
          ...(form.mabangTmsPassword ? { password: form.mabangTmsPassword } : {}) },
      } : {}),
      ...(yacangTouched ? {
        yacang: { action: "save" as const, mobile: form.yacangMobile,
          ...(form.yacangPassword ? { password: form.yacangPassword } : {}) },
      } : {}),
      ...(shangmanTouched ? {
        shangman: { action: "save" as const, tenant_id: form.shangmanTenantId, username: form.shangmanUsername,
          ...(form.shangmanPassword ? { password: form.shangmanPassword } : {}),
        },
      } : {}),
      ...(mabangTouched ? {
        mabang: {
          action: "save" as const,
          account: form.mabangAccount,
          ...(form.mabangPassword ? { password: form.mabangPassword } : {}),
        },
      } : {}),
      ...(feishuTouched ? {
        feishu: {
          action: "save" as const,
          app_id: form.feishuAppId,
          ...(form.feishuAppSecret ? { app_secret: form.feishuAppSecret } : {}),
        },
      } : {}),
    };
  };
  const saveLocalCredential = async (): Promise<void> => {
    const apiKey = form.localApiKey.trim();
    if (!apiKey || credentialBusy) return;
    const provider = form.localProvider;
    setCredentialBusy(true);
    setError("");
    try {
      await refreshCredentialSetup(await desktop.saveLocalModelCredential({ provider, api_key: apiKey }));
      showSuccessNotice(t.desktop.base.savedLocalKey(
        setup.local_model_providers.find((item) => item.provider === provider)?.label ?? provider,
      ));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setCredentialBusy(false);
    }
  };
  const performDeleteLocalCredential = async (provider: Provider): Promise<void> => {
    if (credentialBusy) return;
    setCredentialBusy(true);
    setError("");
    try {
      await refreshCredentialSetup(await desktop.deleteLocalModelCredential(provider));
      showSuccessNotice(t.desktop.base.deletedLocalKey(
        setup.local_model_providers.find((item) => item.provider === provider)?.label ?? provider,
      ));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setCredentialBusy(false);
    }
  };
  const persistSetup = async (): Promise<void> => {
    setSaving(true);
    setError("");
    try {
      await refreshSetup(await desktop.saveSetup(formInput()));
      closeSettings();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };
  const save = (event: FormEvent): void => {
    event.preventDefault();
    if (activeSettingsSection === "account" || activeSettingsSection === "appearance"
      || activeSettingsSection === "cloud"
      || activeSettingsSection === "status" || activeSettingsSection === "usage") return;
    if (form.logProfile === "diagnostic" && setup.logging.profile !== "diagnostic") {
      setConfirmation({ kind: "diagnostic" });
      return;
    }
    void persistSetup();
  };
  const performClearIntegration = async (name: IntegrationName): Promise<void> => {
    setSaving(true);
    setError("");
    try {
      const input: DesktopSetupInput = {
        ...(setup.complete ? {
          workspace_root: setup.workspace_root,
          logging: {
            profile: setup.logging.profile,
            retention_days: setup.logging.retention_days,
          },
        } : {
          ...baseInput(),
          logging: {
            profile: setup.logging.profile,
            retention_days: setup.logging.retention_days,
          },
        }),
        [name]: { action: "clear" },
      };
      await refreshSetup(await desktop.saveSetup(input), name);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };
  const clearIntegration = (name: IntegrationName): void => {
    setConfirmation({ kind: "clear-integration", integration: name, label: t.desktop.integrationNames[name] });
  };
  const deleteLocalCredential = (provider: Provider): void => {
    if (credentialBusy) return;
    const label = setup.local_model_providers.find((item) => item.provider === provider)?.label ?? provider;
    setConfirmation({ kind: "delete-local-model", provider, label });
  };
  const confirmPendingAction = (): void => {
    const pending = confirmation;
    if (!pending) return;
    setConfirmation(null);
    if (pending.kind === "diagnostic") {
      void persistSetup();
    } else if (pending.kind === "clear-integration") {
      void performClearIntegration(pending.integration);
    } else {
      void performDeleteLocalCredential(pending.provider);
    }
  };
  const restart = async (): Promise<void> => {
    setRestarting(true);
    setError("");
    try {
      setHealth(await desktop.restartAgent());
      queryClient.clear();
      setAppGeneration((value) => value + 1);
    } finally {
      setRestarting(false);
    }
  };
  const baseline = setupForm(setup);
  const editableSection: DesktopSettingsFormSection = activeSettingsSection === "status"
    || activeSettingsSection === "account" || activeSettingsSection === "appearance"
    || activeSettingsSection === "cloud" || activeSettingsSection === "usage"
    ? "base"
    : activeSettingsSection === "erp" ? activeErp : activeSettingsSection;
  const selectSettingsSection = (section: DesktopSettingsSection): void => {
    setActiveSettingsSection(section);
    window.requestAnimationFrame(() => sectionHeadingRef.current?.focus());
  };
  const settingsFields = (
    <DesktopSettingsForm
      onboarding={!setup.complete && !onboardingDismissed}
      activeSection={editableSection}
      credentialBusy={credentialBusy}
      form={form}
      health={health}
      headingRef={sectionHeadingRef}
      saving={saving}
      onChange={updateForm}
      onClearIntegration={clearIntegration}
      onDeleteLocalCredential={deleteLocalCredential}
      onOpenLogsDirectory={() => { void desktop.openLogsDirectory().catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : String(cause));
      }); }}
      onSelectWorkspace={() => { void selectWorkspace(); }}
      onSelectZiniaoApp={() => { void selectZiniaoApp(); }}
      onSelectZiniaoWebDriverDirectory={() => { void selectZiniaoWebDriverDirectory(); }}
      onSaveLocalCredential={() => { void saveLocalCredential(); }}
      platform={desktop.platform}
      setup={setup}
    />
  );
  const settingsBodyContent = activeSettingsSection === "cloud" ? (
    <DesktopCloudPanel
      activating={cloudActivating}
      cloud={cloud}
      enrollment={cloudEnrollment}
      headingRef={sectionHeadingRef}
      onActivate={() => { void activateCloudEnrollment(); }}
      onOpenDestination={(destination) => { void openCloudDestination(destination); }}
      onPasswordChange={setCloudPassword}
      onPrepareDependencies={() => { void prepareCloudDependencies(); }}
      onRetry={() => { void retryCloudConnection(); }}
      onRefreshContext={() => { void queryCloudContext(); }}
      onConfirmDevice={() => { void queryCloudContext(true); }}
      onSelect={() => { void selectCloudEnrollment(); }}
      onSwitchBinding={openCloudBindingDialog}
      password={cloudPassword}
      enrollmentError={cloudEnrollmentError}
    />
  ) : activeSettingsSection === "account" ? (
    <AccountPanel desktop={desktop} headingRef={sectionHeadingRef} />
  ) : activeSettingsSection === "appearance" ? (
    <DesktopAppearancePanel
      fontSize={fontSize}
      headingRef={sectionHeadingRef}
      onFontSizeChange={onFontSizeChange}
      onThemeChange={onThemeChange}
      theme={theme}
    />
  ) : activeSettingsSection === "usage" ? (
    <UsagePanel desktop={desktop} headingRef={sectionHeadingRef} language={language} />
  ) : activeSettingsSection === "erp" ? (
    <ErpSettingsTabs active={activeErp} baseline={baseline} form={form} onSelect={setActiveErp}>
      {settingsFields}
    </ErpSettingsTabs>
  ) : settingsFields;
  const settingsBody = (
    <fieldset className="desktop-settings-fieldset" disabled={saving}>
      {settingsBodyContent}
    </fieldset>
  );
  const settingsNavigation = (showStatus: boolean) => (
    <DesktopSettingsNavigation
      activeSection={activeSettingsSection}
      baseline={baseline}
      form={form}
      fontSize={fontSize}
      health={health}
      cloud={cloud}
      language={language}
      onLanguageChange={onLanguageChange}
      onSelect={selectSettingsSection}
      setup={setup}
      showStatus={showStatus}
    />
  );
  const confirmationDialog = confirmation ? (
    <DesktopConfirmationDialog
      settingsTheme={settingsOpen}
      confirmation={confirmation}
      onCancel={() => setConfirmation(null)}
      onConfirm={confirmPendingAction}
    />
  ) : null;
  const cloudBindingDialog = cloudBindingDialogOpen ? (
    <CloudBindingDialog
      settingsTheme={settingsOpen}
      activating={cloudActivating}
      cloud={cloud}
      enrollment={cloudEnrollment}
      error={cloudEnrollmentError}
      onActivate={() => { void activateCloudEnrollment(); }}
      onCancel={closeCloudBindingDialog}
      onPasswordChange={setCloudPassword}
      onSelect={() => { void selectCloudEnrollment(); }}
      password={cloudPassword}
    />
  ) : null;

  if (!setup.complete && !onboardingDismissed) {
    return (
      <main className={`desktop-onboarding ${frameClassName}`} data-lxe-root-state="setup">
        {dragRegion}
        <form className="desktop-onboarding-card desktop-settings-surface" onSubmit={save}>
          <div className="desktop-onboarding-header">
            <div className="desktop-onboarding-mark"><BrandMark title="LXE Agent" /></div>
            <div>
              <p className="desktop-eyebrow">{t.desktop.onboarding.eyebrow}</p>
              <h1>{t.desktop.onboarding.title}</h1>
              <p className="desktop-onboarding-copy">{t.desktop.onboarding.copy}</p>
            </div>
          </div>
          <div className="desktop-settings-workspace">
            {settingsNavigation(false)}
            <div className="desktop-settings-content">
              {settingsBody}
              {notice ? (
                <Notice tone="success" className="desktop-settings-feedback" onDismiss={notice.dismissible ? () => setNotice(null) : undefined}>
                  {notice.message}
                </Notice>
              ) : null}
              {error ? <Notice tone="danger" className="desktop-settings-feedback">{error}</Notice> : null}
            </div>
          </div>
          <footer className="desktop-onboarding-footer">
            <span>{activeSettingsSection === "appearance"
              ? t.desktop.onboarding.footerAppearance
              : activeSettingsSection === "cloud"
                ? t.desktop.onboarding.footerCloud
                : t.desktop.onboarding.footerBase}</span>
            <Button
              size="lg"
              className="desktop-onboarding-skip"
              disabled={saving || credentialBusy}
              onClick={() => {
                storeOnboardingDismissed();
                setOnboardingDismissed(true);
              }}
            >
              {t.desktop.onboarding.defer}
            </Button>
            {activeSettingsSection !== "account" && activeSettingsSection !== "appearance" && activeSettingsSection !== "cloud" && activeSettingsSection !== "usage" ? (
              <Button variant="primary" size="lg" className="desktop-primary-button" disabled={saving || credentialBusy} type="submit">
                {saving ? t.desktop.onboarding.starting : t.desktop.onboarding.submit}
              </Button>
            ) : null}
          </footer>
        </form>
        {confirmationDialog}
        {cloudBindingDialog}
      </main>
    );
  }

  const openSettings = (section: DesktopSettingsSection = "status"): void => {
    setForm(setupForm(setup));
    setActiveSettingsSection(section);
    setConfirmation(null);
    setError("");
    setSettingsOpen(true);
  };
  return (
    <div className={frameClassName} data-lxe-root-state="ready">
      {dragRegion}
      {desktop.platform === "win32" ? <WindowsTitlebar language={language} onAction={action => {
        if (!action) return;
        if (!settingsOpen) openSettings();
        if (action === "check-updates") setUpdateCheckRequest(value => value + 1);
      }} /> : null}
      <div key={appGeneration}>{children({ cloud, health, openSettings, setupComplete: setup.complete })}</div>
      {notice && !settingsOpen ? (
        <Toast key={notice.id} tone="success" duration={notice.autoDismissMs ?? null} dismissLabel={t.desktop.closeNotice}
          onDismiss={() => setNotice(null)}>{notice.message}</Toast>
      ) : null}
      {settingsOpen ? (
        <Dialog bare className="desktop-settings-modal desktop-settings-theme" aria-label={t.desktop.settingsTitle}
          onClose={closeSettings} form={{ onSubmit: save }}>
          <IconButton icon={X} label={t.desktop.closeSettings} className="desktop-close-button desktop-settings-dismiss" onClick={closeSettings} />
          <div className="desktop-settings-workspace">
            {settingsNavigation(true)}
            <div className="desktop-settings-content">
              {activeSettingsSection === "status" ? (
                <DesktopStatusPanel
                  headingRef={sectionHeadingRef}
                  health={health}
                  onRestart={() => { void restart().catch(cause => setError(cause instanceof Error ? cause.message : String(cause))); }}
                  restarting={restarting}
                />
              ) : settingsBody}
              {notice ? (
                <Notice tone="success" className="desktop-settings-feedback" onDismiss={notice.dismissible ? () => setNotice(null) : undefined}>
                  {notice.message}
                </Notice>
              ) : null}
              {error ? <Notice tone="danger" className="desktop-settings-feedback">{error}</Notice> : null}
            </div>
          </div>
          <footer>
            <div className="desktop-version-updates">
              <span className="desktop-version">{health?.version ? `v${health.version}` : "—"}</span>
              <UpdateControl manual checkRequest={updateCheckRequest} />
            </div>
            {activeSettingsSection !== "status"
              && activeSettingsSection !== "account" && activeSettingsSection !== "appearance"
              && activeSettingsSection !== "cloud" && activeSettingsSection !== "usage" ? (
              <Button variant="primary" size="lg" className="desktop-primary-button" disabled={saving || credentialBusy} type="submit">
                {saving ? t.desktop.settings.saving : t.desktop.settings.submit}
              </Button>
            ) : null}
          </footer>
        </Dialog>
      ) : null}
      {confirmationDialog}
      {cloudBindingDialog}
    </div>
  );
}

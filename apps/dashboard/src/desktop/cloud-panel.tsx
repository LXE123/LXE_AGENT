import type { ReactNode, RefObject } from "react";
import { Activity, Cloud, ExternalLink, FileKey2, RotateCcw, Settings2, ShieldCheck, Store, type LucideIcon } from "lucide-react";
import type { DesktopCloudDestination, DesktopCloudEnrollmentSelection, DesktopCloudState } from "@lxe/desktop-protocol";
import { useUiText } from "../shared/i18n";
import { ICON } from "../shared/icon-size";
import { Badge } from "../shared/ui/badge";
import { Button } from "../shared/ui/button";
import { Dialog } from "../shared/ui/dialog";
import { Field, Input } from "../shared/ui/field";
import { Notice } from "../shared/ui/notice";
import { Card, CardLink } from "../shared/ui/surface";
import { DeviceContextPanel } from "./device-context-panel";
import { NativeCloudPanel } from "./native-cloud-panel";
import { desktopCloudBindingSwitchAvailable, desktopCloudShortcutAvailable } from "./settings-model";
import { DesktopSectionHeading } from "./settings-section-heading";

interface EnrollmentProps {
  activating: boolean;
  cloud: DesktopCloudState;
  enrollment: DesktopCloudEnrollmentSelection | null;
  password: string;
  enrollmentError: string;
  onActivate: () => void;
  onPasswordChange: (value: string) => void;
  onPrepareDependencies: () => void;
  onRetry: () => void;
  onSelect: () => void;
  onSwitchBinding: () => void;
}

function DeviceEnrollment({ activating, cloud, enrollment, password, enrollmentError, onActivate,
  onPasswordChange, onPrepareDependencies, onRetry, onSelect, onSwitchBinding }: EnrollmentProps) {
  const t = useUiText();
  const deviceIdentity = [cloud.device_name.trim(), cloud.vpn_ip.trim()].filter(Boolean).join(" · ");
  if (cloud.auth_mode === "account") {
    return <details className="desktop-cloud-advanced">
      <summary>{t.desktop.cloud.permission.enrollmentAdvanced}</summary>
      <p className="desktop-form-hint">{cloud.configured ? t.desktop.account.deviceFallback : t.desktop.account.deviceEnrollmentHint}</p>
      {cloud.configured && <p>{t.desktop.cloud.bindingDialog.currentDevice} · {deviceIdentity || cloud.device_id}</p>}
    </details>;
  }
  const connected = cloud.connection === "connected";
  const nativeConnected = cloud.native_access?.status === "connected";
  const supported = cloud.connection !== "unsupported";
  const dependenciesReady = cloud.dependency_state === "ready"
    || cloud.dependency_state === "not_required";
  const dependenciesInstalling = cloud.dependency_state === "installing_homebrew"
    || cloud.dependency_state === "installing_wireguard_tools";
  return <section className="desktop-cloud-enrollment">
    <h3 className="desktop-cloud-permission-heading">{t.desktop.cloud.permission.enrollmentTitle}
      {!cloud.configured && !cloud.device_context?.device && <Badge>
        {supported ? t.desktop.cloud.unconfiguredBadge : t.desktop.cloud.unsupportedBadge}
      </Badge>}
    </h3>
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
  </section>;
}

export function DesktopCloudPanel({ children, headingRef, onOpenDestination, onRefreshContext,
  onConfirmDevice, ...enrollmentProps }: EnrollmentProps & {
  children?: ReactNode;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onOpenDestination: (destination: DesktopCloudDestination) => void;
  onRefreshContext: () => void;
  onConfirmDevice: () => void;
}) {
  const t = useUiText();
  const { cloud, activating } = enrollmentProps;
  const accountMode = cloud.auth_mode === "account";
  const canOpen = cloud.native_access?.status === "connected" && !(accountMode && cloud.account_expired);
  const shortcuts: Array<{
    admin?: boolean;
    description: string;
    destination: DesktopCloudDestination;
    icon: LucideIcon;
    label: string;
  }> = [
    {
      admin: true,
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
  const availableShortcuts = shortcuts.filter(shortcut => desktopCloudShortcutAvailable(shortcut.destination, cloud));
  return (
    <section className="desktop-settings-section desktop-cloud-panel">
      <DesktopSectionHeading description={t.desktop.cloud.description} headingRef={headingRef} title={t.desktop.sectionTitles.account} />
      {children}
      <NativeCloudPanel cloud={cloud} />
      {(accountMode || cloud.configured || cloud.device_context?.device) && availableShortcuts.length > 0 ? (
        <div className="desktop-cloud-shortcuts">
          <div className="desktop-cloud-shortcuts-heading">
            <div>
              <strong>{t.desktop.cloud.shortcuts.title}</strong>
              <span>{t.desktop.cloud.shortcuts.description}</span>
            </div>
            {!canOpen ? (
              <span className="desktop-cloud-shortcuts-unavailable">
                {t.desktop.cloud.shortcuts.unavailable}
              </span>
            ) : null}
          </div>
          <div className="desktop-cloud-shortcuts-grid">
            {availableShortcuts.map((shortcut) => {
              const Icon = shortcut.icon;
              return (
                <Card key={shortcut.destination} padding="sm" variant="raised">
                  <CardLink data-destination={shortcut.destination}
                    aria-label={`${shortcut.label}: ${shortcut.description}`}
                    disabled={!canOpen}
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
      <DeviceEnrollment {...enrollmentProps} />
    </section>
  );
}

export function CloudBindingDialog({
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

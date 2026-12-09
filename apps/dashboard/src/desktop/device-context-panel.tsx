import { Panel } from "../shared/ui/surface";
import { EmptyState } from "../shared/ui/feedback";
import { Notice } from "../shared/ui/notice";
import { Button } from "../shared/ui/button";
import { Badge, type BadgeTone } from "../shared/ui/badge";
import { ChevronDown, Monitor, RotateCcw, UserRound } from "lucide-react";
import type { DesktopCloudPermissionStatus, DesktopCloudState } from "@lxe/desktop-protocol";
import { ICON } from "../shared/icon-size";
import { useUiText } from "../shared/i18n";
import { skillTypeDisplay } from "../shared/format";

const permissionTone: Record<DesktopCloudPermissionStatus, BadgeTone> = {
  pending_verification: "neutral", verified: "success", cached: "warning", unassigned: "neutral", denied: "danger", error: "danger",
};

export function DeviceContextPanel({ cloud, busy, onRefresh, onConfirm }: {
  cloud: DesktopCloudState; busy: boolean; onRefresh: () => void; onConfirm: () => void;
}) {
  const text = useUiText();
  const t = text.desktop.cloud.permission;
  const context = cloud.device_context;
  const device = context?.device;
  const pending = context?.pending_device;
  const known = cloud.permission_verified_at > 0 && cloud.permission_status !== "denied" && !pending;
  // Presentation only: never change grants, infer permissions, or hide unknown identifiers.
  const label = (group: keyof typeof t.labels, value: string) => {
    const labels: Readonly<Record<string, string>> = t.labels[group];
    return Object.hasOwn(labels, value) ? labels[value]! : value;
  };
  const skillTypes = skillTypeDisplay(text, cloud.skill_type_catalog);
  const grantList = (group: keyof typeof t.labels, values: string[] | null | undefined, all: string) =>
    !known || values == null ? t.unknown : !values.length ? t.empty : values.map(value => value === "*" ? all : label(group, value)).join(" · ");
  const note = t.notes[cloud.permission_status];
  const IdentityIcon = cloud.auth_mode === "account" ? UserRound : Monitor;
  const hasGrants = [context?.skill_types, cloud.desktop_features, context?.server_capabilities, context?.erp_actions]
    .some(grants => grants && grants.length > 0);
  const direct = cloud.permission_profile === "direct" || (cloud.permission_profile === null && hasGrants);
  const authorization = !known ? t.unknown : direct ? t.directGrants
    : cloud.profile_labels[t.labelLocale] ?? cloud.permission_profile ?? t.unassigned;
  const showSkills = known || (!pending && (cloud.permission_status === "pending_verification" || cloud.permission_status === "error"));

  return <Panel><section className={`desktop-cloud-permission desktop-device-context ${cloud.permission_status}`} aria-label={t.contextTitle}>
    <header className="device-permission-header">
      <span className="device-permission-icon"><IdentityIcon size={ICON.lg} aria-hidden /></span>
      <div className="device-permission-identity">
        {pending ? <span className="device-permission-eyebrow">{t.previousDevice}</span> : null}
        <div className="device-permission-title">
          <h4>{device?.display_name || (cloud.auth_mode === "account" ? text.desktop.account.identity : cloud.device_name || t.unknown)}</h4>
          {cloud.auth_mode === "account" && device && <Badge>{text.desktop.account.identity}</Badge>}
          <Badge tone={permissionTone[cloud.permission_status]}>{t.status[cloud.permission_status]}</Badge>
        </div>
      </div>
      <Button icon={RotateCcw} disabled={busy} onClick={onRefresh} className="device-permission-refresh">{t.refresh}</Button>
    </header>

    {note ? <p className="device-permission-note" role={cloud.permission_status === "denied" ? "alert" : "status"}>{note}</p> : null}
    {pending ? <Notice tone="warning" role="alert" title={t.changed} action={
      <Button className="device-permission-confirm" disabled={busy} onClick={onConfirm}>{t.confirm}</Button>
    }>
      {pending.display_name} · {pending.wireguard_ip}
    </Notice> : null}

    <div className="device-permission-profile"><span>{t.authorization}</span><span>{authorization}</span></div>
    <div className="device-permission-skills">
      <span className="device-permission-label">{t.skills}</span>
      {showSkills && context?.skill_types?.length ? <ul aria-label={t.skills}>
        {[...context.skill_types].sort(skillTypes.compare).map(value => <li key={value}>{value === "*" ? t.allSkills : skillTypes.label(value)}</li>)}
      </ul> : <EmptyState layout="inline">{!known || context?.skill_types == null ? t.unknown : t.empty}</EmptyState>}
    </div>
    <p className="device-permission-checked">{t.checked} · {cloud.permission_verified_at ? new Date(cloud.permission_verified_at * 1000).toLocaleString(t.labelLocale) : t.unknown}</p>

    <details className="device-permission-details">
      <summary><ChevronDown size={ICON.xs} aria-hidden />{t.details}</summary>
      <dl>
        <div><dt>{t.features}</dt><dd>{grantList("features", cloud.desktop_features, t.allFeatures)}</dd></div>
        <div><dt>{t.services}</dt><dd>{grantList("services", context?.server_capabilities, t.allServices)}</dd></div>
        <div><dt>{t.actions}</dt><dd>{grantList("actions", context?.erp_actions, t.allActions)}</dd></div>
      </dl>
    </details>
    {cloud.permission_error ? <details className="device-permission-error">
      <summary><ChevronDown size={ICON.xs} aria-hidden />{t.errorDetails}</summary>
      <pre>{cloud.permission_error}</pre>
    </details> : null}
  </section></Panel>;
}

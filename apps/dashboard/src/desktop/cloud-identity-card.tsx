import type { DesktopAccountProfile, DesktopCloudPermissionStatus, DesktopCloudState } from "@lxe/desktop-protocol";
import { CloudOff, Monitor, RotateCcw, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { useUiText } from "../shared/i18n";
import { ICON } from "../shared/icon-size";
import { Badge, type BadgeTone } from "../shared/ui/badge";
import { Button } from "../shared/ui/button";
import { Notice } from "../shared/ui/notice";
import { Panel } from "../shared/ui/surface";
import type { CloudIdentity } from "./cloud-identity";
import type { AccountBridge, useCloudAccount } from "./use-cloud-account";

function AccountAvatar({ profile, load }: { profile: DesktopAccountProfile; load: AccountBridge["getAccountAvatar"] }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!profile.avatar_id) return;
    let active = true;
    void load(profile.avatar_id).catch(() => null).then(image => { if (active) setSrc(image); });
    return () => { active = false; };
  }, [profile, load]);
  return src ? <img src={src} alt="" onError={() => setSrc(null)} /> : <UserRound size={ICON.lg} aria-hidden />;
}

const permissionTone: Record<DesktopCloudPermissionStatus, BadgeTone> = {
  pending_verification: "neutral", verified: "success", cached: "warning", unassigned: "neutral", denied: "danger", error: "danger",
};

function NativeAccessStatus({ cloud, identity, busy, onRefresh }: {
  cloud: DesktopCloudState; identity: CloudIdentity; busy: boolean; onRefresh: () => void;
}) {
  const desktop = useUiText().desktop;
  const t = desktop.cloud.nativeAccess;
  const access = cloud.native_access;
  if (!access) return null;
  const model = identity.accountMode && identity.connected
    && access.model_status === "unavailable" && !access.last_error
    ? desktop.account.noModel : t.models[access.model_status];
  const verified = access.verified_at > 0 && new Date(access.verified_at * 1000).toLocaleString(t.locale);
  const tone = identity.connected ? "success" : ["denied", "error"].includes(access.status) ? "danger" : "neutral";
  return <>
    <div className="desktop-cloud-status">
      <p role="status"><Badge tone={tone}>{t.states[access.status]}</Badge> · {model}
        {verified && ` · ${t.checked} ${verified}`}
      </p>
      <Button icon={RotateCcw} className="device-permission-refresh" disabled={busy} onClick={onRefresh}>{t.refresh}</Button>
    </div>
    {!identity.expired && access.last_error && <Notice tone="danger">{access.last_error}</Notice>}
  </>;
}

export function CloudIdentityCard({ cloud, identity, account, busy, onRefresh, onConfirm, onOpenEnrollment }: {
  cloud: DesktopCloudState;
  identity: CloudIdentity;
  account: ReturnType<typeof useCloudAccount>;
  busy: boolean;
  onRefresh: () => void;
  onConfirm: () => void;
  onOpenEnrollment: () => void;
}) {
  const { account: t, cloud: copy } = useUiText().desktop;
  const permission = copy.permission;
  const { profile, busy: accountBusy, run, cancel, readFailed, error } = account;
  const device = cloud.device_context?.device;
  const pending = cloud.device_context?.pending_device;
  const { kind, expired } = identity;
  const note = permission.notes[cloud.permission_status];
  const Icon = kind === "account" ? UserRound : kind === "device" ? Monitor : CloudOff;
  const name = kind === "account" ? profile?.name || device?.display_name || t.identity
    : kind === "device" ? device?.display_name || cloud.device_name || permission.unknown : copy.notConnected;

  return <Panel><div className="desktop-cloud-identity">
    <header className="device-permission-header">
      <span className="device-permission-icon">
        {kind === "account" && !expired && profile
          ? <AccountAvatar key={profile.avatar_id} profile={profile} load={account.getAccountAvatar} />
          : <Icon size={ICON.lg} aria-hidden />}
      </span>
      <div className="desktop-account-identity">
        {pending && <span>{permission.previousDevice}</span>}
        <div className="device-permission-title">
          <h4>{name}</h4>
          {(cloud.device_context || kind === "account") &&
            <Badge tone={permissionTone[cloud.permission_status]}>{permission.status[cloud.permission_status]}</Badge>}
        </div>
        {profile && <div role="group" aria-label={t.department}>{profile.department_sync_status === "failed" ? t.syncFailed
          : profile.departments.join(" · ") || t.missing}</div>}
        {kind === "device" && <span>{cloud.configured ? copy.wireguardIdentity : copy.networkIdentity}</span>}
        {kind === "disconnected" && <span>{copy.signInHint}</span>}
      </div>
      <div className="desktop-account-actions">
        {accountBusy === "login" || accountBusy === "read" ? <>
          <span role="status">{accountBusy === "login" ? t.waiting : t.loading}</span>
          {accountBusy === "login" && <Button onClick={cancel}>{t.cancel}</Button>}
        </> : kind === "account" ? <>
          {expired && <Button variant="primary" disabled={!!accountBusy} onClick={() => run("login")}>{t.signInAgain}</Button>}
          <Button disabled={!!accountBusy} onClick={() => run("logout")}>{t.signOut}</Button>
        </> : <>
          {kind === "disconnected" && <Button variant="ghost" className="desktop-cloud-import" onClick={onOpenEnrollment}>{copy.importDevice}</Button>}
          <Button variant={kind === "device" ? "ghost" : "primary"} disabled={!!accountBusy} onClick={() => run("login")}>
            {kind === "device" ? t.signInInstead : t.signIn}
          </Button>
          {readFailed && <Button onClick={() => run("logout")}>{t.signOut}</Button>}
        </>}
        {(profile?.offline || error) && !accountBusy && <Button onClick={() => run("read")}>{t.retry}</Button>}
      </div>
    </header>
    {expired && <Notice tone="danger">{t.expired}</Notice>}
    {profile?.offline && !expired && <Notice>{t.offline}</Notice>}
    {error && <Notice tone="danger">{error}</Notice>}
    {note && kind !== "disconnected" && <p className="device-permission-note" role={cloud.permission_status === "denied" ? "alert" : "status"}>{note}</p>}
    {pending && <Notice tone="warning" role="alert" title={permission.changed} action={
      <Button disabled={busy} onClick={onConfirm}>{permission.confirm}</Button>
    }>{pending.display_name} · {pending.wireguard_ip}</Notice>}
    <NativeAccessStatus cloud={cloud} identity={identity} busy={busy} onRefresh={onRefresh} />
  </div></Panel>;
}

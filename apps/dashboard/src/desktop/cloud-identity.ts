import type { DesktopAccountProfile, DesktopCloudState } from "@lxe/desktop-protocol";

export type CloudIdentityKind = "account" | "device" | "disconnected";

export interface CloudIdentity {
  kind: CloudIdentityKind;
  accountMode: boolean;
  expired: boolean;
  connected: boolean;
  usable: boolean;
  isAdmin: boolean;
}

type IdentityState = Partial<Pick<DesktopCloudState,
  "auth_mode" | "account_expired" | "account_role" | "configured" | "device_context" | "native_access"
>>;

export function cloudIdentity(cloud: IdentityState, profile?: DesktopAccountProfile | null): CloudIdentity {
  const accountMode = cloud.auth_mode === "account";
  const connected = cloud.native_access?.status === "connected";
  const kind = accountMode || profile ? "account"
    : cloud.device_context?.device || cloud.configured || connected ? "device" : "disconnected";
  const expired = kind === "account" && (cloud.account_expired === true || profile?.expired === true);
  const isAdmin = accountMode ? cloud.account_role === "admin" : cloud.native_access?.is_admin ?? false;
  return { kind, accountMode, expired, connected, usable: connected && !expired, isAdmin };
}

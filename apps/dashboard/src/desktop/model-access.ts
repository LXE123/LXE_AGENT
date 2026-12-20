import type { DesktopCloudState, DesktopLocalModelProvider, DesktopSetupState } from "@lxe/desktop-protocol";

export const supportsChat = (info: DesktopLocalModelProvider) => info.capabilities.includes("chat");

export function hasOnlyMediaKeys(providers: readonly DesktopLocalModelProvider[]) {
  const configured = providers.filter(info => info.configured);
  return configured.length > 0 && !configured.some(supportsChat);
}

// Permission verification identifies a device. It does not grant a chat model.
export function firstRunState(setup: DesktopSetupState, cloud: DesktopCloudState) {
  if (setup.complete && setup.credential_source === "local") return "ready";
  if (cloud.account_expired) return "login";
  if (cloud.device_context?.pending_device) return "confirmDevice";
  const access = cloud.native_access;
  const recognized = cloud.auth_mode === "account" || cloud.permission_status === "verified"
    || cloud.permission_status === "unassigned";
  if (!recognized) return setup.complete ? "ready" : "login";
  if (!access) return setup.complete ? "ready" : "unavailable";
  if (access.model_status === "ready" || access.model_status === "cached") return "ready";
  if (access.status === "checking" || access.status === "pending") return "syncing";
  return "unavailable";
}

import { expect, test } from "bun:test";
import type { DesktopAccountProfile, DesktopDeviceContextState } from "@lxe/desktop-protocol";
import { cloudIdentity } from "../../src/desktop/cloud-identity";
import { cloudState } from "./settings-fixture-data";

const profile: DesktopAccountProfile = { name: "Sales user", departments: [], department_sync_status: "ok" };
const deviceContext: DesktopDeviceContextState = {
  device: { id: "A", display_name: "Device A", kind: "managed_device", wireguard_ip: "", server_url: "" },
  server_url: "", pending_device: null, skill_types: [], server_capabilities: null, erp_actions: null,
};
const disconnected = cloudState({ configured: false, native_access: undefined });
const nativeAccess = cloudState().native_access!;

test("account mode or a loaded profile takes precedence over device identity", () => {
  expect(cloudIdentity({ ...disconnected, auth_mode: "account" })).toMatchObject({ kind: "account", accountMode: true });
  expect(cloudIdentity(disconnected, profile)).toMatchObject({ kind: "account", accountMode: false });
  expect(cloudIdentity(cloudState(), profile).kind).toBe("account");
});

test("an observed device, configured binding, or native connection each identifies a device", () => {
  expect(cloudIdentity({ ...disconnected, device_context: deviceContext }).kind).toBe("device");
  expect(cloudIdentity({ ...disconnected, configured: true }).kind).toBe("device");
  expect(cloudIdentity({ ...disconnected, native_access: nativeAccess }).kind).toBe("device");
  expect(cloudIdentity(disconnected, null).kind).toBe("disconnected");
  expect(cloudIdentity({ ...disconnected, device_context: { ...deviceContext, device: null } }).kind).toBe("disconnected");
});

test("either expiry source makes a connected account unusable", () => {
  const cloud = cloudState({ auth_mode: "account", account_expired: false });
  expect(cloudIdentity(cloud, profile)).toMatchObject({ expired: false, connected: true, usable: true });
  expect(cloudIdentity({ ...cloud, account_expired: true }, { ...profile, expired: false }))
    .toMatchObject({ expired: true, connected: true, usable: false });
  expect(cloudIdentity(cloud, { ...profile, expired: true })).toMatchObject({ expired: true, connected: true, usable: false });
  expect(cloudIdentity(cloudState({ account_expired: true }), profile).expired).toBe(true);
});

test("device and disconnected identities ignore account expiry and require native access to be usable", () => {
  expect(cloudIdentity(cloudState({ account_expired: true }))).toMatchObject({ kind: "device", expired: false, usable: true });
  expect(cloudIdentity({ ...disconnected, account_expired: true })).toMatchObject({ expired: false, connected: false, usable: false });
  const offline = cloudState({ native_access: { ...nativeAccess, status: "offline" } });
  expect(cloudIdentity(offline, profile)).toMatchObject({ expired: false, connected: false, usable: false });
});

test("admin status follows the active auth mode even when a profile supplies the identity", () => {
  const account = cloudState({ auth_mode: "account", account_role: "admin" });
  expect(cloudIdentity(account).isAdmin).toBe(true);
  const nativeAdmin = { ...nativeAccess, is_admin: true };
  expect(cloudIdentity({ ...account, account_role: "member", native_access: nativeAdmin }).isAdmin).toBe(false);
  expect(cloudIdentity(cloudState({ account_role: "admin" }), profile).isAdmin).toBe(false);
  expect(cloudIdentity(cloudState({ account_role: "member", native_access: nativeAdmin }), profile).isAdmin).toBe(true);
  expect(cloudIdentity(disconnected).isAdmin).toBe(false);
});

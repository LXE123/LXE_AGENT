import { isAccountPrincipalKind } from "@lxe/desktop-protocol";
import { sameObservedDevice } from "../cloud/rules/cloud-permissions";
import { companyServerUrl } from "../cloud/rules/company-server";
import { text } from "./model";
import { createHash, randomBytes } from "node:crypto";
import type {
  DesktopCloudConfiguration,
  DesktopCloudEnrollmentConfig,
  DesktopCloudPermissionSnapshot,
} from "./public-types";
import type { DesktopConfigRepository } from "./repository";
import type { WireGuardTunnelConfiguration } from "../cloud/rules/wireguard-types";

type StoredCloud = ReturnType<DesktopConfigRepository["readConfig"]>["cloud"];

// A crash can replace account-session.bin before its change notification clears the old cache.
const sessionDigest = (token: string) => createHash("sha256").update(token).digest("hex");

function matchesSnapshot(cloud: StoredCloud, snapshot: DesktopCloudPermissionSnapshot, expectedServer = companyServerUrl(cloud)): boolean {
  const principal = snapshot.observed_device;
  if (principal) {
    if (principal.server_url !== expectedServer || principal.id !== snapshot.device_id) return false;
    if (isAccountPrincipalKind(principal.kind)) return principal.wireguard_ip === "";
  }
  if (expectedServer !== companyServerUrl(cloud)) return false;
  if (!cloud.managed) return !!principal;
  return snapshot.device_id === cloud.device_id && (!principal || principal.wireguard_ip === cloud.vpn_ip);
}

export class DesktopCloudConfigService {
  constructor(
    private readonly repository: DesktopConfigRepository,
  ) {}

  managedLlmOwner() { return structuredClone(this.repository.readSecrets().managed_llm_owner ?? null); }

  managedLlmVerifiedAt(): number { return this.repository.readSecrets().managed_llm_verified_at ?? 0; }

  saveManagedLlmOwner(owner: import("@lxe/desktop-protocol").DesktopObservedDevice | null, verifiedAt = 0): void {
    const secrets = this.repository.readSecrets();
    secrets.managed_llm_owner = structuredClone(owner);
    secrets.managed_llm_verified_at = owner ? verifiedAt : 0;
    this.repository.commit(this.repository.readConfig(), secrets);
  }

  migrateManagedLlmOwner(): void {
    const secrets = this.repository.readSecrets();
    if (secrets.managed_llm_owner || (!secrets.managed_llm_credential && !secrets.managed_llm_state?.credentials.length)) return;
    const config = this.repository.readConfig();
    const cloud = config.cloud;
    if (cloud.managed && !cloud.switch_in_progress && cloud.device_id && cloud.vpn_ip && cloud.data_server_url) {
      secrets.managed_llm_owner = { server_url: companyServerUrl(cloud), id: cloud.device_id,
        kind: secrets.data_server_api_key.startsWith("lxe_identity_") ? "system_administrator" : "managed_device",
        display_name: cloud.device_name, wireguard_ip: cloud.vpn_ip };
      secrets.managed_llm_verified_at = secrets.managed_llm_credential?.fetched_at ?? 0;
    } else this.clearManagedLlm(config, secrets);
    this.repository.commit(config, secrets);
  }

  configuration(): DesktopCloudConfiguration {
    const cloud = this.repository.readConfig().cloud;
    return {
      ...cloud,
      api_key_configured: Boolean(this.identityCredential()),
    };
  }

  saveEnrollment(input: DesktopCloudEnrollmentConfig): DesktopCloudConfiguration {
    this.repository.requireSafeStorage();
    const apiKey = text(input.apiKey);
    if (!apiKey) throw new Error("Client identity credential is required");
    const config = this.repository.readConfig();
    const secrets = this.repository.readSecrets();
    config.cloud = {
      managed: true,
      device_id: text(input.deviceId),
      device_name: text(input.deviceName),
      vpn_ip: text(input.vpnIp),
      data_server_url: text(input.dataServerUrl).replace(/\/+$/u, ""),
      tunnel_name: text(input.tunnelName) || "lxe-agent",
      switch_in_progress: false,
    };
    if (!config.cloud.device_id || !config.cloud.device_name || !config.cloud.vpn_ip
      || !config.cloud.data_server_url) {
      throw new Error("Cloud enrollment metadata is incomplete");
    }
    secrets.data_server_api_key = apiKey;
    secrets.cloud_identity_candidate = "";
    secrets.cloud_permission_snapshot = null;
    secrets.cloud_observed_device = null;
    secrets.cloud_wireguard = input.wireGuard ? structuredClone(input.wireGuard) : null;
    this.clearManagedLlm(config, secrets);
    this.repository.commit(config, secrets);
    return this.configuration();
  }

  beginSwitch(): DesktopCloudConfiguration {
    this.repository.requireSafeStorage();
    const config = this.repository.readConfig();
    if (!config.cloud.managed) throw new Error("Cloud enrollment is not configured");
    if (!config.cloud.switch_in_progress) {
      config.cloud.switch_in_progress = true;
      this.repository.commit(config, this.repository.readSecrets());
    }
    return this.configuration();
  }

  abortSwitch(): DesktopCloudConfiguration {
    const config = this.repository.readConfig();
    if (config.cloud.switch_in_progress) {
      config.cloud.switch_in_progress = false;
      this.repository.commit(config, this.repository.readSecrets());
    }
    return this.configuration();
  }

  clearEnrollment(): DesktopCloudConfiguration {
    this.repository.requireSafeStorage();
    const config = this.repository.readConfig();
    const secrets = this.repository.readSecrets();
    config.cloud = {
      ...config.cloud,
      managed: false,
      device_id: "",
      device_name: "",
      vpn_ip: "",
      data_server_url: "",
      tunnel_name: "lxe-agent",
      switch_in_progress: false,
    };
    secrets.data_server_api_key = "";
    secrets.cloud_identity_candidate = "";
    secrets.cloud_permission_snapshot = null;
    secrets.cloud_observed_device = null;
    secrets.cloud_wireguard = null;
    this.clearManagedLlm(config, secrets);
    this.repository.commit(config, secrets);
    return this.configuration();
  }

  recoverInterruptedSwitch(): boolean {
    if (!this.repository.readConfig().cloud.switch_in_progress) return false;
    this.clearEnrollment();
    return true;
  }

  permissionSnapshot(expectedServerUrl?: string): DesktopCloudPermissionSnapshot | null {
    const config = this.repository.readConfig();
    const snapshot = this.repository.readSecrets().cloud_permission_snapshot;
    if (!snapshot || !matchesSnapshot(config.cloud, snapshot, expectedServerUrl)) return null;
    if (snapshot.observed_device) {
      const identity = this.observedDevice();
      if (!identity || !sameObservedDevice(snapshot.observed_device, identity)) return null;
    }
    return structuredClone(snapshot);
  }

  matchesAccountSession(token: string): boolean {
    return this.repository.readSecrets().cloud_account_session_digest === sessionDigest(token);
  }

  observedDevice() { return structuredClone(this.repository.readSecrets().cloud_observed_device); }

  permissionChecked(): boolean { return this.repository.readSecrets().cloud_permission_checked; }

  identityCredential(): string {
    const token = this.repository.readSecrets().data_server_api_key;
    return /^lxe_(?:client|identity)_[A-Za-z0-9]+\.[A-Za-z0-9_-]+$/u.test(token) ? token : "";
  }

  legacyIdentityCredential(): string {
    const cloud = this.repository.readConfig().cloud;
    const token = this.repository.readSecrets().data_server_api_key;
    const match = /^lxe_dev_([A-Za-z0-9]{1,64})\.[A-Za-z0-9_-]{32,128}$/u.exec(token);
    return cloud.managed && !cloud.switch_in_progress && match?.[1] === cloud.device_id ? token : "";
  }

  migrationCandidate(legacyToken: string): string {
    this.repository.requireSafeStorage();
    const config = this.repository.readConfig();
    const secrets = this.repository.readSecrets();
    if (!legacyToken || this.legacyIdentityCredential() !== legacyToken) throw new Error("设备身份已变更，请重新检查公司云端");
    if (!secrets.cloud_identity_candidate) {
      secrets.cloud_identity_candidate = `lxe_client_${config.cloud.device_id}.${randomBytes(32).toString("base64url")}`;
      this.repository.commit(config, secrets); // Persist before any request can register this candidate.
    }
    const candidate = this.repository.readSecrets().cloud_identity_candidate;
    if (!candidate.startsWith(`lxe_client_${config.cloud.device_id}.`)
      || !/^lxe_client_[A-Za-z0-9]{1,64}\.[A-Za-z0-9_-]{43}$/u.test(candidate)) {
      throw new Error("待迁移身份存储无效，请联系管理员恢复身份");
    }
    return candidate;
  }

  completeIdentityMigration(legacyToken: string, candidate: string): void {
    const config = this.repository.readConfig();
    const secrets = this.repository.readSecrets();
    if (this.legacyIdentityCredential() !== legacyToken || secrets.cloud_identity_candidate !== candidate) {
      throw new Error("迁移期间设备身份已变更，请重新检查公司云端");
    }
    secrets.data_server_api_key = candidate;
    secrets.cloud_identity_candidate = "";
    this.repository.commit(config, secrets);
  }

  wireGuardConfiguration(): WireGuardTunnelConfiguration | null {
    return structuredClone(this.repository.readSecrets().cloud_wireguard);
  }

  clearPermissionSnapshot(clearObserved = false): void {
    const secrets = this.repository.readSecrets();
    secrets.cloud_permission_snapshot = null;
    if (clearObserved) {
      secrets.cloud_observed_device = null;
      delete secrets.cloud_account_session_digest;
    }
    secrets.cloud_permission_checked = true;
    this.repository.commit(this.repository.readConfig(), secrets);
  }

  savePermissionSnapshot(
    snapshot: DesktopCloudPermissionSnapshot,
    expectedServerUrl?: string,
    accountToken?: string,
  ): DesktopCloudPermissionSnapshot {
    this.repository.requireSafeStorage();
    const config = this.repository.readConfig();
    if (config.cloud.switch_in_progress || !matchesSnapshot(config.cloud, snapshot, expectedServerUrl)) {
      throw new Error("Device permission snapshot does not match cloud enrollment");
    }
    const secrets = this.repository.readSecrets();
    if (accountToken && snapshot.observed_device && isAccountPrincipalKind(snapshot.observed_device.kind)) {
      secrets.cloud_account_session_digest = sessionDigest(accountToken);
    } else delete secrets.cloud_account_session_digest;
    secrets.cloud_permission_snapshot = structuredClone(snapshot);
    secrets.cloud_permission_checked = true;
    if (snapshot.observed_device) secrets.cloud_observed_device = structuredClone(snapshot.observed_device);
    this.repository.commit(config, secrets);
    return structuredClone(snapshot);
  }

  private clearManagedLlm(
    _config: ReturnType<DesktopConfigRepository["readConfig"]>,
    secrets: ReturnType<DesktopConfigRepository["readSecrets"]>,
  ): void {
    secrets.managed_llm_owner = null;
    secrets.managed_llm_verified_at = 0;
    secrets.managed_llm_credential = null;
    secrets.managed_llm_state = { revision: 0, default_target: null, models: [], credentials: [] };
  }
}

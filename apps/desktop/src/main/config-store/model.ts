import { parseManagedState, singleManagedState, type ManagedLlmState } from "@lxe/core";
import type {
  DesktopLogProfile,
  DesktopLogRetentionDays,
  DesktopPlatform,
  DesktopModelProvider,
  DesktopZiniaoVersion,
  DesktopCloudPermissionSnapshot,
  DesktopObservedDevice,
  CredentialSource,
  ManagedLlmCredential,
  ManagedLlmTarget,
} from "@lxe/desktop-protocol";
import {
  createLogger,
  loadLlmProviderCatalog,
  repositoryRoot,
  type LlmProviderCatalog,
} from "@lxe/core";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseStoredDevicePermission, parseObservedDevice } from "../cloud/rules/cloud-permissions";
import {
  parseWireGuardTunnelConfiguration,
  type WireGuardTunnelConfiguration,
} from "../cloud/rules/wireguard-types";

const logger = createLogger("desktop.config.model");

export const OUTPUT_DIRECTORY_ENV_NAMES = [
  "MABANG_STOCK_SKU_EXPORT_DIR",
  "MABANG_FBA_STORE_RESOLVER_OUTPUT_DIR",
  "MABANG_STORE_MSKU_OUTPUT_DIR",
  "MABANG_STORE_MSKU_ANALYSIS_OUTPUT_DIR",
  "MABANG_STORE_MSKU_INVENTORY_OUTPUT_DIR",
  "MABANG_STORE_MSKU_REPLENISHMENT_OUTPUT_DIR",
  "MABANG_FBA_UNLINKED_SHIPMENTS_OUTPUT_DIR",
  "MABANG_MSKU_DETAIL_OUTPUT_DIR",
  "FBA_DELIVERY_CSV_DIR",
] as const;

export type OutputDirectoryEnvironmentName = typeof OUTPUT_DIRECTORY_ENV_NAMES[number];

export interface DesktopConfig {
  schema_version: 12;
  migration_version: number;
  llm: {
    provider: DesktopModelProvider;
    credential_source: CredentialSource;
    chat_source_selected?: boolean;
    media_sources?: import("@lxe/desktop-protocol").MediaSources;
    last_local_provider: DesktopModelProvider;
    managed_target: ManagedLlmTarget;
    profiles: Record<DesktopModelProvider, {
      model: string;
      thinking_level: string;
    }>;
  };
  workspace_root: string;
  output_directories: Record<OutputDirectoryEnvironmentName, string>;
  integrations: {
    ziniao: {
      managed: boolean;
      company: string;
      username: string;
      app_version: DesktopZiniaoVersion;
      app_path: string;
      webdriver_path: string;
    };
    mabangTms: { managed: boolean; account: string };
    yacang: { managed: boolean; mobile: string };
    shangman: { managed: boolean; tenant_id: string; username: string; revision: string };
    mabang: { managed: boolean; account: string };
    feishu: { managed: boolean; app_id: string; additional_app_ids?: string[]; allow_environment?: boolean };
  };
  logging: {
    profile: DesktopLogProfile;
    retention_days: DesktopLogRetentionDays;
  };
  cloud: {
    managed: boolean;
    device_id: string;
    device_name: string;
    vpn_ip: string;
    data_server_url: string;
    tunnel_name: string;
    switch_in_progress: boolean;
  };
}

export interface DesktopSecrets {
  ziniao_password: string;
  mabang_tms_password: string;
  yacang_password: string;
  shangman_processed_password: string;
  mabang_password: string;
  feishu_app_secret: string;
  feishu_additional_secrets: Record<string, string>;
  data_server_api_key: string;
  cloud_identity_candidate: string;
  cloud_permission_snapshot: DesktopCloudPermissionSnapshot | null;
  cloud_permission_checked: boolean;
  cloud_account_session_digest?: string;
  cloud_observed_device: DesktopObservedDevice | null;
  cloud_wireguard: WireGuardTunnelConfiguration | null;
  managed_llm_credential: ManagedLlmCredential | null;
  managed_llm_state?: ManagedLlmState | null;
  managed_llm_owner?: DesktopObservedDevice | null;
  managed_llm_verified_at?: number;
}

export const LOG_RETENTION_DAYS = new Set<DesktopLogRetentionDays>([3, 7, 14, 30]);
export const MODEL_AUTH_MIGRATION_VERSION = 5;

export const SETTINGS_SCHEMA_VERSION = 12 as const;

const developmentCatalog = (): LlmProviderCatalog => loadLlmProviderCatalog(
  join(repositoryRoot(dirname(fileURLToPath(import.meta.url))), "config", "llm"),
);

const defaultConfig = (catalog: LlmProviderCatalog): DesktopConfig => {
  const provider = catalog.requireProvider(catalog.defaultProvider);
  const model = provider.models[provider.defaultModel]!;
  return {
    schema_version: SETTINGS_SCHEMA_VERSION,
    migration_version: 0,
    llm: {
      provider: provider.name,
      credential_source: "cloud",
      last_local_provider: provider.name,
      managed_target: { provider: provider.name, model: provider.defaultModel },
      profiles: {
        [provider.name]: { model: provider.defaultModel, thinking_level: model.thinkingDefault },
      },
    },
    workspace_root: "",
    output_directories: Object.fromEntries(
      OUTPUT_DIRECTORY_ENV_NAMES.map((name) => [name, ""]),
    ) as DesktopConfig["output_directories"],
    integrations: {
      ziniao: {
        managed: false,
        company: "",
        username: "",
        app_version: "v6",
        app_path: "",
        webdriver_path: "",
      },
      mabangTms: { managed: false, account: "" },
      yacang: { managed: false, mobile: "" },
      shangman: { managed: false, tenant_id: "", username: "", revision: "" },
      mabang: { managed: false, account: "" },
      feishu: { managed: false, app_id: "" },
    },
    logging: { profile: "standard", retention_days: 7 },
    cloud: {
      managed: false,
      device_id: "",
      device_name: "",
      vpn_ip: "",
      data_server_url: "",
      tunnel_name: "lxe-agent",
      switch_in_progress: false,
    },
  };
};

const DEFAULT_SECRETS: DesktopSecrets = {
  ziniao_password: "",
  mabang_tms_password: "",
  yacang_password: "",
  shangman_processed_password: "",
  mabang_password: "",
  feishu_app_secret: "",
  feishu_additional_secrets: {},
  data_server_api_key: "",
  cloud_identity_candidate: "",
  cloud_permission_snapshot: null,
  cloud_permission_checked: false,
  cloud_observed_device: null,
  cloud_wireguard: null,
  managed_llm_credential: null,
};

export const objectValue = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};

export const text = (value: unknown): string => String(value ?? "").trim();

export const flag = (value: unknown): boolean =>
  ["1", "true", "yes", "on"].includes(text(value).toLowerCase());

export const ziniaoVersion = (value: unknown, platform: DesktopPlatform): DesktopZiniaoVersion =>
  platform !== "darwin" && text(value).toLowerCase() === "v5" ? "v5" : "v6";

export const logRetention = (value: unknown): DesktopLogRetentionDays => {
  const parsed = Number(text(value));
  return LOG_RETENTION_DAYS.has(parsed as DesktopLogRetentionDays)
    ? parsed as DesktopLogRetentionDays
    : 7;
};

export const logProfile = (value: unknown): DesktopLogProfile => {
  const normalized = text(value).toLowerCase();
  return normalized === "off" || normalized === "diagnostic" ? normalized : "standard";
};

export const cloneConfig = (catalog: LlmProviderCatalog = developmentCatalog()): DesktopConfig =>
  structuredClone(defaultConfig(catalog));
export const cloneSecrets = (): DesktopSecrets => structuredClone(DEFAULT_SECRETS);

const secretFieldPattern = /(?:secret|password|api[_-]?key|token)/iu;

const assertNoSecretFields = (value: unknown, path = "settings"): void => {
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoSecretFields(item, `${path}[${index}]`));
    return;
  }
  for (const [name, item] of Object.entries(value as Record<string, unknown>)) {
    if (secretFieldPattern.test(name)) throw new Error(`settings contains a secret field: ${path}.${name}`);
    assertNoSecretFields(item, `${path}.${name}`);
  }
};

const assertFieldTypes = (
  value: Record<string, unknown>,
  fields: Readonly<Record<string, "boolean" | "number" | "string">>,
  path: string,
): void => {
  for (const [name, expected] of Object.entries(fields)) {
    if (typeof value[name] !== expected) {
      throw new Error(`${path}.${name} must be a ${expected}`);
    }
  }
};

const assertOnlyFields = (
  value: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
): void => {
  const allowedFields = new Set(allowed);
  const unknown = Object.keys(value).find((name) => !allowedFields.has(name));
  if (unknown) throw new Error(`${path}.${unknown} is not a supported setting`);
};

export const parseSettings = (
  raw: unknown,
  platform: DesktopPlatform,
  catalog: LlmProviderCatalog = developmentCatalog(),
): DesktopConfig => {
  const value = objectValue(raw);
  if (value.schema_version !== 4 && value.schema_version !== 5
    && value.schema_version !== 6 && value.schema_version !== 7 && value.schema_version !== 8
    && value.schema_version !== 9 && value.schema_version !== 10 && value.schema_version !== 11 && value.schema_version !== SETTINGS_SCHEMA_VERSION) {
    throw new Error(`unsupported settings schema_version: ${String(value.schema_version ?? "missing")}`);
  }
  assertNoSecretFields(value);
  assertOnlyFields(value, [
    "schema_version",
    "migration_version",
    "llm",
    "workspace_root",
    "output_directories",
    "integrations",
    "logging",
    "cloud",
  ], "settings");
  assertFieldTypes(value, { migration_version: "number", workspace_root: "string" }, "settings");
  const llm = objectValue(value.llm);
  assertOnlyFields(
    llm,
    ["provider", "credential_source", "last_local_provider", "managed_target", "profiles", "media_sources", "chat_source_selected"],
    "settings.llm",
  );
  if (llm.chat_source_selected !== undefined && typeof llm.chat_source_selected !== "boolean") {
    throw new Error("Invalid chat source selection");
  }
  if (llm.media_sources !== undefined) {
    const sources = objectValue(llm.media_sources);
    assertOnlyFields(sources, ["image", "openai_image", "video"], "settings.llm.media_sources");
    if (sources !== llm.media_sources || Object.values(sources).some(v => v !== "local" && v !== "cloud")) {
      throw new Error("Invalid media credential source");
    }
  }
  assertFieldTypes(llm, { provider: "string" }, "settings.llm");
  if (value.schema_version !== 4) {
    assertFieldTypes(llm, { credential_source: "string", last_local_provider: "string" }, "settings.llm");
  }
  if (Number(value.schema_version) >= 7) {
    const managedTarget = objectValue(llm.managed_target);
    assertOnlyFields(managedTarget, ["provider", "model"], "settings.llm.managed_target");
    assertFieldTypes(managedTarget, { provider: "string", model: "string" }, "settings.llm.managed_target");
  }
  if (!llm.profiles || typeof llm.profiles !== "object" || Array.isArray(llm.profiles)) {
    throw new Error("settings.llm.profiles must be an object");
  }
  for (const [name, profile] of Object.entries(objectValue(llm.profiles))) {
    const acceptedLegacyProviders = value.schema_version === 7
      ? ["kimi_coding", "deepseek"]
      : ["kimi_coding", "deepseek", "glm"];
    const validProviderName = /^[A-Za-z0-9_-]{1,128}$/u.test(name);
    if ((Number(value.schema_version) >= 8 && !validProviderName)
      || (Number(value.schema_version) < 8 && !acceptedLegacyProviders.includes(name))) {
      throw new Error(`settings.llm.profiles.${name} is not a supported setting`);
    }
    const profileValue = objectValue(profile);
    assertOnlyFields(profileValue, ["model", "thinking_level"], `settings.llm.profiles.${name}`);
    assertFieldTypes(profileValue, { model: "string", thinking_level: "string" }, `settings.llm.profiles.${name}`);
  }
  const outputDirectories = objectValue(value.output_directories);
  assertOnlyFields(outputDirectories, OUTPUT_DIRECTORY_ENV_NAMES, "settings.output_directories");
  for (const name of OUTPUT_DIRECTORY_ENV_NAMES) {
    if (value.output_directories !== undefined && typeof outputDirectories[name] !== "string") {
      throw new Error(`settings.output_directories.${name} must be a string`);
    }
  }
  const integrations = objectValue(value.integrations);
  const ziniao = objectValue(integrations.ziniao);
  const mabangTms = objectValue(integrations.mabangTms);
  assertOnlyFields(mabangTms, ["managed", "account"], "settings.integrations.mabangTms");
  if (Number(value.schema_version) >= 11 || Object.keys(mabangTms).length > 0) {
    assertFieldTypes(mabangTms, { managed: "boolean", account: "string" }, "settings.integrations.mabangTms");
  }
  const yacang = objectValue(integrations.yacang);
  assertOnlyFields(yacang, ["managed", "mobile"], "settings.integrations.yacang");
  if (Number(value.schema_version) >= 10 || Object.keys(yacang).length > 0) {
    assertFieldTypes(yacang, { managed: "boolean", mobile: "string" }, "settings.integrations.yacang");
  }
  const shangman = objectValue(integrations.shangman);
  // Accept the retired switch in existing v9 files; normalization drops it on save.
  assertOnlyFields(shangman, ["managed", "tenant_id", "username", "production_enabled", "revision"], "settings.integrations.shangman");
  if (Number(value.schema_version) >= 9 || Object.keys(shangman).length > 0) {
    assertFieldTypes(shangman, { managed: "boolean", tenant_id: "string", username: "string", revision: "string" }, "settings.integrations.shangman");
  }
  const mabang = objectValue(integrations.mabang);
  const feishu = objectValue(integrations.feishu);
  assertOnlyFields(integrations, ["ziniao", "mabang", "feishu", "shangman", "yacang", "mabangTms"], "settings.integrations");
  assertOnlyFields(ziniao, [
    "managed", "company", "username", "app_version", "app_path", "webdriver_path",
  ], "settings.integrations.ziniao");
  assertOnlyFields(mabang, ["managed", "account"], "settings.integrations.mabang");
  assertOnlyFields(feishu, ["managed", "app_id", "additional_app_ids", "allow_environment"], "settings.integrations.feishu");
  const ids = feishu.additional_app_ids;
  if (ids !== undefined && (!Array.isArray(ids) || ids.some(id => typeof id !== "string" || !id.trim())
    || !text(feishu.app_id) || new Set([feishu.app_id, ...ids].map(id => text(id).toLowerCase())).size !== ids.length + 1)) {
    throw new Error("Invalid or duplicate settings.integrations.feishu.additional_app_ids");
  }
  assertFieldTypes(ziniao, {
    managed: "boolean", company: "string", username: "string", app_version: "string",
    app_path: "string", webdriver_path: "string",
  }, "settings.integrations.ziniao");
  assertFieldTypes(mabang, { managed: "boolean", account: "string" }, "settings.integrations.mabang");
  assertFieldTypes(feishu, { managed: "boolean", app_id: "string" }, "settings.integrations.feishu");
  if ("allow_environment" in feishu) assertFieldTypes(feishu, { allow_environment: "boolean" }, "settings.integrations.feishu");
  const logging = objectValue(value.logging);
  const cloud = objectValue(value.cloud);
  assertOnlyFields(logging, ["profile", "retention_days"], "settings.logging");
  assertOnlyFields(cloud, [
    "managed", "device_id", "device_name", "vpn_ip", "data_server_url",
    "local_fallback_enabled", "local_fallback_url", "tunnel_name", "switch_in_progress",
  ], "settings.cloud");
  assertFieldTypes(logging, { profile: "string", retention_days: "number" }, "settings.logging");
  assertFieldTypes(cloud, {
    managed: "boolean", device_id: "string", device_name: "string", vpn_ip: "string",
    data_server_url: "string", tunnel_name: "string",
  }, "settings.cloud");
  if (Number(value.schema_version) >= 7) {
    assertFieldTypes(cloud, { switch_in_progress: "boolean" }, "settings.cloud");
  }
  return parseConfig(value, platform, catalog);
};

export const parseConfig = (
  raw: unknown,
  platform: DesktopPlatform,
  catalog: LlmProviderCatalog = developmentCatalog(),
): DesktopConfig => {
  const defaults = defaultConfig(catalog);
  const value = objectValue(raw);
  const rawLlm = objectValue(value.llm);
  const provider = text(rawLlm.provider || value.provider);
  const rawProfiles = objectValue(rawLlm.profiles);
  const integrations = objectValue(value.integrations);
  const rawZiniao = objectValue(integrations.ziniao);
  const rawMabangTms = objectValue(integrations.mabangTms);
  const rawYacang = objectValue(integrations.yacang);
  const rawShangman = objectValue(integrations.shangman);
  const rawMabang = objectValue(integrations.mabang);
  const rawFeishu = objectValue(integrations.feishu);
  const rawLogging = objectValue(value.logging);
  const rawCloud = objectValue(value.cloud);
  const rawOutputDirectories = objectValue(value.output_directories);
  const legacyFeishuAppId = text(value.feishu_app_id);
  const selectedProvider = catalog.provider(provider);
  const normalizedProvider = selectedProvider?.name ?? defaults.llm.provider;
  if (provider && !selectedProvider) {
    logger.warn("unsupported_active_provider_fell_back", {
      configured_provider: provider,
      fallback_provider: normalizedProvider,
    });
  }
  const credentialSource: CredentialSource = text(rawLlm.credential_source) === "cloud"
    ? "cloud"
    : "local";
  const rawLastLocalProvider = text(rawLlm.last_local_provider);
  const lastLocalProvider = catalog.provider(rawLastLocalProvider)?.name ?? normalizedProvider;
  const profiles: DesktopConfig["llm"]["profiles"] = {};
  for (const [rawName, rawProfile] of Object.entries(rawProfiles)) {
    if (!/^[A-Za-z0-9_-]{1,128}$/u.test(rawName)) continue;
    const name = catalog.provider(rawName)?.name ?? rawName;
    const profile = objectValue(rawProfile);
    const model = text(profile.model);
    const thinkingLevel = text(profile.thinking_level);
    if (model || thinkingLevel) {
      profiles[name] = {
        model,
        thinking_level: thinkingLevel || "off",
      };
    }
  }
  if (!profiles[normalizedProvider]) {
    const spec = catalog.requireProvider(normalizedProvider);
    const model = spec.models[spec.defaultModel]!;
    profiles[normalizedProvider] = {
      model: spec.defaultModel,
      thinking_level: model.thinkingDefault,
    };
  }
  return {
    schema_version: SETTINGS_SCHEMA_VERSION,
    migration_version: Number.isFinite(Number(value.migration_version))
      ? Math.max(0, Math.trunc(Number(value.migration_version)))
      : 0,
    llm: {
      provider: normalizedProvider,
      credential_source: credentialSource,
      ...(rawLlm.chat_source_selected === true ? { chat_source_selected: true } : {}),
      ...(rawLlm.media_sources ? { media_sources: rawLlm.media_sources as NonNullable<DesktopConfig["llm"]["media_sources"]> } : {}),
      last_local_provider: lastLocalProvider,
      managed_target: (() => {
        const target = objectValue(rawLlm.managed_target);
        const managedProvider = text(target.provider);
        const managedModel = text(target.model);
        return /^[a-z][a-z0-9_-]{0,63}$/u.test(managedProvider)
          && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/u.test(managedModel)
          ? { provider: managedProvider, model: managedModel }
          : structuredClone(defaults.llm.managed_target);
      })(),
      profiles,
    },
    workspace_root: text(value.workspace_root),
    output_directories: Object.fromEntries(
      OUTPUT_DIRECTORY_ENV_NAMES.map((name) => [name, text(rawOutputDirectories[name])]),
    ) as DesktopConfig["output_directories"],
    integrations: {
      ziniao: {
        managed: Boolean(rawZiniao.managed),
        company: text(rawZiniao.company),
        username: text(rawZiniao.username),
        app_version: ziniaoVersion(rawZiniao.app_version, platform),
        app_path: text(rawZiniao.app_path),
        webdriver_path: text(rawZiniao.webdriver_path),
      },
      mabangTms: { managed: Boolean(rawMabangTms.managed), account: text(rawMabangTms.account) },
      yacang: { managed: Boolean(rawYacang.managed), mobile: text(rawYacang.mobile) },
      shangman: {
        managed: Boolean(rawShangman.managed), tenant_id: text(rawShangman.tenant_id),
        username: text(rawShangman.username),
        revision: text(rawShangman.revision),
      },
      mabang: {
        managed: Boolean(rawMabang.managed),
        account: text(rawMabang.account),
      },
      feishu: {
        managed: Boolean(rawFeishu.managed) || Boolean(legacyFeishuAppId),
        app_id: text(rawFeishu.app_id) || legacyFeishuAppId,
        ...(typeof rawFeishu.allow_environment === "boolean" ? { allow_environment: rawFeishu.allow_environment } : {}),
        ...(Array.isArray(rawFeishu.additional_app_ids) ? { additional_app_ids: rawFeishu.additional_app_ids.map(text) } : {}),
      },
    },
    logging: {
      profile: logProfile(rawLogging.profile),
      retention_days: logRetention(rawLogging.retention_days),
    },
    cloud: {
      managed: Boolean(rawCloud.managed),
      device_id: text(rawCloud.device_id),
      device_name: text(rawCloud.device_name),
      vpn_ip: text(rawCloud.vpn_ip),
      data_server_url: text(rawCloud.data_server_url),
      tunnel_name: text(rawCloud.tunnel_name) || "lxe-agent",
      switch_in_progress: Boolean(rawCloud.switch_in_progress),
    },
  };
};

export const parseSecrets = (raw: unknown): DesktopSecrets => {
  const value = objectValue(raw);
  const managedCredential = objectValue(value.managed_llm_credential);
  const revision = text(managedCredential.credential_revision).toLowerCase();
  const invalidRevision = text(managedCredential.invalid_revision).toLowerCase();
  const fetchedAt = Number(managedCredential.fetched_at);
  const parsedManagedCredential: ManagedLlmCredential | null =
    /^[a-z][a-z0-9_-]{0,63}$/u.test(text(managedCredential.provider))
      && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/u.test(text(managedCredential.model))
      && text(managedCredential.api_key)
      && /^[a-f0-9]{64}$/u.test(revision)
      && (!invalidRevision || /^[a-f0-9]{64}$/u.test(invalidRevision))
      && Number.isSafeInteger(fetchedAt)
      && fetchedAt > 0
      ? {
          provider: text(managedCredential.provider),
          model: text(managedCredential.model),
          api_key: text(managedCredential.api_key),
          credential_revision: revision,
          fetched_at: fetchedAt,
          invalid_revision: invalidRevision,
        }
      : null;
  return {
    ziniao_password: text(value.ziniao_password),
    mabang_tms_password: typeof value.mabang_tms_password === "string" ? value.mabang_tms_password : "",
    yacang_password: typeof value.yacang_password === "string" ? value.yacang_password : "",
    shangman_processed_password: text(value.shangman_processed_password),
    mabang_password: text(value.mabang_password),
    feishu_app_secret: text(value.feishu_app_secret),
    feishu_additional_secrets: Object.fromEntries(Object.entries(objectValue(value.feishu_additional_secrets))
      .filter(([, secret]) => typeof secret === "string").map(([id, secret]) => [id, text(secret)])),
    data_server_api_key: text(value.data_server_api_key),
    cloud_identity_candidate: text(value.cloud_identity_candidate),
    cloud_permission_snapshot: parseStoredDevicePermission(
      value.cloud_permission_snapshot,
    ),
    cloud_account_session_digest: text(value.cloud_account_session_digest),
    // Older clients kept the observed identity after discarding revoked grants.
    cloud_permission_checked: value.cloud_permission_checked === true
      || value.cloud_permission_snapshot != null || value.cloud_observed_device != null,
    cloud_observed_device: parseObservedDevice(value.cloud_observed_device),
    managed_llm_owner: parseObservedDevice(value.managed_llm_owner),
    managed_llm_verified_at: typeof value.managed_llm_verified_at === "number" && Number.isSafeInteger(value.managed_llm_verified_at) && value.managed_llm_verified_at >= 0 ? value.managed_llm_verified_at : 0,
    cloud_wireguard: parseWireGuardTunnelConfiguration(value.cloud_wireguard),
    managed_llm_credential: parsedManagedCredential,
    managed_llm_state: value.managed_llm_state == null ? singleManagedState(parsedManagedCredential) : parseManagedState(value.managed_llm_state),
  };
};

import type {
  DesktopCloudDestination,
  DesktopCloudState,
  DesktopLogProfile,
  DesktopLogRetentionDays,
  DesktopLoggingSinkStatus,
  DesktopModelProvider,
  DesktopPlatform,
  DesktopSetupInput,
  DesktopSetupState,
  DesktopZiniaoApp,
  DesktopZiniaoVersion,
} from "@lxe/desktop-protocol";
import type { UiText } from "../shared/i18n";
import { cloudIdentity } from "./cloud-identity";

export interface DesktopLoggingSinkView {
  label: string;
  tone: "ready" | "neutral" | "warning" | "error";
}

export const desktopCloudBindingSwitchAvailable = (cloud: DesktopCloudState): boolean =>
  cloud.configured
  && cloud.connection !== "unsupported"
  && cloud.device_id.trim().length > 0;

export const desktopCloudShortcutAvailable = (
  destination: DesktopCloudDestination,
  cloud: Pick<DesktopCloudState, "auth_mode" | "account_role" | "account_web_destinations" | "account_expired"
    | "is_admin" | "desktop_features" | "native_access">,
  identity = cloudIdentity(cloud),
): boolean => {
  if (identity.expired) return false;
  if (identity.accountMode && cloud.account_web_destinations !== undefined) {
    if (!cloud.account_web_destinations.includes(destination)) return false;
    if (destination === "agent_dashboard") return true;
  }
  if (destination === "agent_dashboard" || destination === "admin_dashboard") {
    return identity.isAdmin;
  }
  if (destination === "erp_dashboard") {
    return cloud.desktop_features.includes("*")
      || cloud.desktop_features.includes("erp_dashboard");
  }
  return false;
};

export const desktopLoggingSinkView = (
  text: UiText["desktop"],
  status: DesktopLoggingSinkStatus | undefined,
): DesktopLoggingSinkView => {
  if (!status) return { label: text.sinkStates.notStarted, tone: "neutral" };
  if (status.local_file_enabled) return { label: text.sinkStates.writing, tone: "ready" };
  if (status.disabled_reason === "sink_failed") return { label: text.sinkStates.failed, tone: "error" };
  if (status.disabled_reason === "missing_log_file") return { label: text.sinkStates.missingConfig, tone: "warning" };
  return { label: text.sinkStates.disabled, tone: "neutral" };
};

export const ERP_INTEGRATIONS = ["mabangTms", "yacang", "shangman", "mabang"] as const;
export type ErpIntegrationName = typeof ERP_INTEGRATIONS[number];
export type DesktopIntegrationName = ErpIntegrationName | "ziniao" | "feishu";

export type DesktopSettingsSection =
  | "status"
  | "about"
  | "account"
  | "appearance"
  | "general"
  | "models"
  | "ziniao"
  | "erp"
  | "feishu"
  | "logging";

export type EditableDesktopSettingsSection = Exclude<DesktopSettingsSection, "status" | "about" | "appearance" | "models" | "account">;

export type ModelProviderInfo = DesktopSetupState["local_model_providers"][number];
export interface CredentialDraft {
  apiKey: string;
  workspaceId: string;
}

export interface DesktopSettingsFormValue {
  credentialDrafts: Partial<Record<DesktopModelProvider, CredentialDraft>>;
  workspaceRoot: string;
  ziniaoCompany: string;
  ziniaoUsername: string;
  ziniaoPassword: string;
  ziniaoVersion: DesktopZiniaoVersion;
  ziniaoAppPath: string;
  ziniaoWebDriverPath: string;
  mabangTmsAccount: string;
  yacangMobile: string;
  mabangTmsPassword: string;
  yacangPassword: string;
  shangmanTenantId: string;
  shangmanUsername: string;
  shangmanPassword: string;
  mabangAccount: string;
  mabangPassword: string;
  feishuRole: "personal" | "team";
  feishuTarget: string;
  feishuAppId: string;
  feishuAppSecret: string;
  logProfile: DesktopLogProfile;
  logRetentionDays: DesktopLogRetentionDays;
}

export const desktopSettingsForm = (state: DesktopSetupState): DesktopSettingsFormValue => ({
  credentialDrafts: {},
  workspaceRoot: state.workspace_root,
  ziniaoCompany: state.ziniao.company,
  ziniaoUsername: state.ziniao.username,
  ziniaoPassword: "",
  ziniaoVersion: state.ziniao.app_version,
  ziniaoAppPath: state.ziniao.app_path,
  ziniaoWebDriverPath: state.ziniao.webdriver_path,
  mabangTmsAccount: state.mabangTms.account,
  yacangMobile: state.yacang.mobile,
  mabangTmsPassword: "",
  yacangPassword: "",
  shangmanTenantId: state.shangman.tenant_id,
  shangmanUsername: state.shangman.username,
  shangmanPassword: "",
  mabangAccount: state.mabang.account,
  mabangPassword: "",
  feishuRole: "personal",
  feishuTarget: state.feishu.app_id,
  feishuAppId: state.feishu.app_id,
  feishuAppSecret: "",
  logProfile: state.logging.profile,
  logRetentionDays: state.logging.retention_days,
});

export type DesktopSettingsFormSection = Exclude<EditableDesktopSettingsSection, "erp"> | ErpIntegrationName;

const SECTION_FIELDS: Record<DesktopSettingsFormSection, readonly (keyof DesktopSettingsFormValue)[]> = {
  general: ["workspaceRoot"],
  ziniao: [
    "ziniaoCompany",
    "ziniaoUsername",
    "ziniaoPassword",
    "ziniaoVersion",
    "ziniaoAppPath",
    "ziniaoWebDriverPath",
  ],
  mabangTms: ["mabangTmsAccount", "mabangTmsPassword"],
  yacang: ["yacangMobile", "yacangPassword"],
  shangman: ["shangmanTenantId", "shangmanUsername", "shangmanPassword"],
  mabang: ["mabangAccount", "mabangPassword"],
  feishu: ["feishuAppId", "feishuAppSecret"],
  logging: ["logProfile", "logRetentionDays"],
};

export const desktopSettingsSectionHasForm = (
  section: DesktopSettingsSection | ErpIntegrationName,
): section is EditableDesktopSettingsSection | ErpIntegrationName =>
  section === "erp" || Object.hasOwn(SECTION_FIELDS, section);

// Editor-only drafts. Never include credentials in the shared saveSetup payload.
export function credentialDraftFor(form: DesktopSettingsFormValue, info: ModelProviderInfo): CredentialDraft {
  return form.credentialDrafts[info.provider] ?? { apiKey: "", workspaceId: info.workspace_id ?? "" };
}

export function withCredentialDraft(
  form: DesktopSettingsFormValue, info: ModelProviderInfo, patch: Partial<CredentialDraft> | null,
): DesktopSettingsFormValue {
  const drafts = { ...form.credentialDrafts };
  const draft = { ...credentialDraftFor(form, info), ...patch };
  if (!patch || (!draft.apiKey.trim() && draft.workspaceId === (info.workspace_id ?? ""))) {
    delete drafts[info.provider];
  } else {
    drafts[info.provider] = draft;
  }
  return { ...form, credentialDrafts: drafts };
}

export function hasLocalCredentialDraft(form: DesktopSettingsFormValue): boolean {
  return Object.keys(form.credentialDrafts).length > 0;
}

export function hasSettingsDraft(
  form: DesktopSettingsFormValue, baseline: DesktopSettingsFormValue, section?: DesktopSettingsFormSection,
): boolean {
  const changed = (field: keyof DesktopSettingsFormValue) => form[field] !== baseline[field];
  return section ? SECTION_FIELDS[section].some(changed) : Object.values(SECTION_FIELDS).some(fields => fields.some(changed));
}

export const desktopSettingsSectionIsDirty = (
  section: DesktopSettingsSection | ErpIntegrationName,
  form: DesktopSettingsFormValue,
  baseline: DesktopSettingsFormValue,
  enrollmentDraft = false,
): boolean => {
  if (section === "account") return enrollmentDraft;
  if (section === "models") return hasLocalCredentialDraft(form);
  if (!desktopSettingsSectionHasForm(section)) return false;
  if (section === "erp") return ERP_INTEGRATIONS.some(name => desktopSettingsSectionIsDirty(name, form, baseline));
  return hasSettingsDraft(form, baseline, section);
};

export const desktopSettingsSectionStatus = (
  text: UiText["desktop"],
  section: EditableDesktopSettingsSection | ErpIntegrationName,
  setup: DesktopSetupState,
): string => {
  if (section === "erp") return text.erpConfiguredCount(ERP_INTEGRATIONS.filter((name) => setup[name].configured).length, ERP_INTEGRATIONS.length);
  if (section === "general") return text.base.workspace;
  if (section === "logging") return text.logProfiles[setup.logging.profile];
  const integration = setup[section];
  return integration.configured
    ? text.sectionStatus.configured
    : integration.managed
      ? text.sectionStatus.incomplete
      : text.sectionStatus.optional;
};

export function feishuBotList(saved: DesktopSetupState["feishu"]) {
  return saved.bots ?? (saved.app_id ? [{ ...saved, role: "personal" as const }] : []);
}

type FeishuRole = DesktopSettingsFormValue["feishuRole"];

export function selectedFeishuBot(saved: DesktopSetupState["feishu"], role: FeishuRole): DesktopSetupState["feishu"] {
  const bot = feishuBotList(saved).find(item => item.role === role);
  if (bot) return { ...bot, managed: true };
  return {
    app_id: "", managed: false, configured: false, issues: [],
    app_secret_configured: role === "personal" && !saved.managed && saved.app_secret_configured,
  };
}

export const feishuEditor = (appId: string, role: FeishuRole) =>
  ({ feishuRole: role, feishuTarget: appId, feishuAppId: appId, feishuAppSecret: "" });

// Cancel, save and clear all restore exactly one region from the persisted setup.
export function resetSettingsSection(
  current: DesktopSettingsFormValue, next: DesktopSetupState, section: DesktopSettingsFormSection,
): DesktopSettingsFormValue {
  if (section === "feishu") {
    const bot = selectedFeishuBot(next.feishu, current.feishuRole);
    return { ...current, ...feishuEditor(bot.app_id, current.feishuRole) };
  }
  const saved = desktopSettingsForm(next);
  return { ...current, ...Object.fromEntries(SECTION_FIELDS[section].map(field => [field, saved[field]])) };
}

export function selectZiniaoAppCandidate({ apps, form, saved, platform, manual }: {
  apps: readonly DesktopZiniaoApp[];
  form: DesktopSettingsFormValue;
  saved: DesktopSetupState["ziniao"];
  platform: DesktopPlatform;
  manual: boolean;
}): DesktopZiniaoApp | null {
  const version = platform === "darwin" ? "v6" : form.ziniaoVersion;
  const sameVersion = apps.find(app => app.version === version);
  if (manual) return sameVersion ?? apps[0] ?? null;

  const hasAccount = [saved.company, saved.username, form.ziniaoCompany, form.ziniaoUsername].some(value => value.trim());
  if (!hasAccount || form.ziniaoAppPath !== saved.app_path) return null;
  if (!saved.app_path) return apps[0] ?? null;
  return saved.app_path_missing ? sameVersion ?? null : null;
}

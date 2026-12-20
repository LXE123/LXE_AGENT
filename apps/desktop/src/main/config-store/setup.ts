import { companyServerUrl } from "../cloud/rules/company-server";
import { withManagedModels, managedTargetKey, managedCredentialFor, parseManagedState, singleManagedState, type ManagedLlmState } from "@lxe/core";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  CredentialSource, MediaSourceId, MediaSources,
  DesktopModelProvider,
  DesktopLocalModelProvider,
  DesktopLocalModelCredentialInput,
  DesktopSetupInput,
  DesktopSetupState,
  ManagedLlmCredential,
  ManagedLlmTarget,
} from "@lxe/desktop-protocol";
import type { LlmProviderCatalog } from "@lxe/core";
import {
  cloneConfig,
  type DesktopConfig,
  logProfile,
  logRetention,
  MODEL_AUTH_MIGRATION_VERSION,
  objectValue,
  text,
  ziniaoVersion,
} from "./model";
import { type DesktopConfigRepository, readPlaintextDesktopSettings } from "./repository";
import type { DesktopLocalAuthStore } from "./auth-store";
import { effectiveDesktopSecrets } from "./secrets";
import { ZINIAO_APP_NOT_FOUND, type DesktopConfigValidation } from "./validation";
import { managedLlmTargetSupported } from "../cloud/rules/managed-llm";

const sameManagedTarget = (
  left: ManagedLlmTarget,
  right: ManagedLlmTarget,
): boolean => left.provider === right.provider && left.model === right.model;

export function loggingEnvironmentFromProfile(logging: DesktopConfig["logging"]): Record<string, string> {
  const diagnostic = logging.profile === "diagnostic";
  return {
    LOCAL_LOGS_ENABLED: logging.profile !== "off" ? "1" : "0",
    LOCAL_LOG_RETENTION_DAYS: String(logging.retention_days),
    LOG_LEVEL: diagnostic ? "DEBUG" : "INFO",
    LOG_LEVELS: "",
    RUNTIME_LOG_LEVEL: diagnostic ? "DEBUG" : "INFO",
    AGENT_SSE_WIRE_TRACE_ENABLED: diagnostic ? "1" : "0",
    ZINIAO_DIAGNOSTIC_TRACE_ENABLED: diagnostic ? "1" : "0",
    FEISHU_RAW_EVENT_DUMP_ENABLED: diagnostic ? "1" : "0",
  };
}

export function readDesktopLoggingEnvironment(dataRoot: string): Record<string, string> {
  try {
    const logging = objectValue(readPlaintextDesktopSettings(dataRoot).logging);
    return loggingEnvironmentFromProfile({ profile: logProfile(logging.profile), retention_days: logRetention(logging.retention_days) });
  } catch {
    return loggingEnvironmentFromProfile({ profile: "standard", retention_days: 7 });
  }
}

export class DesktopSetupService {
  constructor(
    private readonly dataRoot: string,
    private readonly defaultWorkspaceRoot: string,
    private readonly repository: DesktopConfigRepository,
    private readonly auth: DesktopLocalAuthStore,
    private readonly validation: DesktopConfigValidation,
    private readonly catalog: LlmProviderCatalog,
    private readonly secretEnvironment: Readonly<Record<string, string | undefined>> = {},
    private readonly llmConfigRoot = join(process.cwd(), "config", "llm"),
  ) {}

  private get defaultWebdriverPath(): string {
    return join(this.dataRoot, "ziniao", "webdriver");
  }

  private defaultProfile(providerName: string, modelName?: string): { model: string; thinking_level: string } {
    const provider = this.catalog.requireProvider(providerName);
    const model = this.catalog.resolveModel(provider, modelName) ?? provider.defaultModel;
    return { model, thinking_level: provider.models[model]!.thinkingDefault };
  }

  private hasPersonalChatKey() {
    const { configured } = this.auth.snapshot();
    return this.catalog.providers.some(provider => configured[provider.name]);
  }

  private localCandidates(preferred: string): DesktopModelProvider[] {
    return [...new Set([preferred, ...this.catalog.providers.map((provider) => provider.name)])];
  }

  state(): DesktopSetupState {
    const config = this.repository.readConfig();
    const secrets = this.effectiveSecrets(undefined, config.integrations.shangman.managed, config.integrations.yacang.managed && !config.integrations.yacang.mobile, config.integrations.mabangTms.managed && !config.integrations.mabangTms.account);
    const localAuth = this.auth.snapshot();
    const providerKeyConfigured = Boolean(localAuth.configured[config.llm.provider]);
    const localProvider = this.catalog.provider(config.llm.last_local_provider)?.name ?? this.catalog.defaultProvider;
    const managedCredential = config.cloud.switch_in_progress
      ? null
      : secrets.managed_llm_credential;
    const managedModelConfigured = Boolean(
      managedCredential
      && sameManagedTarget(managedCredential, config.llm.managed_target)
      && managedLlmTargetSupported(this.llmConfigRoot, managedCredential, secrets.managed_llm_state ?? undefined)
      && managedCredential.invalid_revision !== managedCredential.credential_revision,
    );
    const workspaceRoot = config.workspace_root || this.defaultWorkspaceRoot;
    const workspaceAvailable = this.validation.workspaceAvailable(workspaceRoot);
    const ziniao = config.integrations.ziniao;
    const mabangTms = config.integrations.mabangTms;
    const mabangTmsIssues = this.validation.mabangTmsIssues(mabangTms, secrets);
    const mabangTmsConfigured = mabangTms.managed && mabangTmsIssues.length === 0;
    const yacang = config.integrations.yacang;
    const yacangIssues = this.validation.yacangIssues(yacang, secrets);
    const yacangConfigured = yacang.managed && yacangIssues.length === 0;
    const shangman = config.integrations.shangman;
    const shangmanIssues = this.validation.shangmanIssues(shangman, secrets);
    const shangmanConfigured = shangman.managed && shangmanIssues.length === 0;
    const mabang = config.integrations.mabang;
    const feishu = config.integrations.feishu;
    const ziniaoIssues = ziniao.managed ? this.validation.ziniaoIssues(ziniao, secrets) : [];
    const mabangIssues = mabang.managed ? this.validation.mabangIssues(mabang, secrets) : [];
    const feishuIssues = feishu.managed ? this.validation.feishuIssues(feishu, secrets) : [];
    const ziniaoConfigured = ziniao.managed && ziniaoIssues.length === 0;
    const mabangConfigured = mabang.managed && mabangIssues.length === 0;
    const feishuConfigured = feishu.managed && feishuIssues.length === 0;
    return {
      complete: Boolean(
        workspaceAvailable
        && (config.llm.credential_source === "cloud" ? managedModelConfigured : providerKeyConfigured),
      ),
      provider: config.llm.provider,
      local_provider: localProvider,
      media_sources: { ...config.llm.media_sources },
      credential_source: config.llm.credential_source,
      managed_model_configured: managedModelConfigured,
      local_model_providers: this.catalog.providers.map<DesktopLocalModelProvider>((provider) => ({
        provider: provider.name,
        label: provider.label,
        capabilities: provider.name === "openai" ? ["chat", "image"] : ["chat"],
        configured: Boolean(localAuth.configured[provider.name]),
      })).concat(
        { provider: "volcengine", capabilities: ["image"], label: "火山方舟", configured: Boolean(localAuth.configured.volcengine) },
        { provider: "bailian", capabilities: ["video"], label: "阿里云百炼", configured: Boolean(localAuth.configured.bailian && localAuth.bailianWorkspaceId), workspace_id: localAuth.bailianWorkspaceId },
      ),
      local_auth_path: this.auth.path,
      local_auth_error: localAuth.error,
      workspace_root: workspaceRoot,
      ziniao: {
        managed: ziniao.managed,
        configured: ziniaoConfigured,
        issues: ziniaoIssues,
        company: ziniao.company,
        username: ziniao.username,
        password_configured: Boolean(secrets.ziniao_password),
        app_version: ziniao.app_version,
        app_path: ziniao.app_path,
        app_path_missing: ziniaoIssues.includes(ZINIAO_APP_NOT_FOUND),
        webdriver_path: ziniao.webdriver_path,
        webdriver_default_path: this.defaultWebdriverPath,
      },
      mabangTms: { managed: mabangTms.managed, configured: mabangTmsConfigured,
        account: mabangTms.account, issues: mabangTms.managed ? mabangTmsIssues : [],
        password_configured: Boolean(secrets.mabang_tms_password) },
      yacang: { managed: yacang.managed, configured: yacangConfigured,
        mobile: yacang.mobile, issues: yacang.managed ? yacangIssues : [],
        password_configured: Boolean(secrets.yacang_password) },
      shangman: {
        managed: shangman.managed, configured: shangmanConfigured,
        issues: shangman.managed ? shangmanIssues : [], tenant_id: shangman.tenant_id,
        username: shangman.username,
        password_configured: Boolean(secrets.shangman_processed_password),
      },
      mabang: {
        managed: mabang.managed,
        configured: mabangConfigured,
        issues: mabangIssues,
        account: mabang.account,
        password_configured: Boolean(secrets.mabang_password),
      },
      feishu: {
        managed: feishu.managed,
        configured: feishuConfigured,
        issues: feishuIssues,
        app_id: feishu.app_id,
        app_secret_configured: Boolean(secrets.feishu_app_secret),
      },
      logging: {
        ...config.logging,
        directory: join(this.dataRoot, "logs"),
      },
    };
  }

  save(input: DesktopSetupInput): DesktopSetupState {
    this.repository.requireSafeStorage();
    const workspaceRoot = this.validation.validateWorkspaceRoot(text(input.workspace_root) || this.defaultWorkspaceRoot);
    const config = this.repository.readConfig();
    const secrets = this.repository.readSecrets();
    const effectiveSecrets = this.effectiveSecrets(secrets, config.integrations.shangman.managed, config.integrations.yacang.managed && !config.integrations.yacang.mobile, config.integrations.mabangTms.managed && !config.integrations.mabangTms.account);
    config.workspace_root = workspaceRoot;

    if (input.ziniao?.action === "clear") {
      config.integrations.ziniao = { ...cloneConfig(this.catalog).integrations.ziniao, managed: true };
      secrets.ziniao_password = "";
    } else if (input.ziniao?.action === "save") {
      const company = text(input.ziniao.company);
      const username = text(input.ziniao.username);
      const appPath = text(input.ziniao.app_path);
      const webdriverPath = text(input.ziniao.webdriver_path);
      const inputPassword = text(input.ziniao.password);
      const password = inputPassword || effectiveSecrets.ziniao_password;
      const missing = [
        !company && "公司名",
        !username && "账号",
        !password && "密码",
        !appPath && "紫鸟 APP 文件地址",
      ].filter(Boolean);
      if (missing.length > 0) throw new Error(`紫鸟配置缺少：${missing.join("、")}`);
      this.validation.validateZiniaoPaths(appPath, webdriverPath);
      config.integrations.ziniao = {
        managed: true,
        company,
        username,
        app_version: ziniaoVersion(input.ziniao.app_version, this.validation.platform),
        app_path: resolve(appPath),
        webdriver_path: webdriverPath ? resolve(webdriverPath) : "",
      };
      if (inputPassword) secrets.ziniao_password = inputPassword;
    }

    if (input.mabangTms?.action === "clear") {
      config.integrations.mabangTms = { managed: true, account: "" };
      secrets.mabang_tms_password = "";
    } else if (input.mabangTms?.action === "save") {
      const account = text(input.mabangTms.account);
      const changedAccount = account !== config.integrations.mabangTms.account;
      const password = input.mabangTms.password || (changedAccount ? "" : effectiveSecrets.mabang_tms_password);
      if (!account || !password) throw new Error("马帮 TMS 需要账号和密码；更换账号时请重新填写密码");
      config.integrations.mabangTms = { managed: true, account };
      secrets.mabang_tms_password = password;
    }
    if (input.yacang?.action === "clear") {
      config.integrations.yacang = { managed: true, mobile: "" };
      secrets.yacang_password = "";
    } else if (input.yacang?.action === "save") {
      const mobile = text(input.yacang.mobile);
      const changedAccount = mobile !== config.integrations.yacang.mobile;
      const password = input.yacang.password || (changedAccount ? "" : effectiveSecrets.yacang_password);
      if (!mobile || !password) throw new Error("雅仓需要手机号和密码；更换手机号时请重新填写密码");
      config.integrations.yacang = { managed: true, mobile };
      secrets.yacang_password = password;
    }
    if (input.shangman?.action === "clear") {
      config.integrations.shangman = { managed: true, tenant_id: "", username: "", revision: randomUUID() };
      secrets.shangman_processed_password = "";
    } else if (input.shangman?.action === "save") {
      const previous = config.integrations.shangman;
      const tenant_id = text(input.shangman.tenant_id);
      const username = text(input.shangman.username);
      const accountChanged = tenant_id !== previous.tenant_id || username !== previous.username;
      const password = text(input.shangman.password) || (accountChanged ? "" : effectiveSecrets.shangman_processed_password);
      if (!tenant_id || !username || !password) throw new Error("上马 ERP 配置需要 ID、账号和密码；更换账号时请重新填写密码");
      const changed = accountChanged || password !== effectiveSecrets.shangman_processed_password;
      config.integrations.shangman = { managed: true, tenant_id, username,
        revision: changed || !previous.revision ? randomUUID() : previous.revision };
      secrets.shangman_processed_password = password;
    }

    if (input.mabang?.action === "clear") {
      config.integrations.mabang = { managed: true, account: "" };
      secrets.mabang_password = "";
    } else if (input.mabang?.action === "save") {
      const account = text(input.mabang.account);
      const inputPassword = text(input.mabang.password);
      const password = inputPassword || effectiveSecrets.mabang_password;
      if (!account || !password) throw new Error("马帮账号和密码必须同时填写");
      config.integrations.mabang = { managed: true, account };
      if (inputPassword) secrets.mabang_password = inputPassword;
    }

    if (input.feishu?.action === "clear") {
      config.integrations.feishu = { managed: true, app_id: "" };
      secrets.feishu_app_secret = "";
    } else if (input.feishu?.action === "save") {
      const appId = text(input.feishu.app_id);
      const inputSecret = text(input.feishu.app_secret);
      if (appId && config.integrations.feishu.app_id && config.integrations.feishu.app_id !== appId && !inputSecret) {
        throw new Error("切换飞书应用时，请填写新应用的 App Secret");
      }
      const appSecret = inputSecret || effectiveSecrets.feishu_app_secret;
      if (!appId || !appSecret) throw new Error("飞书 App ID 和 App Secret 必须同时填写");
      config.integrations.feishu = { managed: true, app_id: appId };
      if (inputSecret) secrets.feishu_app_secret = inputSecret;
    }

    if (input.logging) {
      config.logging = {
        profile: logProfile(input.logging.profile),
        retention_days: logRetention(input.logging.retention_days),
      };
    }
    this.repository.commit(config, secrets);
    return this.state();
  }

  migrateModelCredentialStorage(): void {
    const config = this.repository.readConfig();
    if (config.migration_version >= MODEL_AUTH_MIGRATION_VERSION) return;
    const secrets = this.repository.readSecrets();
    if (config.migration_version < 4) {
      const defaultProvider = this.catalog.requireProvider(this.catalog.defaultProvider);
      const defaultProfile = this.defaultProfile(defaultProvider.name);
      config.llm.provider = defaultProvider.name;
      config.llm.credential_source = "cloud";
      config.llm.last_local_provider = defaultProvider.name;
      config.llm.profiles[defaultProvider.name] = {
        model: defaultProfile.model,
        thinking_level: config.llm.profiles[defaultProvider.name]?.thinking_level
          || defaultProfile.thinking_level,
      };
      this.repository.commit(config, secrets);
      rmSync(join(this.dataRoot, ".env"), { force: true });
      rmSync(join(this.dataRoot, ".env.local"), { force: true });
      config.migration_version = 4;
      this.repository.commit(config, secrets);
    }

    this.auth.deleteRetiredProvider("glm");
    const configured = this.auth.snapshot().configured;
    const storedManagedCredential = secrets.managed_llm_credential;
    if (storedManagedCredential) {
      config.llm.managed_target = {
        provider: storedManagedCredential.provider,
        model: storedManagedCredential.model,
      };
    }
    const managedCredential = storedManagedCredential
      && managedLlmTargetSupported(this.llmConfigRoot, storedManagedCredential, secrets.managed_llm_state ?? undefined)
      ? storedManagedCredential
      : null;
    if (storedManagedCredential && !managedCredential) {
      if (secrets.managed_llm_state) secrets.managed_llm_state.credentials = secrets.managed_llm_state.credentials.filter((c) => managedLlmTargetSupported(this.llmConfigRoot, c, secrets.managed_llm_state ?? undefined));
      secrets.managed_llm_credential = null;
    }
    const validManagedCredential = managedCredential
      && managedCredential.invalid_revision !== managedCredential.credential_revision
      ? { ...managedCredential, provider: managedCredential.provider }
      : null;
    const localCandidates = this.localCandidates(config.llm.last_local_provider);
    const localFallback = localCandidates.find((provider) => configured[provider]);
    if (config.llm.credential_source === "cloud" && validManagedCredential) {
      config.llm.provider = validManagedCredential.provider;
      config.llm.managed_target = {
        provider: validManagedCredential.provider,
        model: validManagedCredential.model,
      };
      config.llm.profiles[validManagedCredential.provider] = {
        model: validManagedCredential.model,
        thinking_level: config.llm.profiles[validManagedCredential.provider]?.thinking_level
          || this.defaultProfile(validManagedCredential.provider, validManagedCredential.model).thinking_level,
      };
    } else if (!configured[config.llm.provider]) {
      if (localFallback) {
        config.llm.provider = localFallback;
        config.llm.credential_source = "local";
        config.llm.last_local_provider = localFallback;
      } else if (validManagedCredential) {
        config.llm.provider = validManagedCredential.provider;
        config.llm.credential_source = "cloud";
        config.llm.managed_target = {
          provider: validManagedCredential.provider,
          model: validManagedCredential.model,
        };
      } else {
        config.llm.provider = this.catalog.defaultProvider;
        config.llm.credential_source = "local";
        config.llm.last_local_provider = this.catalog.defaultProvider;
      }
    }
    if (!configured[config.llm.last_local_provider]) {
      config.llm.last_local_provider = localFallback ?? this.catalog.defaultProvider;
    }
    config.migration_version = MODEL_AUTH_MIGRATION_VERSION;
    this.repository.commit(config, secrets);
  }

  // Save the initial choice once, including existing personal keys on upgrade. Losing
  // access or deleting a key must never implicitly move a bill to the other source.
  initializeMediaSources(available: readonly MediaSourceId[]) {
    const config = this.repository.readConfig();
    const sources: MediaSources = config.llm.media_sources ?? {};
    if (sources.image && sources.openai_image && sources.video) return;
    const auth = this.auth.snapshot();
    if (auth.error) return;
    const personal = {
      image: auth.configured.volcengine,
      openai_image: auth.configured.openai,
      video: auth.configured.bailian && !!auth.bailianWorkspaceId,
    };
    let changed = false;
    for (const kind of ["image", "openai_image", "video"] as const) {
      if (sources[kind] || !(personal[kind] || available.includes(kind))) continue;
      sources[kind] = personal[kind] ? "local" : "cloud";
      changed = true;
    }
    if (changed) {
      config.llm.media_sources = sources;
      this.repository.commit(config, this.repository.readSecrets());
    }
  }

  selectMediaSource(kind: MediaSourceId, source: CredentialSource) {
    const config = this.repository.readConfig();
    config.llm.media_sources = { ...config.llm.media_sources, [kind]: source };
    this.repository.commit(config, this.repository.readSecrets());
    return this.state();
  }

  mediaSource(kind: MediaSourceId) {
    return this.repository.readConfig().llm.media_sources?.[kind];
  }

  personalImageKey(provider: "openai" | "volcengine") {
    const auth = this.auth.snapshot();
    if (auth.error) throw new Error(auth.error);
    return auth.keys[provider] ?? "";
  }

  bailianCredentials() {
    const snapshot = this.auth.snapshot();
    if (snapshot.error) throw new Error(snapshot.error);
    return { apiKey: snapshot.keys.bailian ?? "", workspaceId: snapshot.bailianWorkspaceId };
  }

  saveLocalModelCredential(input: DesktopLocalModelCredentialInput): DesktopSetupState {
    if (input.provider === "volcengine" || input.provider === "bailian") {
      this.auth.save(input.provider, input.api_key, input.workspace_id?.trim());
      this.initializeMediaSources([]);
      return this.state();
    }
    const provider = this.catalog.requireProvider(input.provider);
    this.auth.save(provider.name, input.api_key);
    if (provider.name === "openai") this.initializeMediaSources([]);
    const config = this.repository.readConfig();
    const secrets = this.repository.readSecrets();
    config.llm.profiles[provider.name] ??= this.defaultProfile(provider.name);
    config.llm.last_local_provider = provider.name;
    const managedCredential = secrets.managed_llm_credential;
    const managedConfigured = Boolean(
      managedCredential
      && sameManagedTarget(managedCredential, config.llm.managed_target)
      && managedLlmTargetSupported(this.llmConfigRoot, managedCredential, secrets.managed_llm_state ?? undefined)
      && managedCredential.invalid_revision !== managedCredential.credential_revision,
    );
    if (!managedConfigured && !(config.llm.chat_source_selected && config.llm.credential_source === "cloud")) {
      config.llm.chat_source_selected = true;
      config.llm.provider = provider.name;
      config.llm.credential_source = "local";
    }
    this.repository.commit(config, secrets);
    return this.state();
  }

  deleteLocalModelCredential(provider: DesktopModelProvider): DesktopSetupState {
    if (provider === "volcengine" || provider === "bailian") {
      this.auth.delete(provider);
      return this.state();
    }
    const selectedProvider = this.catalog.requireProvider(provider).name;
    // Persist the user's billing source before deleting the key. A later cloud
    // refresh must not treat the empty local store as a fresh installation.
    const config = this.repository.readConfig();
    if (config.llm.credential_source === "local" && config.llm.provider === selectedProvider) {
      config.llm.chat_source_selected = true;
      this.repository.commit(config, this.repository.readSecrets());
    }
    this.auth.delete(selectedProvider);
    return this.state();
  }

  saveRuntimePreference(
    provider: string,
    model: string,
    thinkingLevel: string,
    credentialSource: CredentialSource = "local",
  ): void {
    const selectedProvider = this.catalog.requireProvider(provider);
    const effectiveCatalog = withManagedModels(this.catalog, credentialSource === "cloud" ? this.managedLlmState() : undefined);
    const selectedModel = effectiveCatalog.requireModel(effectiveCatalog.requireProvider(provider), model);
    const level = text(thinkingLevel) || "off";
    const allowedLevels = selectedModel.thinkingLevels.length > 0 ? selectedModel.thinkingLevels : ["off"];
    if (!allowedLevels.includes(level)) {
      throw new Error(`Unsupported thinking level: ${selectedProvider.name}/${selectedModel.id}/${level}`);
    }
    const config = this.repository.readConfig();
    const secrets = this.repository.readSecrets();
    config.llm.provider = selectedProvider.name;
    config.llm.credential_source = credentialSource;
    config.llm.chat_source_selected = true;
    if (credentialSource === "cloud" && secrets.managed_llm_state) {
      const target = { provider: selectedProvider.name, model: selectedModel.id };
      const credential = managedCredentialFor(secrets.managed_llm_state, target);
      if (!credential) throw new Error("managed LLM credential is unavailable for selected target");
      config.llm.managed_target = target;
      secrets.managed_llm_credential = credential;
    }
    if (credentialSource === "local") config.llm.last_local_provider = selectedProvider.name;
    config.llm.profiles[selectedProvider.name] = {
      model: selectedModel.id,
      thinking_level: level,
    };
    this.repository.commit(config, secrets);
  }

  deepSeekBalanceCredential(): import("../deepseek-balance").DeepSeekBalanceCredential {
    const config = this.repository.readConfig();
    const source = config.llm.credential_source;
    if (source === "local") {
      const auth = this.auth.snapshot();
      if (auth.error) throw new Error(auth.error);
      return { source, key: auth.keys.deepseek ?? null };
    }
    if (config.cloud.switch_in_progress) return { source, key: null };
    const state = this.managedLlmState();
    const targets = [config.llm.managed_target, ...state.models].filter(target => target.provider === "deepseek");
    for (const target of targets) {
      const credential = managedCredentialFor(state, target);
      if (credential && managedLlmTargetSupported(this.llmConfigRoot, target, state)) {
        return { source, key: credential.api_key };
      }
    }
    return { source, key: null };
  }

  managedLlmState(): ManagedLlmState {
    if (this.repository.readConfig().cloud.switch_in_progress) return singleManagedState(null);
    const secrets = this.repository.readSecrets();
    return structuredClone(secrets.managed_llm_state ?? singleManagedState(secrets.managed_llm_credential));
  }

  saveManagedLlmState(value: ManagedLlmState): void {
    this.repository.requireSafeStorage();
    const state = parseManagedState(value);
    state.credentials = state.credentials.filter((c) => managedLlmTargetSupported(this.llmConfigRoot, c, state));
    const config = this.repository.readConfig();
    const secrets = this.repository.readSecrets();
    const previous = config.llm.managed_target;
    const previouslyPublished = secrets.managed_llm_state?.models.some((m) => managedTargetKey(m) === managedTargetKey(previous));
    const target = previouslyPublished && state.models.some((m) => managedTargetKey(m) === managedTargetKey(previous)) ? previous : state.default_target;
    secrets.managed_llm_state = state;
    const cached = target ? state.credentials.find((c) => managedTargetKey(c) === managedTargetKey(target)) : undefined;
    secrets.managed_llm_credential = cached ?? null;
    if (target) config.llm.managed_target = { provider: target.provider, model: target.model };
    // Personal credentials and their model preferences are independent of company publication.
    if (target && !config.llm.chat_source_selected && !this.hasPersonalChatKey()) config.llm.credential_source = "cloud";
    if (config.llm.credential_source === "cloud" && target && managedLlmTargetSupported(this.llmConfigRoot, target, state)) {
      if (cached) config.llm.chat_source_selected = true;
      config.llm.provider = target.provider;
      const profile = config.llm.profiles[target.provider];
      config.llm.profiles[target.provider] = {
        model: target.model,
        thinking_level: profile?.model === target.model ? profile.thinking_level : state.models.find(m => managedTargetKey(m) === managedTargetKey(target))?.definition?.thinkingDefault ?? this.defaultProfile(target.provider, target.model).thinking_level,
      };
    }
    this.repository.commit(config, secrets);
  }

  managedLlmCredential(): ManagedLlmCredential | null {
    return this.repository.readSecrets().managed_llm_credential;
  }

  managedLlmTarget(): ManagedLlmTarget {
    return structuredClone(this.repository.readConfig().llm.managed_target);
  }

  saveManagedLlmTarget(target: ManagedLlmTarget): void {
    const config = this.repository.readConfig();
    if (sameManagedTarget(config.llm.managed_target, target)) return;
    config.llm.managed_target = structuredClone(target);
    this.repository.commit(config, this.repository.readSecrets());
  }

  saveManagedLlmCredential(credential: ManagedLlmCredential): void {
    this.repository.requireSafeStorage();
    if (!managedLlmTargetSupported(this.llmConfigRoot, credential)) {
      throw new Error(`Unsupported managed model: ${credential.provider}/${credential.model}`);
    }
    const config = this.repository.readConfig();
    const secrets = this.repository.readSecrets();
    secrets.managed_llm_credential = { ...credential, invalid_revision: "" };
    secrets.managed_llm_state = singleManagedState(secrets.managed_llm_credential);
    config.llm.managed_target = { provider: credential.provider, model: credential.model };
    const hasLocalProvider = this.hasPersonalChatKey();
    if (config.llm.credential_source === "cloud" || (!config.llm.chat_source_selected && !hasLocalProvider)) {
      config.llm.chat_source_selected = true;
      config.llm.provider = credential.provider;
      config.llm.credential_source = "cloud";
      config.llm.profiles[credential.provider] = {
        model: credential.model,
        thinking_level: config.llm.profiles[credential.provider]?.thinking_level
          || this.defaultProfile(credential.provider, credential.model).thinking_level,
      };
    }
    this.repository.commit(config, secrets);
  }

  invalidateManagedLlmCredential(revision: string): void {
    const config = this.repository.readConfig(); const secrets = this.repository.readSecrets();
    const state = secrets.managed_llm_state ?? singleManagedState(secrets.managed_llm_credential);
    for (const credential of state.credentials) if (credential.credential_revision === revision) credential.invalid_revision = revision;
    secrets.managed_llm_state = state;
    if (secrets.managed_llm_credential?.credential_revision === revision) secrets.managed_llm_credential.invalid_revision = revision;
    this.repository.commit(config, secrets);
  }

  clearManagedLlmCredential(): void {
    const config = this.repository.readConfig();
    const secrets = this.repository.readSecrets();
    secrets.managed_llm_state = singleManagedState(null);
    secrets.managed_llm_credential = null;
    this.repository.commit(config, secrets);
  }

  loggingEnvironment(): Record<string, string> {
    return loggingEnvironmentFromProfile(this.repository.readConfig().logging);
  }

  environment(): Record<string, string> {
    const config = this.repository.readConfig();
    const secrets = this.effectiveSecrets(undefined, config.integrations.shangman.managed, config.integrations.yacang.managed && !config.integrations.yacang.mobile, config.integrations.mabangTms.managed && !config.integrations.mabangTms.account);
    const provider = config.llm.provider;
    const storedManagedCredential = config.cloud.switch_in_progress
      ? null
      : secrets.managed_llm_credential;
    const managedCredential = storedManagedCredential
      && sameManagedTarget(storedManagedCredential, config.llm.managed_target)
      && managedLlmTargetSupported(this.llmConfigRoot, storedManagedCredential, secrets.managed_llm_state ?? undefined)
      ? storedManagedCredential
      : null;
    const preferenceEnvironment: Record<string, string> = {};
    for (const [name, preference] of Object.entries(config.llm.profiles)) {
      if (!preference) continue;
      const suffix = name.toUpperCase().replaceAll(/[^A-Z0-9]+/gu, "_");
      preferenceEnvironment[`AGENT_LLM_MODEL_${suffix}`] = preference.model;
      preferenceEnvironment[`AGENT_LLM_THINKING_ENABLED_${suffix}`] = preference.thinking_level === "off" ? "0" : "1";
      preferenceEnvironment[`AGENT_LLM_THINKING_EFFORT_${suffix}`] = preference.thinking_level;
    }
    const activePreference = config.llm.profiles[provider];
    const activeThinkingLevel = activePreference?.thinking_level ?? "off";
    const ziniao = config.integrations.ziniao;
    const mabangTms = config.integrations.mabangTms;
    const mabangTmsIssues = this.validation.mabangTmsIssues(mabangTms, secrets);
    const mabangTmsConfigured = mabangTms.managed && mabangTmsIssues.length === 0;
    const yacang = config.integrations.yacang;
    const yacangIssues = this.validation.yacangIssues(yacang, secrets);
    const yacangConfigured = yacang.managed && yacangIssues.length === 0;
    const shangman = config.integrations.shangman;
    const shangmanIssues = this.validation.shangmanIssues(shangman, secrets);
    const shangmanConfigured = shangman.managed && shangmanIssues.length === 0;
    const mabang = config.integrations.mabang;
    const feishu = config.integrations.feishu;
    const ziniaoConfigured = ziniao.managed && this.validation.ziniaoIssues(ziniao, secrets).length === 0;
    const mabangConfigured = mabang.managed && this.validation.mabangIssues(mabang, secrets).length === 0;
    const feishuConfigured = feishu.managed && this.validation.feishuIssues(feishu, secrets).length === 0;
    return {
      AGENT_LLM_PROVIDER: provider,
      AGENT_LLM_CREDENTIAL_SOURCE: config.llm.credential_source,
      AGENT_LLM_MODEL: activePreference?.model ?? "",
      AGENT_LLM_THINKING_ENABLED: activeThinkingLevel === "off" ? "0" : "1",
      AGENT_LLM_THINKING_EFFORT: activeThinkingLevel,
      ...preferenceEnvironment,
      LXE_MANAGED_LLM_PROVIDER: config.llm.managed_target.provider,
      LXE_MANAGED_LLM_MODEL: config.llm.managed_target.model,
      LXE_MANAGED_LLM_API_KEY: managedCredential?.api_key ?? "",
      LXE_MANAGED_LLM_CREDENTIAL_REVISION: managedCredential?.credential_revision ?? "",
      LXE_MANAGED_LLM_INVALID_REVISION: managedCredential?.invalid_revision ?? "",
      ...config.output_directories,
      ZINIAO_COMPANY: ziniaoConfigured ? ziniao.company : "",
      ZINIAO_USERNAME: ziniaoConfigured ? ziniao.username : "",
      ZINIAO_PASSWORD: ziniaoConfigured ? secrets.ziniao_password : "",
      ZINIAO_BROWSER_VERSION: ziniao.app_version,
      ZINIAO_CLIENT_PATH: ziniaoConfigured ? ziniao.app_path : "",
      ZINIAO_WEBDRIVER_PATH: ziniao.webdriver_path || this.defaultWebdriverPath,
      LXE_MABANG_TMS_ACCOUNT: mabangTmsConfigured ? mabangTms.account : "",
      LXE_YACANG_MOBILE: yacangConfigured ? yacang.mobile : "",
      LXE_MABANG_TMS_PASSWORD: mabangTmsConfigured ? secrets.mabang_tms_password : "",
      LXE_YACANG_PASSWORD: yacangConfigured ? secrets.yacang_password : "",
      LXE_SHANGMAN_TENANT_ID: shangmanConfigured ? shangman.tenant_id : "",
      LXE_SHANGMAN_USERNAME: shangmanConfigured ? shangman.username : "",
      LXE_SHANGMAN_PROCESSED_PASSWORD: shangmanConfigured ? secrets.shangman_processed_password : "",
      LXE_SHANGMAN_CONFIG_REVISION: shangman.revision,
      MABANG_ACCOUNT: mabangConfigured ? mabang.account : "",
      MABANG_PASSWORD: mabangConfigured ? secrets.mabang_password : "",
      LXE_FEISHU_GATEWAY_ENABLED: feishuConfigured ? "1" : "0",
      FEISHU_APP_ID: feishuConfigured ? feishu.app_id : "",
      FEISHU_APP_SECRET: feishuConfigured ? secrets.feishu_app_secret : "",
      ...loggingEnvironmentFromProfile(config.logging),
      // Usage statistics upload whenever a company server address is known: enrolled devices use
      // their enrolled address, every other build (installed, preview, dev) the company default.
      LXE_DATA_SERVER_ENABLED: companyServerUrl(config.cloud) ? "1" : "0",
      LXE_DATA_SERVER_URL: companyServerUrl(config.cloud),
      BROWSER_AUTH_HEADLESS: "1",
    };
  }

  private effectiveSecrets(persisted = this.repository.readSecrets(), shangmanManaged = false, yacangCleared = false, mabangTmsCleared = false) {
    const effective = effectiveDesktopSecrets(persisted, this.secretEnvironment);
    if (shangmanManaged) {
      effective.shangman_processed_password = persisted.shangman_processed_password;
    }
    if (mabangTmsCleared) effective.mabang_tms_password = persisted.mabang_tms_password;
    if (yacangCleared) {
      effective.yacang_password = persisted.yacang_password;
    }
    return effective;
  }
}

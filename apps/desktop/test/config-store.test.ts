import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DesktopConfigStore } from "../src/main/config-store";
import { validateSetupInput } from "../src/main/ipc-validation";
import { cloneConfig } from "../src/main/config-store/model";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(`encrypted:${value}`, "utf8"),
  decryptString: (value: Buffer) => value.toString("utf8").slice("encrypted:".length),
};

const createRoot = (): string => {
  const root = mkdtempSync(join(tmpdir(), "lxe-desktop-config-"));
  mkdirSync(join(root, "workspace"));
  roots.push(root);
  return root;
};

const legacyPermission = (
  profile: "fba" | "replenishment" = "fba",
  version = 1,
) => ({
  permission_schema: 1 as const,
  permission_profile: profile,
  permission_version: version,
  profile_revision: 1,
  profile_labels: profile === "fba"
    ? { "zh-CN": "FBA", "en-US": "FBA" }
    : { "zh-CN": "备货", "en-US": "Replenishment" },
  allowed_skill_types: profile === "fba"
    ? ["amazon_fba", "ziniao_browser", "default"]
    : ["replenishment", "default"],
  desktop_features: profile === "fba" ? ["erp_dashboard"] : [],
});

describe("DesktopConfigStore", () => {
  test("switching Feishu apps requires the matching secret and preserves the saved bot on validation failure", () => {
    const root = createRoot();
    const workspace_root = join(root, "workspace");
    const store = new DesktopConfigStore(root, workspace_root, safeStorage, {
      platform: "darwin", secretEnvironment: { FEISHU_APP_SECRET: "other-dev-bot-secret" },
    });
    const saveBot = (app_id: string, app_secret?: string) => store.save({
      workspace_root, feishu: { action: "save", app_id, ...(app_secret ? { app_secret } : {}) },
    });
    saveBot("cli_0123456789abcdef", "first-secret");
    saveBot("cli_0123456789abcdef");
    for (const id of ["cli_wrong", "cli_0123456789abcdeg", "cli_0123456789abcdef0", "app_0123456789abcdef"]) {
      expect(() => saveBot(id, "invalid-bot-secret")).toThrow("App ID");
    }
    expect(() => saveBot("cli_fedcba9876543210")).toThrow("App Secret");
    expect(store.environment()).toMatchObject({ FEISHU_APP_ID: "cli_0123456789abcdef", FEISHU_APP_SECRET: "first-secret" });
    saveBot("cli_fedcba9876543210", "second-secret");
    expect(store.environment()).toMatchObject({ FEISHU_APP_ID: "cli_fedcba9876543210", FEISHU_APP_SECRET: "second-secret" });
  });

  test("clearing Feishu suppresses the development secret across reloads until new credentials are provided", () => {
    const root = createRoot();
    const workspace_root = join(root, "workspace");
    const open = () => new DesktopConfigStore(root, workspace_root, safeStorage, {
      platform: "darwin", secretEnvironment: { FEISHU_APP_SECRET: "dev-secret" },
    });
    const first = open();
    first.save({ workspace_root, feishu: { action: "save", app_id: "cli_0123456789abcdef", app_secret: "saved" } });
    first.save({ workspace_root, feishu: { action: "clear" } });
    const cleared = open();
    expect(cleared.state().feishu).toMatchObject({ configured: false, app_id: "", app_secret_configured: false });
    expect(cleared.environment()).toMatchObject({ LXE_FEISHU_GATEWAY_ENABLED: "0", FEISHU_APP_SECRET: "" });
    const bot = { action: "save" as const, app_id: "cli_fedcba9876543210" };
    expect(() => cleared.save({ workspace_root, feishu: bot })).toThrow("App Secret");
    cleared.save({ workspace_root, feishu: { ...bot, app_secret: "replacement" } });
    expect(open().environment()).toMatchObject({ FEISHU_APP_ID: bot.app_id, FEISHU_APP_SECRET: "replacement" });
  });

  test("v11 Feishu settings upgrade to independent encrypted credentials; clearing one leaves the other bots intact", () => {
    const root = createRoot();
    const workspace_root = join(root, "workspace");
    const open = () => new DesktopConfigStore(root, workspace_root, safeStorage, {
      platform: "darwin", secretEnvironment: { FEISHU_APP_SECRET: "development-secret" },
    });
    const a = "cli_0123456789abcdef", b = "cli_fedcba9876543210", c = "cli_aaaaaaaaaaaaaaaa";
    const config = cloneConfig();
    config.workspace_root = workspace_root;
    config.integrations.feishu = { managed: true, app_id: a };
    const path = join(root, "config");
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "settings.json"), JSON.stringify({ ...config, schema_version: 11 }));
    writeFileSync(join(path, "secrets.bin"), safeStorage.encryptString(JSON.stringify({ feishu_app_secret: "first-secret" })));
    const update = (feishu: unknown) => open().save(validateSetupInput({ workspace_root, feishu }));
    const add = (app_id: string, app_secret = "") => update({ role: "team", action: "save", target_app_id: "", app_id, app_secret });
    const personal = { role: "personal", app_id: a, app_secret: "first-secret" };
    expect(open().feishuCredentials()).toEqual([personal]);
    expect(() => add(b)).toThrow("App Secret");
    expect(() => add(a, "duplicate")).toThrow("已添加");
    expect(() => update({ role: "other", action: "clear" })).toThrow("Invalid Feishu role");
    const state = add(b, "second-secret");
    expect(state.feishu.bots?.map(item => item.role)).toEqual(["personal", "team"]);
    for (const value of [JSON.stringify(state), readFileSync(join(path, "settings.json"), "utf8")]) {
      expect(value).not.toContain("-secret");
    }
    expect(() => add(c, "third")).toThrow("变更");
    expect(() => update({ role: "team", action: "save", target_app_id: b, app_id: c })).toThrow("新应用");
    update({ role: "team", action: "save", target_app_id: b, app_id: b, app_secret: "updated-secret" });
    const team = { role: "team", app_id: b, app_secret: "updated-secret" };
    expect(open().feishuCredentials()).toEqual([personal, team]);
    update({ role: "personal", action: "clear", target_app_id: a });
    expect(open().feishuCredentials()).toEqual([team]);
    expect(open().state().feishu).toMatchObject({ app_id: "", configured: true, app_secret_configured: false });
    expect(open().environment().FEISHU_APP_SECRET).toBe("");
    expect(() => update({ action: "clear", target_app_id: a })).toThrow("变更");
    const secrets = safeStorage.decryptString(readFileSync(join(path, "secrets.bin")));
    for (const key of ["first-secret", "second-secret", "development-secret"]) expect(secrets).not.toContain(key);
    expect(secrets).toContain("updated-secret");
    update({ role: "team", action: "clear", target_app_id: b });
    expect(open().feishuCredentials()).toEqual([]);
    expect(safeStorage.decryptString(readFileSync(join(path, "secrets.bin")))).not.toContain("updated-secret");
  });

  test("balance credentials follow the selected source and respect revocation and cloud switches", () => {
    const root = createRoot();
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage, { platform: "win32" });
    store.saveLocalModelCredential({ provider: "deepseek", api_key: "local-balance-fixture" });
    expect(store.deepSeekBalanceCredential()).toEqual({ source: "local", key: "local-balance-fixture" });
    store.saveCloudEnrollment({ deviceId: "0123456789abcdef0123456789abcdef", deviceName: "Balance fixture",
      vpnIp: "10.88.0.8", dataServerUrl: "http://10.88.0.1:8000", tunnelName: "lxe-agent", apiKey: "device-fixture" });
    const revision = "a".repeat(64);
    store.saveManagedLlmCredential({ provider: "deepseek", model: "deepseek-v4-flash",
      api_key: "cloud-balance-fixture", credential_revision: revision, fetched_at: 123, invalid_revision: "" });
    store.saveRuntimePreference("deepseek", "deepseek-v4-flash", "high", "cloud");
    expect(store.deepSeekBalanceCredential()).toEqual({ source: "cloud", key: "cloud-balance-fixture" });
    store.beginCloudEnrollmentSwitch();
    expect(store.deepSeekBalanceCredential()).toEqual({ source: "cloud", key: null });
    store.abortCloudEnrollmentSwitch();
    expect(store.deepSeekBalanceCredential().key).toBe("cloud-balance-fixture");
    store.invalidateManagedLlmCredential(revision);
    expect(store.deepSeekBalanceCredential()).toEqual({ source: "cloud", key: null });
    store.saveRuntimePreference("deepseek", "deepseek-v4-flash", "high", "local");
    expect(store.deepSeekBalanceCredential()).toEqual({ source: "local", key: "local-balance-fixture" });
  });

  test("discards obsolete fallback settings while retaining enrollment configuration", () => {
    const root = createRoot();
    const configRoot = join(root, "config");
    mkdirSync(configRoot, { recursive: true });
    const old = cloneConfig();
    Object.assign(old.cloud, { local_fallback_enabled: true, local_fallback_url: "http://obsolete.example", device_id: "fixture" });
    writeFileSync(join(configRoot, "settings.json"), JSON.stringify(old));
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage, { platform: "win32" });
    expect(store.cloudConfiguration().device_id).toBe("fixture");
    expect(store.cloudConfiguration()).not.toHaveProperty("local_fallback_enabled");
    expect(store.environment()).not.toHaveProperty("LXE_DATA_SERVER_FALLBACK_URL");
    expect(readFileSync(join(configRoot, "settings.json"), "utf8")).not.toContain("local_fallback");
  });

  test("keeps every secret encrypted and maps complete integrations and diagnostic logs", () => {
    const root = createRoot();
    const appPath = join(root, "ziniao.exe");
    writeFileSync(appPath, "binary");
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage, { platform: "win32" });
    store.saveLocalModelCredential({ provider: "kimi_coding", api_key: "model-secret" });
    const state = store.save({
      workspace_root: join(root, "workspace"),
      ziniao: {
        action: "save",
        company: "LXE",
        username: "ziniao-user",
        password: "ziniao-secret",
        app_version: "v6",
        app_path: appPath,
        webdriver_path: join(root, "drivers"),
      },
      mabang: { action: "save", account: "mabang-user", password: "mabang-secret" },
      feishu: { action: "save", app_id: "cli_1234567890abcdef", app_secret: "feishu-secret" },
      logging: { profile: "diagnostic", retention_days: 14 },
    });

    expect(state).toMatchObject({
      complete: true,
      provider: "kimi_coding",
      credential_source: "local",
      local_model_providers: expect.arrayContaining([
        expect.objectContaining({ provider: "kimi_coding", configured: true }),
      ]),
      ziniao: { configured: true, password_configured: true },
      mabang: { configured: true, password_configured: true },
      feishu: { configured: true, app_secret_configured: true },
      logging: { profile: "diagnostic", retention_days: 14 },
    });
    expect(state.logging.directory).toBe(join(root, "logs"));
    const serializedState = JSON.stringify(state);
    for (const secret of ["model-secret", "ziniao-secret", "mabang-secret", "feishu-secret"]) {
      expect(serializedState).not.toContain(secret);
      expect(readFileSync(join(root, "config", "settings.json"), "utf8")).not.toContain(secret);
    }
    const environment = store.environment();
    expect(environment).toMatchObject({
      ZINIAO_PASSWORD: "ziniao-secret",
      ZINIAO_WEBDRIVER_PATH: join(root, "drivers"),
      MABANG_PASSWORD: "mabang-secret",
      LXE_FEISHU_GATEWAY_ENABLED: "1",
      FEISHU_APP_SECRET: "feishu-secret",
      LOCAL_LOGS_ENABLED: "1",
      RUNTIME_LOG_LEVEL: "DEBUG",
      AGENT_SSE_WIRE_TRACE_ENABLED: "1",
      FEISHU_RAW_EVENT_DUMP_ENABLED: "1",
    });
    expect(environment).not.toHaveProperty("KIMI_CODE_API_KEY");
    expect(environment).not.toHaveProperty("AGENT_STREAM_TRACE_ENABLED");
    expect(environment).not.toHaveProperty("AGENT_STREAM_TRACE_DIR");
  });

  test("uses source-development integration secrets without accepting model keys from the environment", () => {
    const root = createRoot();
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage, {
      platform: "darwin",
      secretEnvironment: {
        KIMI_CODE_API_KEY: "source-model-secret",
        DEEPSEEK_API: "source-deepseek-secret",
        MABANG_PASSWORD: "source-mabang-secret",
        FEISHU_APP_SECRET: "source-feishu-secret",
        LXE_SAIHU_MCP_API_KEY: "source-saihu-secret",
      },
    });

    expect(store.state()).toMatchObject({ complete: false, managed_model_configured: false });
    expect(store.environment()).not.toHaveProperty("KIMI_CODE_API_KEY");
    expect(store.environment()).not.toHaveProperty("LXE_SAIHU_MCP_API_KEY");
    expect(store.environment()).not.toHaveProperty("DEEPSEEK_API");
    store.saveLocalModelCredential({ provider: "kimi_coding", api_key: "local-model-secret" });
    expect(store.environment()).toMatchObject({
      AGENT_LLM_PROVIDER: "kimi_coding",
      AGENT_LLM_THINKING_ENABLED: "1",
      AGENT_LLM_THINKING_EFFORT: "high",
    });
    expect(store.save({
      workspace_root: join(root, "workspace"),
      mabang: { action: "save", account: "source-account" },
      feishu: { action: "save", app_id: "cli_1234567890ABCDEF" },
    })).toMatchObject({
      complete: true,
      mabang: { configured: true, password_configured: true },
      feishu: { configured: true, app_secret_configured: true },
    });
    expect(store.environment()).toMatchObject({
      MABANG_PASSWORD: "source-mabang-secret",
      FEISHU_APP_SECRET: "source-feishu-secret",
    });
    expect(store.environment()).not.toHaveProperty("KIMI_CODE_API_KEY");
    expect(store.environment()).not.toHaveProperty("LXE_SAIHU_MCP_API_KEY");
    store.saveRuntimePreference("kimi_coding", "k3", "high");
    const persistedSecrets = readFileSync(join(root, "config", "secrets.bin"), "utf8");
    expect(readFileSync(join(root, "config", "auth.json"), "utf8")).toContain("local-model-secret");
    expect(persistedSecrets).not.toContain("source-mabang-secret");
    expect(persistedSecrets).not.toContain("source-feishu-secret");
    expect(persistedSecrets).not.toContain("source-saihu-secret");
  });

  test("preserves blank secret patches and explicitly clears an integration", () => {
    const root = createRoot();
    const appPath = join(root, "ziniao.exe");
    writeFileSync(appPath, "binary");
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage, { platform: "win32" });
    store.saveLocalModelCredential({ provider: "deepseek", api_key: "model-secret" });
    store.save({
      workspace_root: join(root, "workspace"),
      mabang: { action: "save", account: "first", password: "mabang-secret" },
    });
    expect(store.save({
      workspace_root: join(root, "workspace"),
      mabang: { action: "save", account: "second" },
    }).mabang.configured).toBe(true);
    const cleared = store.save({
      workspace_root: join(root, "workspace"),
      mabang: { action: "clear" },
    });
    expect(cleared.mabang).toMatchObject({ managed: true, configured: false, password_configured: false });
    expect(store.environment()).toMatchObject({ MABANG_ACCOUNT: "", MABANG_PASSWORD: "" });
    expect(() => store.save({
      workspace_root: join(root, "workspace"),
      ziniao: {
        action: "save",
        company: "LXE",
        username: "",
        app_version: "v6",
        app_path: appPath,
        webdriver_path: join(root, "drivers"),
      },
    })).toThrow("紫鸟配置缺少");
  });

  test("retires legacy model credentials and dotenv files before startup", () => {
    const root = createRoot();
    const configRoot = join(root, "config");
    mkdirSync(configRoot, { recursive: true });
    const legacyConfig = cloneConfig();
    (legacyConfig as unknown as Record<string, unknown>).schema_version = 6;
    legacyConfig.migration_version = 3;
    (legacyConfig.llm as unknown as Record<string, unknown>).provider = "glm";
    (legacyConfig.llm as unknown as Record<string, unknown>).credential_source = "local";
    (legacyConfig.llm as unknown as Record<string, unknown>).last_local_provider = "glm";
    (legacyConfig.llm.profiles as Record<string, unknown>).glm = {
      model: "glm-5v-turbo",
      thinking_level: "high",
    };
    writeFileSync(join(configRoot, "settings.json"), JSON.stringify(legacyConfig));
    writeFileSync(join(configRoot, "auth.json"), JSON.stringify({
      glm: { type: "api_key", key: "retired-auth-secret" },
    }));
    writeFileSync(join(configRoot, "secrets.bin"), safeStorage.encryptString(JSON.stringify({
      provider_keys: { glm: "retired-secret" },
      managed_llm_credential: null,
    })));
    writeFileSync(join(root, ".env"), "GLM_API_KEY=retired-env-secret\n");
    writeFileSync(join(root, ".env.local"), "AGENT_LLM_PROVIDER=glm\n");

    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage);

    expect(store.state()).toMatchObject({
      complete: false,
      provider: "deepseek",
      credential_source: "local",
      managed_model_configured: false,
      local_model_providers: expect.arrayContaining([
        expect.objectContaining({ provider: "kimi_coding", configured: false }),
        expect.objectContaining({ provider: "deepseek", configured: false }),
      ]),
    });
    expect(existsSync(join(root, ".env"))).toBeFalse();
    expect(existsSync(join(root, ".env.local"))).toBeFalse();
    expect(JSON.parse(readFileSync(join(configRoot, "settings.json"), "utf8"))).toMatchObject({
      llm: {
        provider: "deepseek",
        profiles: { glm: { model: "glm-5v-turbo", thinking_level: "high" } },
      },
    });
    expect(readFileSync(join(configRoot, "auth.json"), "utf8")).not.toContain("glm");
    expect(readFileSync(join(configRoot, "secrets.bin"), "utf8")).not.toContain("retired-secret");
  });

  test("drops an unsupported cached managed key while preserving its non-secret target", () => {
    const root = createRoot();
    const configRoot = join(root, "config");
    mkdirSync(configRoot, { recursive: true });
    const legacyConfig = cloneConfig();
    (legacyConfig as unknown as Record<string, unknown>).schema_version = 6;
    legacyConfig.migration_version = 4;
    legacyConfig.llm.credential_source = "cloud";
    writeFileSync(join(configRoot, "settings.json"), JSON.stringify(legacyConfig));
    writeFileSync(join(configRoot, "secrets.bin"), safeStorage.encryptString(JSON.stringify({
      managed_llm_credential: {
        provider: "future_vendor",
        model: "future-model",
        api_key: "unsupported-secret",
        credential_revision: "e".repeat(64),
        fetched_at: 123,
        invalid_revision: "",
      },
    })));

    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage);

    expect(store.managedLlmTarget()).toEqual({ provider: "future_vendor", model: "future-model" });
    expect(store.managedLlmCredential()).toBeNull();
    expect(store.state()).toMatchObject({
      complete: false,
      provider: "deepseek",
      credential_source: "local",
    });
    expect(store.environment()).toMatchObject({
      LXE_MANAGED_LLM_PROVIDER: "future_vendor",
      LXE_MANAGED_LLM_MODEL: "future-model",
      LXE_MANAGED_LLM_API_KEY: "",
    });
    expect(readFileSync(join(configRoot, "secrets.bin"), "utf8"))
      .not.toContain("unsupported-secret");
  });

  test("uses standard logging for a new install and validates platform app paths", () => {
    const root = createRoot();
    const appPath = join(root, "Ziniao.app");
    mkdirSync(appPath);
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage, { platform: "darwin" });
    expect(store.state().logging).toMatchObject({ profile: "standard", retention_days: 7 });
    expect(store.environment().ZINIAO_WEBDRIVER_PATH).toBe(join(root, "ziniao", "webdriver"));
    store.saveLocalModelCredential({ provider: "kimi_coding", api_key: "secret" });
    const state = store.save({
      workspace_root: join(root, "workspace"),
      ziniao: {
        action: "save",
        company: "LXE",
        username: "user",
        password: "secret",
        app_version: "v5",
        app_path: appPath,
        webdriver_path: "",
      },
    });
    const defaultPath = join(root, "ziniao", "webdriver");
    expect(state.ziniao).toMatchObject({
      app_version: "v6", configured: true, issues: [], app_path_missing: false, webdriver_path: "", webdriver_default_path: defaultPath,
    });
    expect(store.environment().ZINIAO_WEBDRIVER_PATH).toBe(defaultPath);
    const persisted = JSON.parse(readFileSync(join(root, "config/settings.json"), "utf8")).integrations.ziniao;
    expect(persisted.webdriver_path).toBe("");
    expect(persisted).not.toHaveProperty("webdriver_default_path");
    rmSync(appPath, { recursive: true });
    expect(store.state().ziniao).toMatchObject({ configured: false, issues: ["紫鸟 APP 文件不存在"], app_path_missing: true });
  });

  test("fails closed when operating-system encryption is unavailable", () => {
    const root = createRoot();
    expect(() => new DesktopConfigStore(root, join(root, "workspace"), {
      ...safeStorage,
      isEncryptionAvailable: () => false,
    })).toThrow("Secure credential storage is unavailable");
    expect(existsSync(join(root, "config", "settings.json"))).toBe(false);
  });

  test("requires an explicitly selected workspace to already exist", () => {
    const root = createRoot();
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage);
    const missing = join(root, "missing-workspace");
    store.saveLocalModelCredential({ provider: "kimi_coding", api_key: "secret" });
    expect(() => store.save({
      workspace_root: missing,
    })).toThrow();
    expect(existsSync(missing)).toBe(false);
    expect(() => store.save({
      workspace_root: "relative-workspace",
    })).toThrow("absolute path");
  });

  test("does not report setup complete after its configured workspace is removed", () => {
    const root = createRoot();
    const workspace = join(root, "workspace");
    const canonicalWorkspace = realpathSync.native(workspace);
    const store = new DesktopConfigStore(root, workspace, safeStorage);
    store.saveLocalModelCredential({ provider: "kimi_coding", api_key: "secret" });
    expect(store.save({
      workspace_root: workspace,
    }).complete).toBeTrue();

    rmSync(workspace, { recursive: true, force: true });

    expect(store.state()).toMatchObject({
      complete: false,
      local_model_providers: expect.arrayContaining([
        expect.objectContaining({ provider: "kimi_coding", configured: true }),
      ]),
      workspace_root: canonicalWorkspace,
    });
  });

  test("keeps a default-workspace-only change out of the process environment", () => {
    const root = createRoot();
    const nextWorkspace = join(root, "next-workspace");
    mkdirSync(nextWorkspace);
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage);
    store.saveLocalModelCredential({ provider: "kimi_coding", api_key: "secret" });
    store.save({
      workspace_root: join(root, "workspace"),
    });
    const before = store.environment();
    const state = store.save({
      workspace_root: nextWorkspace,
    });
    expect(state.workspace_root).toBe(realpathSync.native(nextWorkspace));
    expect(store.environment()).toEqual(before);
    expect(store.environment()).not.toHaveProperty("LXE_WORKSPACE_ROOT");
  });

  test("persists Dashboard model preferences in settings instead of dotenv", () => {
    const root = createRoot();
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage);
    store.saveLocalModelCredential({ provider: "kimi_coding", api_key: "secret" });
    store.save({
      workspace_root: join(root, "workspace"),
    });

    store.saveRuntimePreference("kimi_coding", "k3", "max");

    expect(store.environment()).toMatchObject({
      AGENT_LLM_PROVIDER: "kimi_coding",
      AGENT_LLM_MODEL: "k3",
      AGENT_LLM_THINKING_ENABLED: "1",
      AGENT_LLM_THINKING_EFFORT: "max",
      AGENT_LLM_MODEL_KIMI_CODING: "k3",
      AGENT_LLM_THINKING_EFFORT_KIMI_CODING: "max",
    });
    expect(existsSync(join(root, ".env.local"))).toBeFalse();
    expect(JSON.parse(readFileSync(join(root, "config", "settings.json"), "utf8"))).toMatchObject({
      schema_version: 12,
      llm: {
        provider: "kimi_coding",
        profiles: { kimi_coding: { model: "k3", thinking_level: "max" } },
      },
    });
  });

  test("stores cloud metadata separately from the encrypted device identity", () => {
    const root = createRoot();
    const opaqueStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (value: string) => Buffer.from(Buffer.from(value, "utf8").toString("base64"), "ascii"),
      decryptString: (value: Buffer) => Buffer.from(String(value), "base64").toString("utf8"),
    };
    const store = new DesktopConfigStore(root, join(root, "workspace"), opaqueStorage, { platform: "win32" });
    const wireGuardPrivateKey = Buffer.alloc(32, 7).toString("base64");
    const cloud = store.saveCloudEnrollment({
      deviceId: "0123456789abcdef0123456789abcdef",
      deviceName: "Finance-PC-01",
      vpnIp: "10.88.0.8",
      dataServerUrl: "http://10.88.0.1:8000",
      tunnelName: "lxe-agent",
      apiKey: "lxe_client_0123456789abcdef0123456789abcdef.secret-value",
      wireGuard: {
        tunnel_name: "lxe-agent",
        private_key: wireGuardPrivateKey,
        address: "10.88.0.8/32",
        server_public_key: Buffer.alloc(32, 8).toString("base64"),
        endpoint: "43.139.140.124:51820",
        allowed_ips: ["10.88.0.1/32"],
        persistent_keepalive: 25,
      },
    });

    expect(cloud).toMatchObject({ managed: true, vpn_ip: "10.88.0.8", api_key_configured: true });
    const publicConfig = readFileSync(join(root, "config", "settings.json"), "utf8");
    expect(publicConfig).toContain("Finance-PC-01");
    expect(publicConfig).not.toContain("secret-value");
    expect(publicConfig).not.toContain(wireGuardPrivateKey);
    const encryptedSecrets = readFileSync(join(root, "config", "secrets.bin"), "utf8");
    expect(encryptedSecrets).not.toContain("secret-value");
    expect(encryptedSecrets).not.toContain(wireGuardPrivateKey);
    expect(store.cloudWireGuardConfiguration()).toMatchObject({
      private_key: wireGuardPrivateKey,
      address: "10.88.0.8/32",
    });
    expect(store.environment()).toMatchObject({
      LXE_DATA_SERVER_ENABLED: "1",
      LXE_DATA_SERVER_URL: "http://10.88.0.1:8000",
    });

    store.saveCloudPermissionSnapshot({
      device_id: "0123456789abcdef0123456789abcdef",
      ...legacyPermission("fba", 2),
      verified_at: 123,
    });
    expect(store.cloudPermissionSnapshot()).toMatchObject({
      permission_profile: "fba",
      permission_version: 2,
    });
    expect(readFileSync(join(root, "config", "settings.json"), "utf8"))
      .not.toContain("permission_profile");
    expect(readFileSync(join(root, "config", "secrets.bin"), "utf8"))
      .not.toContain("amazon_fba");

    store.saveCloudEnrollment({
      deviceId: "fedcba9876543210fedcba9876543210",
      deviceName: "Replacement device",
      vpnIp: "10.88.0.9",
      dataServerUrl: "http://10.88.0.1:8000",
      tunnelName: "lxe-agent",
      apiKey: "replacement-token",
    });
    expect(store.cloudPermissionSnapshot()).toBeNull();
    expect(store.cloudWireGuardConfiguration()).toBeNull();
  });

  test("persists, aborts, clears, and atomically commits a destructive enrollment switch", () => {
    const root = createRoot();
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage, { platform: "win32" });
    store.saveLocalModelCredential({ provider: "kimi_coding", api_key: "local-model-secret" });
    store.save({
      workspace_root: join(root, "workspace"),
    });
    store.saveCloudEnrollment({
      deviceId: "0123456789abcdef0123456789abcdef",
      deviceName: "Old device",
      vpnIp: "10.88.0.8",
      dataServerUrl: "http://10.88.0.1:8000",
      tunnelName: "lxe-agent",
      apiKey: "old-data-token",
    });
    store.saveCloudPermissionSnapshot({
      device_id: "0123456789abcdef0123456789abcdef",
      ...legacyPermission(),
      verified_at: 123,
    });
    store.saveManagedLlmCredential({
      provider: "deepseek",
      model: "deepseek-v4-flash",
      api_key: "old-managed-model-token",
      credential_revision: "a".repeat(64),
      fetched_at: 123,
      invalid_revision: "",
    });
    store.saveRuntimePreference("deepseek", "deepseek-v4-flash", "low", "cloud");

    expect(store.beginCloudEnrollmentSwitch()).toMatchObject({
      managed: true,
      switch_in_progress: true,
    });
    expect(store.environment()).toMatchObject({
      LXE_DATA_SERVER_ENABLED: "0",
      LXE_MANAGED_LLM_API_KEY: "",
    });
    expect(store.state()).toMatchObject({ complete: false, managed_model_configured: false });

    expect(store.abortCloudEnrollmentSwitch()).toMatchObject({
      managed: true,
      switch_in_progress: false,
    });
    expect(store.environment()).toMatchObject({
      LXE_DATA_SERVER_ENABLED: "1",
      LXE_MANAGED_LLM_API_KEY: "old-managed-model-token",
    });
    expect(store.cloudPermissionSnapshot()).toMatchObject({ permission_profile: "fba" });

    store.beginCloudEnrollmentSwitch();
    expect(store.saveCloudEnrollment({
      deviceId: "fedcba9876543210fedcba9876543210",
      deviceName: "New device",
      vpnIp: "10.88.0.9",
      dataServerUrl: "http://10.88.0.2:8000",
      tunnelName: "lxe-agent",
      apiKey: "new-data-token",
    })).toMatchObject({
      device_name: "New device",
      switch_in_progress: false,
    });
    expect(store.cloudPermissionSnapshot()).toBeNull();
    expect(store.managedLlmCredential()).toBeNull();
    expect(store.state()).toMatchObject({
      complete: false,
      provider: "deepseek",
      credential_source: "cloud",
    });
    let encryptedSecrets = readFileSync(join(root, "config", "secrets.bin"), "utf8");
    expect(encryptedSecrets).not.toContain("old-data-token");
    expect(encryptedSecrets).not.toContain("old-managed-model-token");

    store.saveCloudPermissionSnapshot({
      device_id: "fedcba9876543210fedcba9876543210",
      ...legacyPermission("replenishment", 2),
      verified_at: 456,
    });
    store.saveManagedLlmCredential({
      provider: "deepseek",
      model: "deepseek-v4-flash",
      api_key: "new-managed-model-token",
      credential_revision: "b".repeat(64),
      fetched_at: 456,
      invalid_revision: "",
    });
    store.saveRuntimePreference("deepseek", "deepseek-v4-flash", "low", "cloud");
    store.beginCloudEnrollmentSwitch();
    expect(store.clearCloudEnrollment()).toMatchObject({
      managed: false,
      device_id: "",
      switch_in_progress: false,
    });
    expect(store.cloudPermissionSnapshot()).toBeNull();
    expect(store.managedLlmCredential()).toBeNull();
    expect(store.state()).toMatchObject({
      complete: false,
      provider: "deepseek",
      credential_source: "cloud",
    });
    expect(store.environment()).toMatchObject({
      LXE_DATA_SERVER_ENABLED: "1",
      LXE_MANAGED_LLM_API_KEY: "",
    });
    encryptedSecrets = readFileSync(join(root, "config", "secrets.bin"), "utf8");
    expect(encryptedSecrets).not.toContain("new-data-token");
    expect(encryptedSecrets).not.toContain("new-managed-model-token");
  });

  test("uses an encrypted managed credential as a standalone cloud model configuration", () => {
    const root = createRoot();
    const opaqueStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (value: string) => Buffer.from(Buffer.from(value, "utf8").toString("base64"), "ascii"),
      decryptString: (value: Buffer) => Buffer.from(String(value), "base64").toString("utf8"),
    };
    const revision = "a".repeat(64);
    const store = new DesktopConfigStore(root, join(root, "workspace"), opaqueStorage);
    store.saveManagedLlmOwner({server_url: "http://company.test", kind: "managed_device", id: "fixture", display_name: "Fixture", wireguard_ip: "10.88.0.2"});
    store.saveManagedLlmCredential({
      provider: "deepseek",
      model: "deepseek-v4-flash",
      api_key: "managed-deepseek-secret",
      credential_revision: revision,
      fetched_at: 123,
      invalid_revision: "",
    });

    expect(store.state()).toMatchObject({
      complete: true,
      provider: "deepseek",
      credential_source: "cloud",
      managed_model_configured: true,
    });
    expect(store.environment()).toMatchObject({
      AGENT_LLM_PROVIDER: "deepseek",
      AGENT_LLM_CREDENTIAL_SOURCE: "cloud",
      LXE_MANAGED_LLM_MODEL: "deepseek-v4-flash",
      LXE_MANAGED_LLM_API_KEY: "managed-deepseek-secret",
      LXE_MANAGED_LLM_CREDENTIAL_REVISION: revision,
    });
    expect(readFileSync(join(root, "config", "settings.json"), "utf8"))
      .not.toContain("managed-deepseek-secret");
    expect(readFileSync(join(root, "config", "secrets.bin"), "utf8"))
      .not.toContain("managed-deepseek-secret");

    const restarted = new DesktopConfigStore(root, join(root, "workspace"), opaqueStorage);
    expect(restarted.state()).toMatchObject({ complete: true, credential_source: "cloud" });
    restarted.invalidateManagedLlmCredential(revision);
    expect(restarted.state()).toMatchObject({ complete: false, managed_model_configured: false });
  });

  test("OpenAI keys default to GPT-6.2 Sol and preserve a saved preference for an older model", () => {
    const root = createRoot();
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage);
    store.saveLocalModelCredential({ provider: "openai", api_key: "first-fixture" });
    expect(store.environment()).toMatchObject({
      AGENT_LLM_PROVIDER: "openai", AGENT_LLM_MODEL: "gpt-6.2-sol", AGENT_LLM_THINKING_EFFORT: "medium",
    });
    store.saveRuntimePreference("openai", "gpt-6.1-sol", "high");
    const reopened = new DesktopConfigStore(root, join(root, "workspace"), safeStorage);
    reopened.saveLocalModelCredential({ provider: "openai", api_key: "second-fixture" });
    expect(reopened.environment()).toMatchObject({ AGENT_LLM_MODEL: "gpt-6.1-sol", AGENT_LLM_THINKING_EFFORT: "high" });
  });

  test("Google keys initialize Hydrogen once and keep the selected model and effort when replaced", () => {
    const root = createRoot();
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage);
    const auth = () => JSON.parse(readFileSync(join(root, "config", "auth.json"), "utf8"));
    const saved = store.saveLocalModelCredential({ provider: "google", api_key: "first-fixture" });
    expect(saved).toMatchObject({ provider: "google", credential_source: "local", local_model_providers:
      expect.arrayContaining([expect.objectContaining({ provider: "google", label: "Google", configured: true })]) });
    expect(store.environment()).toMatchObject({ AGENT_LLM_PROVIDER: "google", AGENT_LLM_MODEL: "gemini-4-hydrogen" });
    expect(auth().google).toEqual({ type: "api_key", key: "first-fixture" });
    store.saveRuntimePreference("google", "gemini-4-argon", "low");
    store.saveLocalModelCredential({ provider: "google", api_key: "second-fixture" });
    const reopened = new DesktopConfigStore(root, join(root, "workspace"), safeStorage);
    expect(reopened.environment()).toMatchObject({ AGENT_LLM_MODEL: "gemini-4-argon", AGENT_LLM_THINKING_EFFORT: "low" });
    expect(auth().google.key).toBe("second-fixture");
    expect(reopened.deleteLocalModelCredential("google")).toMatchObject({ local_model_providers:
      expect.arrayContaining([expect.objectContaining({ provider: "google", configured: false })]) });
    expect(auth().google).toBeUndefined();
  });

  test("the desktop advertises chat and generation separately without duplicating OpenAI", () => {
    const root = createRoot();
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage);
    const providers = store.state().local_model_providers;
    expect(providers.filter(item => item.provider === "openai").map(item => item.capabilities)).toEqual([["chat", "image"]]);
    expect(providers.filter(item => !item.capabilities.includes("chat")).map(item => item.provider))
      .toEqual(["volcengine", "bailian"]);
  });

  test("Bailian saves a Beijing workspace and key together, without changing chat credentials", () => {
    const root = createRoot();
    const open = () => new DesktopConfigStore(root, join(root, "workspace"), safeStorage);
    const store = open();
    const before = store.state();
    const input = { provider: "bailian", api_key: "test-bailian", workspace_id: "ws-one" };
    const state = store.saveLocalModelCredential(input);
    expect(state.provider).toBe(before.provider);
    expect(JSON.stringify(state)).not.toContain(input.api_key);
    expect(JSON.stringify(store.environment())).not.toContain(input.api_key);
    expect(state.local_model_providers).toContainEqual({ provider: "bailian", capabilities: ["video"], label: "阿里云百炼", configured: true, workspace_id: "ws-one" });
    store.saveLocalModelCredential({ provider: "volcengine", api_key: "test-ark" });
    expect(open().bailianCredentials()).toEqual({ workspaceId: "ws-one", apiKey: "test-bailian" });
    expect(() => store.saveLocalModelCredential({ ...input, workspace_id: "invalid.host" })).toThrow();
    store.saveLocalModelCredential({ ...input, api_key: "new-bailian", workspace_id: "ws-two" });
    expect(open().bailianCredentials()).toEqual({ workspaceId: "ws-two", apiKey: "new-bailian" });
    store.deleteLocalModelCredential("bailian");
    expect(open().bailianCredentials()).toEqual({ workspaceId: "", apiKey: "" });
  });

  test("the Ark image key persists separately from the active chat provider", () => {
    const root = createRoot();
    const open = () => new DesktopConfigStore(root, join(root, "workspace"), safeStorage);
    const store = open();
    const chat = store.saveLocalModelCredential({ provider: "openai", api_key: "chat-key" });
    const image = store.saveLocalModelCredential({ provider: "volcengine", api_key: "image-key" });
    expect(image.provider).toBe(chat.provider);
    expect(image.local_provider).toBe(chat.local_provider);
    expect(open().state().local_model_providers).toContainEqual({ provider: "volcengine", capabilities: ["image"], label: "火山方舟", configured: true });
    const cleared = store.deleteLocalModelCredential("volcengine");
    expect(cleared.provider).toBe(chat.provider);
    expect(cleared.local_model_providers.find(item => item.provider === "volcengine")?.configured).toBe(false);
  });

  test("selects OpenRouter from the shipped catalog for local and managed credentials", () => {
    const localRoot = createRoot();
    const local = new DesktopConfigStore(localRoot, join(localRoot, "workspace"), safeStorage);
    const localState = local.saveLocalModelCredential({
      provider: "open-router",
      api_key: "openrouter-local-secret",
    });
    expect(localState).toMatchObject({
      complete: true,
      provider: "openrouter",
      local_provider: "openrouter",
      credential_source: "local",
      local_model_providers: expect.arrayContaining([
        expect.objectContaining({ provider: "openrouter", label: "OpenRouter", configured: true }),
      ]),
    });
    local.saveRuntimePreference("openrouter", "stealth/ox-alpha", "medium");
    expect(local.environment()).toMatchObject({
      AGENT_LLM_PROVIDER: "openrouter",
      AGENT_LLM_MODEL: "stealth/ox-alpha",
      AGENT_LLM_THINKING_EFFORT: "medium",
    });
    expect(() => local.saveLocalModelCredential({ provider: "unknown", api_key: "secret" }))
      .toThrow("unsupported LLM provider: unknown");

    const cloudRoot = createRoot();
    const cloud = new DesktopConfigStore(cloudRoot, join(cloudRoot, "workspace"), safeStorage);
    cloud.saveManagedLlmCredential({
      provider: "openrouter",
      model: "stealth/ox-alpha",
      api_key: "openrouter-managed-secret",
      credential_revision: "e".repeat(64),
      fetched_at: 123,
      invalid_revision: "",
    });
    expect(cloud.state()).toMatchObject({
      complete: true,
      provider: "openrouter",
      credential_source: "cloud",
      managed_model_configured: true,
    });
    expect(cloud.environment()).toMatchObject({
      LXE_MANAGED_LLM_PROVIDER: "openrouter",
      LXE_MANAGED_LLM_MODEL: "stealth/ox-alpha",
      LXE_MANAGED_LLM_API_KEY: "openrouter-managed-secret",
    });
  });

  test("keeps Zhipu metered and Coding Plan credentials and preferences independent", () => {
    const root = createRoot();
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage);

    store.saveLocalModelCredential({
      provider: "zhipuai-coding-plan",
      api_key: "coding-plan-secret",
    });
    store.saveRuntimePreference("zhipuai_coding_plan", "glm-5.3", "low");
    store.saveLocalModelCredential({ provider: "zhipuai", api_key: "metered-secret" });
    store.saveRuntimePreference("zhipuai", "glm-5.3-flash", "max");

    expect(store.state()).toMatchObject({
      provider: "zhipuai",
      local_provider: "zhipuai",
      credential_source: "local",
      local_model_providers: expect.arrayContaining([
        expect.objectContaining({
          provider: "zhipuai_coding_plan",
          label: "Zhipu AI Coding Plan",
          configured: true,
        }),
        expect.objectContaining({ provider: "zhipuai", label: "Zhipu AI", configured: true }),
      ]),
    });
    expect(store.environment()).toMatchObject({
      AGENT_LLM_PROVIDER: "zhipuai",
      AGENT_LLM_MODEL: "glm-5.3-flash",
      AGENT_LLM_THINKING_ENABLED: "1",
      AGENT_LLM_THINKING_EFFORT: "max",
      AGENT_LLM_MODEL_ZHIPUAI_CODING_PLAN: "glm-5.3",
      AGENT_LLM_THINKING_EFFORT_ZHIPUAI_CODING_PLAN: "low",
      AGENT_LLM_MODEL_ZHIPUAI: "glm-5.3-flash",
      AGENT_LLM_THINKING_EFFORT_ZHIPUAI: "max",
    });

    const cloudRoot = createRoot();
    const cloud = new DesktopConfigStore(cloudRoot, join(cloudRoot, "workspace"), safeStorage);
    cloud.saveManagedLlmCredential({
      provider: "zhipuai_coding_plan",
      model: "glm-5.3-flash",
      api_key: "managed-zhipu-secret",
      credential_revision: "9".repeat(64),
      fetched_at: 123,
      invalid_revision: "",
    });
    expect(cloud.state()).toMatchObject({
      complete: true,
      provider: "zhipuai_coding_plan",
      credential_source: "cloud",
      managed_model_configured: true,
    });
    expect(cloud.environment()).toMatchObject({
      LXE_MANAGED_LLM_PROVIDER: "zhipuai_coding_plan",
      LXE_MANAGED_LLM_MODEL: "glm-5.3-flash",
      LXE_MANAGED_LLM_API_KEY: "managed-zhipu-secret",
    });
  });

  test("keeps an existing local model selected when a managed credential arrives", () => {
    const root = createRoot();
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage, { platform: "darwin" });
    store.saveLocalModelCredential({ provider: "deepseek", api_key: "local-deepseek-secret" });
    store.saveManagedLlmCredential({
      provider: "kimi_coding",
      model: "kimi-for-coding",
      api_key: "managed-kimi-secret",
      credential_revision: "c".repeat(64),
      fetched_at: 123,
      invalid_revision: "",
    });

    expect(store.state()).toMatchObject({
      complete: true,
      provider: "deepseek",
      credential_source: "local",
      local_model_providers: expect.arrayContaining([
        expect.objectContaining({ provider: "deepseek", configured: true }),
      ]),
      managed_model_configured: true,
    });
    expect(store.deleteLocalModelCredential("deepseek")).toMatchObject({
      complete: false,
      provider: "deepseek",
      credential_source: "local",
      local_model_providers: expect.arrayContaining([
        expect.objectContaining({ provider: "deepseek", configured: false }),
      ]),
      managed_model_configured: true,
    });
  });

  test("keeps a deleted active model selected until the user explicitly changes it", () => {
    const root = createRoot();
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage);
    store.saveLocalModelCredential({ provider: "deepseek", api_key: "deepseek-secret" });
    store.saveLocalModelCredential({ provider: "kimi_coding", api_key: "kimi-secret" });

    expect(store.deleteLocalModelCredential("kimi_coding")).toMatchObject({
      complete: false,
      provider: "kimi_coding",
      credential_source: "local",
      local_model_providers: expect.arrayContaining([
        expect.objectContaining({ provider: "kimi_coding", configured: false }),
        expect.objectContaining({ provider: "deepseek", configured: true }),
      ]),
    });

    expect(store.deleteLocalModelCredential("deepseek")).toMatchObject({
      complete: false,
      credential_source: "local",
      local_model_providers: expect.arrayContaining([
        expect.objectContaining({ provider: "kimi_coding", configured: false }),
        expect.objectContaining({ provider: "deepseek", configured: false }),
      ]),
    });
  });

  test("keeps cloud selected and pending when the server revokes the company credential", () => {
    const root = createRoot();
    const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage);
    store.saveManagedLlmCredential({
      provider: "deepseek",
      model: "deepseek-v4-flash",
      api_key: "managed-secret",
      credential_revision: "d".repeat(64),
      fetched_at: 123,
      invalid_revision: "",
    });
    store.saveLocalModelCredential({ provider: "kimi_coding", api_key: "kimi-secret" });
    expect(store.state()).toMatchObject({ credential_source: "cloud", provider: "deepseek" });

    store.clearManagedLlmCredential();

    expect(store.state()).toMatchObject({
      complete: false,
      provider: "deepseek",
      credential_source: "cloud",
      managed_model_configured: false,
      local_model_providers: expect.arrayContaining([
        expect.objectContaining({ provider: "kimi_coding", configured: true }),
      ]),
    });
  });
});

test("Shangman saves encrypted credentials, preserves revisions and invalidates changed configuration", () => {
  const root = createRoot();
  const workspace = join(root, "workspace");
  const store = new DesktopConfigStore(root, workspace, safeStorage);
  const input = { workspace_root: workspace, shangman: { action: "save" as const, tenant_id: "tenant", username: "user", password: "shangman-password" } };
  const state = store.save(input);
  expect(state.shangman).toMatchObject({ configured: true, password_configured: true });
  expect(JSON.stringify(state)).not.toContain(input.shangman.password);
  const settings = readFileSync(join(root, "config", "settings.json"), "utf8");
  expect(settings).not.toContain(input.shangman.password);
  const env = store.environment();
  expect(env.LXE_SHANGMAN_PROCESSED_PASSWORD).toBe("shangman-password");
  expect(env).not.toHaveProperty("LXE_SHANGMAN_BASIC_AUTH");
  const revision = env.LXE_SHANGMAN_CONFIG_REVISION;
  expect(revision).toBeTruthy();
  store.save({ ...input, shangman: { ...input.shangman, password: "" } });
  expect(store.environment().LXE_SHANGMAN_CONFIG_REVISION).toBe(revision);
  const restarted = new DesktopConfigStore(root, workspace, safeStorage);
  expect(restarted.environment().LXE_SHANGMAN_CONFIG_REVISION).toBe(revision);
  expect(restarted.environment().LXE_SHANGMAN_PROCESSED_PASSWORD).toBe("shangman-password");
  restarted.save({ ...input, shangman: { ...input.shangman, password: "new-password" } });
  expect(restarted.environment().LXE_SHANGMAN_CONFIG_REVISION).not.toBe(revision);
  expect(() => restarted.save({ ...input, shangman: { ...input.shangman, username: "other", password: "" } })).toThrow("更换账号");
  const changedRevision = restarted.environment().LXE_SHANGMAN_CONFIG_REVISION;
  restarted.save({ workspace_root: workspace, shangman: { action: "clear" } });
  expect(restarted.environment().LXE_SHANGMAN_PROCESSED_PASSWORD).toBe("");
  expect(restarted.environment().LXE_SHANGMAN_CONFIG_REVISION).not.toBe(changedRevision);
  expect(restarted.state().shangman.password_configured).toBe(false);
});

test("schema 8 migration retains dynamic model profiles and leaves Shangman unconfigured", () => {
  const root = createRoot();
  const old = JSON.parse(JSON.stringify(cloneConfig()));
  old.schema_version = 8;
  old.llm.profiles.openrouter = { model: "openai/gpt-5", thinking_level: "high" };
  delete old.integrations.shangman;
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(join(root, "config", "settings.json"), JSON.stringify(old));
  const store = new DesktopConfigStore(root, join(root, "workspace"), safeStorage);
  expect(store.state().shangman).toMatchObject({ managed: false, configured: false });
  const migrated = JSON.parse(readFileSync(join(root, "config", "settings.json"), "utf8"));
  expect(migrated.schema_version).toBe(12);
  expect(migrated.llm.profiles.openrouter).toEqual(old.llm.profiles.openrouter);
});

test("legacy Shangman switch is ignored and removed when settings are saved", () => {
  const root = createRoot();
  const workspace = join(root, "workspace");
  const store = new DesktopConfigStore(root, workspace, safeStorage);
  store.save({ workspace_root: workspace, shangman: { action: "save", tenant_id: "tenant", username: "user", password: "password" } });
  const settingsPath = join(root, "config", "settings.json");
  const legacy = JSON.parse(readFileSync(settingsPath, "utf8"));
  legacy.integrations.shangman.production_enabled = false;
  writeFileSync(settingsPath, JSON.stringify(legacy));
  const restarted = new DesktopConfigStore(root, workspace, safeStorage);
  expect(restarted.state().shangman.configured).toBe(true);
  expect(restarted.state().shangman).not.toHaveProperty("production_enabled");
  expect(restarted.environment().LXE_SHANGMAN_PROCESSED_PASSWORD).toBe("password");
  restarted.save({ workspace_root: workspace });
  const saved = JSON.parse(readFileSync(settingsPath, "utf8"));
  expect(saved.integrations.shangman).not.toHaveProperty("production_enabled");
  expect(saved.integrations.shangman.revision).toBe(legacy.integrations.shangman.revision);
});


test("retired Shangman Basic credential is dropped without losing the account password", () => {
  const root = createRoot();
  const workspace = join(root, "workspace");
  const store = new DesktopConfigStore(root, workspace, safeStorage);
  store.save({ workspace_root: workspace, shangman: { action: "save", tenant_id: "tenant", username: "user", password: "kept-password" } });
  const secretsPath = join(root, "config", "secrets.bin");
  const legacy = JSON.parse(safeStorage.decryptString(readFileSync(secretsPath)));
  legacy.shangman_basic_auth = "Basic obsolete-client";
  writeFileSync(secretsPath, safeStorage.encryptString(JSON.stringify(legacy)));
  const restarted = new DesktopConfigStore(root, workspace, safeStorage);
  expect(restarted.state().shangman.configured).toBe(true);
  expect(restarted.state().shangman).not.toHaveProperty("basic_auth_configured");
  restarted.save({ workspace_root: workspace });
  const saved = JSON.parse(safeStorage.decryptString(readFileSync(secretsPath)));
  expect(saved).not.toHaveProperty("shangman_basic_auth");
  expect(saved.shangman_processed_password).toBe("kept-password");
  expect(restarted.environment()).not.toHaveProperty("LXE_SHANGMAN_BASIC_AUTH");
});

test("Yacang migrates v9 and encrypts credentials without a production switch", () => {
  const root = createRoot();
  const workspace = join(root, "workspace");
  const old = JSON.parse(JSON.stringify(cloneConfig()));
  old.schema_version = 9;
  delete old.integrations.yacang;
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(join(root, "config", "settings.json"), JSON.stringify(old));
  const store = new DesktopConfigStore(root, workspace, safeStorage);
  expect(store.state().yacang).toMatchObject({ managed: false, configured: false });
  const input = { workspace_root: workspace, yacang: { action: "save" as const, mobile: "phone", password: "yacang-secret" } };
  const state = store.save(input);
  expect(state.yacang).toMatchObject({ configured: true, password_configured: true });
  expect(JSON.stringify(state)).not.toContain("yacang-secret");
  expect(readFileSync(join(root, "config", "settings.json"), "utf8")).not.toContain("yacang-secret");
  expect(store.environment().LXE_YACANG_PASSWORD).toBe("yacang-secret");
  expect(store.environment()).not.toHaveProperty("LXE_YACANG_PROD_ENABLED");
  store.save({ ...input, yacang: { ...input.yacang, password: "" } });
  const restarted = new DesktopConfigStore(root, workspace, safeStorage);
  expect(restarted.environment().LXE_YACANG_PASSWORD).toBe("yacang-secret");
  expect(() => restarted.save({ ...input, yacang: { ...input.yacang, mobile: "other", password: "" } })).toThrow("更换手机号");
  restarted.save({ workspace_root: workspace, yacang: { action: "clear" } });
  expect(restarted.environment().LXE_YACANG_PASSWORD).toBe("");
  expect(restarted.state().yacang.password_configured).toBe(false);
});

test("Yacang supports development secrets while saved passwords win and clear stays cleared", () => {
  const root = createRoot();
  const workspace = join(root, "workspace");
  const settings = cloneConfig();
  settings.integrations.yacang = { managed: true, mobile: "dev-phone" };
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(join(root, "config", "settings.json"), JSON.stringify(settings));
  const store = new DesktopConfigStore(root, workspace, safeStorage, { secretEnvironment: { LXE_YACANG_PASSWORD: "env-secret" } });
  expect(store.environment()).toMatchObject({ LXE_YACANG_MOBILE: "dev-phone", LXE_YACANG_PASSWORD: "env-secret" });
  store.save({ workspace_root: workspace, yacang: { action: "save", mobile: "dev-phone", password: " saved secret " } });
  expect(store.environment().LXE_YACANG_PASSWORD).toBe(" saved secret ");
  const restarted = new DesktopConfigStore(root, workspace, safeStorage, { secretEnvironment: { LXE_YACANG_PASSWORD: "env-secret" } });
  expect(restarted.environment().LXE_YACANG_PASSWORD).toBe(" saved secret ");
  restarted.save({ workspace_root: workspace, yacang: { action: "clear" } });
  expect(restarted.state().yacang.password_configured).toBe(false);
  expect(restarted.environment()).toMatchObject({ LXE_YACANG_MOBILE: "", LXE_YACANG_PASSWORD: "" });
});

test("MabangTms migrates v10 and encrypts credentials without a production switch", () => {
  const root = createRoot();
  const workspace = join(root, "workspace");
  const old = JSON.parse(JSON.stringify(cloneConfig()));
  old.schema_version = 10;
  delete old.integrations.mabangTms;
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(join(root, "config", "settings.json"), JSON.stringify(old));
  const store = new DesktopConfigStore(root, workspace, safeStorage);
  expect(store.state().mabangTms).toMatchObject({ managed: false, configured: false });
  const input = { workspace_root: workspace, mabangTms: { action: "save" as const, account: "phone", password: "mabangTms-secret" } };
  const state = store.save(input);
  expect(state.mabangTms).toMatchObject({ configured: true, password_configured: true });
  expect(JSON.stringify(state)).not.toContain("mabangTms-secret");
  expect(readFileSync(join(root, "config", "settings.json"), "utf8")).not.toContain("mabangTms-secret");
  expect(store.environment().LXE_MABANG_TMS_PASSWORD).toBe("mabangTms-secret");
  expect(store.environment()).not.toHaveProperty("LXE_MABANG_TMS_PROD_ENABLED");
  store.save({ ...input, mabangTms: { ...input.mabangTms, password: "" } });
  const restarted = new DesktopConfigStore(root, workspace, safeStorage);
  expect(restarted.environment().LXE_MABANG_TMS_PASSWORD).toBe("mabangTms-secret");
  expect(() => restarted.save({ ...input, mabangTms: { ...input.mabangTms, account: "other", password: "" } })).toThrow("更换账号");
  restarted.save({ workspace_root: workspace, mabangTms: { action: "clear" } });
  expect(restarted.environment().LXE_MABANG_TMS_PASSWORD).toBe("");
  expect(restarted.state().mabangTms.password_configured).toBe(false);
});

test("MabangTms supports development secrets while saved passwords win and clear stays cleared", () => {
  const root = createRoot();
  const workspace = join(root, "workspace");
  const settings = cloneConfig();
  settings.integrations.mabangTms = { managed: true, account: "dev-phone" };
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(join(root, "config", "settings.json"), JSON.stringify(settings));
  const store = new DesktopConfigStore(root, workspace, safeStorage, { secretEnvironment: { LXE_MABANG_TMS_PASSWORD: "env-secret" } });
  expect(store.environment()).toMatchObject({ LXE_MABANG_TMS_ACCOUNT: "dev-phone", LXE_MABANG_TMS_PASSWORD: "env-secret" });
  store.save({ workspace_root: workspace, mabangTms: { action: "save", account: "dev-phone", password: " saved secret " } });
  expect(store.environment().LXE_MABANG_TMS_PASSWORD).toBe(" saved secret ");
  const restarted = new DesktopConfigStore(root, workspace, safeStorage, { secretEnvironment: { LXE_MABANG_TMS_PASSWORD: "env-secret" } });
  expect(restarted.environment().LXE_MABANG_TMS_PASSWORD).toBe(" saved secret ");
  restarted.save({ workspace_root: workspace, mabangTms: { action: "clear" } });
  expect(restarted.state().mabangTms.password_configured).toBe(false);
  expect(restarted.environment()).toMatchObject({ LXE_MABANG_TMS_ACCOUNT: "", LXE_MABANG_TMS_PASSWORD: "" });
});

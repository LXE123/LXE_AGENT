import { DesktopLogisticsSettingsService } from "./main/logistics-settings";
import { logisticsSites, publicLogisticsOrigins } from "./main/logistics-browser";
import { DesktopAmazonV2SettingsService } from "./main/lxeskill/amazon-v2-settings";
import { sendEditingShortcut, titlebarMenuTemplate } from "./main/app-shell/titlebar-menu";
import { conversationLinkMenuTemplate, type ConversationMenuCommand } from "./main/conversations/conversation-link-menu";
import { WINDOWS_TITLEBAR_COLOURS } from "./main/app-shell/window-options";
import type { DesktopTitlebarAction } from "@lxe/desktop-protocol";
import { registerTeamSkillsGuest } from "./main/app-shell/team-skills-view";
import { trackDashboardRendererRecovery } from "./main/app-shell/dashboard-renderer-recovery";
import { ManualToolsService } from "./main/manual-tools/service";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DeepSeekBalanceService } from "./main/deepseek-balance";
import { UpdateJournal } from "./main/updates/update-journal";
import { existsSync, readFileSync } from "node:fs";
import { prepareUpdate } from "./main/updates/update-preparation";
import { DesktopUpdateService, updateDiagnostic } from "./main/updates/update-service";
import { DESKTOP_APP_ID, installerMutexName, installerRunning, UPDATE_INSTALL_PROBE_MS } from "./main/updates/update-in-progress";
import { ElectronUpdateInstaller } from "./main/updates/update-electron";
import { cleanUpdateCache } from "./main/updates/update-cache";
import { getAppCacheDir } from "electron-updater/out/AppAdapter";
import { DesktopUpdateApi, UpdateConnectionMonitor, updateConnectionReady } from "./main/updates/update-api";
import { join } from "node:path";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  nativeTheme,
  powerMonitor,
  protocol,
  safeStorage,
  session,
  shell,
  Tray,
  type MenuItemConstructorOptions,
} from "electron";
import { createLogger } from "@lxe/core";
import type {
  DashboardRpcCall,
  DashboardRpcOperation,
  DashboardRpcResult,
  DesktopCloudActivationInput,
  DesktopCloudDestination,
  DesktopCloudState,
  DesktopConversationActivityPayload,
  DesktopConversationEvent,
  DesktopConversationStreamBatch,
  DesktopConversationStreamEvent,
  DesktopDashboardInvalidation,
  DesktopHealth,
  DesktopLocalModelCredentialInput,
  DesktopModelProvider,
  DesktopSetupInput,
  DesktopSetupState,
  DesktopSyntheticPerformerTask,
} from "@lxe/desktop-protocol";
import {
  developmentSecretEnvironment,
  loadEnvironmentFiles,
} from "@lxe/gateway/desktop";
import { IPC_CHANNELS } from "./ipc-channels";
import { registerDashboardProtocol } from "./main/app-shell/app-protocol";
import { DASHBOARD_CSP, HTML_PREVIEW_SCHEME, registerHtmlPreviewProtocol } from "./main/file-preview/html-protocol";
import { trackFilePreviewLifecycle } from "./main/file-preview/lifecycle";
import { createTrayIcon } from "./main/app-shell/brand";
import { resolveDesktopBrandAssets } from "./main/app-shell/brand-assets";
import { DesktopConversationAttachmentService } from "./main/conversations/conversation-attachments";
import { prepareClipboardScreenshot } from "./main/conversations/inbound-image";
import { DesktopCloudEnrollmentManager } from "./main/cloud/rules/cloud-enrollment";
import { DesktopConfigStore, readDesktopLoggingEnvironment } from "./main/config-store";
import { ensureStartupSecretsReady } from "./main/config-store/secrets-recovery";
import { attachmentThumbnail } from "./main/conversations/attachment-thumbnail";
import { DesktopCloudContextClient } from "./main/cloud/cloud-context";
import { DesktopCloudProxy } from "./main/cloud/cloud-proxy";
import { DesktopCloudService } from "./main/cloud/desktop-cloud";
import {
  ALL_DASHBOARD_DATA_DOMAINS,
  DashboardInvalidationBatcher,
  dashboardDomainsForMutation,
} from "./main/gateway/dashboard-invalidation";
import { DesktopGateway } from "./main/gateway/desktop-gateway";
import { AuthBrowserHost } from "./main/auth-browser/auth-browser-host";
import { ElectronAuthBrowserSession } from "./main/auth-browser/auth-browser-session";
import { BrowserSessionHost } from "./main/browser-session-host";
import { ElectronPageBrowserSession } from "./main/page-browser-session";
import { editContextMenuTemplate } from "./main/app-shell/edit-context-menu";
import { DesktopLoggingManager } from "./main/logging";
import { MacOSWireGuardProvisioner } from "./main/cloud/macos-wireguard-provisioner";
import { AccountCredential, FeishuAccount } from "./main/feishu-account";
import { createNodeCloudFetch } from "./main/cloud/node-cloud-fetch";
import { registerDesktopIpc, type DesktopIpcApplication } from "./main/ipc";
import {
  isAllowedDesktopNavigation,
  isExternallyOpenableUrl,
  resolveDesktopLaunchMode,
  usesPackagedRuntime,
  usesProductionRenderer,
} from "./main/app-shell/launch-mode";
import { migrateLegacyArtifacts } from "./main/data/migration";
import { resolveDesktopPaths } from "./main/paths";
import { configureElectronRuntimeState, prepareDesktopRuntimeState } from "./main/data/runtime-state";
import { reportDesktopStartupFailure } from "./main/app-shell/startup-failure";
import { DesktopInputAssetsService } from "./main/lxeskill/input-assets";
import { DesktopSyntheticPerformerService } from "./main/lxeskill/synthetic-performer";
import { desktopLxeSkillClient } from "./main/lxeskill/lxeskill-client";
import {
  DESKTOP_TITLEBAR_COLOURS,
  DESKTOP_TITLEBAR_HEIGHT,
  desktopWindowAppearance,
} from "./main/app-shell/window-options";
import { WindowsWireGuardProvisioner } from "./main/cloud/wireguard-provisioner";
import { acquireDataRootLock, dataRootInitialized } from "./main/data/data-migration";
import { bootstrapUserData } from "./main/data/data-bootstrap";
import { normalizeDesktopPlatform } from "./platform";
import { MIGRATION_CREDENTIAL_ARGUMENT, runMigrationCredentialProbe, validateCredentialCopy } from "./main/data/data-credentials";

const credentialProbe = process.argv.find(value => value.startsWith(MIGRATION_CREDENTIAL_ARGUMENT));
if (credentialProbe !== undefined) {
  void runMigrationCredentialProbe(credentialProbe.slice(MIGRATION_CREDENTIAL_ARGUMENT.length), app, safeStorage)
    .then(() => app.exit(0)).catch(error => {
      process.stderr.write(`${error instanceof Error ? error.stack : error}\n`);
      app.exit(1);
    });
} else startDesktop();

function startDesktop(): void {

const logger = createLogger("desktop.main");

protocol.registerSchemesAsPrivileged([{
  scheme: "app",
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: false,
  },
}, HTML_PREVIEW_SCHEME]);

const launchMode = resolveDesktopLaunchMode({
  packaged: app.isPackaged,
  previewFlag: process.env.LXE_DESKTOP_PREVIEW,
});
const productionRenderer = usesProductionRenderer(launchMode);
const packagedRuntime = usesPackagedRuntime(launchMode);
const dataIdentity = packagedRuntime && process.platform === "win32"
  ? JSON.parse(readFileSync(join(app.getAppPath(), "package.json"), "utf8")) : {};
const desktopPaths = (() => { try { return resolveDesktopPaths({
  packaged: packagedRuntime,
  appPath: app.getAppPath(),
  executablePath: process.execPath,
  resourcesPath: process.resourcesPath,
  environment: process.env,
  dataDirectoryName: dataIdentity.lxeDataDirectoryName ?? "LXE Agent",
}); } catch (error) {
  reportDesktopStartupFailure(error, {writeStderr: message => process.stderr.write(message), showError: (title, detail) => dialog.showErrorBox(title, detail)});
  app.exit(1);
  throw error;
} })();
const installingUpdate = packagedRuntime && process.platform === "win32" ? (() => {
  try {
    const target = new UpdateJournal(join(desktopPaths.dataRoot, "updates", "last-attempt.json"))
      .pending(app.getVersion(), dataIdentity.lxeBuildId, UPDATE_INSTALL_PROBE_MS);
    return target && installerRunning(installerMutexName(dataIdentity.lxeDataAppId ?? DESKTOP_APP_ID)) ? target : undefined;
  } catch (error) {
    // Never block startup on the probe; the update panel still reports the attempt.
    process.stderr.write(`desktop_update_install_probe_failed: ${updateDiagnostic(error)}\n`);
    return undefined;
  }
})() : undefined;
if (installingUpdate) {
  // This is the old program. Starting it would hold files the installer must replace.
  // The installer stops it before replacing files if the notice is still open.
  void app.whenReady().then(() => dialog.showMessageBox({
    type: "info", title: "LXE Agent 正在更新", buttons: ["知道了"],
    message: `正在安装 ${installingUpdate}，完成后会自动打开新版本。`,
    detail: "请等待安装窗口完成，无需重新打开应用。",
  })).finally(() => app.exit(0));
  return;
}
let runtimeStateReady = false;
let needsDataBootstrap = false;
let releaseDataLock: (() => void) | undefined;
app.once("quit", () => releaseDataLock?.());
try {
  needsDataBootstrap = packagedRuntime && process.platform === "win32" && !process.env.LXE_DATA_ROOT?.trim()
    && !dataRootInitialized(desktopPaths.dataRoot);
  const runtimeState = prepareDesktopRuntimeState(needsDataBootstrap ? `${desktopPaths.dataRoot}.bootstrap` : desktopPaths.dataRoot);
  configureElectronRuntimeState(app, runtimeState, needsDataBootstrap ? {} : process.env);
  runtimeStateReady = true;
  if (launchMode === "preview") {
    process.stderr.write(
      `LXE Agent production preview: app://lxe/ with source runtime\nPreview data: ${desktopPaths.dataRoot}\n`,
    );
  }
} catch (error) {
  reportDesktopStartupFailure(error, {
    writeStderr: (message) => process.stderr.write(message),
    showError: (title, detail) => dialog.showErrorBox(title, detail),
  });
  app.exit(1);
}

let hasSingleInstanceLock = runtimeStateReady && app.requestSingleInstanceLock();
if (runtimeStateReady && !hasSingleInstanceLock) app.quit();
if (hasSingleInstanceLock && needsDataBootstrap) {
  try { releaseDataLock = acquireDataRootLock(desktopPaths.dataRoot); }
  catch (error) {
    hasSingleInstanceLock = false;
    reportDesktopStartupFailure(error, {writeStderr: message => process.stderr.write(message), showError: (title, detail) => dialog.showErrorBox(title, detail)});
    app.exit(1);
  }
}
const desktopPlatform = normalizeDesktopPlatform(process.platform);

let window: BrowserWindow | undefined;
let tray: Tray | undefined;
let quitting = false;
let shutdownComplete = false;
let shutdownPromise: Promise<void> | undefined;
let removeIpcHandlers: (() => void) | undefined;
let activeGateway: DesktopGateway | undefined;
let manualTools: ManualToolsService | undefined;
let activeCloudProxy: DesktopCloudProxy | undefined;
let activeAuthBrowserHost: AuthBrowserHost | undefined;
let activePageBrowserHost: BrowserSessionHost | undefined;
const applicationWindows = (): BrowserWindow[] => window && !window.isDestroyed() ? [window] : [];
let activeCloud: DesktopCloudService | undefined;
let activeInvalidationBatcher: DashboardInvalidationBatcher | undefined;
let activeLogging: DesktopLoggingManager | undefined;
let activeSyntheticPerformer: DesktopSyntheticPerformerService | undefined;
let activeConversationAttachments: DesktopConversationAttachmentService | undefined;
let removeCloudResumeListener: (() => void) | undefined;

let activeUpdates: DesktopUpdateService | undefined;
let updateShutdown = false;

const shutdownApplication = (exitCode = 0): Promise<void> => {
  activeUpdates?.stop();
  if (shutdownPromise) return shutdownPromise;
  quitting = true;
  shutdownPromise = (async () => {
    removeCloudResumeListener?.();
    removeCloudResumeListener = undefined;
    try {
      await activeCloud?.stop();
    } catch (error) {
      logger.error("desktop_cloud_stop_failed", { error });
    }
    activeCloud = undefined;
    try {
      await activeSyntheticPerformer?.stop();
    } catch (error) {
      logger.error("desktop_synthetic_performer_stop_failed", { error });
    }
    activeSyntheticPerformer = undefined;
    activeConversationAttachments?.clear();
    activeConversationAttachments = undefined;
    try {
      await activeGateway?.stop();
    } catch (error) {
      logger.error("desktop_gateway_stop_failed", { error });
    }
    try { await manualTools?.stop(); } catch (error) { logger.error("manual_tools_stop_failed", { error }); }
    await activeCloudProxy?.stop();
    activeCloudProxy = undefined;
    await activeAuthBrowserHost?.stop();
    activeAuthBrowserHost = undefined;
    await activePageBrowserHost?.stop();
    activePageBrowserHost = undefined;
    removeIpcHandlers?.();
    removeIpcHandlers = undefined;
    tray?.destroy();
    activeInvalidationBatcher?.dispose();
    activeInvalidationBatcher = undefined;
    tray = undefined;
    logger.info("desktop_stopped", { exit_code: exitCode });
    const logging = activeLogging;
    activeLogging = undefined;
    await logging?.close();
    shutdownComplete = true;
    if (exitCode === 0) app.quit();
    else app.exit(exitCode);
  })();
  return shutdownPromise;
};

async function bootstrap(): Promise<void> {
  const desktopEnvironment = process.env;
  const paths = desktopPaths;
  let activeConfig: DesktopConfigStore | undefined;
  let gateway: DesktopGateway | undefined;
  const logging = new DesktopLoggingManager({
    dataRoot: paths.dataRoot,
    environment: () => ({
      ...desktopEnvironment,
      ...(activeConfig ? activeConfig.loggingEnvironment() : readDesktopLoggingEnvironment(paths.dataRoot)),
    }),
    onStatusChange: () => {
      if (gateway) broadcastHealth(gateway.health());
    },
  });
  activeLogging = logging;
  logging.configure();
  const brandAssets = resolveDesktopBrandAssets({
    packaged: app.isPackaged,
    platform: desktopPlatform,
    resourcesPath: process.resourcesPath,
    sourceRoot: paths.sourceRoot,
  });
  await migrateLegacyArtifacts(paths.dataRoot);
  const recovery = await ensureStartupSecretsReady({
    dataRoot: paths.dataRoot, safeStorage, platform: desktopPlatform, packaged: app.isPackaged,
    appVersion: app.getVersion(), electronVersion: process.versions.electron, llmConfigRoot: paths.llmConfigRoot,
    showMessageBox: options => dialog.showMessageBox(options),
    openDiagnostic: async path => {
      if (existsSync(path)) shell.showItemInFolder(path);
      else {
        const error = await shell.openPath(join(paths.dataRoot, "logs"));
        if (error) throw new Error(error);
      }
    },
  });
  if (recovery.action === "exit") {
    void shutdownApplication(1);
    return;
  }
  const sourceEnvironment = packagedRuntime
    ? {}
    : loadEnvironmentFiles({ paths: [join(paths.sourceRoot, ".env")], initial: {} });
  const sourceSecretEnvironment = packagedRuntime
    ? {}
    : developmentSecretEnvironment({ ...sourceEnvironment, ...desktopEnvironment });
  const cloudFetch = createNodeCloudFetch({ resolveProxy: url => session.defaultSession.resolveProxy(url) });
  const account = new FeishuAccount(new AccountCredential(join(paths.dataRoot, "config", "account-session.bin"), safeStorage),
    url => shell.openExternal(url), cloudFetch,
    packagedRuntime ? undefined : process.env.LXE_ACCOUNT_ORIGIN);
  app.once("before-quit", () => account.cancel());
  const config = new DesktopConfigStore(
    paths.dataRoot,
    paths.defaultWorkspaceRoot,
    safeStorage,
    {
      platform: desktopPlatform,
      secretEnvironment: sourceSecretEnvironment,
      llmConfigRoot: paths.llmConfigRoot,
    },
  );
  activeConfig = config;
  const usageBalance = new DeepSeekBalanceService(() => config.deepSeekBalanceCredential());
  function broadcastHealth(health: DesktopHealth): void {
    for (const browserWindow of applicationWindows()) {
      if (!browserWindow.isDestroyed()) browserWindow.webContents.send(IPC_CHANNELS.statusChanged, health);
    }
  }
  const updateConnection = new UpdateConnectionMonitor();
  const broadcastCloudState = (state: DesktopCloudState): void => {
    if (updateConnection.restored(state)) activeUpdates?.wake();
    for (const browserWindow of applicationWindows()) {
      if (!browserWindow.isDestroyed()) browserWindow.webContents.send(IPC_CHANNELS.cloudStateChanged, state);
    }
  };
  const broadcastConversationActivity = (activity: DesktopConversationActivityPayload): void => {
    const event: DesktopConversationEvent = { activity };
    for (const browserWindow of applicationWindows()) {
      if (!browserWindow.isDestroyed()) browserWindow.webContents.send(IPC_CHANNELS.conversationEvent, event);
    }
  };
  const broadcastConversationStream = (batch: DesktopConversationStreamBatch): void => {
    const event: DesktopConversationStreamEvent = { batch };
    for (const browserWindow of applicationWindows()) {
      if (!browserWindow.isDestroyed()) {
        browserWindow.webContents.send(IPC_CHANNELS.conversationStreamEvent, event);
      }
    }
  };
  const broadcastSyntheticPerformerTask = (task: DesktopSyntheticPerformerTask): void => {
    for (const browserWindow of applicationWindows()) {
      if (!browserWindow.isDestroyed()) {
        browserWindow.webContents.send(IPC_CHANNELS.syntheticPerformerTaskChanged, task);
      }
    }
  };
  const broadcastInvalidation = (invalidation: DesktopDashboardInvalidation): void => {
    for (const browserWindow of applicationWindows()) {
      if (!browserWindow.isDestroyed()) {
        browserWindow.webContents.send(IPC_CHANNELS.dashboardInvalidated, invalidation);
      }
    }
  };
  const invalidations = new DashboardInvalidationBatcher(broadcastInvalidation);
  activeInvalidationBatcher = invalidations;
  const conversationAttachments = new DesktopConversationAttachmentService({
    directory: join(paths.dataRoot, "attachments", "screenshots"),
    prepare: prepareClipboardScreenshot,
  }, join(paths.dataRoot, "attachments", "pasted-text"));
  activeConversationAttachments = conversationAttachments;
  const cloudProxy = new DesktopCloudProxy(account, cloudFetch);
  await cloudProxy.start();
  activeCloudProxy = cloudProxy;
  const authBrowserHost = new AuthBrowserHost(async headless => new ElectronAuthBrowserSession(headless));
  await authBrowserHost.start();
  activeAuthBrowserHost = authBrowserHost;
  const lxeskill = desktopLxeSkillClient(paths);
  const pageBrowserHost: BrowserSessionHost = new BrowserSessionHost(async args => {
    if (typeof args.chat_session_id !== "string" || !args.chat_session_id) {
      throw new Error("Browser open requires chat_session_id");
    }
    const workspace = await gateway?.resolveWorkspaceDirectory(args.chat_session_id);
    if (!workspace) throw new Error(`Session workspace not found: ${args.chat_session_id}`);
    const script = args.script === true;
    if (!script && args.provider === undefined) return new ElectronPageBrowserSession(args.chat_session_id);
    if (!script || typeof args.provider !== "string") {
      throw new Error("Unsupported logistics browser provider");
    }
    if (Object.hasOwn(publicLogisticsOrigins, args.provider)) {
      if (args.profile_id !== undefined || args.expected_revision !== undefined) throw new Error("Public logistics tracking does not take a profile");
      return new ElectronPageBrowserSession(args.chat_session_id, true, {
        origins: publicLogisticsOrigins[args.provider as keyof typeof publicLogisticsOrigins],
      });
    }
    if (!Object.hasOwn(logisticsSites, args.provider)) throw new Error("Unsupported logistics browser provider");
    const site = logisticsSites[args.provider as keyof typeof logisticsSites];
    const profile = await logisticsSettings.browserProfile(args.provider, args.profile_id, args.expected_revision);
    return new ElectronPageBrowserSession(args.chat_session_id, true, { account: { site, ...profile } });
  }, {
    route: "/v1/browser",
    environmentPrefix: "LXE_BROWSER_HOST",
    idleMs: 30 * 60_000,
    disconnectPolicy: "keep_session",
    maxRequestBytes: 128 * 1024,
    ...(process.platform === "darwin" ? { ensureZiniaoAutomation: async () => {
      const environment = config.environment();
      await lxeskill.run(["browser", "automation", "ensure"], { timeoutMs: 600_000, environment: {
        ZINIAO_CLIENT_PATH: environment.ZINIAO_CLIENT_PATH ?? "",
        ZINIAO_BROWSER_VERSION: environment.ZINIAO_BROWSER_VERSION ?? "",
        ZINIAO_WEBDRIVER_PATH: environment.ZINIAO_WEBDRIVER_PATH ?? "",
      } });
    } } : {}),
  });
  await pageBrowserHost.start();
  activePageBrowserHost = pageBrowserHost;
  const logisticsSettings = new DesktopLogisticsSettingsService({
    lxeskill,
    dataRoot: paths.dataRoot,
    safeStorage,
    clearBrowserProfile: async partition => {
      await pageBrowserHost.closeProfile(partition);
      const profile = session.fromPartition(partition, { cache: false });
      await profile.closeAllConnections();
      await profile.clearStorageData();
      await profile.clearCache();
    },
  });
  const desktopGateway: DesktopGateway = new DesktopGateway({
    beforeDeleteSession: async sessionId => {
      await Promise.all([manualTools?.closeSession(sessionId), pageBrowserHost.closeOwner(sessionId)]);
    },
    paths,
    config,
    version: app.getVersion(),
    packaged: packagedRuntime,
    desktopLoggingStatus: () => logging.status(),
    attachments: conversationAttachments,
    authBrowserEnvironment: () => authBrowserHost.environment(),
    browserEnvironment: () => pageBrowserHost.environment(),
    cloudProxyEnvironment: () => cloudProxy.environment(account.sessionMode(), account.serverOrigin),
    mediaCredentials: (...args) => cloud.mediaCredentials(...args),
    usageOwner: () => cloud.usageOwner(),
    allowedSkillTypes: () => cloud.allowedSkillTypes(),
    knownSkillTypes: () => cloud.knownSkillTypes(),
    onHealthChanged: broadcastHealth,
    onDashboardInvalidated: (domains, sessionIds) => invalidations.push(domains, sessionIds),
    onConversationActivity: broadcastConversationActivity,
    onSessionStatus: snapshot => {
      for (const window of applicationWindows()) {
        if (!window.isDestroyed()) window.webContents.send(IPC_CHANNELS.sessionStatus,snapshot);
      }
    },
    onConversationStreamBatch: broadcastConversationStream,
    onExecUpdate: update => {
      for (const browserWindow of applicationWindows()) {
        if (!browserWindow.isDestroyed()) browserWindow.webContents.send(IPC_CHANNELS.execUpdate, update);
      }
    },
    onManagedLlmAuthenticationFailure: async (revision) => {
      config.invalidateManagedLlmCredential(revision);
      const credential = config.managedLlmCredential();
      // Startup may have awaited while the identity or cache changed. Read the current value.
      await desktopGateway.updateManagedLlmCredential(credential ? config.managedLlmCredential() : null);
      invalidations.push(["models"]);
      await cloud.check();
    },
  });
  gateway = desktopGateway;
  activeGateway = gateway;
  const cloudLogger = logger.child({ subsystem: "cloud_enrollment" });
  const cloudProvisioner = desktopPlatform === "darwin"
    ? new MacOSWireGuardProvisioner({
        platform: process.platform,
        arch: process.arch,
        packaged: packagedRuntime,
        dataRoot: paths.dataRoot,
        logger: cloudLogger,
      })
    : new WindowsWireGuardProvisioner({
        platform: process.platform,
        arch: process.arch,
        packaged: packagedRuntime,
        dataRoot: paths.dataRoot,
        resourcesPath: process.resourcesPath,
        logger: cloudLogger,
      });
  let gatewayStartup: Promise<void> | undefined;
  let gatewayRefresh = Promise.resolve();
  const cloud = new DesktopCloudService({
    account,
    accountFetch: cloudFetch,
    dataRoot: paths.dataRoot,
    llmConfigRoot: paths.llmConfigRoot,
    supported: cloudProvisioner.supported(),
    unsupportedMessage: "公司云端支持 Windows 10/11 x64 安装包和 Apple Silicon Mac 开发版",
    config,
    enrollments: new DesktopCloudEnrollmentManager(),
    logger: cloudLogger,
    provisioner: cloudProvisioner,
    contextClient: new DesktopCloudContextClient({ executablePath: paths.lxeskillExecutablePath, cwd: paths.dataRoot }),
    onChannelSwitching: async () => {
      cloudProxy.rotateToken();
      gateway.pauseForSwitch();
      if (gatewayStartup && !updateShutdown && !quitting) {
        gatewayRefresh = Promise.allSettled([gatewayStartup, gatewayRefresh]).then(() => gateway.stop());
        await gatewayRefresh;
      }
      broadcastHealth(gateway.health());
    },
    onConfigured: async () => {
      cloudProxy.rotateToken();
      if (gatewayStartup && !updateShutdown && !quitting) {
        gatewayRefresh = Promise.allSettled([gatewayStartup, gatewayRefresh]).then(() => gateway.restart());
        await gatewayRefresh;
      }
      invalidations.push(ALL_DASHBOARD_DATA_DOMAINS);
      broadcastHealth(gateway.health());
    },
    onPermissionChanged: (allowedSkillTypes, knownSkillTypes) =>
      gateway.updateSkillPermissions(allowedSkillTypes, knownSkillTypes),
    onManagedLlmCredentialChanged: async (credential) => {
      if (!gatewayStartup || updateShutdown || quitting) return;
      await Promise.allSettled([gatewayStartup, gatewayRefresh]);
      // Startup may have awaited while the identity or cache changed. Read the current value.
      await gateway.updateManagedLlmCredential(credential ? config.managedLlmCredential() : null);
      if (config.state().complete) await gateway.syncModelConfiguration();
      invalidations.push(["models"]);
      broadcastHealth(gateway.health());
    },
    onStateChanged: broadcastCloudState,
  });
  account.onDidChange(() => {
    if (account.sessionMode() === "account" && !account.isExpired()) cloudProxy.rotateToken();
    void cloud.handleAccountChanged().catch(error => cloudLogger.error("account_channel_refresh_failed", { error }));
  });
  account.onProfileDidChange(() => cloud.refreshAccountState());
  activeCloud = cloud;
  const syntheticPerformer = new DesktopSyntheticPerformerService({
    platform: process.platform,
    lxeskill,
    exifToolPath: paths.exifToolPath,
    onTaskChanged: broadcastSyntheticPerformerTask,
    onStderr: (line) => {
      if (line.trim()) process.stderr.write(`[lxeskill-media] ${line}\n`);
    },
  });
  activeSyntheticPerformer = syntheticPerformer;
  const inputAssets = new DesktopInputAssetsService(lxeskill);
  const amazonV2Settings = new DesktopAmazonV2SettingsService(lxeskill);
  const checkCloudAfterResume = (): void => { void cloud.check(); activeUpdates?.wake(); };
  powerMonitor.on("resume", checkCloudAfterResume);
  removeCloudResumeListener = () => powerMonitor.removeListener("resume", checkCloudAfterResume);
  const updateSupported = packagedRuntime && process.platform === "win32" && process.arch === "x64";
  const updateJournal = new UpdateJournal(join(paths.dataRoot, "updates", "last-attempt.json"));
  const installedBuild = updateSupported ? JSON.parse(readFileSync(join(app.getAppPath(), "package.json"), "utf8")).lxeBuildId as string | undefined : undefined;
  const lastAttempt = updateJournal.previous(app.getVersion(), installedBuild);
  const updateCacheCleanup = updateSupported ? cleanUpdateCache(getAppCacheDir(), app.getVersion()).then(({removed, failed}) => {
    if (removed.length) logger.info("desktop_update_cache_removed", {removed});
    if (failed.length) logger.error("desktop_update_cache_cleanup_failed", {failed});
  }) : Promise.resolve();
  let gatewayStopStarted = false;
  const updates = new DesktopUpdateService({
    ...(lastAttempt ? {lastAttempt} : {}),
    recordAttempt: release => updateJournal.start(release.version, release.build_id),
    recordError: error => updateJournal.error(error),
    supported: updateSupported,
    configured: () => updateConnectionReady(cloud.state()),
    api: new DesktopUpdateApi(() => cloud.state(), app.getVersion(), installedBuild,
      (url, init) => cloudFetch(url.href, init), { origin: account.serverOrigin, get mode() { return account.sessionMode(); },
        get token() { return account.activeToken(); }, onUnauthorized: token => account.markSessionExpired(token) }),
    installer: updateSupported ? new ElectronUpdateInstaller(error => activeUpdates?.recordFailure(error), message => logger.info("desktop_update_download", {message}), updateCacheCleanup) : {
      download: async () => { throw new Error("Updates unsupported"); },
      verify: async () => {}, install: () => {},
    },
    prepareInstall: () => prepareUpdate({
      snapshot: () => {
        const task = syntheticPerformer.current();
        return [...gateway.updateTasks(), ...(manualTools?.activity() ?? []),
          ...(task && ["running", "queued"].includes(task.state) ? ["Synthetic " + task.task_id] : [])];
      },
      confirm: async tasks => {
        const options = {type: "warning" as const, title: "重启并更新 LXE Agent",
          message: tasks.length ? `将停止 ${tasks.length} 项运行中或排队的任务，然后安装更新。` : "将关闭 LXE Agent 并安装已下载的更新。",
          detail: tasks.length ? "将清空等待执行的任务，并关闭应用内终端。已停止的任务不会自动重放。" : "应用将在安装完成后重新启动。",
          buttons: ["稍后", tasks.length ? "停止任务并更新" : "重启更新"], defaultId: 0, cancelId: 0};
        return (await (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options))).response === 1;
      },
      fence: () => {
        const releaseGateway = gateway.beginUpdate();
        const releaseTools = manualTools?.beginUpdate();
        updateShutdown = true;
        return () => { updateShutdown = false; releaseGateway(); releaseTools?.(); };
      },
      settle: async () => { await gateway.settleUpdateAdmissions(); await manualTools?.settleUpdateAdmissions(); },
    }),
    cleanup: async () => {
      gatewayStopStarted = false;
      await gateway.cancelUpdateTasks();
      await cloud.stop();
      await syntheticPerformer.stop();
      await manualTools?.closeSession();
      gatewayStopStarted = true;
      await gateway.stop(true);
      await cloudProxy.stop();
      await authBrowserHost.stop(true);
      await pageBrowserHost.stop(true);
    },
    recover: async () => {
      await cloudProxy.start();
      await authBrowserHost.start();
      await pageBrowserHost.start();
      if (gatewayStopStarted) await gateway.recoverAfterUpdate();
      gatewayStopStarted = false;
      cloud.start();
    },
  });
  activeUpdates = updates;
  updates.start();
  let captionMenuOpen = false;
  let linkMenuGeneration = 0;
  const ipcApplication: DesktopIpcApplication = {
    showConversationLinkMenu: async request => {
      const owner = window;
      if (!owner || owner.isDestroyed()) return null;
      const frame = owner.webContents.mainFrame;
      const generation = ++linkMenuGeneration;
      const current = () => generation === linkMenuGeneration && window === owner && !owner.isDestroyed() && owner.webContents.mainFrame === frame;
      // The first menu and any follow-up menu share one anchor and one generation.
      const popup = async (build: (select: (command: ConversationMenuCommand) => void) => MenuItemConstructorOptions[] | Promise<MenuItemConstructorOptions[]>) => {
        let choose: (command: ConversationMenuCommand | null) => void;
        const selection = new Promise<ConversationMenuCommand | null>(resolve => { choose = resolve; });
        const template = await build(command => choose(command));
        if (!current()) return null;
        const menu = Menu.buildFromTemplate(template);
        const zoom = owner.webContents.getZoomFactor();
        const cancel = () => choose(null);
        owner.once("closed", cancel);
        try {
          menu.popup({ window: owner, x: Math.round(request.x * zoom), y: Math.round(request.y * zoom),
            callback: () => setImmediate(cancel) });
          const command = await selection;
          return command && current() ? await command() : null;
        } finally { owner.removeListener("closed", cancel); }
      };
      return popup(select => conversationLinkMenuTemplate(request, gateway, {
        copy: text => clipboard.writeText(text), openUrl: url => shell.openExternal(url), platform: process.platform, popup,
      }, select));
    },
    showTitlebarMenu: async request => {
      const owner = window;
      if (desktopPlatform !== "win32" || !owner || owner.isDestroyed()) throw new Error("Windows titlebar menus are unavailable");
      if (captionMenuOpen) return null;
      const zoom = owner.webContents.getZoomFactor();
      const [width = 0, height = 0] = owner.getContentSize();
      const x = Math.round(request.x * zoom), y = Math.round(request.y * zoom);
      if (x > width || y > height) throw new Error("Titlebar menu anchor is outside the window");
      captionMenuOpen = true;
      try {
        return await new Promise<DesktopTitlebarAction>(resolve => {
          let selected: DesktopTitlebarAction = null;
          const finish = () => { owner.removeListener("closed", finish); resolve(selected); };
          owner.once("closed", finish);
          Menu.buildFromTemplate(titlebarMenuTemplate(request, {
            select: action => { selected = action; },
            canCheckUpdates: !["unsupported", "checking", "downloading", "verifying", "installing"].includes(updates.state().phase),
            edit: key => {
              if (owner.isDestroyed()) return;
              owner.webContents.focus();
              sendEditingShortcut(event => owner.webContents.sendInputEvent(event), key);
            },
            quit: () => { void shutdownApplication(); },
          })).popup({ window: owner, x, y, callback: finish });
        });
      } finally { captionMenuOpen = false; }
    },
    getUpdateState: () => updates.state(),
    checkForUpdate: () => updates.check(),
    downloadUpdate: target => updates.download(target),
    installUpdate: target => updates.install(target),
    // Native chrome and webContents (including team skills) share this preference.
    // Keep "system" intact so later OS changes still reach media-query listeners.
    applyAppearance: (appearance) => {
      nativeTheme.themeSource = appearance;
      const resolved = nativeTheme.shouldUseDarkColors ? "dark" : "light";
      const palette = DESKTOP_TITLEBAR_COLOURS[resolved];
      if (!window || window.isDestroyed()) return;
      window.setBackgroundColor(palette.color);
      if (desktopPlatform === "darwin") return;
      window.setTitleBarOverlay({ ...(desktopPlatform === "win32" ? WINDOWS_TITLEBAR_COLOURS[resolved] : palette), height: DESKTOP_TITLEBAR_HEIGHT });
    },
    dashboardCall: async <O extends DashboardRpcOperation>(
      call: DashboardRpcCall<O>,
    ): Promise<DashboardRpcResult<O>> => {
      if (call.operation === "skills.team.install") throw new Error("请从团队技能库卡片安装");
      const result = await gateway.dashboardCall(call);
      invalidations.push(dashboardDomainsForMutation(call.operation));
      return result;
    },
    getHealth: () => gateway.health(),
    restartAgent: async () => {
      const health = await gateway.restartAgent();
      invalidations.push(ALL_DASHBOARD_DATA_DOMAINS);
      return health;
    },
    getSetupState: () => config.state(),
    getUsageBalance: () => usageBalance.getBalance(),
    saveSetup: async (input: DesktopSetupInput): Promise<DesktopSetupState> => {
      const previousEnvironment = config.environment();
      const previousSetup = config.state();
      const wasComplete = previousSetup.complete;
      const state = config.save(input);
      logging.configure();
      const nextEnvironment = config.environment();
      const runtimeConfigurationChanged = JSON.stringify(previousEnvironment) !== JSON.stringify(nextEnvironment);
      if (!wasComplete || runtimeConfigurationChanged) await gateway.restart();
      else if (state.workspace_root !== previousSetup.workspace_root) {
        await gateway.dashboardCall({ operation: "workspaces.register", input: { directory: state.workspace_root } });
      }
      invalidations.push(ALL_DASHBOARD_DATA_DOMAINS);
      broadcastHealth(gateway.health());
      return state;
    },
    selectMediaSource: async (kind, source) => config.selectMediaSource(kind, source),
    saveLocalModelCredential: async (
      input: DesktopLocalModelCredentialInput,
    ): Promise<DesktopSetupState> => {
      const previousEnvironment = config.environment();
      const wasComplete = config.state().complete;
      const state = config.saveLocalModelCredential(input);
      const runtimeConfigurationChanged = JSON.stringify(previousEnvironment) !== JSON.stringify(config.environment());
      if (!wasComplete) await gateway.start();
      if (state.complete && runtimeConfigurationChanged) await gateway.syncModelConfiguration();
      invalidations.push(ALL_DASHBOARD_DATA_DOMAINS);
      broadcastHealth(gateway.health());
      return state;
    },
    deleteLocalModelCredential: async (
      provider: DesktopModelProvider,
    ): Promise<DesktopSetupState> => {
      const previousEnvironment = config.environment();
      const state = config.deleteLocalModelCredential(provider);
      const runtimeConfigurationChanged = JSON.stringify(previousEnvironment) !== JSON.stringify(config.environment());
      if (state.complete && runtimeConfigurationChanged) await gateway.syncModelConfiguration();
      invalidations.push(ALL_DASHBOARD_DATA_DOMAINS);
      broadcastHealth(gateway.health());
      return state;
    },
    previewCloudEnrollment: (filePath) => cloud.select(filePath),
    activateCloudEnrollment: (input: DesktopCloudActivationInput) => cloud.activate(input),
    prepareCloudDependencies: () => cloud.prepareDependencies(),
    account,
    getCloudState: () => cloud.state(),
    clearCloudModelCache: () => cloud.clearModelCache(),
    refreshCloudContext: () => cloud.check(),
    confirmCloudDevice: () => cloud.confirmDevice(),
    retryCloudConnection: () => cloud.retry(),
    openCloudDestination: async (destination: DesktopCloudDestination): Promise<void> => {
      await shell.openExternal(await cloud.destinationUrl(destination));
    },
    logsDirectory: join(paths.dataRoot, "logs"),
    registerSyntheticPerformerSources: (kind, selectedPaths) =>
      syntheticPerformer.registerSources(kind, selectedPaths),
    registerSyntheticPerformerOutput: (path) => syntheticPerformer.registerOutput(path),
    startSyntheticPerformerTask: (input) => {
      if (updateShutdown) throw new Error("正在准备更新，暂时不能启动任务");
      return syntheticPerformer.start(input);
    },
    getSyntheticPerformerTask: () => syntheticPerformer.current(),
    cancelSyntheticPerformerTask: (taskId) => syntheticPerformer.cancel(taskId),
    syntheticPerformerOutputPath: (taskId) => syntheticPerformer.outputPath(taskId),
    listInputAssets: () => inputAssets.list(),
    inputAssetSlotDirectory: (slot) => inputAssets.directoryFor(slot),
    getLogisticsSettings: () => logisticsSettings.read(),
    saveLogisticsProfile: (input, revision) => logisticsSettings.save(input, revision),
    deleteLogisticsProfile: (id, revision) => logisticsSettings.delete(id, revision),
    getAmazonV2Settings: () => amazonV2Settings.read(),
    saveAmazonV2Settings: input => amazonV2Settings.save(input),
    registerConversationFiles: (selectedPaths) => conversationAttachments.register(selectedPaths),
    registerPastedConversationText: (text, name) => conversationAttachments.registerTextPaste(text, name),
    registerPastedConversationFiles: (input) => conversationAttachments.registerPaste(input),
    isTrustedFileSender: event => !!window && event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame,
    fileCall: call => gateway.fileCall(call),
    clickedFileLink: (session, path) => gateway.clickedFileLink(session, path),
    fileRead: (handle, relativeImage) => gateway.fileRead(handle, relativeImage),
    fileReadText: (handle, range) => gateway.fileReadText(handle, range),
    previewDraftConversationFile: async (attachmentId, variant = "expanded") => {
      const [attachment] = conversationAttachments.resolve([attachmentId]);
      return { data_url: await attachmentThumbnail(attachment!.path, variant === "thumbnail" ? 320 : 1600) };
    },
    discardConversationFiles: (attachmentIds) => conversationAttachments.discard(attachmentIds),
  };
  removeIpcHandlers = registerDesktopIpc(ipcApplication);
  manualTools = new ManualToolsService(() => window, dirname(fileURLToPath(import.meta.url)), id => gateway.resolveWorkspaceDirectory(id));
  manualTools.register();
  registerHtmlPreviewProtocol(session.defaultSession, token => gateway.htmlPreviewDocument(token));

  if (productionRenderer) {
    registerDashboardProtocol(paths.dashboardRoot);
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      if (!details.url.startsWith("app://lxe/")) {
        callback(details.responseHeaders ? { responseHeaders: details.responseHeaders } : {});
        return;
      }
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          "Content-Security-Policy": [DASHBOARD_CSP],
        },
      });
    });
  }

  await cloud.start();
  try {
    gatewayStartup = gateway.start();
    await gatewayStartup;
  } catch (error) {
    logger.error("desktop_gateway_start_failed", { error });
  }

  window = new BrowserWindow({
    ...desktopWindowAppearance(desktopPlatform),
    ...(desktopPlatform === "darwin" ? {} : { icon: brandAssets.appIconPath }),
    title: "LXE Agent",
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: DESKTOP_TITLEBAR_COLOURS.light.color,
    webPreferences: {
      preload: join(import.meta.dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: true,
    },
  });
  if (desktopPlatform !== "darwin") window.setMenuBarVisibility(false);
  const catalogWindow = window;
  registerTeamSkillsGuest(catalogWindow.webContents, manualTools?.browsers, {
    preload: join(import.meta.dirname, "team-skills-preload.cjs"),
    versions: ids => gateway.dashboardCall({ operation: "skills.team.versions", input: { ids } }),
    install: (ticket, replaceLocalName) => gateway.dashboardCall({ operation: "skills.team.install", input: { ticket, ...(replaceLocalName && { replaceLocalName }) } }),
    uninstallTarget: (id, version) => gateway.dashboardCall({ operation: "skills.team.uninstallTarget", input: { id, version } }),
    useTarget: id => gateway.dashboardCall({ operation: "skills.team.useTarget", input: { id } }),
    chooseTask: tasks => new Promise<string | null>((resolve, reject) => {
      const menu = Menu.buildFromTemplate(tasks.map(({ id, title }) => {
        const label = tasks.some(task => task.id !== id && task.title === title) ? `${title} (${id})` : title;
        return { label: desktopPlatform === "win32" ? label.replaceAll("&", "&&") : label, click: () => resolve(id) };
      }));
      const cancel = () => resolve(null);
      catalogWindow.once("closed", cancel);
      try {
        menu.popup({ window: catalogWindow, callback: () => {
          catalogWindow.removeListener("closed", cancel);
          // A native click can arrive just after the menu closes.
          setImmediate(cancel);
        } });
      } catch (error) {
        catalogWindow.removeListener("closed", cancel);
        reject(error);
      }
    }),
    confirmConversation: async (name, reason) => (await dialog.showMessageBox(catalogWindow, {
      type: "warning", title: "工作台表单不可用", message: `「${name}」的工作台表单无法加载，是否改用对话？`,
      detail: reason, buttons: ["取消", "在对话中使用"], defaultId: 0, cancelId: 0, noLink: true,
    })).response === 1,
    confirmUninstall: async (name, version) => (await dialog.showMessageBox(catalogWindow, {
      type: "question", title: "从本机卸载", message: `从这台电脑卸载「${name}」v${version}？`,
      detail: "LXE 会将本机技能文件夹和其中的修改一起移入回收目录。团队成员仍可使用技能库中的版本。",
      buttons: ["取消", "从本机卸载"], defaultId: 0, cancelId: 0, noLink: true,
    })).response === 1,
    recycle: async ({ id, version }) => {
      await gateway.dashboardCall({ operation: "skills.user.delete", input: { id, version } });
      invalidations.push(["skills"]);
    },
    confirmOverwrite: async name => (await dialog.showMessageBox(catalogWindow, {
      type: "question", title: "覆盖安装", message: `用户 Skill 目录中已有同名技能「${name}」。`,
      detail: `是否用飞书技能库版本替换整个「${name}/」文件夹？`,
      buttons: ["取消", "覆盖安装"], defaultId: 0, cancelId: 0, noLink: true,
    })).response === 1,
  });
  trackFilePreviewLifecycle(window.webContents, () => { ++linkMenuGeneration; gateway.releaseFilePreviews(); });
  window.webContents.on("context-menu", (_event, params) => {
    const template = editContextMenuTemplate(params);
    const ownerWindow = window;
    if (!ownerWindow || !template.length) return;
    Menu.buildFromTemplate(template).popup({ window: ownerWindow });
  });
  // The Renderer never gets to open a window of its own. A plain web link still
  // has to reach the user, so it goes to the system browser instead — where it
  // lands outside the application, with none of its privileges.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternallyOpenableUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    const developmentUrl = String(process.env.LXE_DASHBOARD_DEV_URL ?? "http://127.0.0.1:5173");
    const allowed = isAllowedDesktopNavigation(url, launchMode, developmentUrl);
    if (!allowed) event.preventDefault();
  });
  window.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    window?.hide();
  });
  window.on("closed", () => { window = undefined; });
  window.once("ready-to-show", () => window?.show());
  const dashboardUrl = productionRenderer
    ? "app://lxe/"
    : String(process.env.LXE_DASHBOARD_DEV_URL ?? "http://127.0.0.1:5173");
  const dashboardWindow = window;
  await dashboardWindow.loadURL(dashboardUrl);
  trackDashboardRendererRecovery(dashboardWindow, dashboardUrl, {
    shuttingDown: () => quitting,
    logger,
    confirmReload: async detail => (await dialog.showMessageBox(dashboardWindow, {
      type: "error", title: "LXE Agent", message: "界面进程已停止", detail,
      buttons: ["重新加载界面", "取消"], defaultId: 0, cancelId: 1, noLink: true,
    })).response === 0,
    showReloadFailure: async detail => {
      await dialog.showMessageBox(dashboardWindow, { type: "error", title: "LXE Agent", message: "界面重新加载失败", detail });
    },
  });

  const showWindow = (): void => {
    if (!window) return;
    window.show();
    window.focus();
  };
  tray = new Tray(createTrayIcon(desktopPlatform, brandAssets));
  tray.setToolTip("LXE Agent");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "打开 LXE Agent", click: showWindow },
    { type: "separator" },
    { label: "退出 LXE", click: () => { void shutdownApplication(); } },
  ]));
  tray.on("click", showWindow);

  app.on("activate", showWindow);
  app.on("second-instance", showWindow);
}

if (hasSingleInstanceLock) {
  app.whenReady().then(async () => {
    if (needsDataBootstrap) {
      const completed = await bootstrapUserData(desktopPaths, dataIdentity.lxeDataAppId ?? "com.lxe.agent", validateCredentialCopy, async sources => {
        const result = await dialog.showMessageBox({type: "question", title: "选择旧数据", message: "发现多份 LXE Agent 数据，请选择要迁移的一份。原数据将保留。",
          buttons: [...sources, "取消"], cancelId: sources.length, noLink: true});
        return sources[result.response];
      });
      shutdownComplete = true;
      releaseDataLock?.(); releaseDataLock = undefined;
      if (completed) app.relaunch();
      app.exit(0);
      return;
    }
    app.setAppUserModelId(dataIdentity.lxeDataAppId ?? "com.lxe.agent");
    if (desktopPlatform === "win32") Menu.setApplicationMenu(null);
    return bootstrap();
  }).catch((error) => {
    logger.error("desktop_startup_failed", { error });
    reportDesktopStartupFailure(error, {
      writeStderr: (message) => process.stderr.write(message),
      showError: (title, detail) => dialog.showErrorBox(title, detail),
    });
    void shutdownApplication(1);
  });
}

app.on("window-all-closed", () => {
  // The desktop Gateway remains active in the tray on Windows and macOS.
});

app.on("before-quit", (event) => {
  if (shutdownComplete) return;
  event.preventDefault();
  void shutdownApplication();
});
}

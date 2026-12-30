import { randomBytes, randomUUID } from "node:crypto";
import { startDesktopPipe } from "@lxe/desktop-protocol/local-pipe-server";
import { pipeRecord } from "@lxe/desktop-protocol/local-pipe";
import { EXEC_ENV_METHOD, EXEC_ENV_PIPE, EXEC_ENV_TOKEN } from "@lxe/desktop-protocol";
import { IMAGE_CREDENTIAL_METHOD, IMAGE_CREDENTIAL_PIPE, IMAGE_CREDENTIAL_TOKEN, BAILIAN_CREDENTIAL_METHOD, VIDEO_CREDENTIAL_PIPE, VIDEO_CREDENTIAL_TOKEN } from "@lxe/desktop-protocol";
import { DesktopAutomations } from "./automations";
import type { DesktopHostMcp } from "./host-mcp";
import { loadDesktopMcpPresets } from "./mcp-presets";
import { AUTOMATION_OPERATIONS, type AutomationOperation } from "@lxe/desktop-protocol";
import { FilePreviewService } from "../file-preview/service";
import { OfficePreviewCache } from "../file-preview/office-cache";
import type { DesktopFileCall, DesktopFileOperations } from "@lxe/desktop-protocol";
import { UpdateBusyError } from "../updates/update-service";
import { join } from "node:path";
import { shell } from "electron";
import type {
  BackgroundTaskChangedPayload,
  AgentDashboardRpcCall,
  DashboardRpcCall,
  DashboardRpcOperation,
  DashboardRpcResult,
  DesktopConversationActivityPayload,
  DesktopConversationStreamBatch,
  DesktopDashboardDataDomain,
  DesktopHealth,
  DesktopLoggingSinkStatus,
} from "@lxe/desktop-protocol";
import type {
  JsonObject,
  SessionWorkspaceRequest,
  WorkspaceContext,
} from "@lxe/protocol";
import { createLogger, resolveWorkspaceContext, withExecutablePath, managedPythonEnvironment } from "@lxe/core";
import {
  createDirectGatewayComposition,
  loadFeishuConfig,
  ProcessAgentRuntime,
  type DirectGatewayComposition,
  type DirectGatewayStorage,
  type ResponseRoutePatch,
  type ResponseRouteRecord,
} from "@lxe/gateway/desktop";
import type { DesktopConfigStore } from "../config-store";
import { ElectronInboundImageProcessor } from "../conversations/inbound-image";
import type { DesktopPaths } from "../paths";
import { NodeGatewayStore } from "./gateway-store";
import {
  ALL_DASHBOARD_DATA_DOMAINS,
  dashboardInvalidationForAgentEvent,
} from "./dashboard-invalidation";
import { DesktopLxeSkillHealth } from "../lxeskill/lxeskill-health";
import { listLxeSkillCommands } from "../lxeskill/lxeskill-commands";
import { attachmentThumbnail, imageBytesThumbnail } from "../conversations/attachment-thumbnail";
import { DASHBOARD_HANDLERS, type DashboardHandler, type DashboardHandlerContext } from "./dashboard-handlers";
import { desktopLxeSkillClient } from "../lxeskill/lxeskill-client";
import type { LxeSkillQueryOptions } from "@lxe/core";
import type { DesktopConversationAttachmentService } from "../conversations/conversation-attachments";
import {
  resolveDataServerRuntimeEnvironment,
  withoutDataServerEnvironment,
} from "../cloud/data-server-policy";
import { gatewayChildEnvironments, withoutRetiredAgentTraceEnvironment } from "./runtime-environment-policy";

class SplitGatewayStorage implements DirectGatewayStorage {
  constructor(
    private readonly gateway: NodeGatewayStore,
    private readonly agent: ProcessAgentRuntime,
  ) {}

  async ensureSession(request: SessionWorkspaceRequest): Promise<void> {
    await this.gateway.ensureSession(request);
    await this.agent.ensureSession(request);
  }

  upsertResponseRoute(request: JsonObject): Promise<void> {
    return this.gateway.upsertResponseRoute(request);
  }

  async getSession(sessionId: string): Promise<{
    session_id: string;
    blank?: boolean;
    source: JsonObject;
    workspace: WorkspaceContext;
  } | undefined> {
    const existing = await this.gateway.getSession(sessionId);
    try {
      const { session } = await this.agent.dashboardCall({ operation: "sessions.detail", input: { session_id: sessionId, message_limit: 1 } });
      return { session_id: session.session_id, blank: session.blank === true, source: session.source as JsonObject, workspace: session.workspace };
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "not_found") return existing;
      throw error;
    }
  }

  getResponseRoute(responseRouteId: string): Promise<ResponseRouteRecord | undefined> {
    return this.gateway.getResponseRoute(responseRouteId);
  }

  patchResponseRoute(responseRouteId: string, update: ResponseRoutePatch): Promise<void> {
    return this.gateway.patchResponseRoute(responseRouteId, update);
  }
}

export interface DesktopGatewayOptions {
  hostMcpServers?: readonly DesktopHostMcp[];
  mediaCredentials?: import("../cloud/desktop-cloud").DesktopCloudService["mediaCredentials"];
  execEnvironment?: import("../cloud/desktop-cloud").DesktopCloudService["execEnvironment"];
  usageOwner?: () => string;
  beforeDeleteSession?: (sessionId: string) => Promise<void>;
  afterDeleteSession?: (sessionId: string) => Promise<void>;
  onTurnEnd?: (sessionId: string, turnId: string) => void;
  cloudProxyEnvironment?: () => Record<string, string>;
  authBrowserEnvironment?: () => Record<string, string>;
  paths: DesktopPaths;
  config: DesktopConfigStore;
  version: string;
  packaged: boolean;
  desktopLoggingStatus: () => DesktopLoggingSinkStatus;
  attachments: DesktopConversationAttachmentService;
  allowedSkillTypes: () => readonly string[];
  knownSkillTypes?: () => readonly string[] | undefined;
  onHealthChanged?: (health: DesktopHealth) => void;
  onDashboardInvalidated?: (
    domains: DesktopDashboardDataDomain[],
    sessionIds: string[],
  ) => void;
  onConversationActivity?: (activity: DesktopConversationActivityPayload) => void;
  onSessionStatus?: (snapshot: import("@lxe/desktop-protocol").SessionStatusSnapshot) => void;
  onConversationStreamBatch?: (batch: DesktopConversationStreamBatch) => void;
  onExecUpdate?: (update: BackgroundTaskChangedPayload) => void;
  onManagedLlmAuthenticationFailure?: (revision: string) => Promise<void> | void;
}


export class DesktopGateway {
  private updatePreparing = false;
  private stopping = false;
  private automations: DesktopAutomations | undefined;
  private imageCredentialPipe?: Awaited<ReturnType<typeof startDesktopPipe>>;
  private execEnvironmentPipe?: Awaited<ReturnType<typeof startDesktopPipe>>;
  private videoCredentialPipe?: Awaited<ReturnType<typeof startDesktopPipe>>;
  private readonly imageProcessor = new ElectronInboundImageProcessor();
  private composition: DirectGatewayComposition | undefined;
  private runtime: ProcessAgentRuntime | undefined;
  private store: NodeGatewayStore | undefined;
  private gatewayState: DesktopHealth["gateway"] = "stopped";
  private dashboardObservedRuntimeReady = false;
  private lastError = "";
  private lxeskillHealth: DesktopLxeSkillHealth | undefined;
  private lxeskillQueryOptions: LxeSkillQueryOptions | undefined;

  private files: FilePreviewService | undefined;
  constructor(private readonly options: DesktopGatewayOptions) {
    options.attachments.onDraftReleased = () => {
      if (this.store?.pastedText?.takeDeferred()) void this.collectPastedText();
    };
  }

  private async collectPastedText(sessionId?: string, options?: { orphans?: boolean }): Promise<void> {
    const runtime = this.runtime;
    if (!runtime?.isReady) return;
    try {
      await this.store?.pastedText?.collect(
        candidates => runtime.unusedAttachmentPaths(candidates),
        path => this.options.attachments.isStaged(path),
        sessionId, options,
      );
    } catch (error) {
      // Deletion is already committed. Keep the receipt so cleanup can retry on startup.
      createLogger("desktop.attachments").warn("pasted_text_cleanup_failed", { error: String(error) });
    }
  }
  async resolveWorkspaceDirectory(sessionId: string): Promise<string | undefined> {
    if (this.composition?.parts.scheduler.isSessionDeletionFenced(sessionId)) throw new Error(`Session is being deleted: ${sessionId}`);
    if (!this.runtime) throw new Error("Agent runtime is unavailable");
    return this.runtime.resolveWorkspaceDirectory(sessionId);
  }
  private fileService(): FilePreviewService {
    return this.files ??= new FilePreviewService(() => {
      if (!this.runtime) throw new Error("Agent runtime is unavailable");
      return {
        resolveWorkspaceDirectory: session => this.runtime!.resolveWorkspaceDirectory(session),
        resolveSkill: async (session_id, name) => (await this.runtime!.dashboardCall({ operation: "skills.content", input: { session_id, name } })).location,
        resolveArtifact: (session, id) => this.runtime!.resolveArtifact(session, id),
        resolveAttachment: async (session, id) => await this.runtime!.resolveAttachment(session, id)
          ?? this.composition?.parts.conversations.resolveAttachmentPreview(session, id),
        resolveImagePreview: async (session, kind, id) => {
          const stored = await this.runtime!.resolveImagePreview(session, kind, id);
          if (stored?.source === "history") return stored;
          const image = this.composition?.parts.conversations.resolveAttachmentPreviewImage(session, id);
          return image ? { source: "history" as const, image } : stored;
        },
      };
    }, new OfficePreviewCache(join(this.options.paths.dataRoot, "cache", "file-previews"), this.options.paths.officeCliPath), {
      openPath: path => shell.openPath(path), revealPath: path => shell.showItemInFolder(path),
    });
  }
  fileCall<K extends keyof DesktopFileOperations>(call: DesktopFileCall<K>): Promise<DesktopFileOperations[K]["result"]> { return this.fileService().call(call); }
  clickedFileLink(session: string, path: string): void { this.fileService().clickedFileLink(session, path); }
  fileLinkMenu(ref: import("@lxe/desktop-protocol").ConversationFileLinkRef) { return this.fileService().fileLinkMenu(ref); }
  fileRead(handle: string, relativeImage?: string): Promise<Uint8Array> { return this.fileService().read(handle, relativeImage); }
  htmlPreviewDocument(token: string): Promise<string> { return this.fileService().htmlDocument(token); }
  releaseFilePreviews(): void { this.files?.releaseAll(); }
  fileReadText(handle: string, range?: import("@lxe/desktop-protocol").TextPageRequest) { return this.fileService().readText(handle, range); }


  async start(): Promise<void> {
    if (this.updatePreparing) throw new Error("Application update is preparing");
    if (this.composition) return;
    this.stopping = false;
    this.gatewayState = "starting";
    this.publishHealth();
    const setup = this.options.config.state();
    const legacyWorkspace = resolveWorkspaceContext(setup.workspace_root);
    const configuredEnvironment = withoutRetiredAgentTraceEnvironment(
      this.options.config.environment(),
    );
    const processEnvironment = withoutRetiredAgentTraceEnvironment(process.env);
    delete configuredEnvironment.LXE_WORKSPACE_ROOT;
    delete processEnvironment.LXE_WORKSPACE_ROOT;
    for (const target of [configuredEnvironment, processEnvironment]) {
      delete target.LXE_ROOT;
      delete target.LXE_RESOURCE_ROOT;
    }
    const environment: Record<string, string | undefined> = withExecutablePath(managedPythonEnvironment({
      ...withoutDataServerEnvironment(processEnvironment),
      ...withoutDataServerEnvironment(configuredEnvironment),
      LXE_SKILLS_ROOT: this.options.paths.skillsRoot,
      LXE_USER_SKILLS_ROOT: this.options.paths.userSkillsRoot,
      LXE_LLM_CONFIG_ROOT: this.options.paths.llmConfigRoot,
      LXE_DATA_ROOT: this.options.paths.dataRoot,
      LXE_AGENT_SQLITE_DB_PATH: join(this.options.paths.dataRoot, "db", "agent.sqlite3"),
      TMP: join(this.options.paths.dataRoot, "tmp"),
      TEMP: join(this.options.paths.dataRoot, "tmp"),
      TMPDIR: join(this.options.paths.dataRoot, "tmp"),
      AGENT_SESSION_BINDINGS_PATH: join(this.options.paths.dataRoot, "db", "sessions.json"),
      LXE_MCP_CONFIG_PATH: join(this.options.paths.dataRoot, "config", "mcp_servers.local.json"),
      LXE_MANAGED_PATH: this.options.paths.managedPath,
      LXE_FD_PATH: this.options.paths.fdPath,
      LXE_MANAGED_PYTHON: this.options.paths.managedPythonPath,
      LXE_OFFICE_NODE: this.options.paths.officeNodePath,
      LXE_EXEC_SANDBOX_NODE: this.options.paths.officeNodePath,
      LXE_EXEC_SANDBOX_RUNNER: this.options.paths.execSandboxRunnerPath,
      LXE_OFFICE_CLI: this.options.paths.officeCliPath,
      PYTHONDONTWRITEBYTECODE: "1",
      PYTHONNOUSERSITE: "1",
      ...this.options.authBrowserEnvironment?.(),
      ...(this.options.packaged ? {
        PLAYWRIGHT_NODEJS_PATH: join(process.resourcesPath, "runtime", "node", "node.exe"),
        NODE_PATH: join(process.resourcesPath, "runtime", "node", "node_modules"),
      } : {
        LXE_SOURCE_ROOT: this.options.paths.sourceRoot,
        UV_PYTHON: this.options.paths.managedPythonPath,
        UV_PYTHON_DOWNLOADS: "never",
        UV_OFFLINE: "0",
      }),
      ...resolveDataServerRuntimeEnvironment({
        packaged: this.options.packaged,
        sourceEnvironment: { ...configuredEnvironment, ...processEnvironment },
        managedEnvironment: { ...configuredEnvironment, ...this.options.cloudProxyEnvironment?.(),
          LXE_USAGE_OWNER: this.options.usageOwner?.() ?? "device" },
      }),
    }), this.options.paths.managedPath);
    const bootId = randomUUID().replaceAll("-", "");
    const { agentEnvironment, lxeskillEnvironment } = gatewayChildEnvironments(environment, bootId);
    void this.lxeskillHealth?.stop();
    this.lxeskillQueryOptions = {
      executablePath: this.options.paths.lxeskillExecutablePath,
      cwd: this.options.paths.dataRoot,
      environment: lxeskillEnvironment,
    };
    this.lxeskillHealth = new DesktopLxeSkillHealth({
      client: desktopLxeSkillClient(this.options.paths),
      recovery: this.options.packaged ? "Reinstall or rebuild LXE Agent"
        : `Run uv sync --frozen --all-groups --python 3.12.10 in ${this.options.paths.sourceRoot}`,
      onChanged: () => this.publishHealth(),
    });
    const allowedSkillTypes = this.options.allowedSkillTypes();
    let composition: DirectGatewayComposition | undefined;
    const activeRun = (sessionId: string) => composition?.parts.scheduler.activeRun(sessionId);
    const hostMcpServers = (this.options.hostMcpServers ?? []).map(register => register(activeRun));
    const runtime = new ProcessAgentRuntime({
      command: this.options.paths.agentCommand,
      arguments: this.options.paths.agentArguments,
      cwd: this.options.paths.dataRoot,
      environment: agentEnvironment,
      skillsRoot: this.options.paths.skillsRoot,
      userSkillsRoot: this.options.paths.userSkillsRoot,
      llmConfigRoot: this.options.paths.llmConfigRoot,
      dataRoot: this.options.paths.dataRoot,
      legacyWorkspace,
      allowedSkillTypes,
      ...(this.options.knownSkillTypes ? { knownSkillTypes: this.options.knownSkillTypes } : {}),
      managedLlmState: this.options.config.managedLlmState(),
      hostMcpServers,
      mcpServerPresets: loadDesktopMcpPresets(this.options.paths.mcpDefaultPath),
      onEmit: async (request) => {
        const emitter = composition?.parts.emitter;
        if (!emitter) throw new Error("Gateway emitter is unavailable");
        await emitter.emit(request);
      },
      onDesktopStream: (request) => {
        const conversations = composition?.parts.conversations;
        if (!conversations || !conversations.handleStreamBatch(request)) {
          throw new Error("Gateway rejected a desktop stream batch");
        }
      },
      onTyping: async (request) => {
        await composition?.parts.emitter?.typing(request);
      },
      onEvent: (event) => {
        if (event.type === "turn.completed" || event.type === "turn.failed") {
          this.options.onTurnEnd?.(event.thread_id, event.turn_id);
        }
        if (event.type === "managed_llm.authentication_failed") {
          void this.options.onManagedLlmAuthenticationFailure?.(
            event.payload.credential_revision,
          );
        }
        if (event.type === "background_task.changed") this.options.onExecUpdate?.(event.payload);
        composition?.parts.conversations.handleAgentEvent(event);
        const invalidation = dashboardInvalidationForAgentEvent(event);
        if (invalidation) {
          this.options.onDashboardInvalidated?.(
            invalidation.domains,
            invalidation.sessionIds,
          );
        }
      },
      restartDelaysMs: [1_000, 2_000, 5_000],
      onStatus: (status) => {
        const ready = status.state === "ready";
        composition?.syncRuntimeReadiness();
        if (ready && !this.dashboardObservedRuntimeReady) {
          this.options.onDashboardInvalidated?.([...ALL_DASHBOARD_DATA_DOMAINS], []);
        }
        this.dashboardObservedRuntimeReady = ready;
        this.publishHealth();
      },
      onStderr: (line) => {
        if (line.trim()) process.stderr.write(`[agent-cli] ${line}\n`);
      },
    });
    const store = new NodeGatewayStore(
      join(this.options.paths.dataRoot, "db", "gateway.sqlite3"),
      legacyWorkspace,
    );
    store.start(join(this.options.paths.dataRoot, "attachments", "pasted-text"));
    const splitStorage = new SplitGatewayStorage(store, runtime);
    composition = createDirectGatewayComposition({
      bootId,
      projectRoot: this.options.paths.dataRoot,
      defaultWorkspace: () => resolveWorkspaceContext(this.options.config.state().workspace_root),
      environment,
      storage: splitStorage,
      runtime,
      feishu: this.feishuBots(),
      onRunFailure: (_handle, error) => {
        this.lastError = error.message;
        this.publishHealth();
      },
      onObserverError: (error) => {
        this.lastError = error.message;
        this.publishHealth();
      },
      ...(this.options.onConversationActivity
        ? { onConversationActivity: this.options.onConversationActivity }
        : {}),
      ...(this.options.onSessionStatus ? {onSessionStatus:this.options.onSessionStatus} : {}),
      ...(this.options.onConversationStreamBatch
        ? { onConversationStreamBatch: this.options.onConversationStreamBatch }
        : {}),
    });
    this.runtime = runtime;
    this.store = store;
    this.composition = composition;
    try {
      void this.lxeskillHealth.check();
      this.automations = new DesktopAutomations({
        timeWorker: this.options.packaged ? join(process.resourcesPath, "app.asar.unpacked", "dist", "automation-time-worker.mjs")
          : join(this.options.paths.sourceRoot, "apps", "desktop", "dist", "automation-time-worker.mjs"),
        store: store.automations!, composition, runtime,
        changed: () => this.options.onDashboardInvalidated?.(["automations"], []),
        onError: error => createLogger("desktop.automations").error("automation_dispatch_error", { error }),
      });
      const token = randomBytes(32).toString("hex");
      this.videoCredentialPipe = await startDesktopPipe({ token, call: async (method, params, signal) => {
        if (method !== BAILIAN_CREDENTIAL_METHOD || this.stopping || !this.options.mediaCredentials) throw new Error("Video credential unavailable");
        const { resume } = pipeRecord(params);
        if (resume !== undefined && resume !== null && typeof resume !== "string") throw new Error("Invalid resume binding");
        return this.options.mediaCredentials("video", "bailian", "happywan", signal, resume);
      } });
      const imageToken = randomBytes(32).toString("hex");
      this.imageCredentialPipe = await startDesktopPipe({ token: imageToken, call: async (method, params, signal) => {
        if (method !== IMAGE_CREDENTIAL_METHOD || this.stopping || !this.options.mediaCredentials) throw new Error("Image credential unavailable");
        const { provider, model } = pipeRecord(params);
        if (typeof provider !== "string" || typeof model !== "string") throw new Error("Invalid image target");
        return this.options.mediaCredentials("image", provider, model, signal);
      } });
      agentEnvironment[IMAGE_CREDENTIAL_PIPE] = this.imageCredentialPipe.path;
      agentEnvironment[IMAGE_CREDENTIAL_TOKEN] = imageToken;
      agentEnvironment[VIDEO_CREDENTIAL_PIPE] = this.videoCredentialPipe.path;
      agentEnvironment[VIDEO_CREDENTIAL_TOKEN] = token;
      if (this.options.execEnvironment) {
        const execToken = randomBytes(32).toString("hex");
        this.execEnvironmentPipe = await startDesktopPipe({ token: execToken, call: async method => {
          if (method !== EXEC_ENV_METHOD || this.stopping) throw new Error("Exec environment unavailable");
          return this.options.execEnvironment!();
        } });
        agentEnvironment[EXEC_ENV_PIPE] = this.execEnvironmentPipe.path;
        agentEnvironment[EXEC_ENV_TOKEN] = execToken;
      }
      // The runtime reads the registrations at launch and on each child restart.
      hostMcpServers.push(this.automations.hostMcp(activeRun));
      await composition.start();
      // Startup also removes unsent pastes that a crash or forced quit left without an owner.
      void this.collectPastedText(undefined, { orphans: true });
      this.automations.service.start();
      this.gatewayState = "ready";
      this.lastError = "";
      this.publishHealth();
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause));
      this.lastError = error.message;
      this.gatewayState = "error";
      await Promise.allSettled([composition.stop()]);
      await this.closeGatewayServices();
      store.stop();
      this.composition = undefined;
      this.runtime = undefined;
      this.store = undefined;
      this.publishHealth();
      throw error;
    }
  }

  updateTasks(): string[] {
    return this.composition?.parts.scheduler.runStatuses().map(task => `Agent ${task.session_id}/${task.turn_id}`) ?? [];
  }

  settleUpdateAdmissions(): Promise<void> { return this.composition!.parts.scheduler.settleUpdateAdmissions(); }
  cancelUpdateTasks(): Promise<void> { return this.composition!.parts.scheduler.cancelForUpdate(); }

  beginUpdate(): () => void {
    if (!this.composition || !this.runtime?.isReady) throw new UpdateBusyError("Agent 状态尚未就绪，无法确认是否空闲");
    const release = this.composition.parts.scheduler.beginUpdate(true);
    if (!release) throw new UpdateBusyError("仍有任务正在运行或排队，请结束任务后再次点击更新");
    this.updatePreparing = true;
    return () => { this.updatePreparing = false; release(); };
  }

  private async closeGatewayServices(): Promise<void> {
    await this.imageCredentialPipe?.close(); delete this.imageCredentialPipe;
    await this.execEnvironmentPipe?.close(); delete this.execEnvironmentPipe;
    await this.videoCredentialPipe?.close(); delete this.videoCredentialPipe;
    await this.automations?.service.stop(); this.automations = undefined;
  }

  pauseForSwitch(): void {
    this.stopping = true;
    this.composition?.parts.scheduler?.beginUpdate(true);
  }

  async stop(strict = false): Promise<void> {
    this.pauseForSwitch();
    await this.automations?.service.stop();
    this.automations = undefined;
    await this.lxeskillHealth?.stop();
    await this.files?.dispose(); this.files = undefined;
    const composition = this.composition;
    if (composition) await composition.stop();
    if (this.runtime?.hasProcess) throw new Error("Agent process exit is unconfirmed; refusing to discard its ownership");
    if (strict && composition?.parts.lifecycle.shutdownError) {
      throw new Error("更新前清理失败：" + composition.parts.lifecycle.shutdownError + "。请手动重启应用后重试");
    }
    await this.closeGatewayServices();
    this.composition = undefined;
    this.store?.stop();
    this.store = undefined;
    this.runtime = undefined;
    this.dashboardObservedRuntimeReady = false;
    this.stopping = false;
    this.gatewayState = "stopped";
    this.publishHealth();
  }

  async recoverAfterUpdate(): Promise<void> {
    if (this.runtime?.hasProcess) throw new Error("Agent process exit is unconfirmed; restart the application before retrying");
    await this.closeGatewayServices();
    this.composition = undefined;
    this.store?.stop(); this.store = undefined; this.runtime = undefined;
    await this.start();
  }

  private feishuBots() {
    const environment = { ...process.env, ...this.options.config.environment(), LXE_DATA_ROOT: this.options.paths.dataRoot };
    return this.options.config.feishuCredentials().map(({ role, app_id, app_secret }) => ({
      role,
      config: loadFeishuConfig({ ...environment, FEISHU_APP_ID: app_id, FEISHU_APP_SECRET: app_secret,
        LXE_FEISHU_GATEWAY_ENABLED: "1" }),
      imageProcessor: this.imageProcessor,
    }));
  }

  async refreshFeishuBots(retryAppId?: string): Promise<void> {
    if (this.stopping || this.updatePreparing) return;
    await this.composition?.parts.feishu?.configure(this.feishuBots(), retryAppId);
  }

  async restart(): Promise<void> {
    if (this.updatePreparing) throw new Error("Application update is preparing");
    await this.stop();
    await this.start();
  }

  async restartAgent(): Promise<DesktopHealth> {
    if (this.updatePreparing) throw new Error("Application update is preparing");
    if (!this.runtime) {
      await this.start();
      return this.health();
    }
    this.gatewayState = "starting";
    await this.lxeskillHealth?.stop();
    void this.lxeskillHealth?.check();
    this.publishHealth();
    try {
      await this.runtime.restart();
      this.gatewayState = "ready";
      this.lastError = "";
    } catch (cause) {
      this.gatewayState = "error";
      this.lastError = cause instanceof Error ? cause.message : String(cause);
      throw cause;
    } finally {
      this.publishHealth();
    }
    return this.health();
  }

  async updateSkillPermissions(allowedSkillTypes: readonly string[], knownSkillTypes?: readonly string[]): Promise<void> {
    if (!this.runtime) return;
    try {
      await this.runtime.updateSkillPermissions(allowedSkillTypes, knownSkillTypes);
    } catch {
      await this.runtime.restart();
    }
  }

  async updateManagedLlmCredential(
    credential: import("@lxe/desktop-protocol").ManagedLlmCredential | null,
  ): Promise<void> {
    if (!this.runtime) return;
    await this.runtime.updateManagedLlmCredential(
      credential,
      this.options.config.managedLlmTarget(),
      this.options.config.managedLlmState(),
    );
  }

  async syncModelConfiguration(): Promise<void> {
    if (!this.composition || !this.runtime?.isReady) return;
    const setup = this.options.config.state();
    const environment = this.options.config.environment();
    await this.dashboardCall({
      operation: "models.update",
      input: {
        provider: setup.provider,
        model: environment.AGENT_LLM_MODEL ?? "",
        credential_source: setup.credential_source,
      },
    });
  }

  async dashboardCall<O extends DashboardRpcOperation>(call: DashboardRpcCall<O>): Promise<DashboardRpcResult<O>> {
    if (this.stopping) throw new Error("Desktop Gateway is stopping");
    if (call.operation === "commands.list") {
      if (!this.lxeskillQueryOptions) throw new Error("Desktop CLI configuration is not ready");
      return await listLxeSkillCommands(this.lxeskillQueryOptions) as DashboardRpcResult<O>;
    }
    if (AUTOMATION_OPERATIONS.includes(call.operation as AutomationOperation)) {
      if (!this.automations) throw new Error("Desktop automations are unavailable");
      return await this.automations.call(call as DashboardRpcCall<AutomationOperation>) as DashboardRpcResult<O>;
    }
    if (!this.composition || !this.runtime?.isReady) throw new Error("Desktop Gateway is not ready");
    const handler = DASHBOARD_HANDLERS[call.operation] as DashboardHandler<O> | undefined;
    if (handler) return handler(call, this.handlerContext(this.composition, this.runtime));
    return this.runtime.dashboardCall(call as AgentDashboardRpcCall) as Promise<DashboardRpcResult<O>>;
  }

  /** Read on use, like the fields the handlers replaced, so a handler sees the Gateway's current state. */
  private handlerContext(composition: DirectGatewayComposition, runtime: ProcessAgentRuntime): DashboardHandlerContext {
    const gateway = this;
    return {
      parts: composition.parts,
      runtime,
      get store() { return gateway.store; },
      get automations() { return gateway.automations; },
      get attachments() { return gateway.options.attachments; },
      get config() { return gateway.options.config; },
      get beforeDeleteSession() { return gateway.options.beforeDeleteSession; },
      get afterDeleteSession() { return gateway.options.afterDeleteSession; },
      prepareImage: (bytes, mediaType) => gateway.imageProcessor.prepareModelBlock(bytes, mediaType),
      fileCall: call => gateway.fileCall(call),
      collectPastedText: sessionId => gateway.collectPastedText(sessionId),
      thumbnails: { thumbnail: attachmentThumbnail, imageThumbnail: imageBytesThumbnail },
    };
  }

  health(): DesktopHealth {
    const setup = this.options.config.state();
    const agentStatus = this.runtime?.status();
    const lxeskill = this.lxeskillHealth?.snapshot();
    return {
      gateway: this.gatewayState,
      agent_cli: agentStatus?.state ?? "stopped",
      lxeskill: lxeskill?.state ?? "stopped",
      message: this.lastError || lxeskill?.message || agentStatus?.message || "",
      version: this.options.version,
      resource_root: this.options.paths.resourceRoot,
      data_root: this.options.paths.dataRoot,
      workspace_root: setup.workspace_root,
      logging: {
        desktop: this.options.desktopLoggingStatus(),
        ...(agentStatus?.logging && agentStatus.state !== "stopped"
          ? { agent_cli: agentStatus.logging }
          : {}),
      },
    };
  }

  private publishHealth(): void {
    this.options.onHealthChanged?.(this.health());
  }
}

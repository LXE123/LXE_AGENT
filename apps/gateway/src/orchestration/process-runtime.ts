import { type ManagedLlmState } from "@lxe/core";
import { randomUUID } from "node:crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface, type Interface } from "node:readline";
import type {
  AgentJob,
  EmitRequest,
  JsonObject,
  JsonValue,
  SessionWorkspaceRequest,
  WorkspaceContext,
} from "@lxe/protocol";
import {
  AGENT_PROTOCOL_VERSION,
  HostMcpBridge,
  parseHostMcpServers,
  type HostMcpServer,
  parseAgentRunTurnResult,
  parseJsonRpcEnvelope,
  parseJsonRpcJson,
  decodeAgentEvent,
  type AgentDashboardRpcCall,
  type AgentDashboardRpcOperation,
  type AgentCommand,
  type ConversationImagePreviewSource,
  type AgentCommandPayloads,
  type AgentEvent,
  type AgentNotification,
  type AgentRequest,
  type AgentResponse,
  type DashboardRpcResult,
  type DesktopLoggingSinkStatus,
  type ManagedLlmCredential,
  type ManagedLlmTarget,
  type McpServerPreset,
} from "@lxe/desktop-protocol";
import { createLogger, type Logger } from "@lxe/core";
import type {
  DirectAgentRuntime,
  DirectRuntimeOutcome,
} from "./composition";
import { RuntimeRequestError, type RunHandle, type RoutedSteeringMessage } from "./scheduler";
import { terminateWindowsProcessTree } from "./windows-process-tree";
import { AGENT_EXIT_GRACE_MS, AGENT_SHUTDOWN_MS, SIGNAL_TIMEOUT_MS, WINDOWS_TREE_TIMEOUT_MS } from "./shutdown-timeouts";

type Environment = Record<string, string | undefined>;
type ProcessState = "stopped" | "starting" | "ready" | "error";

export interface AgentProcessStatus {
  state: ProcessState;
  pid: number;
  message: string;
  logging?: DesktopLoggingSinkStatus;
}

export interface ProcessAgentRuntimeOptions {
  command: string;
  arguments?: string[];
  cwd: string;
  environment: Environment;
  skillsRoot: string;
  userSkillsRoot: string;
  llmConfigRoot: string;
  dataRoot: string;
  legacyWorkspace: WorkspaceContext;
  allowedSkillTypes?: readonly string[];
  knownSkillTypes?: () => readonly string[] | undefined;
  managedLlmState?: ManagedLlmState;
  mcpServerPresets?: McpServerPreset[];
  hostMcpServers?: readonly HostMcpServer[];
  requestTimeoutMs?: number;
  shutdownTimeoutMs?: number;
  restartDelaysMs?: readonly number[];
  onEmit?: (request: EmitRequest) => Promise<void> | void;
  onDesktopStream?: (
    request: Extract<AgentEvent, { type: "conversation.stream.delta" }>["payload"],
  ) => Promise<void> | void;
  onTyping?: (request: Extract<AgentEvent, { type: "typing.changed" }>["payload"]) => Promise<void> | void;
  onEvent?: (event: AgentEvent) => Promise<void> | void;
  onStatus?: (status: AgentProcessStatus) => void;
  onStderr?: (line: string) => void;
  logger?: Logger;
}

const normalizeSkillTypes = (types: readonly string[]): string[] =>
  [...new Set(types.map(item => item.trim()).filter(Boolean))];

const sameSkillTypes = (left: readonly string[] | undefined, right: readonly string[] | undefined): boolean =>
  left === right || (left !== undefined && right !== undefined
    && left.length === right.length && left.every(type => right.includes(type)));

export class AgentProcessError extends Error {
  constructor(
    message: string,
    readonly code = "AgentProcessError",
    readonly rpcCode?: number,
  ) {
    super(message);
    this.name = "AgentProcessError";
  }
}

interface PendingRequest {
  resolve(value: JsonValue): void;
  reject(error: Error): void;
  timer?: ReturnType<typeof setTimeout>;
}

const objectValue = (value: JsonValue): JsonObject =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};

const LOG_LEVELS = new Set(["debug", "info", "warn", "error"]);
const LOGGING_DISABLED_REASONS = new Set(["", "disabled_by_config", "missing_log_file", "sink_failed"]);

const loggingStatus = (value: JsonValue | undefined): DesktopLoggingSinkStatus | undefined => {
  const object = value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as JsonObject
    : undefined;
  if (!object || typeof object.local_file_enabled !== "boolean") return undefined;
  const consoleLevel = String(object.console_level ?? "");
  const fileLevel = String(object.file_level ?? "");
  const disabledReason = String(object.disabled_reason ?? "");
  if (!LOG_LEVELS.has(consoleLevel) || !LOG_LEVELS.has(fileLevel) || !LOGGING_DISABLED_REASONS.has(disabledReason)) {
    return undefined;
  }
  return {
    local_file_enabled: object.local_file_enabled,
    file_path: String(object.file_path ?? ""),
    disabled_reason: disabledReason as DesktopLoggingSinkStatus["disabled_reason"],
    last_error: String(object.last_error ?? ""),
    console_level: consoleLevel as DesktopLoggingSinkStatus["console_level"],
    file_level: fileLevel as DesktopLoggingSinkStatus["file_level"],
  };
};

export class ProcessAgentRuntime implements DirectAgentRuntime {
  private readonly logger: Logger;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly cancelledRuns = new Set<string>();
  private generation = 0;
  private notifications = Promise.resolve();
  private incompatible = false;
  private child: ChildProcessWithoutNullStreams | undefined;
  private hostMcp: HostMcpBridge | undefined;
  private treeTermination: { pid: number; error?: Error } | undefined;
  private termination: Promise<void> | undefined;
  private terminateProcessTree = process.platform === "win32" ? terminateWindowsProcessTree : undefined;
  private stdout: Interface | undefined;
  private stderr: Interface | undefined;
  private state: ProcessState = "stopped";
  private statusMessage = "";
  private stopping = false;
  private manuallyStopped = true;
  private restartAttempt = 0;
  private restartTimer: ReturnType<typeof setTimeout> | undefined;
  private remoteHealthSnapshot: JsonObject = {};
  private allowedSkillTypes: string[];
  private knownSkillTypes: readonly string[] | undefined;

  constructor(private readonly options: ProcessAgentRuntimeOptions) {
    this.logger = options.logger ?? createLogger("gateway.agent_process");
    this.allowedSkillTypes = normalizeSkillTypes(options.allowedSkillTypes ?? []);
    const known = options.knownSkillTypes?.();
    this.knownSkillTypes = known && normalizeSkillTypes(known);
  }

  get isReady(): boolean {
    return !this.stopping && !this.treeTermination && this.state === "ready" && Boolean(this.child && !this.child.killed);
  }

  status(): AgentProcessStatus {
    const logging = loggingStatus(this.remoteHealthSnapshot.logging);
    return {
      state: this.state,
      pid: this.child?.pid ?? this.treeTermination?.pid ?? 0,
      message: this.statusMessage,
      ...(logging ? { logging } : {}),
    };
  }

  async start(): Promise<void> {
    this.manuallyStopped = false;
    this.incompatible = false;
    await this.launch(false);
  }

  private async launch(recovering: boolean): Promise<void> {
    this.assertTreeExitConfirmed();
    if (this.isReady) return;
    if (this.child) await this.terminateChild();
    this.stopping = false;
    this.remoteHealthSnapshot = {};
    this.setStatus("starting", recovering ? "Recovering agent-cli" : "Starting agent-cli");
    const child = spawn(
      this.options.command,
      [
        ...(this.options.arguments ?? []),
        "serve",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
      ],
      {
        cwd: this.options.cwd,
        env: { ...this.options.environment },
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    this.child = child;
    const generation = ++this.generation;
    child.stdin.on("error", error => {
      if (this.child === child) this.logger.warn("agent_cli_stdin_failed", { error });
    });
    this.notifications = Promise.resolve();
    this.stdout = createInterface({ input: child.stdout, crlfDelay: Infinity });
    this.stderr = createInterface({ input: child.stderr, crlfDelay: Infinity });
    this.stdout.on("line", (line) => { if (this.child === child) this.handleLine(line, generation); });
    this.stderr.on("line", (line) => {
      if (this.child !== child) return;
      this.options.onStderr?.(line);
      this.logger.debug("agent_cli_stderr", { line });
    });
    child.on("error", (error) => {
      if (this.child !== child) return;
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) this.handleExit(error);
      else {
        // A failed signal/write is not an exit. Retain ownership so a recovery
        // cannot start another runtime alongside the still-running process.
        this.setStatus("error", error.message);
        this.rejectPending(error);
      }
    });
    child.once("exit", (code, signal) => { if (this.child === child) this.handleExit(new AgentProcessError(
      `agent-cli exited: code=${String(code ?? "")} signal=${String(signal ?? "")}`,
      "AgentProcessExited",
    )); });
    try {
      let permissions = this.skillPermissions();
      const servers = this.options.hostMcpServers ?? [];
      const manifests = parseHostMcpServers(servers.map(server => server.manifest));
      if (servers.length) {
        this.hostMcp = new HostMcpBridge(frame => new Promise<void>((resolve, reject) => {
          if (this.child !== child || child.stdin.destroyed) return reject(new AgentProcessError("Host MCP connection closed"));
          child.stdin.write(`${JSON.stringify(frame)}\n`, error => error ? reject(error) : resolve());
        }), servers);
      }
      this.remoteHealthSnapshot = objectValue(await this.request("initialize", {
        protocol_version: AGENT_PROTOCOL_VERSION,
        ...(manifests.length && { host_mcp_servers: manifests }),
        skills_root: this.options.skillsRoot,
        user_skills_root: this.options.userSkillsRoot,
        llm_config_root: this.options.llmConfigRoot,
        data_root: this.options.dataRoot,
        legacy_workspace: this.options.legacyWorkspace,
        ...permissions,
        ...(this.options.managedLlmState ? { managed_llm_state: this.options.managedLlmState } : {}),
      }, this.options.requestTimeoutMs ?? 30_000));
      if (this.remoteHealthSnapshot.protocol_version !== AGENT_PROTOCOL_VERSION) {
        this.incompatible = true;
        throw new AgentProcessError(`Unsupported agent protocol version: expected ${AGENT_PROTOCOL_VERSION}, received ${String(this.remoteHealthSnapshot.protocol_version)}`, "AgentProtocolVersionMismatch", -32002);
      }
      if (this.child !== child) throw new AgentProcessError("agent-cli connection changed during initialization");
      if (this.options.mcpServerPresets?.length) {
        // Presets only add optional services, so a user file that cannot be reconciled
        // must not keep the agent from starting. Harness leaves that file untouched.
        try {
          await this.request("sync_mcp_server_presets", { servers: this.options.mcpServerPresets });
        } catch (error) {
          if (this.child !== child) throw error;
          this.logger.warn("mcp_preset_sync_failed", { error });
        }
        if (this.child !== child) throw new AgentProcessError("agent-cli exited during MCP preset synchronization");
      }
      // A cloud refresh can finish while the child is still initializing.
      while (!sameSkillTypes(permissions.allowed_skill_types, this.allowedSkillTypes)
        || !sameSkillTypes(permissions.known_skill_types, this.knownSkillTypes)) {
        permissions = this.skillPermissions();
        await this.sendSkillPermissions(permissions);
        if (this.child !== child) throw new AgentProcessError("agent-cli exited during Skill permission synchronization");
      }
      this.setStatus("ready", "agent-cli is ready");
      this.restartAttempt = 0;
    } catch (cause) {
      if (this.child === child) await this.terminateChild();
      const error = cause instanceof Error ? cause : new Error(String(cause));
      if (!this.child && this.generation <= generation + 1) {
        this.setStatus("error", error.message);
        if (recovering) this.scheduleRecovery();
      }
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.manuallyStopped = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = undefined;
    this.restartAttempt = 0;
    // A protocol failure may already be stopping the tree. Join that operation
    // before interpreting retained ownership as a failed termination.
    if (this.termination) await this.termination;
    this.assertTreeExitConfirmed();
    if (!this.child) {
      this.setStatus("stopped", "");
      return;
    }
    this.stopping = true;
    const child = this.child;
    let acknowledged = false;
    try {
      const response = await this.request("shutdown", {}, this.options.shutdownTimeoutMs ?? AGENT_SHUTDOWN_MS);
      acknowledged = objectValue(response).stopped === true;
      if (this.child === child && child.exitCode === null && child.signalCode === null) {
        // The shutdown response is flushed just before exit. Give the real exit
        // event a short grace period instead of racing taskkill against it.
        await new Promise<void>(resolveExit => {
          const finish = () => { clearTimeout(timer); child.off("exit", finish); resolveExit(); };
          const timer = setTimeout(finish, AGENT_EXIT_GRACE_MS);
          child.once("exit", finish);
        });
      }
    } catch {
      // The process may have already exited; termination below is idempotent.
    }
    await this.terminateChild(acknowledged ? child : undefined);
    this.setStatus("stopped", "");
    this.stopping = false;
  }

  get hasProcess(): boolean { return Boolean(this.child || this.treeTermination); }

  private assertTreeExitConfirmed(): void {
    if (this.treeTermination) throw this.treeTermination.error ?? new AgentProcessError(
      `Owned process tree for PID ${this.treeTermination.pid} has not confirmed exit`, "AgentProcessExitUnconfirmed",
    );
  }

  async restart(): Promise<void> {
    await this.stop();
    await this.start();
  }

  async runTurn(job: AgentJob, handle: RunHandle): Promise<DirectRuntimeOutcome> {
    const releaseProcess = handle.registerProcess({
      kill: () => this.cancelRun(handle.runId),
      forceKill: () => this.cancelRun(handle.runId),
    });
    try {
      return parseAgentRunTurnResult(await this.request("run_turn", { job }, 0));
    } finally {
      this.cancelledRuns.delete(handle.runId);
      releaseProcess();
    }
  }

  async cancelTurn(handle: RunHandle, reason?: "user_stop"): Promise<void> {
    await this.cancelRun(handle.runId, reason);
  }

  async steerTurn(handle: RunHandle, message: RoutedSteeringMessage): Promise<void> {
    const result = objectValue(await this.request("steer_turn", {
      run_id: handle.runId,
      ...message,
    }));
    if (result.accepted !== true) {
      throw new RuntimeRequestError("run_not_found", "agent-cli rejected steering");
    }
  }

  async ensureSession(request: SessionWorkspaceRequest): Promise<void> {
    await this.request("ensure_session", { request });
  }

  private skillPermissions(): AgentCommandPayloads["update_skill_permissions"] {
    return {
      allowed_skill_types: [...this.allowedSkillTypes],
      ...(this.knownSkillTypes ? { known_skill_types: [...this.knownSkillTypes] } : {}),
    };
  }

  async updateSkillPermissions(allowedSkillTypes: readonly string[], knownSkillTypes?: readonly string[]): Promise<void> {
    const normalized = normalizeSkillTypes(allowedSkillTypes);
    const normalizedKnown = knownSkillTypes && normalizeSkillTypes(knownSkillTypes);
    if (sameSkillTypes(normalized, this.allowedSkillTypes) && sameSkillTypes(normalizedKnown, this.knownSkillTypes)) return;
    this.allowedSkillTypes = normalized;
    this.knownSkillTypes = normalizedKnown;
    if (this.isReady) await this.sendSkillPermissions(this.skillPermissions());
  }

  private async sendSkillPermissions(permissions: AgentCommandPayloads["update_skill_permissions"]): Promise<void> {
    const result = objectValue(await this.request("update_skill_permissions", permissions));
    if (result.updated !== true) {
      throw new AgentProcessError(
        "agent-cli rejected the Skill permission update",
        "AgentProtocolError",
      );
    }
  }

  async updateManagedLlmCredential(
    credential: ManagedLlmCredential | null,
    target?: ManagedLlmTarget,
    state?: ManagedLlmState,
  ): Promise<void> {
    if (state) this.options.managedLlmState = structuredClone(state);
    const managedTarget = target ?? credential;
    this.options.environment.LXE_MANAGED_LLM_PROVIDER = managedTarget?.provider ?? "";
    this.options.environment.LXE_MANAGED_LLM_MODEL = managedTarget?.model ?? "";
    this.options.environment.LXE_MANAGED_LLM_API_KEY = credential?.api_key ?? "";
    this.options.environment.LXE_MANAGED_LLM_CREDENTIAL_REVISION = credential?.credential_revision ?? "";
    this.options.environment.LXE_MANAGED_LLM_INVALID_REVISION = credential?.invalid_revision ?? "";
    if (!this.isReady) return;
    const result = objectValue(await this.request(
      "update_managed_llm_credential",
      { credential, ...(managedTarget ? { target: managedTarget } : {}), ...(state ? { state } : {}) },
    ));
    if (result.updated !== true) {
      throw new AgentProcessError(
        "agent-cli rejected the managed LLM credential update",
        "AgentProtocolError",
      );
    }
  }

  async resolveWorkspaceDirectory(sessionId: string): Promise<string> {
    const result = objectValue(await this.request("resolve_workspace_directory", { session_id: sessionId }));
    if (result.found !== true || typeof result.path !== "string" || !result.path) throw new Error("Session workspace not found");
    return result.path;
  }

  async resolveArtifact(sessionId: string, artifactId: string): Promise<string | undefined> {
    const result = objectValue(await this.request("resolve_artifact", {
      session_id: sessionId,
      artifact_id: artifactId,
    }));
    if (result.found === false) return undefined;
    const path = String(result.path ?? "").trim();
    if (result.found !== true || !path) {
      throw new AgentProcessError("agent-cli returned a malformed artifact resolution", "AgentProtocolError");
    }
    return path;
  }

  async resolveImagePreview(sessionId: string, kind: "attachment" | "image_view", id: string): Promise<ConversationImagePreviewSource | undefined> {
    const result = objectValue(await this.request("resolve_image_preview", { session_id: sessionId, kind, id }));
    if (result.found === false) return undefined;
    const preview = objectValue(result.preview ?? null);
    if (result.found === true && preview.source === "history" && objectValue(preview.image ?? null).type === "image") {
      return { source: "history", image: objectValue(preview.image ?? null) as JsonObject };
    }
    if (result.found === true && preview.source === "current_file" && typeof preview.path === "string" && preview.path) {
      return { source: "current_file", path: preview.path };
    }
    throw new AgentProcessError("agent-cli returned a malformed image preview source", "AgentProtocolError");
  }

  async resolveImageView(sessionId: string, viewId: string): Promise<string | undefined> {
    const result = objectValue(await this.request("resolve_image_view", { session_id: sessionId, view_id: viewId }));
    if (result.found === false) return undefined;
    const path = String(result.path ?? "").trim();
    if (result.found !== true || !path) throw new AgentProcessError("agent-cli returned a malformed image view resolution", "AgentProtocolError");
    return path;
  }

  async resolveAttachment(sessionId: string, attachmentId: string): Promise<string | undefined> {
    const result = objectValue(await this.request("resolve_attachment", {
      session_id: sessionId,
      attachment_id: attachmentId,
    }));
    if (result.found === false) return undefined;
    const path = String(result.path ?? "").trim();
    if (result.found !== true || !path) {
      throw new AgentProcessError("agent-cli returned a malformed attachment resolution", "AgentProtocolError");
    }
    return path;
  }

  async sessionAttachmentPaths(sessionId: string): Promise<string[]> {
    const paths = await this.request("session_attachment_paths", { session_id: sessionId });
    if (!Array.isArray(paths) || !paths.every(p => typeof p === "string")) {
      throw new AgentProcessError("agent-cli returned invalid session attachment paths", "AgentProtocolError");
    }
    return paths as string[];
  }

  async unusedAttachmentPaths(candidates: { path: string; session_ids: string[] }[]): Promise<string[]> {
    const allowed = new Set(candidates.map(c => c.path));
    const paths = await this.request("unused_attachment_paths", { candidates });
    if (!Array.isArray(paths) || !paths.every(p => typeof p === "string" && allowed.has(p))) {
      throw new AgentProcessError("agent-cli returned invalid unused attachment paths", "AgentProtocolError");
    }
    return paths as string[];
  }

  async dashboardCall<O extends AgentDashboardRpcOperation>(
    call: AgentDashboardRpcCall<O>,
  ): Promise<DashboardRpcResult<O>> {
    // The signed ZIP request can take 60 seconds before extraction and catalog refresh.
    const timeout = call.operation === "skills.team.install" ? Math.max(this.options.requestTimeoutMs ?? 0, 90_000) : undefined;
    return await this.request("dashboard_call", call, timeout) as DashboardRpcResult<O>;
  }
  async sessionStatus(request: import("@lxe/desktop-protocol").SessionStatusRequest): Promise<import("@lxe/desktop-protocol").SessionRunSummary[]> {
    return await this.request("session_status", request) as import("@lxe/desktop-protocol").SessionRunSummary[];
  }

  private async cancelRun(runId: string, reason?: "user_stop"): Promise<void> {
    if (!this.isReady) return;
    if (this.cancelledRuns.has(runId)) return;
    const result = objectValue(await this.request("cancel_turn", { run_id: runId, ...(reason ? { reason } : {}) }, 5_000));
    if (result.cancelled !== true) {
      throw new RuntimeRequestError("run_not_found", "agent-cli could not find the active run");
    }
    this.cancelledRuns.add(runId);
  }

  private request<C extends AgentCommand>(
    command: C,
    payload: AgentCommandPayloads[C],
    timeoutMs = this.options.requestTimeoutMs ?? 30_000,
  ): Promise<JsonValue> {
    if (!this.child || this.child.stdin.destroyed) {
      return Promise.reject(new AgentProcessError("agent-cli is not running", "AgentProcessUnavailable"));
    }
    const id = randomUUID();
    const request: AgentRequest<C> = {
      jsonrpc: "2.0",
      id,
      method: command,
      params: payload,
    } as AgentRequest<C>;
    return new Promise<JsonValue>((resolveRequest, rejectRequest) => {
      const pending: PendingRequest = { resolve: resolveRequest, reject: rejectRequest };
      if (timeoutMs > 0) {
        pending.timer = setTimeout(() => {
          this.pending.delete(id);
          rejectRequest(new AgentProcessError(
            `agent-cli request timed out: ${command}`,
            "AgentRequestTimeout",
          ));
        }, timeoutMs);
        pending.timer.unref?.();
      }
      this.pending.set(id, pending);
      this.child!.stdin.write(`${JSON.stringify(request)}\n`, (error) => {
        if (!error) return;
        this.pending.delete(id);
        if (pending.timer) clearTimeout(pending.timer);
        rejectRequest(error);
      });
    });
  }

  private handleLine(line: string, generation: number): void {
    try {
      const value = parseJsonRpcJson(line);
      if (Array.isArray(value) && !value.length) throw new Error("Empty JSON-RPC output batch");
      for (const item of Array.isArray(value) ? value : [value]) {
        const message = parseJsonRpcEnvelope(item);
        if (!("method" in message)) this.handleResponse(message);
        else if (!("id" in message)) {
          // An MCP handler can call back into the child while run_turn or an event consumer is waiting.
          if (message.method.startsWith("host_mcp.")) {
            try {
              if (!this.hostMcp) throw new Error("Host MCP is not configured");
              this.hostMcp.accept(message);
            } catch (error) { this.logger.warn("host_mcp_notification_failed", { error }); }
            continue;
          }
          const event = decodeAgentEvent(message as AgentNotification);
          this.notifications = this.notifications.then(async () => {
            if (generation === this.generation) await this.handleEvent(event, generation);
          }).catch((error) => this.logger.error("agent_event_delivery_failed", { type: event.type, error }));
        } else throw new Error("Unexpected agent-cli request");
      }
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error(String(cause));
      this.logger.error("invalid_agent_cli_output", { error });
      void this.failConnection(error);
    }
  }

  private async failConnection(error: Error): Promise<void> {
    this.setStatus("error", error.message);
    this.rejectPending(error);
    const termination = this.terminateChild();
    const generation = this.generation;
    try { await termination; }
    catch (cause) {
      // Called from a stream listener: retain the real failure without creating
      // an unhandled rejection. Ownership still prevents unsafe recovery.
      this.logger.error("agent_cli_termination_failed", { error: cause });
      return;
    }
    if (generation === this.generation && !this.child && !this.stopping && !this.manuallyStopped) this.scheduleRecovery();
  }

  private handleResponse(response: AgentResponse): void {
    if (response.id === null) throw new Error("error" in response ? response.error.message : "Uncorrelated JSON-RPC response with null id");
    const pending = typeof response.id === "string" ? this.pending.get(response.id) : undefined;
    if (!pending) {
      this.logger.debug("unmatched_agent_response", { id: response.id });
      return;
    }
    this.pending.delete(response.id as string);
    if (pending.timer) clearTimeout(pending.timer);
    if ("result" in response) pending.resolve(response.result);
    else {
      if (response.error.code === -32002) this.incompatible = true;
      const data = objectValue(response.error.data ?? null);
      pending.reject(new AgentProcessError(response.error.message,
        typeof data.code === "string" ? data.code : "AgentProtocolError", response.error.code));
    }
  }

  private async handleEvent(event: AgentEvent, generation: number): Promise<void> {
    try {
      if (event.type === "item.completed") await this.options.onEmit?.(event.payload);
      else if (event.type === "conversation.stream.delta") await this.options.onDesktopStream?.(event.payload);
      else if (event.type === "typing.changed") await this.options.onTyping?.(event.payload);
      else if (event.type === "system.ready" || event.type === "system.status") {
        const status = loggingStatus(event.payload.logging);
        if (status) {
          this.remoteHealthSnapshot = { ...this.remoteHealthSnapshot, logging: status };
          this.options.onStatus?.(this.status());
        }
      }
      if (generation === this.generation) await this.options.onEvent?.(event);
    } catch (cause) {
      this.logger.error("agent_event_delivery_failed", { type: event.type, error: cause });
    }
  }

  private handleExit(error: Error): void {
    if (!this.child) return;
    this.releaseChild(error);
    if (this.treeTermination?.error) return; // A late parent exit cannot clear a failed tree check.
    const planned = this.stopping || this.manuallyStopped;
    this.setStatus(planned ? "stopped" : "error", planned ? "" : error.message);
    if (!planned) this.scheduleRecovery();
  }

  private scheduleRecovery(): void {
    if (this.manuallyStopped || this.incompatible || this.restartTimer || this.treeTermination) return;
    const delays = this.options.restartDelaysMs ?? [];
    const delay = delays[this.restartAttempt];
    if (delay === undefined) return;
    this.restartAttempt += 1;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined;
      if (this.manuallyStopped || this.incompatible) return;
      void this.launch(true).catch(() => undefined);
    }, delay);
    this.restartTimer.unref?.();
  }

  private async terminateChild(acknowledgedChild?: ChildProcessWithoutNullStreams): Promise<void> {
    if (this.termination) return this.termination;
    const termination = this.terminateChildOnce(acknowledgedChild);
    this.termination = termination;
    try { await termination; }
    finally { if (this.termination === termination) this.termination = undefined; }
  }

  private async terminateChildOnce(acknowledgedChild?: ChildProcessWithoutNullStreams): Promise<void> {
    this.assertTreeExitConfirmed();
    const child = this.child;
    if (!child) return;
    // Keep ownership until an actual exit. Sending SIGKILL is not proof of exit.
    if (child.exitCode === null && child.signalCode === null) {
      const terminateTree = child.pid ? this.terminateProcessTree : undefined;
      if (terminateTree) this.treeTermination = { pid: child.pid! };
      const abort = new AbortController();
      let forceTimer: ReturnType<typeof setTimeout> | undefined;
      let deadline: ReturnType<typeof setTimeout> | undefined;
      let parentExited = false;
      let exited!: (code: number | null, signal: NodeJS.Signals | null) => void;
      const parent = new Promise<boolean>(resolve => {
        exited = (code, signal) => {
          parentExited = true;
          resolve(code === 0 && signal === null);
        };
        child.once("exit", exited);
      });
      try {
        const timeout = new Promise<never>((_, reject) => {
          deadline = setTimeout(() => {
            const message = parentExited ? `Process tree exit unconfirmed for PID ${child.pid}` : `agent-cli PID ${child.pid} did not exit after termination`;
            const error = new AgentProcessError(message, "AgentProcessExitUnconfirmed");
            reject(error);
            abort.abort(error);
          }, terminateTree ? WINDOWS_TREE_TIMEOUT_MS : SIGNAL_TIMEOUT_MS);
          if (!terminateTree) forceTimer = setTimeout(() => {
            try { child.kill("SIGKILL"); } catch (error) { reject(error); }
          }, 1_500);
        });
        const tree = terminateTree?.(child.pid!, acknowledgedChild === child, abort.signal);
        if (!terminateTree) child.kill("SIGTERM");
        // The process query and the parent exit event can complete in either order.
        const [cleanExit, result] = await Promise.race([Promise.all([parent, tree]), timeout]);
        if (result?.taskkillError) {
          if (!cleanExit) throw result.taskkillError;
          this.logger.warn("agent_cli_exit_confirmed_after_taskkill_failure", { pid: child.pid, error: result.taskkillError });
        }
      } catch (cause) {
        const error = cause instanceof Error ? cause : new Error(String(cause));
        if (this.treeTermination) {
          // handleExit may already have released the parent. A failed tree kill
          // still leaves descendants unconfirmed, so recovery must stay blocked.
          this.treeTermination.error = error;
          this.setStatus("error", error.message);
        }
        throw error;
      } finally {
        clearTimeout(deadline);
        clearTimeout(forceTimer);
        child.off("exit", exited);
      }
      this.treeTermination = undefined;
    }
    // The exit handler may already have released this child. Do not advance the
    // generation twice or discard a replacement process while finishing cleanup.
    if (this.child !== child) return;
    this.releaseChild(new AgentProcessError("agent-cli stopped", "AgentProcessStopped"));
  }

  private releaseChild(error: Error): void {
    this.child = undefined;
    this.hostMcp?.dispose();
    this.hostMcp = undefined;
    this.generation += 1;
    this.notifications = Promise.resolve();
    this.stdout?.close();
    this.stderr?.close();
    this.stdout = undefined;
    this.stderr = undefined;
    this.rejectPending(error);
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      if (pending.timer) clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
    this.cancelledRuns.clear();
  }

  private setStatus(state: ProcessState, message: string): void {
    this.state = state;
    this.statusMessage = message;
    this.options.onStatus?.(this.status());
  }
}

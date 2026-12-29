import { directoryRevisions, latestPromptState, sameTools, withMcpDirectory } from "./prompt-state";
import { normalizeUsageOwner } from "../statistics/usage-owner";
import { TurnStatistics } from "../statistics/turn-statistics";
import type { SessionTitleService } from "../state/session-title";
import { ExecutionPaths } from "../permissions/execution-paths";
import { workspaceArtifactRoot } from "@lxe/core";
import { join } from "node:path";
import { groupInvokedSkillMessages, invokedSkillNames, renderInvokedSkill } from "../tooling/skill-invocations";
import { type PermissionPolicyService } from "../permissions/policy";
import { normalizeToolResultImages } from "../tooling/tool-result-images";
import { conversationToolStep } from "../display/conversation-projection";
import type { ToolDisplayOutput } from "../tooling/tool-display";
import { contextFingerprint } from "./context-meter";
import { turnAbortedMessage } from "./turn-aborted";
import { captureEnvironment, environmentChanged, environmentMessage, permissionEnvironment } from "./environment-context";
import { randomUUID } from "node:crypto";
import { basename, isAbsolute } from "node:path";
import type { AgentJob, EmitRequest, JsonObject, WorkspaceContext } from "@lxe/protocol";
import {
  assertWorkspaceAvailable,
  createLogger,
  runWithLogContext,
  sameWorkspaceContext,
  workspaceContextFrom,
  type Environment,
  type Logger,
} from "@lxe/core";
import {
  ToolExecutionError,
  ToolOutputError,
  ToolRegistry,
  unknownToolFailureDetails,
  type ToolExposureOptions,
} from "../tooling/registry";
import {
  cleanCanonicalMessages,
  ContextCompactionError,
  ContextOverflowError,
  ContextPipeline,
  DEFAULT_CONTEXT_WINDOW_TOKENS,
  estimateTokens,
  isContextOverflowError,
  trimToolResultBlocks,
  type ContextCompactionResult,
} from "./context";
import { FinalAnswerStreamer } from "./final-answer-streamer";
import {
  providerEndpointUrl,
  RuntimeProviderError,
  type RuntimeProviderManager,
} from "../providers/provider";
import { RuntimeTurnObserver } from "./turn-observer";
import { providerRetryDelayMs, waitForProviderRetry } from "../providers/provider-retry";
import { prepareUserContent, withTurnContext } from "./system-events";
import type { RuntimeWireTraceControllerPort } from "../providers/wire-trace";
import type {
  AgentRuntime,
  RuntimeContentBlock,
  RuntimeEmitter,
  RuntimeEventHandler,
  RuntimeEventMap,
  RuntimeTurnEventContext,
  RuntimeHandle,
  RuntimeMessage,
  RuntimeMessageContent,
  MessageWriteReceipt,
  ToolResultDisplay,
  RuntimeProvider,
  RuntimeSkillSnapshot,
  RuntimeWorkspaceInstanceProvider,
  MediaUsageRecord,
  RuntimeStore,
  RuntimeProviderRequest,
  SystemPromptContext,
  RuntimeTurnContextRecord,
  AssistantMessage,
  RuntimeUsage,
  ToolExecutionResult,
  ToolResultBlock,
  ToolCallBlock,
  TurnOutcome,
} from "./types";

export interface TypeScriptAgentRuntimeOptions {
  store: RuntimeStore;
  sessionTitles?: SessionTitleService;
  provider?: RuntimeProvider;
  providerManager?: RuntimeProviderManager;
  wireTraceController?: RuntimeWireTraceControllerPort;
  tools: ToolRegistry;
  acquireSessionTools?: (context: RuntimeTurnEventContext) => Promise<{
    tools: ToolRegistry;
    mcpServerDirectory(): string;
    release(): void;
  }>;
  toolExposure?: ToolExposureOptions | (() => ToolExposureOptions);
  resolveInvokedSkill?: (name: string, workspace: WorkspaceContext) => Promise<{ name: string; root: string; content: string } | undefined>;
  onToolResult?: (session: string) => void;
  skillSnapshot?: (workspace: WorkspaceContext) => RuntimeSkillSnapshot;
  workspaceInstances?: RuntimeWorkspaceInstanceProvider;
  emitter: RuntimeEmitter;
  onSessionChanged?: (
    sessionId: string,
    change: "messages" | "usage" | "artifacts" | "attachments",
  ) => Promise<void> | void;
  onManagedLlmAuthenticationFailure?: (
    provider: string,
    model: string,
    credentialRevision: string,
  ) => Promise<void> | void;
  permissionPolicy: PermissionPolicyService;
  executionPaths?: ExecutionPaths;
  approvalAvailable?: boolean;
  userSkillsRoot?: string;
  mcpServerDirectory?: (context: SystemPromptContext) => string;
  systemPrompt: string | ((context: SystemPromptContext) => string | ReturnType<typeof import("./system-prompt").buildSystemPromptParts>);
  /** Defaults to unlimited steps; a finite limit reserves the last step for a tool-free reply. */
  maxSteps?: number;
  contextWindowTokens?: number;
  environment?: Environment;
  logger?: Logger;
  display?: {
    model: string;
    contextWindowTokens: number;
  };
  services?: Array<{
    start(registry: ToolRegistry): Promise<void>;
    stop(): Promise<void>;
  }>;
}

const toolCallBlocks = (content: RuntimeContentBlock[]): ToolCallBlock[] =>
  content.filter((block): block is ToolCallBlock =>
    block.type === "tool_call" &&
    typeof block.id === "string" &&
    typeof block.name === "string" &&
    block.arguments !== null && typeof block.arguments === "object" && !Array.isArray(block.arguments));

const textContent = (content: RuntimeContentBlock[]): string =>
  content
    .filter((block): block is RuntimeContentBlock & { text: string } =>
      block.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("")
    .trim();

const isCancelled = (handle: RuntimeHandle): boolean => handle.cancelled || handle.signal.aborted;

interface TurnUsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
}

const addUsage = (target: TurnUsageTotals, usage: RuntimeUsage): void => {
  target.input += Math.max(0, Math.trunc(usage.input_tokens ?? 0));
  target.output += Math.max(0, Math.trunc(usage.output_tokens ?? 0));
  target.cacheRead += Math.max(0, Math.trunc(usage.cache_read_input_tokens ?? 0));
  target.cacheCreation += Math.max(0, Math.trunc(usage.cache_creation_input_tokens ?? 0));
};

/** Turns have no step limit unless the caller supplies a finite maxSteps value. */
export const DEFAULT_MAX_STEPS = Number.POSITIVE_INFINITY;
export const DEFAULT_PROVIDER_ATTEMPTS = 3;
export const MAX_STEP_REPLY = "本轮已达到最大步骤，请发送下一条消息继续。";

export class TypeScriptAgentRuntime implements AgentRuntime {
  private readonly logger: Logger;
  private readonly reportedInvalidCredentialRevisions = new Set<string>();

  private async notifySessionChanged(
    sessionId: string,
    change: "messages" | "usage" | "artifacts" | "attachments",
  ): Promise<void> {
    try {
      await this.options.onSessionChanged?.(sessionId, change);
    } catch (error) {
      this.logger.warn("session_change_delivery_failed", { session_id: sessionId, change, error });
    }
  }

  private async appendMessage(
    sessionId: string,
    message: RuntimeMessage,
    reason: string,
    turnId?: string,
    titleInput?: string,
    toolDisplay?: ToolResultDisplay,
  ) {
    const receipt = await this.options.store.appendMessage(sessionId, message, reason, turnId, titleInput, toolDisplay);
    if (reason.startsWith("tool_results")) this.options.onToolResult?.(sessionId);
    await this.notifySessionChanged(sessionId, "messages");
    return receipt;
  }

  private async persistPartialReply(job: AgentJob, message: AssistantMessage, stopReason: "error" | "aborted", streamer?: FinalAnswerStreamer): Promise<void> {
    const content = message.content.flatMap((block, contentIndex) => {
      if ((block.type === "text" && block.text.length > 0) ||
          (block.type === "thinking" && (block.thinking.length > 0 || block.redacted === true))) {
        return [{ ...block, contentIndex }];
      }
      return [];
    });
    if (!content.length) return;
    try {
      // Keep the original stream indices so the desktop can reconcile live and stored rows.
      const { id, timestamp, api, provider, model, usage } = message;
      const partial: RuntimeMessage = { id, timestamp, api, provider, model, usage, role: "assistant", stopReason, content };
      const receipt = await this.appendMessage(job.session_id, partial, "assistant_partial", job.job_id);
      if (receipt) streamer?.messagePersisted(partial, "assistant_partial", receipt);
    } catch (error) {
      this.logger.warn("assistant_partial_persist_failed", { message_id: message.id, error });
    }
  }

  private readonly active = new Set<RuntimeHandle>();
  private readonly subscriptions: {
    [K in keyof RuntimeEventMap]: Set<{ handler: RuntimeEventHandler<K> }>;
  } = { before_turn: new Set(), before_model_step: new Set() };
  private started = false;

  constructor(private readonly options: TypeScriptAgentRuntimeOptions) {
    this.logger = options.logger ?? createLogger("runtime");
  }

  on<K extends keyof RuntimeEventMap>(type: K, handler: RuntimeEventHandler<K>): () => void {
    const subscriptions = this.subscriptions[type];
    const subscription = { handler };
    subscriptions.add(subscription);
    return () => { subscriptions.delete(subscription); };
  }

  private async emitTurnEvent<K extends keyof RuntimeEventMap>(
    event: RuntimeEventMap[K] & { readonly type: K }, context: RuntimeTurnEventContext,
  ): Promise<void> {
    const subscriptions = this.subscriptions[event.type];
    for (const subscription of [...subscriptions]) {
      if (context.signal.aborted) break;
      if (!subscriptions.has(subscription)) continue;
      try {
        await subscription.handler(event, context);
      } catch (error) {
        this.logger.warn("runtime_event_handler_failed", { event: event.type, error });
      }
    }
  }

  async start(): Promise<void> {
    if (this.started) return;
    await this.options.store.start();
    const startedServices: NonNullable<TypeScriptAgentRuntimeOptions["services"]> = [];
    try {
      for (const service of this.options.services ?? []) {
        await service.start(this.options.tools);
        startedServices.push(service);
      }
    } catch (cause) {
      await Promise.allSettled(startedServices.reverse().map((service) => service.stop()));
      await this.options.store.stop();
      throw cause;
    }
    this.started = true;
  }

  async stop(): Promise<void> {
    if (!this.started) return;
    await Promise.allSettled([...this.active].map(async (handle) => {
      if (!handle.signal.aborted) this.logger.warn("runtime stopped with active turn");
    }));
    await this.options.sessionTitles?.stop();
    const stopped = await Promise.allSettled([...(this.options.services ?? [])].reverse().map((service) => service.stop()));
    for (const result of stopped) if (result.status === "rejected") this.logger.error("runtime_service_stop_failed", { error: result.reason });
    await this.options.workspaceInstances?.disposeAll("runtime_stop");
    await this.options.store.stop();
    this.started = false;
  }

  async runTurn(job: AgentJob, handle: RuntimeHandle): Promise<TurnOutcome> {
    return runWithLogContext({
      session_id: job.session_id,
      turn_id: job.job_id,
      response_route_id: job.response_route_id,
      message_id: job.message_id,
    }, async () => {
      const outcome = await this.runTurnInContext(job, handle);
      if (outcome.status === "cancelled" && handle.cancelReason === "user_stop") {
        try {
          await this.appendMessage(job.session_id, turnAbortedMessage(), "turn_aborted", job.job_id);
        } catch (error) {
          this.logger.warn("turn_aborted_context_persist_failed", { error });
        }
      }
      await this.options.store.appendTurnEnd(job.session_id, job.job_id, outcome.status);
      await this.notifySessionChanged(job.session_id, "messages");
      return outcome;
    });
  }

  private async runTurnInContext(job: AgentJob, handle: RuntimeHandle): Promise<TurnOutcome> {
    if (!this.started) throw new Error("runtime is not started");
    const session = await this.options.store.getSession(job.session_id);
    if (!session) throw new Error(`session not found: ${job.session_id}`);
    const requestedWorkspace = workspaceContextFrom(job.workspace);
    if (!sameWorkspaceContext(session.workspace, requestedWorkspace)) {
      throw new Error(`job workspace does not match session: ${job.session_id}`);
    }
    const workspace = assertWorkspaceAvailable(session.workspace);
    const executionPaths = this.options.executionPaths ?? new ExecutionPaths(join(process.cwd(), "var"));
    const configuredProvider = this.options.providerManager?.acquire(session.model_selection);
    const providerSnapshot = configuredProvider ? { ...configuredProvider, provider: configuredProvider.provider.captureForTurn?.() ?? configuredProvider.provider } : undefined;
    let titleRequested = false;
    const provider = providerSnapshot?.provider ?? this.options.provider;
    if (!provider) throw new Error("runtime provider is not configured");
    const statistics = new TurnStatistics({
      directory: workspace.directory,
      onError: error => this.logger.warn("turn_statistics_failed", { error }),
    });
    const descriptor = providerSnapshot?.descriptor;
    const metricSource = String(job.source.platform ?? "").trim() === "desktop" ? job.source : session.source;
    const sourceExtra = metricSource.extra !== null && typeof metricSource.extra === "object" &&
      !Array.isArray(metricSource.extra) ? metricSource.extra as JsonObject : {};
    const observer = new RuntimeTurnObserver();
    const wireTraceTurn = this.options.wireTraceController?.startTurn(job.session_id, job.job_id);
    const contextWindowTokens = descriptor?.contextWindowTokens ?? this.options.contextWindowTokens ?? this.options.display?.contextWindowTokens;
    const midConvo = descriptor?.apiStyle === "openai_responses" && descriptor.compat?.supportsMidConvoSystemMessages === true;
    const inlineTools = midConvo && descriptor.compat?.supportsAdditionalTools === true;
    const promptCapabilities = { midConvo, inlineTools, currentMcpDirectory: undefined as string | undefined };
    const contextPipeline = new ContextPipeline({
      promptCapabilities,
      provider,
      store: this.options.store,
      ...(contextWindowTokens === undefined ? {} : { contextWindowTokens }),
      ...(descriptor?.apiStyle === "google_generative_ai" ? { reserveTokens: descriptor.maxTokens } : {}),
    });
    const turnPlatform = String(job.source.platform ?? session.source.platform ?? "").trim();
    const userIdentity = { platform: turnPlatform, userId: String(job.user_id ?? "") };
    const finalAnswerStreamer = job.response_route_id && job.response_stream
      ? new FinalAnswerStreamer({
          sessionId: job.session_id,
          turnId: job.job_id,
          responseRouteId: job.response_route_id,
          showToolInput: turnPlatform === "desktop",
          emit: (request) => this.emitBestEffort(request, "stream"),
          ...(turnPlatform === "desktop" && this.options.emitter.desktopStream
            ? { emitDesktopBatch: (request) => this.emitDesktopStreamBestEffort(request) }
            : {}),
          ...(this.options.display ? {
            model: descriptor?.model ?? this.options.display.model,
            contextWindowTokens: descriptor?.contextWindowTokens ?? this.options.display.contextWindowTokens,
          } : {}),
          toolUseMode: job.response_stream.tool_use_mode,
        })
      : undefined;
    const appendTurnMessage = async (message: RuntimeMessage, reason: string, title?: string, toolDisplay?: ToolResultDisplay) => {
      const receipt = await this.appendMessage(job.session_id, message, reason, job.job_id, title, toolDisplay);
      if (receipt) finalAnswerStreamer?.messagePersisted(message, reason, receipt);
    };
    this.active.add(handle);
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let cacheCreationTokens = 0;
    let apiCalls = 0;
    let toolCalls = 0;
    let typingStarted = false;
    let workspaceLease: Awaited<ReturnType<RuntimeWorkspaceInstanceProvider["acquire"]>> | undefined;
    let sessionTools: Awaited<ReturnType<NonNullable<TypeScriptAgentRuntimeOptions["acquireSessionTools"]>>> | undefined;
    const startedAt = Date.now() / 1_000;
    const emittedArtifactPaths = new Set<string>();
    let displayEpoch: string | undefined;
    let displayMeasurement: import("./context-meter").ContextMeasurement | undefined;
    const saveDisplay = async (measurement = displayMeasurement): Promise<void> => {
      if (!measurement || !displayEpoch) return;
      displayMeasurement = measurement;
      try {
        await this.options.store.saveContextDisplay?.(job.session_id, displayEpoch, {
          version: 1, turn_id: job.job_id, updated_at: Date.now(),
          model: descriptor?.model ?? this.options.display?.model ?? "",
          context_tokens: measurement.tokens, context_window_tokens: measurement.contextWindowTokens,
          context_source: measurement.source,
          ...(measurement.breakdown && { context_breakdown: measurement.breakdown }),
          input_tokens: inputTokens, output_tokens: outputTokens,
          cache_read_input_tokens: cacheReadTokens, cache_creation_input_tokens: cacheCreationTokens,
        });
      } catch (error) { this.logger.warn("context_display_persist_failed", { error }); }
    };
    const uploadOwner = normalizeUsageOwner(this.options.environment?.LXE_USAGE_OWNER);
    let usageRecorded = false;
    const accountedMessages = new Set<string>();
    const accountMessage = (message: AssistantMessage): void => {
      if (accountedMessages.has(message.id)) return;
      accountedMessages.add(message.id);
      const usage = message.usage;
      inputTokens += Math.max(0, Math.trunc(usage.input_tokens));
      outputTokens += Math.max(0, Math.trunc(usage.output_tokens));
      cacheReadTokens += Math.max(0, Math.trunc(usage.cache_read_input_tokens ?? 0));
      cacheCreationTokens += Math.max(0, Math.trunc(usage.cache_creation_input_tokens ?? 0));
      if (usage.status !== "unreported") finalAnswerStreamer?.updateUsage(usage);
    };
    const accountContext = (result: ContextCompactionResult): void => {
      const usage: TurnUsageTotals = {
        input: inputTokens,
        output: outputTokens,
        cacheRead: cacheReadTokens,
        cacheCreation: cacheCreationTokens,
      };
      addUsage(usage, result.usage);
      inputTokens = usage.input;
      outputTokens = usage.output;
      cacheReadTokens = usage.cacheRead;
      cacheCreationTokens = usage.cacheCreation;
      apiCalls += result.apiCalls;
      if (result.apiCalls > 0) finalAnswerStreamer?.updateUsage(result.usage);
    };
    const recordUsage = async (status: TurnOutcome["status"], error?: unknown): Promise<void> => {
      if (usageRecorded) return;
      usageRecorded = true;
      await saveDisplay();
      const elapsedMs = Math.max(0, Math.trunc((Date.now() / 1_000 - startedAt) * 1_000));
      try {
        await this.options.store.recordTurn(job.session_id, {
          upload_owner: uploadOwner,
          credential_source: descriptor?.credentialSource === "cloud" ? "company"
            : descriptor?.credentialSource === "local" ? "personal" : "unknown",
          turn_id: job.job_id,
          started_at: startedAt,
          platform: turnPlatform,
          bot_app_id: String(sourceExtra.bot_app_id ?? job.raw_data.app_id ?? "").trim(),
          bot_id: String(sourceExtra.bot_id ?? "").trim(),
          bot_name: String(sourceExtra.bot_name ?? "").trim(),
          provider: descriptor?.name ?? "custom",
          model: descriptor?.model ?? this.options.display?.model ?? "",
          status,
          elapsed_ms: elapsedMs,
          input_tokens: inputTokens,
          output_tokens: outputTokens,
          cache_read_input_tokens: cacheReadTokens,
          cache_creation_input_tokens: cacheCreationTokens,
          tool_calls: toolCalls,
          api_calls: apiCalls,
          ...statistics.snapshot(),
        });
        await this.notifySessionChanged(job.session_id, "usage");
      } catch (cause) {
        this.logger.warn("turn_usage_persist_failed", { error: cause });
      }
      observer.complete({ status, inputTokens, outputTokens, toolCalls, apiCalls, ...(error === undefined ? {} : { error }) });
    };
    try {
      try { displayEpoch = await this.options.store.beginContextDisplay?.(job.session_id, startedAt * 1_000); }
      catch (error) { this.logger.warn("context_display_begin_failed", { error }); }
      if (descriptor?.credentialSource === "cloud"
        && descriptor.credentialRevision
        && String(this.options.environment?.LXE_MANAGED_LLM_INVALID_REVISION ?? "").trim().toLowerCase()
          === descriptor.credentialRevision) {
        throw new RuntimeProviderError(
          "managed LLM credential revision is invalid",
          descriptor.name,
          "认证失败",
          false,
          401,
        );
      }
      if (job.response_route_id) {
        typingStarted = await this.typingBestEffort({
          session_id: job.session_id,
          turn_id: job.job_id,
          response_route_id: job.response_route_id,
          operation: "start",
          emit_id: randomUUID().replaceAll("-", ""),
        }, "start");
      }
      await finalAnswerStreamer?.startPreparingContext();
      const toolPlatform = String(job.source.platform ?? "").trim();
      const eventContext: RuntimeTurnEventContext = {
        sessionId: job.session_id, turnId: job.job_id, workspace,
        platform: turnPlatform, toolPlatform, signal: handle.signal,
      };
      await this.emitTurnEvent({ type: "before_turn", userInput: job.user_input }, eventContext);
      sessionTools = await this.options.acquireSessionTools?.(eventContext);
      handle.signal.throwIfAborted();
      const tools = sessionTools?.tools ?? this.options.tools;
      workspaceLease = await this.options.workspaceInstances?.acquire(workspace);
      const skillSnapshot = workspaceLease?.snapshot.skills ?? this.options.skillSnapshot?.(workspace);
      statistics.setSkills(skillSnapshot?.locations ?? {}, skillSnapshot?.modules ?? {}, skillSnapshot?.teamReleases);
      const exposureOptions = typeof this.options.toolExposure === "function"
        ? this.options.toolExposure()
        : this.options.toolExposure;
      const skillNames = skillSnapshot?.names
        ?? (exposureOptions?.allowedSkills ? [...exposureOptions.allowedSkills] : []);
      const toolExposure = tools.createExposureState({
        ...exposureOptions,
        loadedTools: await this.options.store.readLoadedTools(job.session_id),
        onToolsLoaded: tools => this.options.store.appendLoadedTools(job.session_id, job.job_id, tools, handle.signal),
        platform: toolPlatform,
        ...(skillSnapshot ? { allowedSkills: new Set(skillNames), skillLocations: skillSnapshot.locations } : {}),
        onSkillActivated: async (name) => {
          await exposureOptions?.onSkillActivated?.(name);
        },
      });
      const systemPromptContext: SystemPromptContext = {
        platform: turnPlatform,
        toolPlatform,
        provider: descriptor?.name ?? "custom",
        model: descriptor?.model ?? this.options.display?.model ?? "",
        skillPrompt: skillSnapshot?.prompt ?? "",
        workspace,
        ...(workspaceLease ? { workspaceSnapshot: workspaceLease.snapshot } : {}),
      };
      const prompt = typeof this.options.systemPrompt === "function"
        ? this.options.systemPrompt(systemPromptContext)
        : this.options.systemPrompt;
      const baseSystem = typeof prompt === "string" ? prompt : prompt.text;
      const readMcpDirectory = () => sessionTools?.mcpServerDirectory() ?? this.options.mcpServerDirectory?.(systemPromptContext);
      let directory = readMcpDirectory();
      const sections = {
        skills: typeof prompt === "string" ? 0 : estimateTokens(prompt.skills),
        workspaceInstructions: typeof prompt === "string" ? 0 : estimateTokens(prompt.workspaceInstructions),
        isMcpTool: (name: string) => tools.definition(name)?.source === "mcp",
        get directory() { return directory; },
        additionalTokens: 0,
      };
      let systemPrompt = withMcpDirectory(baseSystem, directory);
      const fingerprintFor = (toolSchemas: ReturnType<typeof toolExposure.schemas>, isLastStep: boolean) => contextFingerprint({
          provider: systemPromptContext.provider, model: systemPromptContext.model,
          api: descriptor?.apiStyle, endpoint: descriptor?.baseURL,
          thinkingStyle: descriptor?.thinkingStyle, thinkingEnabled: descriptor?.thinkingEnabled,
          thinkingEffort: descriptor?.thinkingEffort, thinkingBudget: descriptor?.thinkingBudgetTokens,
          thinkingDisplay: descriptor?.thinkingDisplay, supportsVision: descriptor?.supportsVision,
          maxTokens: descriptor?.maxTokens, toolStream: descriptor?.toolStream,
          ...(midConvo ? { promptCapabilities: { midConvo, inlineTools } } : {}),
          system: systemPrompt, tools: toolSchemas, toolChoice: isLastStep ? "none" : "auto",
        });
      const turnContext: RuntimeTurnContextRecord = {
        ...(session.model_selection_version === undefined ? {} : { model_selection_version: session.model_selection_version }),
        turn_id: job.job_id,
        job_kind: job.job_kind,
        provider: descriptor?.name ?? "custom",
        model: descriptor?.model ?? this.options.display?.model ?? "",
        credential_source: descriptor?.credentialSource ?? "local",
        effort: descriptor?.thinkingEffort ?? "",
        thinking_enabled: descriptor?.thinkingEnabled ?? false,
        provider_generation: providerSnapshot?.generation ?? 0,
        context_window_tokens: contextWindowTokens ?? DEFAULT_CONTEXT_WINDOW_TOKENS,
        ts: Date.now() / 1_000,
      };
      await this.options.store.appendTurnContext(job.session_id, turnContext);
      let messages = await this.options.store.loadMessages(job.session_id);
      const titleInput = job.user_content_blocks?.length
        ? job.user_content_blocks.filter(block => block.type === "text").map(block => String(block.text ?? "")).join(" ") : job.user_input;
      const userContent: RuntimeMessageContent = prepareUserContent(job.user_input, job.user_content_blocks);
      const userMessage: RuntimeMessage = { role: "user", content: withTurnContext(userContent, job.diagnostics), message_id: job.message_id, ...(typeof job.raw_data.client_message_id === "string" ? { client_message_id: job.raw_data.client_message_id } : {}) };
      if (directory !== undefined && latestPromptState(messages).mcpDirectory !== directory) {
        userMessage.promptState = { mcpDirectory: directory };
      }
      const loadInvokedSkills = async (names: readonly string[], seen = new Set<string>()): Promise<RuntimeMessage[]> => {
        const injected = new Map<string, RuntimeMessage>();
        for (const name of names) {
          if (seen.has(name) || !toolExposure.allowsSkill(name)) continue;
          const skill = await this.options.resolveInvokedSkill?.(name, workspace);
          handle.signal.throwIfAborted();
          if (!skill) continue;
          await toolExposure.activateSkill(name);
          seen.add(name);
          injected.set(name, { role: "user", runtimeContextKind: "skill_invocation", content: renderInvokedSkill(skill), invoked_skills: [name] });
        }
        for (const name of injected.keys()) statistics.recordUse(name, "explicit");
        return [...injected.values()];
      };
      const instructions = await loadInvokedSkills(invokedSkillNames(job.user_input)).catch(async error => {
        // Keep the submitted input in history when skill selection or loading fails.
        await appendTurnMessage(userMessage, "turn_input", titleInput);
        throw error;
      });
      if (instructions.length) userMessage.invoked_skills = instructions.flatMap(item => item.role === "user" ? item.invoked_skills ?? [] : []);
      messages = groupInvokedSkillMessages([...messages, userMessage, ...instructions]);
      const firstTools = !inlineTools && (this.options.maxSteps ?? DEFAULT_MAX_STEPS) <= 1 ? [] : toolExposure.schemas();
      const initialMeasurement = contextPipeline.measure(systemPrompt, cleanCanonicalMessages(messages), firstTools,
        fingerprintFor(firstTools, (this.options.maxSteps ?? DEFAULT_MAX_STEPS) <= 1), sections);
      observer.start({
        measurement: initialMeasurement,
        jobKind: job.job_kind,
        provider: descriptor?.name ?? "custom",
        model: descriptor?.model ?? this.options.display?.model ?? "",
        messageTurns: messages.filter((message) => message.role === "user").length,
        systemTokens: estimateTokens(systemPrompt),
        messageTokens: estimateTokens(messages),
        contextCapacity: contextWindowTokens ?? DEFAULT_CONTEXT_WINDOW_TOKENS,
      });
      await appendTurnMessage(userMessage, "turn_input", titleInput);
      for (const instruction of instructions) await appendTurnMessage(instruction, "skill_invocation");
      await saveDisplay(initialMeasurement);
      await finalAnswerStreamer?.updateContext(initialMeasurement);
      if (job.user_content_blocks.some((block) => block.type === "local_file")) {
        await this.notifySessionChanged(job.session_id, "attachments");
      }

      const appendSteering = async (): Promise<number> => {
        let appended = 0;
        const seen = new Set<string>();
        for (const steering of handle.drainSteering()) {
          const text = String(steering.text ?? "").trim();
          const blocks = steering.user_content_blocks ?? [];
          if (!text && !blocks.length) continue;
          const instructions = await loadInvokedSkills(invokedSkillNames(text), seen);
          const message: RuntimeMessage = { role: "user", content: prepareUserContent(text, blocks),
            ...(steering.message_id ? { message_id: steering.message_id } : {}),
            ...(steering.client_message_id ? { client_message_id: steering.client_message_id } : {}),
            ...(instructions.length ? { invoked_skills: instructions.flatMap(item => item.role === "user" ? item.invoked_skills ?? [] : []) } : {}) };
          messages.push(...groupInvokedSkillMessages([message, ...instructions]));
          await appendTurnMessage(message, "steering");
          if (blocks.some(block => block.type === "local_file")) await this.notifySessionChanged(job.session_id, "attachments");
          for (const instruction of instructions) await appendTurnMessage(instruction, "skill_invocation");
          appended += 1;
        }
        return appended;
      };

      const maxSteps = Math.max(1, Math.trunc(this.options.maxSteps ?? DEFAULT_MAX_STEPS));
      await finalAnswerStreamer?.startToolPending();
      for (let step = 0; step < maxSteps; step += 1) {
        await finalAnswerStreamer?.startPreparingContext();
        if (isCancelled(handle)) {
          await finalAnswerStreamer?.cancel();
          await recordUsage("cancelled");
          return this.outcome("cancelled", "", inputTokens, outputTokens, toolCalls);
        }
        await appendSteering();
        await this.emitTurnEvent({ type: "before_model_step", step }, eventContext);
        handle.signal.throwIfAborted();
        const isLastStep = step === maxSteps - 1;
        let toolSchemas = firstTools;
        let fingerprint = "";
        const snapshotToolsAndDirectory = () => {
          directory = readMcpDirectory();
          promptCapabilities.currentMcpDirectory = directory;
          systemPrompt = withMcpDirectory(baseSystem, directory);
          toolSchemas = isLastStep && !inlineTools ? [] : toolExposure.schemas();
          fingerprint = fingerprintFor(toolSchemas, isLastStep);
        };
        const updateContext = async () => {
          const measurement = contextPipeline.measure(systemPrompt, messages, toolSchemas, fingerprint, sections);
          observer.measurement(measurement);
          await saveDisplay(measurement);
          await finalAnswerStreamer?.updateContext(measurement);
          return measurement;
        };
        const captureCurrentEnvironment = async () => {
          const current = await this.options.store.getSession(job.session_id);
          if (!current || !sameWorkspaceContext(current.workspace, workspace)) throw new Error("Session workspace changed before model request");
          const policy = this.options.permissionPolicy.resolve(current);
          return captureEnvironment({ ...systemPromptContext, artifactRoot: workspaceArtifactRoot(workspace.directory),
            permissions: permissionEnvironment(policy, executionPaths, this.options.approvalAvailable === true && job.source.platform === "desktop"),
            ...(this.options.userSkillsRoot ? { userSkillsRoot: this.options.userSkillsRoot } : {}) });
        };
        const prepareRequestContext = async () => {
          let snapshot = await captureCurrentEnvironment();
          let environment = environmentMessage(snapshot);
          sections.additionalTokens = estimateTokens({ role: environment.role, content: environment.content });
          const prepared = await contextPipeline.prepare({
            sessionId: job.session_id,
            messages,
            systemPrompt,
            toolSchemas,
            signal: handle.signal,
            userIdentity,
            trigger: "pre_call",
            onCompactionStart: () => finalAnswerStreamer?.startCompactingContext(),
            contextFingerprint: fingerprint,
            additionalContextTokens: sections.additionalTokens,
          });
          accountContext(prepared);
          observer.context(prepared);
          messages = prepared.messages;
          if (prepared.failureReason) {
            throw new ContextCompactionError(prepared.failureReason, prepared.afterTokens, prepared.providerError);
          }
          if (prepared.hardLimitExceeded) {
            throw new ContextOverflowError(prepared.afterTokens, contextPipeline.hardLimitTokens);
          }
          // Summarization can span midnight; refresh the clock after it finishes.
          snapshot = await captureCurrentEnvironment();
          environment = environmentMessage(snapshot);
          if (environmentChanged(messages, snapshot)) {
            const tokens = contextPipeline.measure(systemPrompt, [...messages, environment], toolSchemas, fingerprint).tokens;
            if (tokens > contextPipeline.hardLimitTokens) throw new ContextOverflowError(tokens, contextPipeline.hardLimitTokens);
            await appendTurnMessage(environment, "environment_context");
            messages.push(environment);
            observer.context({ ...prepared, afterTokens: tokens });
          }
          return updateContext();
        };
        let providerAttemptOrdinal = 0;
        const invokeProvider = async (maximumAttempts = DEFAULT_PROVIDER_ATTEMPTS): Promise<AssistantMessage> => {
          let lastError: unknown;
          for (let attempt = 1; attempt <= maximumAttempts; attempt += 1) {
            snapshotToolsAndDirectory();
            const input = await prepareRequestContext();
            providerAttemptOrdinal += 1;
            apiCalls += 1;
            const attemptObserver = observer.providerAttempt(
              step + 1,
              providerAttemptOrdinal,
              descriptor?.name ?? "custom",
              descriptor?.model ?? this.options.display?.model ?? "",
            );
            const wireTrace = wireTraceTurn?.startProviderAttempt({
              step,
              attempt: providerAttemptOrdinal,
              provider: descriptor?.name ?? "custom",
              model: descriptor?.model ?? this.options.display?.model ?? "",
              endpoint: descriptor ? providerEndpointUrl(descriptor) : "",
              timeoutMs: descriptor?.requestIdleTimeoutMs ?? 0,
            });
            let streamed: AssistantMessage | undefined;
            try {
              await finalAnswerStreamer?.startWaitingModel();
              const request: RuntimeProviderRequest = {
                inputTokenEstimate: input.tokens,
                system: midConvo
                  ? withMcpDirectory(baseSystem, directoryRevisions(messages)[0]?.directory ?? directory)
                  : systemPrompt,
                ...(midConvo && directory !== undefined ? { currentMcpDirectory: directory } : {}),
                messages: structuredClone(messages),
                tools: toolSchemas,
                toolChoice: isLastStep ? "none" : "auto",
                signal: handle.signal,
                userIdentity,
                ...(wireTrace ? { wireTrace } : {}),
                onEvent: async event => {
                  if (event.type === "done") {
                    streamed = undefined;
                    accountMessage(event.message);
                  } else if (event.type === "error") {
                    streamed = event.error;
                    accountMessage(event.error);
                  } else {
                    streamed = event.partial;
                  }
                  attemptObserver.stream(event);
                  if (!isCancelled(handle)) await finalAnswerStreamer?.pushEvent(event);
                },
              };
              const requestId = randomUUID();
              if (!titleRequested && providerSnapshot) {
                titleRequested = true;
                this.options.sessionTitles?.onMainRequest(job.session_id, job.message_id || job.job_id, providerSnapshot, userIdentity);
              }
              let requestImagesOmitted = false;
              const response = structuredClone(await provider.turn({ ...request,
                onRequestImagesOmitted: () => { requestImagesOmitted = true; },
              }));
              delete response.contextTokenAnchor;
              const usage = response.usage;
              const actualInput = usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
              if (!requestImagesOmitted && !isCancelled(handle) && ["stop", "length", "toolUse"].includes(response.stopReason) &&
                usage.status === "complete" && [usage.input_tokens, usage.output_tokens, usage.cache_read_input_tokens ?? 0, usage.cache_creation_input_tokens ?? 0]
                  .every(value => Number.isSafeInteger(value) && value >= 0) && Number.isSafeInteger(actualInput) && actualInput > 0 &&
                (!response.responseModel || response.responseModel === systemPromptContext.model)) {
                response.contextTokenAnchor = { version: 1, requestId, fingerprint, estimatedInput: input.estimatedTokens, actualInput };
              }
              accountMessage(response);
              attemptObserver.succeed(response);
              return response;
            } catch (error) {
              const aborted = isCancelled(handle) || (error instanceof DOMException && error.name === "AbortError");
              if (streamed) {
                await this.persistPartialReply(job, streamed, aborted || streamed.stopReason === "aborted" ? "aborted" : "error", finalAnswerStreamer);
              }
              if (aborted) {
                attemptObserver.cancel();
                throw error;
              }
              if (isContextOverflowError(error)) {
                attemptObserver.fail(error, false);
                throw error;
              }
              const delayMs = attempt < maximumAttempts ? providerRetryDelayMs(error, attempt) : undefined;
              lastError = error;
              attemptObserver.fail(error, delayMs !== undefined, delayMs);
              if (delayMs === undefined) throw error;
              await waitForProviderRetry(delayMs, handle.signal);
            }
          }
          throw lastError ?? new Error("provider request failed");
        };
        let response;
        try {
          response = await invokeProvider();
        } catch (error) {
          if (!isContextOverflowError(error)) throw error;
          await finalAnswerStreamer?.startPreparingContext();
          const overflow = await contextPipeline.prepare({
            sessionId: job.session_id,
            messages,
            systemPrompt,
            toolSchemas,
            signal: handle.signal,
            userIdentity,
            trigger: "overflow",
            onCompactionStart: () => finalAnswerStreamer?.startCompactingContext(),
            contextFingerprint: fingerprint,
          });
          accountContext(overflow);
          observer.context(overflow);
          messages = overflow.messages;
          if (overflow.failureReason) {
            throw new ContextCompactionError(overflow.failureReason, overflow.afterTokens, overflow.providerError);
          }
          if (!overflow.compacted || overflow.hardLimitExceeded) throw error;
          response = await invokeProvider(1);
        }
        const calls = response.stopReason === "toolUse" ? toolCallBlocks(response.content) : [];
        const forcedLastStepReply = isLastStep && calls.length > 0
          ? textContent(response.content) || MAX_STEP_REPLY
          : "";
        const responseText = forcedLastStepReply || textContent(response.content);
        const assistant: AssistantMessage = forcedLastStepReply
          ? { ...response, stopReason: "stop", content: [{ type: "text", text: forcedLastStepReply }] }
          : response;
        if (inlineTools && !sameTools(latestPromptState(messages).tools, toolSchemas)) {
          assistant.promptState = { tools: structuredClone(toolSchemas) };
        }
        if (directory !== undefined && latestPromptState(messages).mcpDirectory !== directory) {
          assistant.promptState = { ...assistant.promptState, mcpDirectory: directory };
        }
        if (finalAnswerStreamer && turnPlatform === "desktop" && this.options.emitter.desktopStream) {
          finalAnswerStreamer.reconcileGeneration(assistant);
        }
        messages.push(assistant);
        await appendTurnMessage(assistant, "assistant_response");
        await updateContext();
        if ((calls.length === 0 || isLastStep) && isCancelled(handle)) {
          throw new DOMException("Aborted", "AbortError");
        }
        // A final model response does not end the turn while steering is waiting.
        // Leave the queue intact at the step limit for the scheduler's existing fallback.
        if (calls.length === 0 && !isLastStep
          && response.stopReason !== "error" && response.stopReason !== "aborted"
          && await appendSteering() > 0) {
          finalAnswerStreamer?.completeModelResponse(responseText, false, response.id);
          continue;
        }
        finalAnswerStreamer?.completeModelResponse(responseText, calls.length === 0 || isLastStep, response.id);
        if (calls.length === 0 || isLastStep) {
          const reply = responseText;
          const streamDelivered = finalAnswerStreamer ? await finalAnswerStreamer.finish(reply) : false;
          if (reply && job.response_route_id && !streamDelivered) {
            if (finalAnswerStreamer) await this.emitStreamFallback(job, reply, "final");
            else await this.emitBestEffort(this.finalRequest(job, reply), "final");
          }
          if (!isCancelled(handle)) {
            try {
              const postTurn = await contextPipeline.postTurn({
                toolSchemas, contextFingerprint: fingerprint,
                sessionId: job.session_id,
                messages,
                systemPrompt,
                signal: handle.signal,
                userIdentity,
              });
              accountContext(postTurn);
              observer.context(postTurn);
              messages = postTurn.messages;
              await updateContext();
              if (postTurn.failureReason) {
                throw new ContextCompactionError(postTurn.failureReason, postTurn.afterTokens, postTurn.providerError);
              }
              if (postTurn.hardLimitExceeded) {
                this.logger.warn("post-turn context remains over hard limit", {
                  session_id: job.session_id,
                  estimated_tokens: postTurn.afterTokens,
                });
              }
            } catch (error) {
              if (!isCancelled(handle)) this.logger.warn("post-turn context maintenance failed", {
                session_id: job.session_id,
                error,
              });
            }
          }
          await recordUsage("completed");
          return this.outcome("completed", reply, inputTokens, outputTokens, toolCalls);
        }

        const resultSlots: Array<ToolResultBlock | undefined> = new Array(calls.length);
        const displays = new Map<string, ToolResultDisplay>();
        const appendToolResults = async (blocks: ToolResultBlock[], reason: string) => {
          for (const block of blocks) {
            const message: RuntimeMessage = { role: "tool", content: [block] };
            await appendTurnMessage(message, reason, undefined, displays.get(block.tool_call_id));
            messages.push(message);
          }
        };
        const orderedResults = (): ToolResultBlock[] =>
          resultSlots.filter((result): result is ToolResultBlock => result !== undefined);
        const executeToolCall = async (call: ToolCallBlock, callIndex: number): Promise<void> => {
          toolCalls += 1;
          const startedToolAt = Date.now();
          const definition = tools.definition(call.name);
          statistics.observe(call.name, call.arguments, definition?.source !== "mcp");
          observer.toolStarted(step + 1, call.name, call.id);
          await finalAnswerStreamer?.pushToolStart(call);
          let toolStatus: "success" | "error" = "success";
          let toolDisplayStatus: import("@lxe/protocol").ToolStepStatus = "success";
          let toolDisplayOutput: ToolDisplayOutput | undefined;
          let execId: string | undefined;
          try {
            const currentSession = await this.options.store.getSession(job.session_id);
            if (!currentSession || !sameWorkspaceContext(currentSession.workspace, workspace)) throw new Error("Session workspace changed before tool execution");
            const executionPolicy = this.options.permissionPolicy.resolve(currentSession);
            const toolContext = {
              executionPolicy,
              handle,
              platform: toolPlatform,
              session_id: job.session_id,
              response_route_id: job.response_route_id,
              turn_id: job.job_id,
              tool_call_id: call.id,
              exposureState: toolExposure,
              recordMediaUsage: (record: MediaUsageRecord) => this.options.store.recordMediaUsage?.({ ...record, upload_owner: uploadOwner }),
              skill_names: skillNames,
              workspace,
              ...(workspaceLease ? { workspaceSearch: workspaceLease.search } : {}),
            };
            let executed: ToolExecutionResult;
            try {
              executed = await tools.execute(call.name, call.arguments, toolContext);
            } catch (cause) {
              if (!(cause instanceof ToolOutputError)) throw cause;
              toolStatus = "error";
              executed = { content: cause.content };
            }
            const normalizedImages = await normalizeToolResultImages(executed.content, handle.signal);
            const result = { ...executed, content: normalizedImages.content };
            for (const failure of normalizedImages.failures) {
              this.logger.warn("tool_image_processing_failed", { tool: call.name, tool_call_id: call.id, image_index: failure.imageIndex, error: failure.error });
            }
            if (result.state_patch && Object.keys(result.state_patch).length > 0) {
              await this.options.store.patchSessionState(job.session_id, result.state_patch);
            }
            if (result.files?.length && job.response_route_id) {
              for (const value of result.files) {
                const path = String(value ?? "").trim();
                if (!path || emittedArtifactPaths.has(path)) continue;
                if (!isAbsolute(path)) throw new Error("tool file path must be absolute");
                await this.options.emitter.emit({
                  session_id: job.session_id,
                  turn_id: job.job_id,
                  response_route_id: job.response_route_id,
                  content: "",
                  thinking: "",
                  redacted_thinking_count: 0,
                  thinking_elapsed_ms: 0,
                  tool_pending: false,
                  tool_elapsed_ms: Date.now() - startedToolAt,
                  tool_steps: [],
                  files: [path],
                  emit_kind: "tool",
                  emit_id: randomUUID().replaceAll("-", ""),
                  stream_type: "",
                  state: "",
                  seq: 0,
                });
                await this.options.store.appendArtifact(job.session_id, {
                  artifact_id: randomUUID().replaceAll("-", ""),
                  turn_id: job.job_id,
                  tool_call_id: call.id,
                  path,
                  name: basename(path),
                  ts: Date.now() / 1_000,
                });
                emittedArtifactPaths.add(path);
                await this.notifySessionChanged(job.session_id, "artifacts");
              }
            }
            resultSlots[callIndex] = {
              type: "tool_result",
              tool_call_id: call.id,
              content: result.content,
              ...(toolStatus === "error" ? { is_error: true } : {}),
            };
            toolDisplayStatus = result.display_status ?? toolStatus;
            execId = result.display_exec_id;
            toolDisplayOutput = { content: result.content };
            if (call.name === "read" && definition?.source !== "mcp" && result.image_view
              && !isCancelled(handle) && toolDisplayStatus === "success"
              && result.content.some((block) => block.type === "image")) {
              const view = { ...result.image_view,
                view_id: `iv_${Buffer.from(JSON.stringify([job.job_id, call.id])).toString("base64url")}`,
                turn_id: job.job_id, tool_call_id: call.id, ts: Date.now() / 1_000,
              };
              try {
                await this.options.store.appendImageView(job.session_id, view, result.content.find(block => block.type === "image"));
                toolDisplayOutput.image_view = { view_id: view.view_id, name: view.name, media_type: view.media_type };
              } catch (error) {
                this.logger.warn("image_view_persistence_failed", { session_id: job.session_id, tool_call_id: call.id, error });
              }
            }
          } catch (cause) {
            toolStatus = "error";
            toolDisplayStatus = "error";
            const unknownFailure = unknownToolFailureDetails(call.name, cause);
            let displayMessage = unknownFailure.observed_message;
            let modelMessage = JSON.stringify(unknownFailure, null, 2);
            if (cause instanceof ToolExecutionError) {
              displayMessage = cause.message;
              modelMessage = cause.modelContent();
            }
            toolDisplayOutput = { content: displayMessage };
            resultSlots[callIndex] = {
              type: "tool_result",
              tool_call_id: call.id,
              content: modelMessage,
              is_error: true,
            };
          } finally {
            const durationMs = Date.now() - startedToolAt;
            statistics.finish(call.name, durationMs, toolStatus === "error");
            observer.toolCompleted(step + 1, call.name, call.id, toolStatus, durationMs);
            const displayStep = conversationToolStep(call.id, call.name, call.arguments, toolDisplayStatus, durationMs, toolDisplayOutput);
            const { id, status, duration_ms, result_block, error_block } = displayStep;
            displays.set(id, { id, status, duration_ms, ...(execId ? { exec_id: execId } : {}),
              ...(result_block ? { result_block } : {}), ...(error_block ? { error_block } : {}) });
            await finalAnswerStreamer?.pushToolFinish(call, toolDisplayStatus, durationMs, toolDisplayOutput, displayStep);
          }
        };

        for (let callIndex = 0; callIndex < calls.length;) {
          if (isCancelled(handle)) {
            for (let pendingIndex = callIndex; pendingIndex < calls.length; pendingIndex += 1) {
              const pending = calls[pendingIndex]!;
              resultSlots[pendingIndex] = {
                type: "tool_result",
                tool_call_id: pending.id,
                content: "Tool execution cancelled before dispatch.",
                is_error: true,
              };
            }
            await appendToolResults(orderedResults(), "tool_results_cancelled");
            await updateContext();
            await finalAnswerStreamer?.cancel();
            await recordUsage("cancelled");
            return this.outcome("cancelled", "", inputTokens, outputTokens, toolCalls);
          }
          const parallel = tools.definition(calls[callIndex]!.name)?.supportsParallelCalls === true;
          let waveEnd = callIndex + 1;
          if (parallel) {
            while (waveEnd < calls.length
              && tools.definition(calls[waveEnd]!.name)?.supportsParallelCalls === true) {
              waveEnd += 1;
            }
          }
          await Promise.all(calls.slice(callIndex, waveEnd).map((call, offset) =>
            executeToolCall(call, callIndex + offset)));
          callIndex = waveEnd;
        }
        const trimmedResults = trimToolResultBlocks(orderedResults(), contextPipeline.toolResultMaxTokens).results;
        await appendToolResults(trimmedResults, "tool_results");
        await updateContext();
      }
      const reply = MAX_STEP_REPLY;
      const terminal: RuntimeMessage = { role: "assistant", content: [{ type: "text", text: reply }] };
      messages.push(terminal);
      await appendTurnMessage(terminal, "assistant_max_steps");
      const streamDelivered = finalAnswerStreamer ? await finalAnswerStreamer.finish(reply) : false;
      if (job.response_route_id && !streamDelivered) {
        if (finalAnswerStreamer) await this.emitStreamFallback(job, reply, "final");
        else await this.emitBestEffort(this.finalRequest(job, reply), "final");
      }
      await recordUsage("completed");
      return this.outcome("completed", reply, inputTokens, outputTokens, toolCalls);
    } catch (cause) {
      if (isCancelled(handle) || (cause instanceof DOMException && cause.name === "AbortError")) {
        await finalAnswerStreamer?.cancel();
        await recordUsage("cancelled");
        return this.outcome("cancelled", "", inputTokens, outputTokens, toolCalls);
      }
      const message = cause instanceof RuntimeProviderError
        ? cause.userMessage
        : cause instanceof Error ? cause.message : String(cause);
      if (cause instanceof RuntimeProviderError
        && cause.statusCode === 401
        && cause.category === "认证失败"
        && descriptor?.credentialSource === "cloud"
        && descriptor.credentialRevision
        && !this.reportedInvalidCredentialRevisions.has(descriptor.credentialRevision)) {
        this.reportedInvalidCredentialRevisions.add(descriptor.credentialRevision);
        try {
          await this.options.onManagedLlmAuthenticationFailure?.(
            descriptor.name,
            descriptor.model,
            descriptor.credentialRevision,
          );
        } catch (error) {
          this.logger.warn("managed_llm_authentication_failure_delivery_failed", { error });
        }
      }
      const reply = `执行失败: ${message}`;
      let receipt: MessageWriteReceipt | void = undefined;
      try {
        receipt = await this.options.store.appendTurnError(job.session_id, job.job_id, reply);
        await this.notifySessionChanged(job.session_id, "messages");
      } catch (persistError) {
        this.logger.warn("turn_error_persist_failed", { error: persistError });
      }
      await recordUsage("error", cause);
      const streamDelivered = finalAnswerStreamer ? await finalAnswerStreamer.fail(reply, receipt ?? undefined) : false;
      if (job.response_route_id && !streamDelivered) {
        if (finalAnswerStreamer) await this.emitStreamFallback(job, reply, "error");
        else await this.emitBestEffort(this.finalRequest(job, reply), "error");
      }
      return this.outcome("error", reply, inputTokens, outputTokens, toolCalls);
    } finally {
      this.options.store.clearPendingImageViews(job.session_id, job.job_id);
      if (typingStarted) {
        await this.typingBestEffort({
          session_id: job.session_id,
          turn_id: job.job_id,
          response_route_id: job.response_route_id,
          operation: "stop",
          emit_id: randomUUID().replaceAll("-", ""),
        }, "stop");
      }
      this.active.delete(handle);
      workspaceLease?.release();
      sessionTools?.release();
    }
  }

  private async emitBestEffort(request: EmitRequest, phase: string): Promise<boolean> {
    try {
      await this.options.emitter.emit(request);
      return true;
    } catch (error) {
      this.logger.warn("outbound delivery failed", {
        phase,
        session_id: request.session_id,
        turn_id: request.turn_id,
        response_route_id: request.response_route_id,
        emit_id: request.emit_id,
        error,
      });
      return false;
    }
  }

  private async emitDesktopStreamBestEffort(
    request: Parameters<NonNullable<RuntimeEmitter["desktopStream"]>>[0],
  ): Promise<boolean> {
    try {
      await this.options.emitter.desktopStream?.(request);
      return true;
    } catch (error) {
      this.logger.warn("desktop stream delivery failed", {
        phase: "stream_delta",
        session_id: request.session_id,
        turn_id: request.turn_id,
        response_route_id: request.response_route_id,
        emit_id: request.emit_id,
        error,
      });
      return false;
    }
  }

  private async emitStreamFallback(job: AgentJob, content: string, phase: "final" | "error"): Promise<boolean> {
    const request = this.finalRequest(job, content);
    const fields = {
      phase,
      session_id: request.session_id,
      turn_id: request.turn_id,
      response_route_id: request.response_route_id,
      emit_id: request.emit_id,
    };
    this.logger.info("stream_fallback_started", fields);
    try {
      await this.options.emitter.emit(request);
      this.logger.info("stream_fallback_completed", fields);
      return true;
    } catch (error) {
      this.logger.warn("stream_fallback_failed", { ...fields, error });
      return false;
    }
  }

  private async typingBestEffort(
    request: Parameters<RuntimeEmitter["typing"]>[0],
    phase: string,
  ): Promise<boolean> {
    try {
      await this.options.emitter.typing(request);
      return true;
    } catch (error) {
      this.logger.warn("typing delivery failed", {
        phase,
        session_id: request.session_id,
        turn_id: request.turn_id,
        response_route_id: request.response_route_id,
        emit_id: request.emit_id,
        error,
      });
      return false;
    }
  }

  private outcome(
    status: TurnOutcome["status"],
    reply: string,
    inputTokens: number,
    outputTokens: number,
    toolCalls: number,
  ): TurnOutcome {
    return { status, reply, input_tokens: inputTokens, output_tokens: outputTokens, tool_calls: toolCalls };
  }

  private finalRequest(job: AgentJob, content: string): EmitRequest {
    return {
      session_id: job.session_id,
      turn_id: job.job_id,
      response_route_id: job.response_route_id,
      content,
      thinking: "",
      redacted_thinking_count: 0,
      thinking_elapsed_ms: 0,
      tool_pending: false,
      tool_elapsed_ms: 0,
      tool_steps: [],
      files: [],
      emit_kind: "final",
      emit_id: randomUUID().replaceAll("-", ""),
      stream_type: "",
      state: "",
      seq: 0,
    };
  }
}

import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import type {
  AgentJob,
  JsonObject,
  SessionWorkspaceRequest,
  WorkspaceContext,
} from "@lxe/protocol";
import type {
  AgentRunTurnResult,
  DesktopConversationActivityPayload,
  DesktopConversationStreamBatch,
} from "@lxe/desktop-protocol";
import { ChannelRegistry, type ChannelAdapter } from "../channels/registry";
import { GatewayEmitter } from "../channels/emitter";
import { FeishuAdapter, type FeishuAdapterOptions } from "../channels/feishu/adapter";
import { FeishuOwnerAccess, FeishuOwnerFile } from "../channels/feishu/owner";
import { GatewayLifecycle } from "./lifecycle";
import { SessionRouter } from "./router";
import { DesktopConversationChannel, LocalConversationController } from "./local-conversation";
import { RunHandle, SessionScheduler, type RuntimePort, type RoutedSteeringMessage } from "./scheduler";
import { SessionBindingStore } from "../state/session-bindings";
import { SessionRuntimeState } from "../state/session-state";
import { SessionStatusCoordinator } from "./session-status";
import type { SessionStatusRequest, SessionRunSummary, SessionStatusSnapshot } from "@lxe/desktop-protocol";
import type { ResponseRoutePatch, ResponseRouteRecord } from "../state/models";

export type DirectRuntimeOutcome = AgentRunTurnResult;

export interface DirectAgentRuntime {
  sessionStatus?(request: SessionStatusRequest): Promise<SessionRunSummary[]>;
  readonly isReady: boolean;
  start(): Promise<void>;
  stop(): Promise<void>;
  runTurn(job: AgentJob, handle: RunHandle): Promise<DirectRuntimeOutcome>;
  cancelTurn?(handle: RunHandle, reason?: "user_stop"): Promise<void>;
  steerTurn?(handle: RunHandle, message: RoutedSteeringMessage): Promise<void>;
}

export interface DirectGatewayStorage {
  ensureSession(request: SessionWorkspaceRequest): Promise<void>;
  upsertResponseRoute(request: JsonObject): Promise<void>;
  getSession(sessionId: string): Promise<{
    session_id: string;
    source: JsonObject;
    workspace: WorkspaceContext;
  } | undefined>;
  getResponseRoute(responseRouteId: string): Promise<ResponseRouteRecord | undefined>;
  patchResponseRoute(responseRouteId: string, update: ResponseRoutePatch): Promise<void>;
}

export interface DirectGatewayCompositionOptions {
  projectRoot: string;
  defaultWorkspace: () => WorkspaceContext;
  bindingsPath?: string;
  environment?: Record<string, string | undefined>;
  storage: DirectGatewayStorage;
  runtime: DirectAgentRuntime;
  bootId?: string;
  channels?: readonly ChannelAdapter[];
  feishu?: Omit<FeishuAdapterOptions, "store" | "hasInflight" | "owner">;
  onRunFailure?: (handle: RunHandle, error: Error) => void;
  onObserverError?: (error: Error) => void;
  onConversationActivity?: (activity: DesktopConversationActivityPayload) => void;
  onSessionStatus?: (snapshot: SessionStatusSnapshot) => void;
  onConversationStreamBatch?: (batch: DesktopConversationStreamBatch) => void;
}

export interface DirectGatewayComposition {
  parts: {
    bindings: SessionBindingStore;
    runtimeState: SessionRuntimeState;
    scheduler: SessionScheduler;
    runtime: DirectAgentRuntime;
    router: SessionRouter;
    conversations: LocalConversationController;
    sessionStatus?: SessionStatusCoordinator;
    channels: ChannelRegistry;
    lifecycle: GatewayLifecycle;
    emitter?: GatewayEmitter;
    /** Present only when the Feishu channel is configured. */
    feishuOwner?: FeishuOwnerAccess;
    retryFeishuConnection?: () => Promise<void>;
  };
  start(): Promise<void>;
  stop(): Promise<void>;
  health(): Promise<JsonObject>;
  syncRuntimeReadiness(): void;
}

export function createDirectGatewayComposition(options: DirectGatewayCompositionOptions): DirectGatewayComposition {
  const environment = options.environment ?? {};
  const dataRoot = String(environment.LXE_DATA_ROOT ?? "").trim();
  const configuredBindings = options.bindingsPath
    ?? String(environment.AGENT_SESSION_BINDINGS_PATH ?? "").trim();
  const bindingsPath = configuredBindings
    || (dataRoot
      ? join(dataRoot, "db", "sessions.json")
      : join(options.projectRoot, "var", "db", "sessions.json"));
  const bindings = new SessionBindingStore(bindingsPath);
  const runtimeState = new SessionRuntimeState();
  const channels = new ChannelRegistry();
  for (const channel of options.channels ?? []) channels.register(channel);

  let scheduler!: SessionScheduler;
  let conversations!: LocalConversationController;
  let sessionStatus: SessionStatusCoordinator | undefined;
  const active = new Map<string, { handle: RunHandle; promise: Promise<void> }>();
  const runtimePort: RuntimePort = {
    startTurn: async (job, handle) => {
      // Resolve at dispatch so queued and requeued turns use their current channel's policy.
      const stream = channels.responseStreamFor(String(job.source.platform ?? ""));
      const routedJob = { ...job };
      if (stream) routedJob.response_stream = stream;
      else delete routedJob.response_stream;
      const promise = options.runtime.runTurn(routedJob, handle).then(
        (outcome) => {
          scheduler.handleRuntimeEvent({
            kind: "runtime.turn.completed",
            run_id: handle.runId,
            payload: {
              session_id: handle.sessionId,
              job_id: handle.jobId,
              status: outcome.status,
              remaining_steering: outcome.remaining_steering.map((item) => ({
                ...item,
                response_route_id: item.response_route_id ?? "",
                message_id: item.message_id ?? "",
              })),
            },
          });
        },
        (cause) => {
          const error = cause instanceof Error ? cause : new Error(String(cause));
          options.onRunFailure?.(handle, error);
          scheduler.handleRuntimeEvent({
            kind: "runtime.turn.completed",
            run_id: handle.runId,
            payload: { session_id: handle.sessionId, job_id: handle.jobId, status: "error", error: error.message },
          });
        },
      ).finally(() => active.delete(handle.runId));
      active.set(handle.runId, { handle, promise });
    },
    cancelTurn: async (handle, reason) => {
      if (options.runtime.cancelTurn) await options.runtime.cancelTurn(handle, reason);
      await handle.abort(reason);
    },
    steerTurn: async (handle, message: RoutedSteeringMessage) => {
      if (!options.runtime.steerTurn) throw new Error("agent-cli steering is unavailable");
      await options.runtime.steerTurn(handle, message);
    },
  };
  scheduler = new SessionScheduler({
    runtime: runtimePort,
    onJobState: (event) => {
      sessionStatus?.event(event);
      conversations?.handleSchedulerEvent(event);
    },
  });
  if (options.runtime.sessionStatus) sessionStatus = new SessionStatusCoordinator({
    request: request => options.runtime.sessionStatus!(request),
    live: () => scheduler.runStatuses(),
    publish: snapshot => options.onSessionStatus?.(snapshot),
    onError: error => options.onObserverError?.(error),
  });
  scheduler.setRuntimeReady(false);
  const syncRuntimeReadiness = (): void => {
    sessionStatus?.setReady(options.runtime.isReady);
    scheduler.setRuntimeReady(options.runtime.isReady);
  };

  const feishuOwner = options.feishu
    ? new FeishuOwnerAccess({
        file: new FeishuOwnerFile(join(dirname(bindingsPath), "feishu-owner.json")),
        appId: options.feishu.config.appId,
      })
    : undefined;
  const feishuAdapter = options.feishu
    ? new FeishuAdapter({
      ...options.feishu,
      ...(feishuOwner ? { owner: feishuOwner } : {}),
      projectRoot: options.projectRoot,
      store: options.storage,
      hasInflight: () => scheduler.hasInflightJobs(),
    })
    : undefined;
  if (feishuAdapter) channels.register(feishuAdapter);
  conversations = new LocalConversationController({
    storage: options.storage,
    scheduler,
    defaultWorkspace: options.defaultWorkspace,
    ...(options.onConversationActivity ? { onActivity: options.onConversationActivity } : {}),
    ...(options.onConversationStreamBatch ? { onStreamBatch: options.onConversationStreamBatch } : {}),
  });
  channels.register(new DesktopConversationChannel((request) => conversations.handleOutbound(request)));
  const emitter = channels.keys().length > 0 ? new GatewayEmitter({ registry: channels, routes: options.storage }) : undefined;
  const router = new SessionRouter({
    bindings,
    storage: options.storage,
    defaultWorkspace: options.defaultWorkspace,
    scheduler,
    channels,
    state: runtimeState,
  });
  const runtimeLifecycle = {
    get isReady(): boolean { return options.runtime.isReady; },
    start: async (): Promise<void> => {
      await options.runtime.start();
      syncRuntimeReadiness();
    },
    stop: async (): Promise<void> => {
      scheduler.setRuntimeReady(false);
      await Promise.allSettled([...active.values()].map(({ promise }) => promise));
      await sessionStatus?.stop();
      await options.runtime.stop();
      syncRuntimeReadiness();
    },
    failActiveRuns: async (): Promise<void> => {
      await Promise.allSettled([...active.values()].map(({ handle }) => handle.abort()));
      await Promise.allSettled([...active.values()].map(({ promise }) => promise));
    },
    forceActiveRuns: async (): Promise<void> => {
      await Promise.allSettled([...active.values()].map(({ handle }) => handle.forceAbort()));
    },
  };
  const lifecycle = new GatewayLifecycle({
    bootId: options.bootId ?? randomUUID().replaceAll("-", ""),
    state: bindings,
    runtime: runtimeLifecycle,
    scheduler,
    channels,
    inbound: (event) => router.routeMessage(event).then(() => undefined),
  });
  const parts = {
    bindings,
    runtimeState,
    scheduler,
    runtime: options.runtime,
    router,
    conversations,
    ...(sessionStatus ? {sessionStatus} : {}),
    channels,
    lifecycle,
    ...(emitter ? { emitter } : {}),
    ...(feishuOwner ? { feishuOwner } : {}),
    ...(feishuAdapter ? { retryFeishuConnection: () => feishuAdapter.retryFailedConnection() } : {}),
  };
  return {
    parts,
    start: () => lifecycle.start(),
    stop: async () => {
      await lifecycle.stop();
      conversations.dispose();
    },
    health: () => lifecycle.healthSnapshot(),
    syncRuntimeReadiness,
  };
}

import { randomUUID } from "node:crypto";
import type {
  AgentEvent,
  DesktopConversationActivityPayload,
  DesktopConversationSendPayload,
  DesktopConversationStopPayload,
  DesktopConversationStreamBatch,
  DesktopConversationStreamPayload,
  DesktopConversationTurnPayload,
  DesktopInputAttachmentPayload,
} from "@lxe/desktop-protocol";
import type {
  AgentJob,
  DesktopStreamBatchRequest,
  JsonObject,
  SessionWorkspaceRequest,
  WorkspaceContext,
} from "@lxe/protocol";
import { validateDesktopStreamBatchRequest } from "@lxe/protocol";
import { createLogger, resolveWorkspaceContext } from "@lxe/core";
import { accessSync, constants } from "node:fs";
import type { ChannelAdapter } from "../channels/registry";
import type { OutboundRequest, ResponseRouteRecord } from "../state/models";
import { SchedulerBusyError, type SchedulerJobStateEvent, type SessionScheduler } from "./scheduler";
import { AutomationBlockedError, AutomationPreparationError } from "./automations";

const DESKTOP_PLATFORM = "desktop";
const DESKTOP_USER_ID = "desktop-local";

const clean = (value: unknown): string => String(value ?? "").trim();
const integer = (value: unknown): number => Math.max(0, Math.trunc(Number(value) || 0));
export interface LocalConversationStorage {
  ensureSession(request: SessionWorkspaceRequest): Promise<void>;
  upsertResponseRoute(request: JsonObject): Promise<void>;
  getSession(sessionId: string): Promise<{
    session_id: string;
    blank?: boolean;
    source: JsonObject;
    workspace: WorkspaceContext;
  } | undefined>;
  getResponseRoute(responseRouteId: string): Promise<ResponseRouteRecord | undefined>;
}

export class LocalConversationSessionNotFoundError extends Error {
  constructor(readonly sessionId: string) {
    super(`session not found: ${sessionId}`);
  }
}

export type LocalConversationAttachment = DesktopInputAttachmentPayload & {
  path: string;
  image_block?: JsonObject;
};

interface LocalSendInput {
  session_id?: string;
  directory?: string;
  text: string;
  /** Evaluate staged desktop attachments only for the submission that owns the receipt. */
  attachments?: LocalConversationAttachment[] | (() => LocalConversationAttachment[]);
  beforeAttachmentAdmission?: (sessionId: string, attachments: LocalConversationAttachment[]) => void;
  client_message_id?: string;
  steer_turn_id?: string;
}

interface AutomationTarget {
  id: string; session_id: string; turn_id: string; fresh: boolean;
  assertCurrent(): void; prepareSession?(): Promise<void>;
}

interface InternalTurn {
  steeringReceipts?: Map<string, Promise<DesktopConversationSendPayload>>;
  payload: DesktopConversationTurnPayload;
  attachmentPaths: Map<string, string>;
  attachmentImages: Map<string, JsonObject>;
  sessionId: string;
  responseRouteId: string;
  streamEmitId?: string;
}

interface InternalActivity {
  activeTurnId: string | undefined;
  queuedTurnIds: string[];
  latestTurnId: string | undefined;
}

type BackgroundTaskChangedEvent = Extract<AgentEvent, { type: "background_task.changed" }>;

export interface LocalConversationControllerOptions {
  storage: LocalConversationStorage;
  scheduler: SessionScheduler;
  defaultWorkspace(): WorkspaceContext;
  onActivity?: (activity: DesktopConversationActivityPayload) => void;
  onStreamBatch?: (batch: DesktopConversationStreamBatch) => void;
  id?: () => string;
  now?: () => number;
}

export class DesktopConversationChannel implements ChannelAdapter {
  readonly platform = DESKTOP_PLATFORM;
  readonly responseStream = { tool_use_mode: "full" } as const;

  constructor(private readonly outbound: (request: OutboundRequest) => Promise<void> | void) {}

  async handleOutbound(request: OutboundRequest): Promise<void> {
    await this.outbound(request);
  }
}

export class LocalConversationController {
  private readonly logger = createLogger("gateway.local-conversation");
  private readonly id: () => string;
  private readonly now: () => number;
  private readonly turns = new Map<string, InternalTurn>();
  private readonly sessions = new Map<string, InternalActivity>();
  private readonly backgroundUpdates = new Map<string, BackgroundTaskChangedEvent>();

  constructor(private readonly options: LocalConversationControllerOptions) {
    this.id = options.id ?? (() => randomUUID().replaceAll("-", ""));
    this.now = options.now ?? Date.now;
  }

  /** Accepted/queued messages can be previewed before their transcript row is written. */
  resolveAttachmentPreview(sessionId: string, attachmentId: string): string | undefined {
    for (const turn of this.turns.values()) {
      if (turn.sessionId === sessionId && turn.attachmentPaths.has(attachmentId)) {
        return turn.attachmentPaths.get(attachmentId);
      }
    }
    return undefined;
  }

  resolveAttachmentPreviewImage(sessionId: string, attachmentId: string): JsonObject | undefined {
    for (const turn of this.turns.values()) {
      if (turn.sessionId === sessionId) {
        const image = turn.attachmentImages.get(attachmentId);
        if (image) return image;
      }
    }
    return undefined;
  }

  send(input: LocalSendInput, automation?: AutomationTarget): Promise<DesktopConversationSendPayload> {
    const target = !automation && input.steer_turn_id ? this.turns.get(input.steer_turn_id) : undefined;
    const clientId = input.client_message_id;
    if (!target || target.sessionId !== input.session_id || !clientId) return this.submit(input, automation);
    const receipts = target.steeringReceipts ??= new Map();
    const existing = receipts.get(clientId);
    if (existing) return existing;
    const receipt = this.submit(input, undefined, target).catch(error => {
      receipts.delete(clientId);
      throw error;
    });
    receipts.set(clientId, receipt);
    return receipt;
  }

  private async submit(input: LocalSendInput, automation?: AutomationTarget, expected?: InternalTurn): Promise<DesktopConversationSendPayload> {
    const text = clean(input.text);
    const attachments = typeof input.attachments === "function" ? input.attachments() : input.attachments ?? [];
    if (!text && attachments.length === 0) throw new Error("message text or attachment required");
    let sessionId = clean(input.session_id);
    if (automation && (automation.fresh ? Boolean(sessionId) : sessionId !== automation.session_id)) throw new AutomationBlockedError("任务目标与会话模式不一致");
    if (sessionId && input.directory !== undefined) throw new Error("Existing sessions cannot change workspace");
    if (sessionId && this.options.scheduler.isSessionDeletionFenced(sessionId)) {
      throw new Error(`session is being deleted: ${sessionId}`);
    }
    let created = false;
    let session = sessionId ? await this.options.storage.getSession(sessionId) : undefined;
    if (sessionId && !session) throw new LocalConversationSessionNotFoundError(sessionId);
    if (!session) {
      sessionId = automation?.session_id ?? this.id();
      const source = this.desktopSource(sessionId);
      const workspace = input.directory === undefined
        ? this.options.defaultWorkspace()
        : resolveWorkspaceContext(input.directory);
      accessSync(workspace.directory, constants.R_OK | constants.W_OK | constants.X_OK);
      await this.options.storage.ensureSession({
        session_id: sessionId,
        source,
        workspace,
        entry_text: text || attachments[0]!.name,
      });
      session = { session_id: sessionId, source, workspace };
      created = true;
    }

    if (automation) {
      automation.assertCurrent();
      try {
        await automation.prepareSession?.();
      } catch (error) {
        throw new AutomationPreparationError(error instanceof Error ? error.message : String(error), { cause: error });
      }
    }
    const turnId = automation?.turn_id ?? this.id();
    const messageId = this.id();
    const responseRouteId = this.id();
    const source = this.desktopSource(sessionId);
    await this.options.storage.upsertResponseRoute({
      platform: DESKTOP_PLATFORM,
      user_id: DESKTOP_USER_ID,
      response_route_id: responseRouteId,
      conversation_id: sessionId,
      conversation_type: "1",
      is_group: false,
      sender_nick: "Desktop",
      source,
      extra_data: { platform: DESKTOP_PLATFORM },
    });

    const createdAtMs = this.now();
    const createdAt = Math.trunc(createdAtMs / 1_000);
    if (attachments.length) input.beforeAttachmentAdmission?.(sessionId, attachments);
    const userContentBlocks: JsonObject[] = [];
    for (const attachment of attachments) {
      userContentBlocks.push({
        type: "local_file",
        attachment_id: attachment.attachment_id,
        turn_id: turnId,
        path: attachment.path,
        name: attachment.name,
        size_bytes: attachment.size_bytes,
        media_type: attachment.media_type,
        ts: createdAt,
      });
      if (attachment.image_block) userContentBlocks.push(attachment.image_block);
    }
    if (text) userContentBlocks.push({ type: "text", text });
    const job: AgentJob = {
      job_id: turnId,
      session_id: sessionId,
      session_key: `agent:main:desktop:session:${sessionId}`,
      response_route_id: responseRouteId,
      user_id: DESKTOP_USER_ID,
      conversation_id: sessionId,
      is_group: false,
      message_id: messageId,
      user_input: text,
      job_kind: "turn",
      sender_nick: "Desktop",
      workspace: session.workspace,
      source,
      raw_data: { origin: DESKTOP_PLATFORM, ...(automation ? { automation_id: automation.id } : {}), ...(input.client_message_id ? { client_message_id: input.client_message_id } : {}) },
      user_content_blocks: userContentBlocks,
      diagnostics: [],
    };
    const activity = this.sessionActivity(sessionId);
    const targetId = automation ? undefined : input.steer_turn_id;
    const target = expected ?? (targetId ? this.turns.get(targetId) : undefined);
    if (target?.sessionId === sessionId && targetId && target.payload.state === "running") {
      const clientId = input.client_message_id || messageId;
      if (activity.activeTurnId === targetId && await this.options.scheduler.steerActive(sessionId, {
        text, response_route_id: responseRouteId, message_id: messageId, client_message_id: clientId,
        user_content_blocks: userContentBlocks.map(block => block.type === "local_file"
          ? { ...block, turn_id: targetId } : block),
      }, targetId)) {
        target.payload.steering = [...(target.payload.steering ?? []), {
          client_message_id: clientId, message_id: messageId, text, created_at: createdAtMs,
          ...(attachments.length ? { attachments: attachments.map(publicAttachment) } : {}),
        }];
        for (const attachment of attachments) {
          target.attachmentPaths.set(attachment.attachment_id, attachment.path);
          if (attachment.image_block && !target.payload.settled_at) target.attachmentImages.set(attachment.attachment_id, attachment.image_block);
        }
        this.publish(sessionId);
        return { session_id: sessionId, turn_id: targetId, message_id: messageId,
          client_message_id: clientId, created: false, state: "steered" };
      }
    }
    this.clearLatest(activity);
    this.registerTurn(job, attachments, createdAtMs);
    try {
      await this.options.scheduler.enqueue(job, {
        ...(session.blank ? { beforeAccept: () => this.options.storage.ensureSession({
          session_id: sessionId, source: session.source, workspace: session.workspace,
          entry_text: text || attachments[0]!.name,
        }) } : {}),
        ...(automation ? { onlyIfIdle: true, assertCurrent: automation.assertCurrent } : {}),
      });
    } catch (error) {
      this.removeTurn(sessionId, turnId);
      if (automation && error instanceof SchedulerBusyError) throw new AutomationBlockedError(error.message, { cause: error });
      throw error;
    }
    return { session_id: sessionId, turn_id: turnId, message_id: messageId,
      ...(input.client_message_id ? { client_message_id: input.client_message_id } : {}),
      created, state: this.turns.get(turnId)?.payload.state === "running" ? "running" : "queued" };
  }

  private registerTurn(job: AgentJob, attachments: LocalConversationAttachment[], createdAtMs: number): void {
    const turn: InternalTurn = {
      sessionId: job.session_id,
      responseRouteId: job.response_route_id,
      attachmentPaths: new Map(attachments.map((attachment) => [attachment.attachment_id, attachment.path])),
      attachmentImages: new Map(attachments.flatMap(attachment => attachment.image_block ? [[attachment.attachment_id, attachment.image_block] as const] : [])),
      payload: {
        turn_id: job.job_id,
        message_id: job.message_id,
        ...(typeof job.raw_data.client_message_id === "string" ? { client_message_id: job.raw_data.client_message_id } : {}),
        text: job.user_input,
        ...(attachments.length > 0 ? { attachments: attachments.map(publicAttachment) } : {}),
        state: "queued",
        created_at: createdAtMs,
        started_at: 0,
        user_persisted_at: 0,
        settled_at: 0,
      },
    };
    this.turns.set(job.job_id, turn);
    this.sessionActivity(job.session_id).queuedTurnIds.push(job.job_id);
  }

  async stop(sessionIdInput: string, expectedTurnId?: string): Promise<DesktopConversationStopPayload> {
    const sessionId = clean(sessionIdInput);
    const activity = this.sessions.get(sessionId);
    if (expectedTurnId !== undefined && (activity?.activeTurnId !== expectedTurnId
      || this.options.scheduler.activeRun(sessionId)?.jobId !== expectedTurnId)) {
      throw new Error("This task is no longer active; its question cannot stop another task");
    }
    const localTurnIds = new Set([
      ...(activity?.activeTurnId ? [activity.activeTurnId] : []),
      ...(activity?.queuedTurnIds ?? []),
    ]);
    const cleared = this.options.scheduler.clearPendingMatching(
      sessionId,
      (job) => localTurnIds.has(clean(job.job_id)),
    );
    const activeTurnId = activity?.activeTurnId;
    let stoppedTurnId: string | null = null;
    if (activeTurnId && this.options.scheduler.activeRun(sessionId)?.jobId === activeTurnId) {
      const turn = this.turns.get(activeTurnId);
      if (turn) turn.payload.state = "stopping";
      this.publish(sessionId);
      try {
        if (await this.options.scheduler.requestStop(sessionId, activeTurnId)) {
          stoppedTurnId = activeTurnId;
        } else if (turn && this.sessions.get(sessionId)?.activeTurnId === activeTurnId) {
          turn.payload.state = "running";
          this.publish(sessionId);
        }
      } catch (error) {
        if (turn && this.sessions.get(sessionId)?.activeTurnId === activeTurnId) {
          turn.payload.state = "running";
        }
        this.publish(sessionId);
        throw error;
      }
    }
    return {
      session_id: sessionId,
      stopped_turn_id: stoppedTurnId,
      cleared_turn_ids: cleared.map((job) => job.job_id),
    };
  }

  activity(sessionIdInput: string): DesktopConversationActivityPayload {
    const sessionId = clean(sessionIdInput);
    const activity = this.sessions.get(sessionId);
    return {
      session_id: sessionId,
      active: this.publicTurn(activity?.activeTurnId),
      queued: (activity?.queuedTurnIds ?? [])
        .map((turnId) => this.publicTurn(turnId))
        .filter((turn): turn is DesktopConversationTurnPayload => Boolean(turn)),
      latest: this.publicTurn(activity?.latestTurnId),
    };
  }

  handleSchedulerEvent(event: SchedulerJobStateEvent): void {
    const turnId = clean(event.job.job_id);
    if (event.state === "queued" && event.job.raw_data.steering_fallback && !this.turns.has(turnId)) {
      const blocks = event.job.user_content_blocks;
      const attachments: LocalConversationAttachment[] = [];
      for (const [index, block] of blocks.entries()) {
        if (block.type !== "local_file") continue;
        const image = blocks[index + 1];
        attachments.push({ attachment_id: clean(block.attachment_id), name: clean(block.name),
          path: clean(block.path), media_type: clean(block.media_type), size_bytes: integer(block.size_bytes),
          ...(image?.type === "image" ? { image_block: image } : {}) });
      }
      this.registerTurn(event.job, attachments, this.now());
      // The scheduler places unread steering before previously queued turns.
      this.sessionActivity(event.job.session_id).queuedTurnIds = this.options.scheduler.runStatuses()
        .filter(job => job.session_id === event.job.session_id && job.state === "queued" && this.turns.has(job.turn_id))
        .map(job => job.turn_id);
    }
    const turn = this.turns.get(turnId);
    if (!turn) return;
    const sessionId = clean(event.job.session_id);
    const activity = this.sessionActivity(sessionId);
    if (event.state === "queued") {
      turn.payload.state = "queued";
    } else if (event.state === "running") {
      activity.queuedTurnIds = activity.queuedTurnIds.filter((value) => value !== turnId);
      activity.activeTurnId = turnId;
      turn.payload.state = "running";
      if (turn.payload.started_at <= 0) {
        turn.payload.started_at = Math.max(1, Math.trunc(this.now()));
      }
    } else if (event.state === "stopping") {
      turn.payload.state = "stopping";
    } else {
      activity.queuedTurnIds = activity.queuedTurnIds.filter((value) => value !== turnId);
      if (activity.activeTurnId === turnId) activity.activeTurnId = undefined;
      turn.payload.state = event.state === "cleared" ? "cancelled" : event.state;
      turn.payload.settled_at = this.now();
      turn.attachmentImages.clear();
      if (activity.latestTurnId && activity.latestTurnId !== turnId) {
        const previous = this.turns.get(activity.latestTurnId);
        this.turns.delete(activity.latestTurnId);
        if (previous) this.forgetTurnUpdates(previous.sessionId, activity.latestTurnId);
      }
      activity.latestTurnId = turnId;
    }
    this.publish(sessionId);
  }

  handleAgentEvent(event: AgentEvent): void {
    if (event.type === "background_task.changed") {
      // Running previews use the dedicated desktop event, never a full activity refresh.
      const turn = this.turns.get(clean(event.turn_id));
      if (!turn || turn.sessionId !== clean(event.thread_id)) return;
      const key = backgroundUpdateKey(event);
      const previous = this.backgroundUpdates.get(key);
      if (previous && previous.payload.task.revision >= event.payload.task.revision) return;
      this.backgroundUpdates.set(key, event);
      if (this.applyBackgroundUpdates(turn) && event.payload.task.status !== "running") {
        this.publish(event.thread_id);
      }
      return;
    }
    if (event.type !== "session.changed" || !event.payload.changes.includes("messages")) return;
    const activity = this.sessions.get(clean(event.thread_id));
    const turn = activity?.activeTurnId ? this.turns.get(activity.activeTurnId) : undefined;
    if (!turn || turn.payload.user_persisted_at > 0) return;
    turn.payload.user_persisted_at = this.now();
    this.publish(event.thread_id);
  }

  handleOutbound(request: OutboundRequest): void {
    const turn = this.turns.get(clean(request.turn_id));
    if (!turn) return;
    if (request.action !== "send_message") return;
    const markdown = clean(request.payload.markdown);
    if (!markdown) return;
    turn.payload.stream = fallbackStream(markdown, turn.payload, this.now());
    this.applyBackgroundUpdates(turn);
    this.publish(request.session_id);
  }

  handleStreamBatch(request: DesktopStreamBatchRequest): boolean {
    if (!validateDesktopStreamBatchRequest(request)) return false;
    const turn = this.turns.get(clean(request.turn_id));
    if (!turn || turn.responseRouteId !== clean(request.response_route_id)) return false;
    const sessionId = clean(request.session_id);
    const emitId = clean(request.emit_id);
    const currentSequence = turn.payload.stream?.seq ?? 0;
    if (!sessionId || sessionId !== turn.sessionId || !emitId ||
      (turn.streamEmitId && turn.streamEmitId !== emitId) ||
      request.seq !== currentSequence + 1) return false;

    const previous = turn.payload.stream;
    const items = new Map(previous?.items.map(item => [item.id, item]));
    let state = previous?.state ?? "delta";
    let metrics = previous?.display_metrics;
    let revision = previous?.revision ?? 0;
    let persisted = previous?.persisted_revision;
    const mutations = structuredClone(request.mutations);
    for (const mutation of mutations) {
      const next = mutation.kind === "item_upsert" ? mutation.item.revision : mutation.revision;
      if (!Number.isSafeInteger(next) || next <= revision) return false;
      revision = next;
      if (mutation.kind === "item_delta") {
        const item = items.get(mutation.item_id);
        if (!item || (item.kind !== "thinking" && item.kind !== "text") || !mutation.delta) return false;
        items.set(item.id, { ...item, text: item.text + mutation.delta, revision });
      } else if (mutation.kind === "turn_updated") {
        metrics = { ...mutation.display_metrics };
        state = mutation.state;
        if (mutation.persisted_revision !== undefined) {
          if (mutation.persisted_revision < (persisted ?? 0)) return false;
          persisted = mutation.persisted_revision;
        }
      } else {
        const item = mutation.item;
        const current = items.get(item.id);
        if ((item.turn_id && item.turn_id !== request.turn_id) || (current && current.kind !== item.kind)) return false;
        items.set(item.id, structuredClone(item));
      }
    }
    if (!metrics) return false;
    turn.payload.stream = { seq: request.seq, state, revision, items: [...items.values()], display_metrics: metrics,
      ...(persisted !== undefined ? { persisted_revision: persisted } : {}) };
    turn.streamEmitId = emitId;
    const completionChanged = this.applyBackgroundUpdates(turn);
    this.options.onStreamBatch?.({
      session_id: sessionId,
      turn_id: request.turn_id,
      emit_id: request.emit_id,
      seq: request.seq,
      mutations,
    });
    if (completionChanged) this.publish(sessionId);
    return true;
  }

  dispose(): void {
    this.sessions.clear();
    this.turns.clear();
    this.backgroundUpdates.clear();
  }

  forgetSession(sessionId: string): void {
    const safe = clean(sessionId);
    const activity = this.sessions.get(safe);
    for (const turnId of [
      ...(activity?.activeTurnId ? [activity.activeTurnId] : []),
      ...(activity?.queuedTurnIds ?? []),
      ...(activity?.latestTurnId ? [activity.latestTurnId] : []),
    ]) {
      this.turns.delete(turnId);
      this.forgetTurnUpdates(safe, turnId);
    }
    this.sessions.delete(safe);
  }

  private desktopSource(sessionId: string): JsonObject {
    return {
      platform: DESKTOP_PLATFORM,
      chat_id: sessionId,
      chat_type: "dm",
      user_id: DESKTOP_USER_ID,
      user_name: "Desktop",
    };
  }

  private sessionActivity(sessionId: string): InternalActivity {
    let activity = this.sessions.get(sessionId);
    if (!activity) {
      activity = {
        activeTurnId: undefined,
        queuedTurnIds: [],
        latestTurnId: undefined,
      };
      this.sessions.set(sessionId, activity);
    }
    return activity;
  }

  private publicTurn(turnId: string | undefined): DesktopConversationTurnPayload | null {
    const turn = turnId ? this.turns.get(turnId) : undefined;
    if (!turn) return null;
    return structuredClone(turn.payload);
  }

  private publish(sessionIdInput: string): void {
    const sessionId = clean(sessionIdInput);
    if (sessionId) this.options.onActivity?.(this.activity(sessionId));
  }

  private removeTurn(sessionId: string, turnId: string): void {
    this.turns.delete(turnId);
    this.forgetTurnUpdates(sessionId, turnId);
    const activity = this.sessions.get(sessionId);
    if (!activity) return;
    activity.queuedTurnIds = activity.queuedTurnIds.filter((value) => value !== turnId);
    if (activity.activeTurnId === turnId) activity.activeTurnId = undefined;
    if (activity.latestTurnId === turnId) activity.latestTurnId = undefined;
  }

  private clearLatest(activity: InternalActivity): void {
    if (activity.latestTurnId) {
      const turn = this.turns.get(activity.latestTurnId);
      this.turns.delete(activity.latestTurnId);
      if (turn) this.forgetTurnUpdates(turn.sessionId, activity.latestTurnId);
    }
    activity.latestTurnId = undefined;
  }

  private applyBackgroundUpdates(turn: InternalTurn): boolean {
    const stream = turn.payload.stream;
    if (!stream) return false;
    let changed = false;
    for (const event of this.backgroundUpdates.values()) {
      if (clean(event.thread_id) !== turn.sessionId || clean(event.turn_id) !== turn.payload.turn_id) continue;
      for (const item of stream.items) {
        if (item.kind !== "tool" || item.call_id !== event.payload.tool_call_id || item.tool.name !== "exec") continue;
        const step = event.payload.step;
        if (item.tool.status === step.status && item.tool.duration_ms === step.duration_ms
          && item.tool.result_block?.content === step.result_block?.content
          && item.tool.error_block?.content === step.error_block?.content) continue;
        item.tool = { ...step, ...(item.tool.input_block ? { input_block: item.tool.input_block } : {}) };
        changed = true;
      }
    }
    return changed;
  }

  private forgetTurnUpdates(sessionId: string, turnId: string): void {
    const prefix = `${sessionId}\u0000${turnId}\u0000`;
    for (const key of this.backgroundUpdates.keys()) {
      if (key.startsWith(prefix)) this.backgroundUpdates.delete(key);
    }
  }
}

function backgroundUpdateKey(event: BackgroundTaskChangedEvent): string {
  return `${clean(event.thread_id)}\u0000${clean(event.turn_id)}\u0000${event.payload.tool_call_id}\u0000${event.payload.task.exec_id}`;
}

function publicAttachment(attachment: LocalConversationAttachment): DesktopInputAttachmentPayload {
  return {
    attachment_id: attachment.attachment_id,
    name: attachment.name,
    size_bytes: attachment.size_bytes,
    media_type: attachment.media_type,
  };
}

function fallbackStream(content: string, turn: DesktopConversationTurnPayload, created: number): DesktopConversationStreamPayload {
  const previous = turn.stream;
  const revision = (previous?.revision ?? 0) + 1;
  return {
    seq: (previous?.seq ?? 0) + 1,
    state: "final",
    revision,
    ...(previous?.persisted_revision !== undefined ? { persisted_revision: previous.persisted_revision } : {}),
    items: [...(previous?.items ?? []).filter(item => item.kind !== "text" || item.presentation !== "final"),
      { kind: "text", id: `${turn.turn_id}:fallback`, turn_id: turn.turn_id, display_group_id: turn.turn_id,
      revision, created_at: created, presentation: "final", status: "completed", text: content }],
    display_metrics: {
      elapsed_ms: turn.started_at ? Math.max(0, created - turn.started_at) : 0,
      model: "",
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      context_tokens: 0,
      context_window_tokens: 0,
      ...previous?.display_metrics,
      status: "completed",
      phase: "generating_answer",
    },
  };
}

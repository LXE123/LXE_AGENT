/**
 * Copyright (c) 2026 ByteDance Ltd. and/or its affiliates
 * SPDX-License-Identifier: MIT
 *
 * CardKit API calls, streaming card shapes, and the single-flight/latest-state
 * delivery pattern are adapted from openclaw-lark.
 */

import { createHash } from "node:crypto";
import { createLogger, type Logger } from "@lxe/core";
import type { DisplayMetrics, JsonObject, JsonValue, ToolStep } from "@lxe/protocol";
import type { OutboundRequest, ResponseRoutePatch } from "../../state/models";
import {
  buildFinalCard,
  buildStreamingCard,
  streamDisplayContent,
  STREAMING_ELEMENT_ID,
  type CardDisplayState,
} from "./card-builder";
import type { FeishuCardDisplayConfig } from "./config";
import { FeishuApiHttpError, parseFeishuEnvelope } from "./response";

export { buildFinalCard, buildStreamingCard, STREAMING_ELEMENT_ID } from "./card-builder";

export interface FeishuCardKitApi {
  createCardEntity(card: JsonObject): Promise<JsonObject>;
  streamCardContent(params: {
    cardId: string;
    elementId: string;
    content: string;
    sequence: number;
  }): Promise<JsonObject>;
  updateCard(params: { cardId: string; card: JsonObject; sequence: number }): Promise<JsonObject>;
  setStreamingMode(params: { cardId: string; streamingMode: boolean; sequence: number }): Promise<JsonObject>;
  sendCardByReference(params: {
    conversationId: string;
    sourceMessageId: string;
    cardId: string;
  }): Promise<JsonObject>;
}

export interface FeishuRouteStore {
  patchResponseRoute(responseRouteId: string, update: ResponseRoutePatch): Promise<void>;
}

export interface FeishuRouteContext {
  response_route_id: string;
  platform_message_id: string;
  owner_user_id: string;
  conversation_id: string;
  conversation_type: string;
  sender_nick: string;
  message_id: string;
  extra_data: JsonObject;
}

const delayMilliseconds = (milliseconds: number): Promise<void> =>
  new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));

/** SDK requests already sent cannot be recalled. Don't hold the session queue open for their replies. */
async function whileAuthorized<T>(signal: AbortSignal, start: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  const cancelled = Promise.withResolvers<never>();
  const onAbort = () => cancelled.reject(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    const result = await Promise.race([start(), cancelled.promise]);
    signal.throwIfAborted();
    return result;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

export class FeishuCardKitError extends Error {
  readonly api_code: number;
  readonly card_id: string;
  readonly log_id: string;

  constructor(
    readonly operation: string,
    readonly code: number,
    readonly cardId = "",
    readonly detail = "",
    logId = "",
  ) {
    super(`Feishu CardKit ${operation} failed with code ${code}${detail ? `: ${detail}` : ""}`);
    this.name = "FeishuCardKitError";
    this.api_code = code;
    this.card_id = cardId;
    this.log_id = logId;
  }
}

interface StreamWriter {
  signal: AbortSignal;
  sourceSeq: number;
  cardSeq: number;
  status: "active" | "dead" | "finalized";
  origin: "none" | "route" | "created" | "memory";
  deadError?: Error;
  reopenCount: number;
  cardId: string;
  emitId: string;
  platformMessageId: string;
  lastContent: string;
  lastThinking: string;
  redactedCount: number;
  thinkingElapsedMs: number;
  toolPending: boolean;
  toolElapsedMs: number;
  toolSteps: ToolStep[];
  lastToolKey: string;
  lastStreamedContent: string;
  displayMetrics: DisplayMetrics;
}

type StreamFrameState = "delta" | "final" | "error";

interface PendingStreamFrame {
  request: OutboundRequest;
  route: FeishuRouteContext;
  logger: Logger;
  sourceSeq: number;
  state: StreamFrameState;
  resolve(): void;
  reject(cause: unknown): void;
}

interface StreamDelivery {
  sessionId: string;
  emitId: string;
  route: FeishuRouteContext;
  controller: AbortController;
  writer?: StreamWriter;
  highestSeenSourceSeq: number;
  terminalSeen: boolean;
  pending: PendingStreamFrame | undefined;
  wake: (() => void) | undefined;
}

const asObject = (value: JsonValue | undefined): JsonObject =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {};
const stringValue = (value: JsonValue | undefined): string => String(value ?? "").trim();
const integer = (value: JsonValue | undefined): number => Number.isInteger(value) ? Number(value) : 0;
const errorValue = (cause: unknown): Error => cause instanceof Error ? cause : new Error(String(cause));
const CARD_REFERENCE_MAX_ATTEMPTS = 3;
const CARD_REFERENCE_RETRY_DELAY_MS = 1_000;
const COMPLETED_STREAM_TOMBSTONE_LIMIT = 1_024;
const STREAM_FRAME_STATES = new Set<JsonValue>(["delta", "final", "error"]);
const isRetryableFreshCardReferenceError = (cause: unknown): cause is FeishuApiHttpError =>
  cause instanceof FeishuApiHttpError
  && cause.http_status === 400
  && cause.api_code === 230099
  && cause.api_subcode === 11310
  && new Set(["send_stream_card_reply", "send_stream_card"]).has(cause.operation)
  && /cardid\s+is\s+invalid/i.test(cause.message);
const cardLogFields = (cardId: string): JsonObject => {
  const value = String(cardId ?? "");
  const masked = value.length <= 12 ? "*".repeat(value.length) : `${value.slice(0, 6)}...${value.slice(-6)}`;
  return {
    card_id_type: "string",
    card_id_length: value.length,
    card_id_masked: masked,
    card_id_fingerprint: value ? createHash("sha256").update(value).digest("hex").slice(0, 12) : "",
  };
};
const displayBlock = (value: JsonValue | undefined): { language: "json" | "text"; content: string } | undefined => {
  const block = asObject(value);
  const language = block.language === "json" ? "json" : block.language === "text" ? "text" : undefined;
  const content = stringValue(block.content);
  return language && content ? { language, content } : undefined;
};
const toolSteps = (value: JsonValue | undefined): ToolStep[] => Array.isArray(value)
  ? value.filter((item): item is JsonObject => item !== null && typeof item === "object" && !Array.isArray(item)).map((item) => {
    const resultBlock = displayBlock(item.result_block);
    const errorBlock = displayBlock(item.error_block);
    return {
      id: stringValue(item.id),
      name: stringValue(item.name) || "tool",
      title: stringValue(item.title) || stringValue(item.name) || "Tool",
      detail: stringValue(item.detail),
      icon_token: stringValue(item.icon_token) || "setting-inter_outlined",
      status: item.status === "running" || item.status === "error" ? item.status : "success",
      duration_ms: Math.max(0, integer(item.duration_ms)),
      ...(resultBlock ? { result_block: resultBlock } : {}),
      ...(errorBlock ? { error_block: errorBlock } : {}),
    };
  })
  : [];
const displayMetrics = (value: JsonValue | undefined): DisplayMetrics => {
  const metrics = asObject(value);
  const status = metrics.status === "completed" || metrics.status === "error" || metrics.status === "cancelled"
    ? metrics.status
    : "running";
  const phase = metrics.phase === "compacting_context" || metrics.phase === "waiting_model" || metrics.phase === "thinking"
    || metrics.phase === "running_tool" || metrics.phase === "generating_answer"
    ? metrics.phase
    : "preparing_context";
  return {
    status,
    phase,
    elapsed_ms: Math.max(0, integer(metrics.elapsed_ms)),
    model: stringValue(metrics.model),
    input_tokens: Math.max(0, integer(metrics.input_tokens)),
    output_tokens: Math.max(0, integer(metrics.output_tokens)),
    cache_read_input_tokens: Math.max(0, integer(metrics.cache_read_input_tokens)),
    cache_creation_input_tokens: Math.max(0, integer(metrics.cache_creation_input_tokens)),
    context_tokens: Math.max(0, integer(metrics.context_tokens)),
    context_window_tokens: Math.max(0, integer(metrics.context_window_tokens)),
  };
};

const stateOf = (writer: StreamWriter): CardDisplayState => ({
  content: writer.lastContent,
  thinking: writer.lastThinking,
  redactedCount: writer.redactedCount,
  thinkingElapsedMs: writer.thinkingElapsedMs,
  toolPending: writer.toolPending,
  toolElapsedMs: writer.toolElapsedMs,
  toolSteps: writer.toolSteps,
  metrics: writer.displayMetrics,
});

export class FeishuCardKit {
  private readonly streams = new Map<string, StreamDelivery>();
  private readonly sessionTails = new Map<string, Promise<void>>();
  private readonly completedStreamSourceSeq = new Map<string, number>();
  private readonly completedStreamOrder: string[] = [];
  private readonly logger: Logger;
  private readonly delay: (milliseconds: number) => Promise<void>;

  constructor(private readonly options: {
    api: FeishuCardKitApi;
    store: FeishuRouteStore;
    display: FeishuCardDisplayConfig;
    logger?: Logger;
    delay?: (milliseconds: number) => Promise<void>;
  }) {
    this.logger = options.logger ?? createLogger("gateway.feishu.cardkit");
    this.delay = options.delay ?? delayMilliseconds;
  }

  /** A revoked route will never deliver its terminal frame. Release its queue locally. */
  discardStreams(matches: (route: FeishuRouteContext) => boolean, reason = "Feishu authorization revoked"): void {
    for (const stream of this.streams.values()) {
      if (stream.controller.signal.aborted || !matches(stream.route)) continue;
      const error = new Error(reason);
      stream.controller.abort(error);
      stream.pending?.reject(error);
      stream.pending = undefined;
      this.rememberCompletedStream(stream);
      stream.wake?.();
    }
  }

  handle(request: OutboundRequest, route: FeishuRouteContext): Promise<void> {
    const sessionId = String(request.session_id ?? "").trim();
    if (!sessionId) return Promise.reject(new Error("missing session_id for Feishu stream"));
    const emitId = String(request.event_id ?? "").trim();
    if (!emitId) return Promise.reject(new Error("missing emit_id for Feishu stream"));
    const payload = request.payload;
    const streamType = stringValue(payload.stream_type);
    const frameState = stringValue(payload.state);
    const sourceSeq = integer(payload.seq);
    if (streamType !== "final_answer") {
      return Promise.reject(new Error(`unsupported Feishu stream_type: ${streamType || "<empty>"}`));
    }
    if (!STREAM_FRAME_STATES.has(frameState)) {
      return Promise.reject(new Error(`unsupported Feishu stream state: ${frameState || "<empty>"}`));
    }
    if (sourceSeq <= 0) return Promise.reject(new Error(`invalid Feishu stream seq: ${sourceSeq}`));
    const logger = this.logger.child({
      session_id: sessionId,
      turn_id: request.turn_id,
      response_route_id: request.response_route_id,
      emit_id: emitId,
    });
    const streamKey = this.streamKey(sessionId, emitId);
    const completedSourceSeq = this.completedStreamSourceSeq.get(streamKey);
    if (completedSourceSeq !== undefined) {
      logger.debug("card_frame_coalesced", {
        reason: "completed_stream",
        dropped_source_seq: sourceSeq,
        retained_source_seq: completedSourceSeq,
      });
      return Promise.resolve();
    }
    let stream = this.streams.get(streamKey);
    if (!stream) {
      stream = {
        sessionId,
        emitId,
        route,
        controller: new AbortController(),
        highestSeenSourceSeq: 0,
        terminalSeen: false,
        pending: undefined,
        wake: undefined,
      };
      this.streams.set(streamKey, stream);
      const previous = this.sessionTails.get(sessionId) ?? Promise.resolve();
      const pump = previous.catch(() => undefined).then(() => this.pump(stream!));
      this.sessionTails.set(sessionId, pump);
      const cleanup = (): void => {
        this.streams.delete(streamKey);
        if (this.sessionTails.get(sessionId) === pump) this.sessionTails.delete(sessionId);
      };
      void pump.then(cleanup, cleanup);
    }
    return new Promise<void>((resolve, reject) => {
      this.enqueue(stream!, {
        request,
        route,
        logger,
        sourceSeq,
        state: frameState as StreamFrameState,
        resolve,
        reject,
      });
    });
  }

  private enqueue(stream: StreamDelivery, frame: PendingStreamFrame): void {
    if (stream.terminalSeen) {
      frame.logger.debug("card_frame_coalesced", {
        reason: "terminal_already_queued",
        dropped_source_seq: frame.sourceSeq,
        retained_source_seq: stream.highestSeenSourceSeq,
      });
      frame.resolve();
      return;
    }
    if (frame.sourceSeq <= stream.highestSeenSourceSeq) {
      frame.logger.debug("card_frame_coalesced", {
        reason: "stale",
        dropped_source_seq: frame.sourceSeq,
        retained_source_seq: stream.highestSeenSourceSeq,
      });
      frame.resolve();
      return;
    }
    stream.highestSeenSourceSeq = frame.sourceSeq;
    if (frame.state !== "delta") stream.terminalSeen = true;
    const superseded = stream.pending;
    if (superseded) {
      frame.logger.debug("card_frame_coalesced", {
        reason: frame.state === "delta" ? "newer_delta" : "terminal",
        dropped_source_seq: superseded.sourceSeq,
        retained_source_seq: frame.sourceSeq,
      });
      superseded.resolve();
    }
    stream.pending = frame;
    const wake = stream.wake;
    stream.wake = undefined;
    wake?.();
  }

  private async pump(stream: StreamDelivery): Promise<void> {
    const { signal } = stream.controller;
    while (!signal.aborted) {
      if (!stream.pending) {
        await new Promise<void>((resolve) => { stream.wake = resolve; });
        continue;
      }
      const frame = stream.pending;
      stream.pending = undefined;
      try {
        await this.handleLocked(stream, frame);
        signal.throwIfAborted();
        frame.resolve();
      } catch (cause) {
        frame.reject(cause);
      }
      if (signal.aborted) break;
      if (frame.state !== "delta") {
        this.rememberCompletedStream(stream);
        return;
      }
    }
    if (stream.writer?.cardId) {
      try {
        await this.options.store.patchResponseRoute(stream.route.response_route_id, {
          patch: { cardkit_card_id: "", cardkit_emit_id: "" },
        });
      } catch (error) {
        this.logger.warn("card_route_cleanup_failed", { error });
      }
    }
  }

  private rememberCompletedStream(stream: StreamDelivery): void {
    const key = this.streamKey(stream.sessionId, stream.emitId);
    if (this.completedStreamSourceSeq.has(key)) return;
    this.completedStreamSourceSeq.set(key, stream.highestSeenSourceSeq);
    this.completedStreamOrder.push(key);
    if (this.completedStreamOrder.length <= COMPLETED_STREAM_TOMBSTONE_LIMIT) return;
    const expired = this.completedStreamOrder.shift();
    if (expired) this.completedStreamSourceSeq.delete(expired);
  }

  private streamKey(sessionId: string, emitId: string): string {
    return `${sessionId}\u0000${emitId}`;
  }

  private async handleLocked(
    stream: StreamDelivery,
    frame: PendingStreamFrame,
  ): Promise<void> {
    const { request, route, logger, sourceSeq, state: frameState } = frame;
    const payload = request.payload;
    if (!stream.writer) {
      stream.writer = {
        signal: stream.controller.signal,
        sourceSeq: 0,
        cardSeq: 0,
        status: "active",
        origin: stringValue(route.extra_data.cardkit_card_id) && stringValue(route.extra_data.cardkit_emit_id)
          ? "route"
          : "none",
        reopenCount: 0,
        cardId: stringValue(route.extra_data.cardkit_card_id),
        emitId: stringValue(route.extra_data.cardkit_emit_id),
        platformMessageId: route.platform_message_id,
        lastContent: "",
        lastThinking: "",
        redactedCount: 0,
        thinkingElapsedMs: 0,
        toolPending: false,
        toolElapsedMs: 0,
        toolSteps: [],
        lastToolKey: "",
        lastStreamedContent: "",
        displayMetrics: displayMetrics(payload.display_metrics),
      };
    }
    const writer = stream.writer;
    if (writer.status === "finalized" || sourceSeq <= writer.sourceSeq) return;
    writer.sourceSeq = sourceSeq;
    writer.lastContent = stringValue(payload.content);
    writer.lastThinking = stringValue(payload.thinking);
    writer.redactedCount = Math.max(0, integer(payload.redacted_thinking_count));
    writer.thinkingElapsedMs = Math.max(0, integer(payload.thinking_elapsed_ms));
    writer.toolSteps = toolSteps(payload.tool_steps);
    writer.toolPending = payload.tool_pending === true && writer.toolSteps.length === 0;
    writer.toolElapsedMs = Math.max(0, integer(payload.tool_elapsed_ms));
    writer.displayMetrics = displayMetrics(payload.display_metrics);
    if (writer.status === "dead") throw writer.deadError ?? new Error("Feishu CardKit writer is dead");
    try {
      await this.ensureCard(writer, request, route, logger);
    } catch (cause) {
      this.markDead(writer, cause, logger);
      if (writer.cardId) {
        try {
          await this.options.store.patchResponseRoute(request.response_route_id, {
            patch: { cardkit_card_id: "", cardkit_emit_id: "" },
          });
        } catch (cleanupError) {
          logger.info("card_route_cleanup_failed", {
            ...cardLogFields(writer.cardId),
            error_message: errorValue(cleanupError).message,
          });
        }
      }
      delete stream.writer;
      throw cause;
    }
    if (frameState === "delta") {
      const displayContent = streamDisplayContent(stateOf(writer));
      const nextToolKey = JSON.stringify([
        writer.toolPending,
        writer.toolSteps,
        writer.toolElapsedMs,
        Boolean(writer.lastContent),
        this.options.display.toolUseMode,
      ]);
      const replaceCard = nextToolKey !== writer.lastToolKey;
      const sendDelta = async (): Promise<void> => {
        if (!replaceCard && displayContent === writer.lastStreamedContent) return;
        const sequence = ++writer.cardSeq;
        if (replaceCard) {
          await this.checked(writer, "update_card", () => this.options.api.updateCard({
            cardId: writer.cardId,
            card: buildStreamingCard(stateOf(writer), this.options.display),
            sequence,
          }), logger, writer.cardId);
          writer.lastStreamedContent = displayContent;
        } else {
          await this.updateContent(writer, sequence, displayContent, logger);
        }
      };
      try {
        await sendDelta();
      } catch (error) {
        await this.recoverOrFail(writer, error, sendDelta, logger);
      }
      writer.lastToolKey = nextToolKey;
      return;
    }
    const finalCard = buildFinalCard(stateOf(writer), this.options.display);
    const finalize = async (): Promise<void> => {
      const closeSequence = ++writer.cardSeq;
      await this.checked(writer, "close_streaming_mode", () => this.options.api.setStreamingMode({
        cardId: writer.cardId,
        streamingMode: false,
        sequence: closeSequence,
      }), logger, writer.cardId);
      const updateSequence = ++writer.cardSeq;
      await this.checked(writer, "update_card", () => this.options.api.updateCard({
        cardId: writer.cardId,
        card: finalCard,
        sequence: updateSequence,
      }), logger, writer.cardId);
    };
    try {
      await finalize();
    } catch (error) {
      await this.recoverOrFail(writer, error, finalize, logger);
    }
    writer.status = "finalized";
    await this.options.store.patchResponseRoute(request.response_route_id, {
      patch: { cardkit_card_id: "", cardkit_emit_id: "" },
    });
    logger.info("card_finalized", cardLogFields(writer.cardId));
  }

  private async ensureCard(
    writer: StreamWriter,
    request: OutboundRequest,
    route: FeishuRouteContext,
    logger: Logger,
  ): Promise<void> {
    const emitId = String(request.event_id ?? "").trim();
    const reuse = Boolean(writer.cardId) && writer.emitId === emitId;
    if (reuse) {
      logger.debug(writer.origin === "route" ? "card_recovered_route" : "card_reused_memory", {
        ...cardLogFields(writer.cardId),
        platform_message_id: writer.platformMessageId,
      });
      writer.origin = "memory";
    } else if (writer.cardId) {
      logger.debug("card_reuse_rejected_emit_mismatch", {
        ...cardLogFields(writer.cardId),
        stored_emit_id: writer.emitId,
        requested_emit_id: emitId,
      });
    }
    if (!reuse) {
      const created = await this.checked(
        writer,
        "create_stream_card",
        () => this.options.api.createCardEntity(
          buildStreamingCard(stateOf(writer), this.options.display),
        ),
        logger,
      );
      const rawCardId = asObject(created.data).card_id;
      if (typeof rawCardId !== "string" || !rawCardId.trim()) {
        throw new Error(`Feishu create_stream_card returned invalid card_id type: ${typeof rawCardId}`);
      }
      writer.cardId = rawCardId.trim();
      writer.emitId = emitId;
      writer.platformMessageId = "";
      writer.origin = "created";
      await this.options.store.patchResponseRoute(request.response_route_id, {
        patch: { cardkit_card_id: writer.cardId, cardkit_emit_id: emitId },
      });
      logger.info("card_created", cardLogFields(writer.cardId));
    }
    if (writer.platformMessageId) return;
    const sourceMessageId = stringValue(route.extra_data.source_message_id) || route.message_id;
    const operation = sourceMessageId ? "send_stream_card_reply" : "send_stream_card";
    const result = await this.sendCardReferenceWithRetry(
      writer,
      operation,
      () => this.options.api.sendCardByReference({
        conversationId: route.conversation_id,
        sourceMessageId,
        cardId: writer.cardId,
      }),
      logger,
    );
    writer.platformMessageId = stringValue(asObject(result.data).message_id);
    if (!writer.platformMessageId) throw new Error("Feishu stream send missing message_id");
    await this.options.store.patchResponseRoute(request.response_route_id, {
      deliveryHandle: { platform: "feishu", platform_message_id: writer.platformMessageId },
    });
    logger.info("card_send_completed", {
      ...cardLogFields(writer.cardId),
      platform_message_id: writer.platformMessageId,
    });
  }

  private async sendCardReferenceWithRetry(
    writer: StreamWriter,
    operation: "send_stream_card_reply" | "send_stream_card",
    send: () => Promise<JsonObject>,
    logger: Logger,
  ): Promise<JsonObject> {
    const startedAt = Date.now();
    for (let attempt = 1; attempt <= CARD_REFERENCE_MAX_ATTEMPTS; attempt += 1) {
      try {
        const result = await this.checked(writer, operation, send, logger, writer.cardId);
        if (attempt > 1) {
          logger.info("card_reference_retry_succeeded", {
            ...cardLogFields(writer.cardId),
            attempt,
            max_attempts: CARD_REFERENCE_MAX_ATTEMPTS,
            elapsed_ms: Math.max(0, Date.now() - startedAt),
            platform_message_id: stringValue(asObject(result.data).message_id),
          });
        }
        return result;
      } catch (cause) {
        const retryable = writer.origin === "created"
          && !writer.platformMessageId
          && isRetryableFreshCardReferenceError(cause);
        if (!retryable) throw cause;
        if (attempt >= CARD_REFERENCE_MAX_ATTEMPTS) {
          logger.warn("card_reference_retry_exhausted", {
            ...cardLogFields(writer.cardId),
            attempts: attempt,
            elapsed_ms: Math.max(0, Date.now() - startedAt),
            api_code: cause.api_code,
            api_subcode: cause.api_subcode,
            log_id: cause.log_id,
            error_name: cause.name,
            error_message: cause.message,
          });
          throw cause;
        }
        logger.warn("card_reference_retry_scheduled", {
          ...cardLogFields(writer.cardId),
          attempt: attempt + 1,
          max_attempts: CARD_REFERENCE_MAX_ATTEMPTS,
          delay_ms: CARD_REFERENCE_RETRY_DELAY_MS,
          api_code: cause.api_code,
          api_subcode: cause.api_subcode,
          log_id: cause.log_id,
        });
        await whileAuthorized(writer.signal, () => this.delay(CARD_REFERENCE_RETRY_DELAY_MS));
      }
    }
    throw new Error("unreachable CardKit reference retry state");
  }

  private async updateContent(writer: StreamWriter, sequence: number, content: string, logger: Logger): Promise<void> {
    await this.checked(writer, "stream_card_content", () => this.options.api.streamCardContent({
      cardId: writer.cardId,
      elementId: STREAMING_ELEMENT_ID,
      content,
      sequence,
    }), logger, writer.cardId);
    writer.lastStreamedContent = content;
  }

  private async recoverOrFail(
    writer: StreamWriter,
    cause: unknown,
    retry: () => Promise<void>,
    logger: Logger,
  ): Promise<void> {
    const error = cause instanceof FeishuCardKitError ? cause : undefined;
    if (!error || error.code !== 200850 || writer.reopenCount > 0 || !writer.cardId) {
      this.markDead(writer, cause, logger);
      throw cause;
    }
    writer.reopenCount += 1;
    const sequence = ++writer.cardSeq;
    await this.checked(writer, "reopen_streaming_mode", () => this.options.api.setStreamingMode({
      cardId: writer.cardId,
      streamingMode: true,
      sequence,
    }), logger, writer.cardId);
    logger.info("card_reopened", { ...cardLogFields(writer.cardId), sequence });
    try {
      await retry();
    } catch (retryError) {
      this.markDead(writer, retryError, logger);
      throw retryError;
    }
  }

  private async checked(
    writer: StreamWriter,
    operation: string,
    send: () => Promise<JsonObject>,
    logger: Logger,
    cardId = "",
  ): Promise<JsonObject> {
    const result = await whileAuthorized(writer.signal, send);
    const envelope = parseFeishuEnvelope(result, operation);
    if (envelope.code !== 0) {
      throw new FeishuCardKitError(operation, envelope.code, cardId, envelope.msg, envelope.logId);
    }
    logger.debug("card_operation_completed", {
      operation,
      api_code: envelope.code,
      log_id: envelope.logId,
      ...(cardId ? cardLogFields(cardId) : {}),
    });
    return { code: envelope.code, msg: envelope.msg, data: envelope.data, log_id: envelope.logId };
  }

  private markDead(writer: StreamWriter, cause: unknown, logger: Logger): void {
    if (writer.signal.aborted) return;
    const failure = errorValue(cause);
    writer.status = "dead";
    writer.deadError = failure;
    logger.info("card_dead", {
      ...cardLogFields(writer.cardId),
      error_name: failure.name,
      error_message: failure.message,
    });
  }
}

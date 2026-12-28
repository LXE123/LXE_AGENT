import { createLogger } from "@lxe/core";
import type { JsonObject } from "@lxe/protocol";
import { TeamSkillInventorySyncService } from "../team-skill-inventory-sync";
import { uploadBatches, type BatchSource, type UploadResult } from "./batch";
import { turns } from "./turns";
import { media } from "./media";
import { UsageTransport, UploadError } from "./transport";
import { systemClock, type UsageSyncClock, type UsageSyncServiceOptions } from "./types";

export type { UsageSyncClock } from "./types";
const logger = createLogger("runtime.usage-sync");
const PERIOD = 600_000;
type ScheduleReason = "backlog" | "retry";

// Each stream owns its flight and retry clock. A regular tick cannot bypass a
// Retry-After, and a slow media upload never delays the next turn batch.
class StreamTask {
  private pending: { timer: unknown; reason: ScheduleReason } | undefined;
  private flight: Promise<UploadResult> | undefined;
  private again = false;
  private failures = 0;

  constructor(private readonly source: BatchSource, private readonly options: UsageSyncServiceOptions,
    private readonly transport: UsageTransport, private readonly clock: UsageSyncClock,
    private readonly signal: AbortSignal) {}

  tick() {
    if (this.pending !== undefined || this.signal.aborted) return;
    if (this.flight) { this.again = true; return; }
    void this.run().catch(() => { /* Logged with its stream in run(). */ });
  }

  private schedule(reason: ScheduleReason, ms: number) {
    if (this.signal.aborted) return;
    const timer = this.clock.setTimeout(() => {
      this.pending = undefined;
      this.tick();
    }, ms);
    this.pending = { timer, reason };
  }

  run(): Promise<UploadResult> {
    if (this.flight) return this.flight;
    this.clear();
    const work = uploadBatches(this.source, this.options, this.transport, this.signal).then(result => {
      this.failures = 0;
      if (result.has_more) this.schedule("backlog", 60_000);
      return result;
    }).catch(error => {
      if (!this.signal.aborted) {
        const status = error instanceof UploadError ? error.status : undefined;
        const backoff = Math.min(300_000, 30_000 * 2 ** Math.min(this.failures++, 4));
        const delay = status === 401 || status === 403 || status === 422 || status === 404 || status === 405
          ? PERIOD : error instanceof UploadError ? error.retryMs ?? backoff : backoff;
        logger.warn("data_sync_failed", { stream: this.source.stream, status, delay_ms: delay, error });
        this.schedule("retry", delay);
      }
      throw error;
    }).finally(() => {
      this.flight = undefined;
      if (this.again) { this.again = false; this.tick(); }
    });
    this.flight = work;
    return work;
  }

  async flush() {
    // Drain an existing request, then check for rows added while it was in flight.
    if (this.flight) await this.flight;
    // Skip the backlog pause on shutdown, but respect failures and rate limits.
    if (this.pending?.reason !== "retry" && !this.signal.aborted) await this.run();
  }

  clear() {
    this.again = false;
    if (this.pending !== undefined) this.clock.clearTimeout(this.pending.timer);
    this.pending = undefined;
  }
}

export class UsageSyncService {
  private readonly clock: UsageSyncClock;
  private readonly transport: UsageTransport;
  private readonly inventory: TeamSkillInventorySyncService;
  private initial?: unknown;
  private interval?: unknown;
  private controller = new AbortController();
  private streams: [StreamTask, StreamTask] | undefined;

  constructor(private readonly options: UsageSyncServiceOptions) {
    this.clock = options.clock ?? systemClock;
    this.transport = new UsageTransport(options.environment, options.fetch);
    this.inventory = new TeamSkillInventorySyncService(options, this.clock, this.transport);
  }

  async start(): Promise<void> {
    if (this.streams) return;
    const enabled = this.transport.enabled;
    logger.info("turn_usage_sync_configured", { data_sync_enabled: enabled, data_sync_interval_ms: PERIOD });
    if (!enabled) return;
    this.controller = new AbortController();
    const task = (source: BatchSource) => new StreamTask(source, this.options, this.transport, this.clock, this.controller.signal);
    this.streams = [task(turns(this.options)), task(media(this.options))];
    this.inventory.start();
    const tick = () => this.streams?.forEach(stream => stream.tick());
    this.initial = this.clock.setTimeout(() => { this.initial = undefined; tick(); }, 30_000);
    this.interval = this.clock.setInterval(tick, PERIOD);
  }

  inventoryChanged() { this.inventory.changed(); }

  async stop(): Promise<void> {
    if (!this.streams) return;
    const streams = this.streams;
    this.streams = undefined;
    this.inventory.stop();
    if (this.initial !== undefined) this.clock.clearTimeout(this.initial);
    if (this.interval !== undefined) this.clock.clearInterval(this.interval);
    this.initial = this.interval = undefined;
    const deadline = this.controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.allSettled(streams.map(stream => stream.flush())),
        new Promise<void>(resolve => {
          timer = setTimeout(resolve, Math.min(2_000, this.options.stopTimeoutMs ?? 2_000));
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      deadline.abort();
      streams.forEach(stream => stream.clear());
    }
  }

  // One-shot sync for callers that need a receipt without starting a scheduler.
  async syncDataServer(): Promise<JsonObject> {
    if (this.transport.owner === "unattributed") return { uploaded: false, skipped_reason: "unconfirmed_owner" };
    if (!this.transport.serverUrl) return { uploaded: false, skipped_reason: "missing_config" };
    const sync = (source: BatchSource) => uploadBatches(source, this.options, this.transport, this.controller.signal);
    const [chatSync, mediaSync] = await Promise.allSettled([
      this.streams ? this.streams[0].run() : sync(turns(this.options)),
      this.streams ? this.streams[1].run() : sync(media(this.options)),
    ]);
    if (chatSync.status === "rejected" && mediaSync.status === "rejected") {
      const errors = [chatSync.reason, mediaSync.reason];
      throw new AggregateError(errors, errors.map(String).join("\n"));
    }
    if (chatSync.status === "rejected") throw chatSync.reason;
    if (mediaSync.status === "rejected") throw mediaSync.reason;
    const chat = chatSync.value;
    const mediaResult = mediaSync.value;
    return {
      target: "cloud", uploaded: !!(chat.accepted_count || mediaResult.accepted_count),
      ...chat, has_more: chat.has_more || mediaResult.has_more,
      ...(mediaResult.accepted_count || mediaResult.quarantined ? { media_usage: { ...mediaResult } } : {}),
      ...(!chat.accepted_count && !mediaResult.accepted_count ? { skipped_reason: "no_turns" } : {}),
    };
  }
}

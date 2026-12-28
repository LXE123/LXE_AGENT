import { hostname } from "node:os";
import { version } from "../../../../../config/desktop-release.json";
import type { SkillCatalog } from "../tooling/skills";
import { nativeCloudFetch, readCloudReceipt } from "../tooling/cloud-http";
import { createLogger, sanitizeLogValue } from "@lxe/core";
import type { JsonObject } from "@lxe/protocol";
import type { SqliteRuntimeStore } from "../state/storage";

type Environment = Record<string, string | undefined>;
type DataServerTargetName = "cloud";

// Only enrich the wire copy. Never send user files or change the raw ID.
function withSkillHints(turn: JsonObject, labels: ReadonlyMap<string, string>): JsonObject {
  if (!Array.isArray(turn.items)) return turn;
  let changed = false;
  const items = turn.items.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    if (item.kind !== "skill_use" && item.kind !== "skill_activation" && item.kind !== "skill_execution") return item;
    if (item.team_skill_id) {
      changed = true;
      return item;
    }
    const label = typeof item.name === "string" ? labels.get(item.name) : undefined;
    if (!label) return item;
    changed = true;
    return { ...item, name_zh: label };
  });
  return changed ? { ...turn, items } : turn;
}

function legacyTurn(turn: JsonObject): JsonObject {
  if (!Array.isArray(turn.items)) return turn;
  return { ...turn, items: turn.items.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item) || !item.team_skill_id) return item;
    const { team_skill_id, team_skill_version, ...rest } = item;
    return rest;
  }) };
}

function rejectsSkillHints(text: string): boolean {
  try {
    const { detail } = JSON.parse(text);
    return Array.isArray(detail) && detail.length > 0 && detail.every(error =>
      error?.type === "extra_forbidden" && Array.isArray(error.loc) &&
      ["client_version", "name_zh", "team_skill_id", "team_skill_version"].includes(error.loc.at(-1)));
  } catch {
    return false;
  }
}

interface DataServerTarget {
  name: DataServerTargetName;
  serverUrl: string;
}

class DataServerUploadError extends Error {
  constructor(
    readonly target: DataServerTargetName,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "DataServerUploadError";
  }
}

export interface TurnUsageSyncClock {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(id: unknown): void;
  setInterval(callback: () => void, delayMs: number): unknown;
  clearInterval(id: unknown): void;
}

const systemClock: TurnUsageSyncClock = {
  setTimeout: (callback, delayMs) => {
    const timer = setTimeout(callback, delayMs);
    timer.unref?.();
    return timer;
  },
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  setInterval: (callback, delayMs) => {
    const timer = setInterval(callback, delayMs);
    timer.unref?.();
    return timer;
  },
  clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
};

interface TurnUsageSyncServiceOptions {
  environment: Environment;
  store: SqliteRuntimeStore;
  skillCatalog?: Pick<SkillCatalog, "bundledSkillLabels" | "teamSkillInventory" | "refreshForUse">;
  gatewayId: string;
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  clock?: TurnUsageSyncClock;
  stopTimeoutMs?: number;
}

const envText = (env: Environment, name: string, fallback = ""): string => String(env[name] ?? fallback).trim();
const envBoolean = (env: Environment, name: string, fallback = false): boolean => {
  const value = envText(env, name).toLowerCase();
  if (["1", "true", "yes", "on"].includes(value)) return true;
  if (["0", "false", "no", "off"].includes(value)) return false;
  return fallback;
};
function uploadTransport(environment: Environment, serverUrl: string) {
  const proxy = environment.LXE_CLOUD_PROXY_URL ?? "";
  const port = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/?$/u.exec(proxy)?.[1];
  const token = envText(environment, "LXE_CLOUD_PROXY_TOKEN");
  const upstream = envText(environment, "LXE_CLOUD_PROXY_UPSTREAM").replace(/\/+$/u, "");
  const headers = new Headers({ "X-LXE-Client": "cli", "content-type": "application/json" });
  if (port && Number(port) <= 65535 && upstream === serverUrl && token) {
    headers.set("X-LXE-Proxy-Token", token);
    return { url: "http://127.0.0.1:" + port, headers };
  }
  return { url: serverUrl, headers };
}

const TURN_USAGE_RETENTION_SECONDS = 365 * 86_400;
const TURN_USAGE_BATCH_LIMIT = 200;
const TURN_USAGE_BATCH_TARGET_BYTES = 1024 * 1024;
const TURN_USAGE_MAX_BATCHES_PER_RUN = 10;
const TURN_USAGE_BACKLOG_DELAY_MS = 60_000;
const INITIAL_DATA_SYNC_DELAY_MS = 5 * 60_000;
const DATA_SYNC_INTERVAL_MS = 3_600_000;
const DATA_SERVER_REQUEST_TIMEOUT_MS = 30_000;

export class TurnUsageSyncService {
  private readonly logger = createLogger("runtime.turn-usage-sync");
  private readonly fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  private readonly clock: TurnUsageSyncClock;
  private readonly intervalTimers: unknown[] = [];
  private readonly active = new Set<Promise<unknown>>();
  private readonly controllers = new Set<AbortController>();
  private readonly flight: { running?: Promise<void>; rerun: boolean } = { rerun: false };
  private readonly initialTimers: unknown[] = [];
  private inventoryTimer: unknown | undefined;
  private lastInventory: string | undefined;
  private inventoryRevision = 0;
  private backlogTimer: unknown | undefined;
  private stopped = true;
  private uploadFailures = 0;

  constructor(private readonly options: TurnUsageSyncServiceOptions) {
    this.fetch = options.fetch ?? ((input, init) => nativeCloudFetch(String(input))(input, init));
    this.clock = options.clock ?? systemClock;
  }

  async start(): Promise<void> {
    if (!this.stopped) return;
    this.stopped = false;
    const dataEnabled = envBoolean(this.options.environment, "LXE_DATA_SERVER_ENABLED");
    this.logger.info("turn_usage_sync_configured", {
      data_sync_enabled: dataEnabled,
      data_sync_interval_ms: DATA_SYNC_INTERVAL_MS,
    });
    if (dataEnabled) {
      this.inventoryChanged();
      const syncTimer = this.clock.setInterval(
        () => {
          void this.requestSingleFlight();
          this.syncInventory(true);
        },
        DATA_SYNC_INTERVAL_MS,
      );
      this.intervalTimers.push(syncTimer);
      const timer = this.clock.setTimeout(() => {
        const index = this.initialTimers.indexOf(timer);
        if (index >= 0) this.initialTimers.splice(index, 1);
        if (this.stopped) return;
        void this.requestSingleFlight();
      }, INITIAL_DATA_SYNC_DELAY_MS);
      this.initialTimers.push(timer);
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.inventoryTimer !== undefined) this.clock.clearTimeout(this.inventoryTimer);
    this.inventoryTimer = undefined;
    for (const timer of this.initialTimers.splice(0)) this.clock.clearTimeout(timer);
    if (this.backlogTimer !== undefined) this.clock.clearTimeout(this.backlogTimer);
    this.backlogTimer = undefined;
    for (const timer of this.intervalTimers.splice(0)) this.clock.clearInterval(timer);
    this.flight.rerun = false;
    for (const controller of this.controllers) controller.abort(new Error("turn usage sync stopped"));
    const active = Promise.allSettled([...this.active]);
    const timeoutMs = Math.max(1, Math.trunc(this.options.stopTimeoutMs ?? 5_000));
    let timer: ReturnType<typeof setTimeout> | undefined;
    // This deadline is part of the awaited shutdown path, so it must remain
    // referenced until either the active work settles or the timeout wins.
    const completed = await Promise.race([
      active.then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (!completed) this.logger.warn("turn_usage_sync_stop_timed_out", {
      timeout_ms: timeoutMs,
      active_tasks: this.active.size,
    });
  }

  // Installs and removals need to reach the server even when no turns were recorded.
  inventoryChanged(): void {
    if (this.stopped || !this.options.skillCatalog || this.inventoryTimer !== undefined ||
        !envBoolean(this.options.environment, "LXE_DATA_SERVER_ENABLED")) return;
    this.inventoryTimer = this.clock.setTimeout(() => {
      this.inventoryTimer = undefined;
      this.syncInventory(false);
    }, 2_000);
  }

  private syncInventory(periodic: boolean): void {
    const { skillCatalog: inventory, environment, store } = this.options;
    const serverUrl = envText(environment, "LXE_DATA_SERVER_URL").replace(/\/+$/u, "");
    if (this.stopped || !inventory || !serverUrl || envText(environment, "LXE_USAGE_OWNER") === "unattributed") return;
    const run = async () => {
      if (periodic) await inventory.refreshForUse();
      if (this.stopped) return;
      const skills = inventory.teamSkillInventory();
      if (!skills || skills.length > 2000) return;
      const signature = JSON.stringify(skills);
      if (!periodic && signature === this.lastInventory) return;
      const snapshot = { ...store.nextInventoryRevision(), skills };
      // A removal can return to the previous state while an update is still in flight.
      this.lastInventory = undefined;
      this.inventoryRevision = snapshot.revision;
      const body = JSON.stringify({ protocol_version: 1, team_skill_inventory: snapshot });
      await this.uploadUsageBatch({ name: "cloud", serverUrl }, body, 0, 0);
      if (snapshot.revision === this.inventoryRevision) this.lastInventory = signature;
    };
    const task = run().catch(error => {
      // This endpoint may still be running the previous protocol. Do not affect turn ACKs.
      this.logger.warn("team_inventory_sync_failed", {
        status: error instanceof DataServerUploadError ? error.status : undefined,
      });
    }).finally(() => this.active.delete(task));
    this.active.add(task);
  }

  async syncDataServer(): Promise<JsonObject> {
    const uploadOwner = envText(this.options.environment, "LXE_USAGE_OWNER") || "device";
    if (uploadOwner === "unattributed") return { uploaded: false, skipped_reason: "unconfirmed_owner" };
    const serverUrl = envText(this.options.environment, "LXE_DATA_SERVER_URL").replace(/\/+$/, "");
    if (!serverUrl) return { uploaded: false, skipped_reason: "missing_config" };
    if (this.backlogTimer !== undefined) this.clock.clearTimeout(this.backlogTimer);
    this.backlogTimer = undefined;
    try {
      const target = { name: "cloud", serverUrl } as const;
      // Finish both streams before retrying. A rejected batch cannot starve the other stream.
      const [turns, images] = await Promise.allSettled([
        this.syncTurnUsageTarget(target, uploadOwner),
        this.syncImageUsageTarget(target, uploadOwner),
      ]);
      if (turns.status === "rejected") throw turns.reason;
      if (images.status === "rejected") throw images.reason;
      this.uploadFailures = 0;
      if (!images.value.accepted_count) return turns.value;
      return {
        ...(turns.value.uploaded ? turns.value : { uploaded: true, target: target.name }),
        image_usage: images.value, has_more: Boolean(turns.value.has_more || images.value.has_more),
      };
    }
    catch (error) {
      // The server checks each attempt; a previous refusal must not latch locally.
      const delayMs = Math.min(300_000, 30_000 * 2 ** Math.min(this.uploadFailures++, 4));
      this.scheduleBacklogSync(delayMs);
      throw error;
    }
  }

  private async syncTurnUsageTarget(target: DataServerTarget, uploadOwner: string): Promise<JsonObject> {
    const cutoff = Date.now() / 1_000 - TURN_USAGE_RETENTION_SECONDS;
    const labels = this.options.skillCatalog?.bundledSkillLabels() ?? new Map<string, string>();
    let acceptedCount = 0;
    let acceptedThroughSequence = this.options.store.turnUsageAcknowledgedSequence(target.serverUrl, uploadOwner) ?? 0;
    let batches = 0;
    let hasMore = false;
    for (; batches < TURN_USAGE_MAX_BATCHES_PER_RUN; batches += 1) {
      const exported = this.options.store.exportTurnUsageBatch(target.serverUrl, cutoff, TURN_USAGE_BATCH_LIMIT, uploadOwner);
      if (exported.turns.length === 0) {
        hasMore = false;
        break;
      }
      const envelope = { protocol_version: 1, gateway_id: this.options.gatewayId, hostname: hostname() };
      const turns: JsonObject[] = [];
      let body = "";
      let hasHints = false;
      for (const turn of exported.turns) {
        let candidate = withSkillHints(turn, labels);
        const includeVersion = hasHints || candidate !== turn;
        let candidateBody = JSON.stringify({
          ...envelope,
          ...(includeVersion && { client_version: version }),
          turns: [...turns, candidate],
        });
        // A previously valid single turn at the byte limit must still be deliverable.
        if (!turns.length && includeVersion && Buffer.byteLength(candidateBody) > TURN_USAGE_BATCH_TARGET_BYTES) {
          candidate = legacyTurn(turn);
          candidateBody = JSON.stringify({ ...envelope, turns: [candidate] });
        }
        if (Buffer.byteLength(candidateBody) > TURN_USAGE_BATCH_TARGET_BYTES) {
          if (turns.length === 0) {
            throw new DataServerUploadError(
              target.name,
              `${target.name} turn usage record exceeds 1 MiB client batch limit`,
              undefined,
            );
          }
          break;
        }
        hasHints ||= candidate !== turn;
        turns.push(candidate);
        body = candidateBody;
      }
      const lastSequence = Number(turns.at(-1)?.sequence ?? 0);
      const legacyBody = () => JSON.stringify({ ...envelope, turns: exported.turns.slice(0, turns.length).map(legacyTurn) });
      const acknowledged = await this.uploadUsageBatch(target, body, turns.length, lastSequence, hasHints ? legacyBody : undefined);
      this.options.store.acknowledgeTurnUsage(target.serverUrl, acknowledged.acceptedThroughSequence, uploadOwner);
      acceptedCount += acknowledged.acceptedCount;
      acceptedThroughSequence = acknowledged.acceptedThroughSequence;
      hasMore = turns.length < exported.turns.length || exported.has_more;
      this.logger.info("data_sync_batch_uploaded", {
        target: target.name,
        turn_count: turns.length,
        batch_bytes: acknowledged.batchBytes,
        accepted_count: acknowledged.acceptedCount,
        accepted_through_sequence: acknowledged.acceptedThroughSequence,
      });
      if (!hasMore) {
        batches += 1;
        break;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    if (hasMore) this.scheduleBacklogSync();
    if (batches === 0) {
      this.logger.info("data_sync_skipped", { reason: "no_turns", target: target.name });
      return { uploaded: false, target: target.name, skipped_reason: "no_turns", has_more: false };
    }
    const result: JsonObject = {
      uploaded: true,
      target: target.name,
      accepted_count: acceptedCount,
      accepted_through_sequence: acceptedThroughSequence,
      batches,
      has_more: hasMore,
    };
    this.logger.info("data_sync_uploaded", result);
    return result;
  }

  private async syncImageUsageTarget(target: DataServerTarget, owner: string) {
    const cutoff = Date.now() / 1_000 - TURN_USAGE_RETENTION_SECONDS;
    let acceptedCount = 0;
    for (let batch = 0; batch < TURN_USAGE_MAX_BATCHES_PER_RUN; batch++) {
      const rows = this.options.store.exportImageUsageBatch(target.serverUrl, cutoff, TURN_USAGE_BATCH_LIMIT + 1, owner);
      if (!rows.length) break;
      const images = rows.slice(0, TURN_USAGE_BATCH_LIMIT);
      let body = JSON.stringify({ protocol_version: 1, images });
      while (Buffer.byteLength(body) > TURN_USAGE_BATCH_TARGET_BYTES) {
        if (images.length === 1) throw new DataServerUploadError(target.name, "image usage record exceeds 1 MiB client batch limit");
        images.length = Math.ceil(images.length / 2);
        body = JSON.stringify({ protocol_version: 1, images });
      }
      const ack = await this.uploadUsageBatch(target, body, images.length, images.at(-1)!.sequence);
      this.options.store.acknowledgeImageUsage(target.serverUrl, ack.acceptedThroughSequence, owner);
      acceptedCount += ack.acceptedCount;
      this.logger.info("image_usage_batch_uploaded", {
        target: target.name, accepted_count: ack.acceptedCount,
        accepted_through_sequence: ack.acceptedThroughSequence, batch_bytes: ack.batchBytes,
      });
      if (rows.length === images.length) break;
      if (batch + 1 === TURN_USAGE_MAX_BATCHES_PER_RUN) {
        this.scheduleBacklogSync();
        return { accepted_count: acceptedCount, has_more: true };
      }
    }
    return { accepted_count: acceptedCount, has_more: false };
  }

  private async uploadUsageBatch(
    target: DataServerTarget,
    body: string,
    recordCount: number,
    lastSequence: number,
    legacyBody?: () => string,
  ): Promise<{ acceptedCount: number; acceptedThroughSequence: number; batchBytes: number }> {
    const controller = new AbortController();
    this.controllers.add(controller);
    const timeout = setTimeout(
      () => controller.abort(new Error("data server request timed out")),
      DATA_SERVER_REQUEST_TIMEOUT_MS,
    );
    try {
      let response: Response;
      let raw: Awaited<ReturnType<typeof readCloudReceipt>>;
      try {
        const transport = uploadTransport(this.options.environment, target.serverUrl);
        const post = () => this.fetch(`${transport.url}/api/v1/agent-data/turn-usage/batches`, {
          method: "POST",
          headers: transport.headers,
          redirect: "error",
          body,
          signal: controller.signal,
        });
        response = await post();
        raw = await readCloudReceipt(response);
        // Older servers reject extra fields before writing any turns. Retry only
        // this exact validation error, under the same timeout and identity.
        if (response.status === 422 && legacyBody && !raw.truncated && rejectsSkillHints(raw.text)) {
          body = legacyBody();
          response = await post();
          raw = await readCloudReceipt(response);
        }
      } catch (error) {
        if (controller.signal.aborted && this.stopped) throw error;
        const message = error instanceof Error ? error.message : String(error);
        throw new DataServerUploadError(
          target.name,
          `${target.name} data server request failed: ${sanitizeLogValue(message)}`,
          undefined,
        );
      }
      if (!response.ok) {
        throw new DataServerUploadError(
          target.name,
          `${target.name} data server returned HTTP ${response.status}: ${sanitizeLogValue(raw.text)}`,
          response.status,
        );
      }
      let payload: Record<string, unknown>;
      try {
        if (raw.truncated) throw Error("response exceeded 1 MiB [truncated]");
        const value: unknown = JSON.parse(raw.text);
        if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("ACK must be an object");
        payload = value as Record<string, unknown>;
      } catch (error) {
        throw new DataServerUploadError(target.name, `${target.name} data server returned an invalid ACK: ${sanitizeLogValue(String(error))}; response=${sanitizeLogValue(raw.text)}`);
      }
      const acceptedCount = Number(payload.accepted_count);
      const acceptedThroughSequence = Number(payload.accepted_through_sequence);
      if ((payload.status !== undefined && payload.status !== "ok") ||
        !Number.isSafeInteger(acceptedCount) || acceptedCount !== recordCount ||
        !Number.isSafeInteger(acceptedThroughSequence) || acceptedThroughSequence !== lastSequence) {
        throw new DataServerUploadError(target.name, `${target.name} data server returned an invalid ACK: ${sanitizeLogValue(raw.text)}`, undefined);
      }
      return { acceptedCount, acceptedThroughSequence, batchBytes: Buffer.byteLength(body) };
    } finally {
      clearTimeout(timeout);
      this.controllers.delete(controller);
    }
  }

  private scheduleBacklogSync(delayMs = TURN_USAGE_BACKLOG_DELAY_MS): void {
    if (this.stopped || this.backlogTimer !== undefined) return;
    this.backlogTimer = this.clock.setTimeout(() => {
      this.backlogTimer = undefined;
      if (!this.stopped) void this.requestSingleFlight();
    }, delayMs);
  }

  private requestSingleFlight(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    const state = this.flight;
    if (state.running) {
      if (!state.rerun) this.logger.debug("turn_usage_sync_single_flight_coalesced");
      state.rerun = true;
      return state.running;
    }
    const runOnce = async (): Promise<void> => {
      const startedAt = Date.now();
      this.logger.info("turn_usage_sync_task_started");
      try {
        await this.syncDataServer();
        this.logger.info("turn_usage_sync_task_completed", {
          status: "completed",
          duration_ms: Date.now() - startedAt,
        });
      } catch (error) {
        this.logger.warn("data_sync_failed", {
          ...(error instanceof DataServerUploadError
            ? { target: error.target }
            : {}),
          error,
        });
        this.logger.info("turn_usage_sync_task_completed", {
          status: "failed",
          duration_ms: Date.now() - startedAt,
        });
      }
    };
    let tracked: Promise<void>;
    tracked = (async () => {
      await runOnce();
      if (!this.stopped && state.rerun) {
        state.rerun = false;
        this.logger.debug("turn_usage_sync_single_flight_rerun");
        await runOnce();
      }
    })().finally(() => {
      state.rerun = false;
      if (state.running === tracked) delete state.running;
      this.active.delete(tracked);
    });
    state.running = tracked;
    this.active.add(tracked);
    return tracked;
  }
}

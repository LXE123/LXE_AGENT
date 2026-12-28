import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { version } from "../../../../../config/desktop-release.json";
import { SkillCatalog } from "../../src/tooling/skills";
import { existsSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SqliteRuntimeStore } from "../../src/state/storage";
import { UsageSyncService, type UsageSyncClock } from "../../src/operations/usage-sync/service";
import { removeTemporaryRoot } from "../temp-directory";
import { testWorkspace } from "../workspace";

class ManualUsageSyncClock implements UsageSyncClock {
  readonly timeouts: Array<{ callback: () => void; delayMs: number }> = [];
  readonly intervals: Array<{ callback: () => void; delayMs: number }> = [];

  setTimeout(callback: () => void, delayMs: number): unknown {
    const timeout = { callback, delayMs };
    this.timeouts.push(timeout);
    return timeout;
  }

  clearTimeout(id: unknown): void {
    const index = this.timeouts.indexOf(id as { callback: () => void; delayMs: number });
    if (index >= 0) this.timeouts.splice(index, 1);
  }

  setInterval(callback: () => void, delayMs: number): unknown {
    const interval = { callback, delayMs };
    this.intervals.push(interval);
    return interval;
  }

  clearInterval(id: unknown): void {
    const index = this.intervals.indexOf(id as { callback: () => void; delayMs: number });
    if (index >= 0) this.intervals.splice(index, 1);
  }

  async fireTimeout(index = 0): Promise<void> {
    const timeout = this.timeouts.splice(index, 1)[0];
    timeout?.callback();
    await Bun.sleep(0);
  }

  async fireInterval(index = 0): Promise<void> {
    this.intervals[index]?.callback();
    await Bun.sleep(0);
  }
}

interface UploadedBatch {
  url: string;
  authorization: string | null;
  body: Record<string, any>;
  bytes: number;
}

const roots: string[] = [];
const waitFor = async (predicate: () => boolean, label: string, timeoutMs = 2_500): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) await Bun.sleep(1);
  if (!predicate()) throw new Error(`timed out waiting for ${label}`);
};

afterEach(async () => {
  for (const root of roots.splice(0)) await removeTemporaryRoot(root);
});

const createStore = async (prefix: string): Promise<SqliteRuntimeStore> => {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  const store = new SqliteRuntimeStore(join(root, "data", "agent.sqlite3"));
  await store.start();
  await store.ensureSession({
    workspace: testWorkspace,
    session_id: "s1",
    source: {
      platform: "feishu",
      extra: {
        bot_app_id: "cli_app",
        bot_id: "ou_bot",
        bot_name: "Shop Bot",
      },
    },
  });
  return store;
};

const recordTurn = async (
  store: SqliteRuntimeStore,
  turnId: string,
  options: { startedAt?: number; tools?: number; owner?: string; skill?: string; release?: { id: string; version: string } } = {},
): Promise<void> => {
  await store.recordTurn("s1", {
    turn_id: turnId,
    ...(options.owner && { upload_owner: options.owner }),
    started_at: options.startedAt ?? Date.now() / 1_000,
    platform: "feishu",
    bot_app_id: "cli_app",
    bot_id: "ou_bot",
    bot_name: "Shop Bot",
    provider: "anthropic",
    model: "claude-test",
    status: "completed",
    elapsed_ms: 123,
    input_tokens: 10,
    output_tokens: 5,
    tool_calls: options.tools ?? 1,
    api_calls: 1,
    tools: Array.from({ length: options.tools ?? 1 }, (_, index) => ({
      name: `tool-${index}`,
      calls: 1,
      errors: 0,
      duration_ms: 3,
    })),
    activations: [{ skill: "inventory", module: "fba" }],
    uses: [{ skill: options.skill ?? "inventory", module: "fba", source: "explicit",
      ...(options.release && { team_skill_id: options.release.id, team_skill_version: options.release.version }),
    }],
  });
};

const seedTurnUsage = (store: SqliteRuntimeStore, count: number): void => {
  const database = new Database(store.path);
  const insert = database.prepare(`
    INSERT INTO turn_usage
      (turn_id, sequence, session_id, started_at, platform, status, elapsed_ms)
    VALUES (?, ?, 's1', ?, 'feishu', 'completed', 1)
  `);
  const insertAll = database.transaction((total: number) => {
    const startedAt = Date.now() / 1_000;
    for (let index = 0; index < total; index += 1) {
      insert.run(`turn-${index}`, index + 1, startedAt + index / 1_000);
    }
  });
  try {
    insertAll(count);
  } finally {
    insert.finalize();
    database.close(true);
  }
};

const ackingFetch = (
  uploads: UploadedBatch[],
): ((input: string | URL | Request, init?: RequestInit) => Promise<Response>) =>
  async (input, init) => {
    const rawBody = String(init?.body ?? "");
    const body = JSON.parse(rawBody) as Record<string, any>;
    uploads.push({
      url: String(input),
      authorization: new Headers(init?.headers).get("authorization"),
      body,
      bytes: new TextEncoder().encode(rawBody).byteLength,
    });
    const turns = body.turns as Array<{ sequence: number }>;
    return Response.json({
      accepted_count: turns.length,
      accepted_through_sequence: turns.at(-1)?.sequence ?? 0,
    });
  };

function bundledCatalog(): SkillCatalog {
  const root = join(import.meta.dir, "../../../../..");
  const catalog = new SkillCatalog(root, join(root, "missing-user-skills"), { sharedSkillsRoot: false });
  catalog.forceRefresh();
  return catalog;
}

const schedulerFor = (
  store: SqliteRuntimeStore,
  fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
  options: { clock?: ManualUsageSyncClock; environment?: Record<string, string>; skillCatalog?: SkillCatalog } = {},
): UsageSyncService => new UsageSyncService({
  environment: {
    LXE_DATA_SERVER_ENABLED: "1",
    LXE_DATA_SERVER_URL: "https://cloud.example/",
    LXE_DATA_SERVER_API_KEY: "cloud-secret",
    ...options.environment,
  },
  store,
  gatewayId: "gateway-one",
  ...(options.clock ? { clock: options.clock } : {}),
  ...(options.skillCatalog && { skillCatalog: options.skillCatalog }),
  fetch,
});

describe("UsageSyncService", () => {
  test("only the active principal uploads and advances its own cursor across switches", async () => {
    const store = await createStore("lxe-usage-owners-");

    const uploads: UploadedBatch[] = [];
    try {
      for (const [i, owner] of ["device", "account:a", "unattributed", "account:b", "account:a"].entries()) {
        await recordTurn(store, "turn-" + i, { owner });
      }
      // Re-recording an existing turn can update its metrics, but its first owner is immutable.
      await expect(recordTurn(store, "turn-1", { owner: "account:b" })).rejects.toThrow("identity");
      const page = store.exportTurnUsageBatch(0, 1, "account:a");
      expect(page).toMatchObject({ has_more: true, acknowledged_sequence: 1, turns: [{ turn_id: "turn-1" }] });
      expect(page.turns[0]!.items).toHaveLength(2);
      expect(store.exportTurnUsageBatch(0, 1, "account:b").has_more).toBe(false);
      expect(store.exportTurnUsageBatch(0, 1, "unattributed").turns).toEqual([]);
      for (const owner of ["unattributed", "account:b", "account:a", "device", "account:b"]) {
        const service = schedulerFor(store, ackingFetch(uploads), { environment: { LXE_USAGE_OWNER: owner } });
        try {
          const result = await service.syncDataServer();
          if (owner === "unattributed") expect(result).toEqual({ uploaded: false, skipped_reason: "unconfirmed_owner" });
        } finally { await service.stop(); }
      }
      expect(uploads.map(u => u.body.turns.map((t: { turn_id: string }) => t.turn_id)))
        .toEqual([["turn-3"], ["turn-1", "turn-4"], ["turn-0"]]);
      expect(store.turnUsageAcknowledgedSequence()).toBe(1);
      expect(store.turnUsageAcknowledgedSequence("account:a")).toBe(5);
      expect(store.turnUsageAcknowledgedSequence("account:b")).toBe(4);
      expect(store.turnUsageAcknowledgedSequence("unattributed")).toBeUndefined();
      expect(store.exportTurnUsageBatch(0, 10, "account:a").turns).toHaveLength(0);
    } finally { await store.stop(); }
  });

  test("long owner IDs sharing a prefix keep separate turn and media queues", async () => {
    const store = await createStore("usage-long-owners-");
    const prefix = "account:" + "x".repeat(120);
    const a = prefix + "a", b = prefix + "b";
    try {
      for (const [id, owner] of [["one", a], ["two", b]] as const) {
        await recordTurn(store, id, { owner: " " + owner });
        store.recordMediaUsage({ turn_id: id, tool_call_id: "img", session_id: "s1", upload_owner: owner + " ",
          created_at: Date.now() / 1000, kind: "image", provider: "openai", model: id, credential_source: "personal",
          input_images: 0, generated_images: 1, duration_ms: 1, status: "success" });
      }
      await recordTurn(store, " one ", { owner: a });
      await expect(recordTurn(store, " one ", { owner: b })).rejects.toThrow("identity");
      const sent: string[] = [];
      const sync = (owner: string) => schedulerFor(store, async (_, init) => {
        const { turns, events } = JSON.parse(String(init!.body));
        const rows = turns ?? events;
        for (const row of rows) sent.push(turns ? "turn-" + row.turn_id : "image-" + row.model);
        return receipt(rows);
      }, { environment: { LXE_USAGE_OWNER: owner } }).syncDataServer();
      expect((await sync(prefix)).uploaded).toBe(false);
      await sync(" " + a + " ");
      expect(sent.sort()).toEqual(["image-one", "turn-one"]);
      expect((await sync(a)).uploaded).toBe(false);
      expect(store.turnUsageAcknowledgedSequence(a + " ")).toBe(3);
      await sync(b);
      expect(sent.sort()).toEqual(["image-one", "image-two", "turn-one", "turn-two"]);
      expect((await sync(b)).uploaded).toBe(false);
    } finally { await store.stop(); }
  });

  test("disabled sync schedules no work", async () => {
    const store = await createStore("lxe-usage-sync-disabled-");
    const clock = new ManualUsageSyncClock();
    const uploads: UploadedBatch[] = [];
    const scheduler = schedulerFor(store, ackingFetch(uploads), { clock, environment: { LXE_DATA_SERVER_ENABLED: "0" } });
    try {
      await scheduler.start();
      expect(clock.timeouts).toHaveLength(0);
      expect(clock.intervals).toHaveLength(0);
      expect(uploads).toHaveLength(0);
    } finally { await scheduler.stop(); await store.stop(); }
  });

  test("checks after 30 seconds and repeats every ten minutes", async () => {
    const store = await createStore("lxe-maintenance-schedule-");
    await recordTurn(store, "turn-1");
    const clock = new ManualUsageSyncClock();
    const uploads: UploadedBatch[] = [];
    const scheduler = new UsageSyncService({
      environment: {
        LXE_DATA_SERVER_ENABLED: "1",
        LXE_DATA_SERVER_URL: "https://cloud.example",
        LXE_DATA_SERVER_API_KEY: "secret",
        LXE_DATA_SERVER_SYNC_INTERVAL_SECONDS: "30",
      },
      store,
      gatewayId: "gateway-one",
      clock,
      fetch: ackingFetch(uploads),
    });

    await scheduler.start();
    await scheduler.start();
    expect(clock.timeouts.map((timer) => timer.delayMs)).toEqual([30_000]);
    expect(clock.intervals.map((timer) => timer.delayMs)).toEqual([600_000]);
    expect(uploads).toHaveLength(0);
    await clock.fireTimeout();
    await waitFor(() => uploads.length === 1, "delayed data sync");
    await scheduler.stop();
    expect(clock.timeouts).toHaveLength(0);
    expect(clock.intervals).toHaveLength(0);
    await store.stop();
  });

  test("uploads only bounded Turn facts and never includes Session or transcript content", async () => {
    const store = await createStore("lxe-maintenance-private-");
    await store.appendMessage("s1", { role: "user", content: `user-secret-${"x".repeat(20 * 1024 * 1024)}` });
    await recordTurn(store, "turn-private");
    const uploads: UploadedBatch[] = [];
    const scheduler = schedulerFor(store, ackingFetch(uploads));

    const result = await scheduler.syncDataServer();
    expect(result).toMatchObject({
      uploaded: true,
      target: "cloud",
      accepted_count: 1,
      accepted_through_sequence: 1,
    });
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.url).toBe("https://cloud.example/api/v1/agent-data/turn-usage/batches");
    expect(uploads[0]?.authorization).toBeNull();
    expect(uploads[0]?.bytes).toBeLessThanOrEqual(1024 * 1024);
    expect(uploads[0]?.body).toEqual({
      protocol_version: 1,
      gateway_id: "gateway-one",
      hostname: hostname(),
      turns: [expect.objectContaining({
        sequence: 1,
        turn_id: "turn-private",
        platform: "feishu",
        bot_app_id: "cli_app",
        provider: "anthropic",
        model: "claude-test",
      })],
    });
    expect(existsSync(join(dirname(store.path), "machine_identity.json"))).toBe(false);
    const serialized = JSON.stringify(uploads[0]?.body);
    for (const forbidden of [
      "messages",
      "session_id",
      "title",
      "user-secret",
      testWorkspace.directory,
    ]) expect(serialized).not.toContain(forbidden);
    expect(uploads[0]?.body.turns[0].items).toEqual([
      { kind: "tool", name: "tool-0", module: "", calls: 1, errors: 0, duration_ms: 3 },
      { kind: "skill_use", name: "inventory", module: "fba", calls: 1 },
    ]);
    await store.stop();
  });

  test("sends official names only for used Skills, including queued legacy items", async () => {
    const store = await createStore("lxe-skill-labels-");
    const uploads: UploadedBatch[] = [];
    const catalog = bundledCatalog();
    const labels = catalog.bundledSkillLabels();
    expect(labels.get("imagegen")).toBe("图片生成与编辑");
    const service = schedulerFor(store, ackingFetch(uploads), { skillCatalog: catalog });
    try {
      await recordTurn(store, "known", { skill: "imagegen" });
      await recordTurn(store, "custom", { skill: "toString" });
      await recordTurn(store, "legacy", { skill: "videogen" });
      const db = new Database(store.path);
      try {
        db.exec(`
          UPDATE turn_usage_items SET name = 'imagegen' WHERE kind = 'tool';
          DELETE FROM turn_usage_items WHERE kind = 'skill_use' AND turn_id = 'legacy';
          UPDATE turn_usage_items SET name = 'videogen' WHERE kind = 'skill_activation' AND turn_id = 'legacy';
        `);
      } finally { db.close(true); }
      const persisted = store.exportTurnUsageBatch(0);
      expect(persisted.turns).toHaveLength(3);
      expect(JSON.stringify(persisted)).not.toContain("name_zh");
      await service.syncDataServer();
      const payload = uploads[0]!.body;
      expect(payload.client_version).toBe(version);
      expect(payload.turns[0].items).toContainEqual({
        kind: "skill_use", name: "imagegen", module: "fba", calls: 1, name_zh: labels.get("imagegen"),
      });
      expect(payload.turns[2].items).toContainEqual({
        kind: "skill_activation", name: "videogen", module: "fba", calls: 1, name_zh: labels.get("videogen"),
      });
      expect(payload.turns[1].items).toContainEqual({ kind: "skill_use", name: "toString", module: "fba", calls: 1 });
      for (const turn of payload.turns) {
        expect(turn.items.find((item: {kind: string}) => item.kind === "tool")).not.toHaveProperty("name_zh");
      }
      expect(JSON.stringify(payload)).not.toContain(labels.get("office-docx")!);
    } finally { await service.stop(); await store.stop(); }
  });

  test("a turn at the 1 MiB limit drops optional labels and waits for its ACK", async () => {
    const store = await createStore("lxe-skill-size-");

    const uploads: UploadedBatch[] = [];
    const ack = ackingFetch(uploads);
    const service = schedulerFor(store, async (url, init) => {
      expect(store.turnUsageAcknowledgedSequence()).toBe(0);
      return ack(url, init);
    }, { skillCatalog: bundledCatalog() });
    try {
      await recordTurn(store, "boundary", { skill: "imagegen", tools: 0 });
      const batch = store.exportTurnUsageBatch(0);
      const original = { protocol_version: 1, gateway_id: "gateway-one", hostname: hostname(), turns: batch.turns };
      // Pad the wire fixture, without relying on a specific hostname or timestamp length.
      const limit = 1024 * 1024;
      batch.turns[0]!.model = "";
      batch.turns[0]!.model = "x".repeat(limit - Buffer.byteLength(JSON.stringify(original)));
      expect(Buffer.byteLength(JSON.stringify(original))).toBe(limit);
      expect(batch.turns[0]!.items).toContainEqual({ kind: "skill_use", name: "imagegen", module: "fba", calls: 1 });
      const exporter = spyOn(store, "exportTurnUsageBatch").mockReturnValueOnce(batch);
      try { await service.syncDataServer(); } finally { exporter.mockRestore(); }
      expect(uploads).toHaveLength(1);
      expect(uploads[0]!.bytes).toBe(limit);
      expect(uploads[0]!.body).toEqual(original);
      expect(uploads[0]!.body).not.toHaveProperty("client_version");
      expect(uploads[0]!.body.turns[0].items[0]).not.toHaveProperty("name_zh");
      expect(store.turnUsageAcknowledgedSequence()).toBe(1);
    } finally { await service.stop(); await store.stop(); }
  });

  test("only a legacy schema rejection retries the same facts without labels before ACK", async () => {
    const store = await createStore("lxe-skill-rollback-");
    const attempts: Record<string, any>[] = [];
    const service = schedulerFor(store, async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      attempts.push(body);
      expect(store.turnUsageAcknowledgedSequence()).toBe(0);
      if (attempts.length === 1) {
        return Response.json({ detail: [{ type: "extra_forbidden", loc: ["body", "private_field"] }] }, { status: 422 });
      }
      if (attempts.length === 2) {
        return Response.json({ detail: [
          { type: "extra_forbidden", loc: ["body", "client_version"] },
          { type: "extra_forbidden", loc: ["body", "turns", 0, "items", 1, "name_zh"] },
        ] }, { status: 422 });
      }
      return Response.json({ accepted_count: 1, accepted_through_sequence: 1 });
    }, { skillCatalog: bundledCatalog() });
    try {
      await recordTurn(store, "retry", { skill: "imagegen" });
      await expect(service.syncDataServer()).rejects.toThrow("HTTP 422");
      expect(attempts).toHaveLength(1);
      await service.syncDataServer();
      expect(attempts).toHaveLength(3);
      expect(attempts[1]).toEqual(attempts[0]);
      const original = structuredClone(attempts[1]!);
      expect(original.client_version).toBe(version);
      delete original.client_version;
      for (const item of original.turns[0].items) delete item.name_zh;
      expect(attempts[2]).toEqual(original);
      expect(store.turnUsageAcknowledgedSequence()).toBe(1);
    } finally { await service.stop(); await store.stop(); }
  });

  test("keeps the watermark unchanged after a lost ACK and safely retransmits", async () => {
    const store = await createStore("lxe-maintenance-retry-");
    await recordTurn(store, "turn-retry");
    const attempts: Array<Record<string, any>> = [];
    let loseAck = true;
    const scheduler = schedulerFor(store, async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, any>;
      attempts.push(body);
      if (loseAck) throw new Error("response lost");
      const turns = body.turns as Array<{ sequence: number }>;
      return Response.json({
        accepted_count: turns.length,
        accepted_through_sequence: turns.at(-1)?.sequence,
      });
    });

    await expect(scheduler.syncDataServer()).rejects.toThrow("response lost");
    expect(store.turnUsageAcknowledgedSequence()).toBe(0);
    loseAck = false;
    await expect(scheduler.syncDataServer()).resolves.toMatchObject({ accepted_count: 1 });
    expect(attempts[0]?.turns).toEqual(attempts[1]?.turns);
    expect(store.turnUsageAcknowledgedSequence()).toBe(1);
    await expect(scheduler.syncDataServer()).resolves.toMatchObject({ uploaded: false, skipped_reason: "no_turns" });
    expect(attempts).toHaveLength(2);
    await store.stop();
  });

  test("retains the cloud watermark through an outage and resumes upload", async () => {
    const store = await createStore("lxe-maintenance-watermarks-");
    await recordTurn(store, "turn-shared");
    const uploads: UploadedBatch[] = [];
    let cloudOffline = true;
    const scheduler = schedulerFor(store, async (input, init) => {
      if (String(input).startsWith("https://cloud.example") && cloudOffline) throw new Error("offline");
      return ackingFetch(uploads)(input, init);
    });

    await scheduler.start();
    await expect(scheduler.syncDataServer()).rejects.toThrow("offline");
    expect(store.turnUsageAcknowledgedSequence()).toBe(0);
    cloudOffline = false;
    await expect(scheduler.syncDataServer()).resolves.toMatchObject({ target: "cloud", accepted_count: 1 });
    expect(store.turnUsageAcknowledgedSequence()).toBe(1);
    expect(uploads.map((upload) => upload.body.turns[0].turn_id)).toEqual(["turn-shared"]);
    await scheduler.stop();
    await store.stop();
  });

  test("keeps acknowledged and pending turns when an old server requires machine_id", async () => {
    const store = await createStore("lxe-usage-sync-old-server-");

    try {
      await recordTurn(store, "acknowledged");
      await schedulerFor(store, ackingFetch([])).syncDataServer();
      await recordTurn(store, "pending-1");
      await recordTurn(store, "pending-2");
      const scheduler = schedulerFor(store, async () => new Response("machine_id required", { status: 422 }));
      await expect(scheduler.syncDataServer()).rejects.toThrow("HTTP 422: machine_id required");
      expect(store.turnUsageAcknowledgedSequence()).toBe(1);
      expect(store.exportTurnUsageBatch(0, 10).turns.map(turn => turn.turn_id)).toEqual(["pending-1", "pending-2"]);
      expect(store.usageOverview(30).totals).toMatchObject({ turns: 3 });
    } finally { await store.stop(); }
  });

  test("does not advance after an invalid ACK or a non-retryable response", async () => {
    const store = await createStore("lxe-maintenance-invalid-ack-");
    await recordTurn(store, "turn-ack");
    let mode: "partial" | "invalid" | "rejected" = "partial";
    const scheduler = schedulerFor(store, async () => {
      if (mode === "partial") {
        return Response.json({ accepted_count: 0, accepted_through_sequence: 1 });
      }
      if (mode === "invalid") {
        return Response.json({ accepted_count: 1, accepted_through_sequence: 999 });
      }
      return new Response(null, { status: 413 });
    });

    await expect(scheduler.syncDataServer()).rejects.toThrow("invalid ACK");
    expect(store.turnUsageAcknowledgedSequence()).toBe(0);
    mode = "invalid";
    await expect(scheduler.syncDataServer()).rejects.toThrow("invalid ACK");
    expect(store.turnUsageAcknowledgedSequence()).toBe(0);
    mode = "rejected";
    await expect(scheduler.syncDataServer()).rejects.toThrow("HTTP 413");
    expect(store.turnUsageAcknowledgedSequence()).toBe(0);
    await store.stop();
  });

  test("actual invalid receipt diagnostics survive without advancing progress", async () => {
    const store = await createStore("lxe-maintenance-real-error-");
    await recordTurn(store, "pending");
    let body = 'not JSON: fixture upstream fault token=fixture-secret';
    const scheduler = schedulerFor(store, async () => new Response(body));
    try {
      await expect(scheduler.syncDataServer()).rejects.toThrow("fixture upstream fault");
      expect(store.turnUsageAcknowledgedSequence()).toBe(0);
      body = '{"accepted_count":1,"accepted_through_sequence":1}' + ' '.repeat(1024 * 1024);
      await expect(scheduler.syncDataServer()).rejects.toThrow("truncated");
      expect(store.turnUsageAcknowledgedSequence()).toBe(0);
    } finally { await store.stop(); }
  });

  test("native transport retries the same persisted batch after HTTP failure without credentials", async () => {
    const store = await createStore("lxe-maintenance-native-http-");
    await recordTurn(store, "native-pending");
    const bodies: string[] = [];
    let fail = true;
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
      expect(request.headers.get("X-LXE-Client")).toBe("cli");
      expect(request.headers.get("Authorization")).toBeNull();
      expect(request.headers.get("Cookie")).toBeNull();
      bodies.push(await request.text());
      if (fail) return new Response("fixture unavailable", { status: 503 });
      return Response.json({ accepted_count: 1, accepted_through_sequence: 1 });
    } });
    const url = server.url.origin;
    const scheduler = new UsageSyncService({ store, gatewayId: "native-gateway",
      environment: { LXE_DATA_SERVER_URL: url } });
    try {
      await expect(scheduler.syncDataServer()).rejects.toThrow("fixture unavailable");
      expect(store.turnUsageAcknowledgedSequence()).toBe(0);
      fail = false;
      await scheduler.syncDataServer();
      expect(bodies.length).toBe(2);
      expect(bodies[0]).toBe(bodies[1]);
      expect(store.turnUsageAcknowledgedSequence()).toBe(1);
    } finally { await scheduler.stop(); await server.stop(true); await store.stop(); }
  });

  test("ownership conflicts retry on a bounded timer and recover without restarting", async () => {
    const store = await createStore("lxe-maintenance-conflict-");
    await recordTurn(store, "pending");
    const clock = new ManualUsageSyncClock();
    const bodies: string[] = [];
    let refused = true;
    const scheduler = schedulerFor(store, async (_input, init) => {
      bodies.push(String(init?.body));
      if (refused) return Response.json({ detail: { code: "upload_instance_conflict" } }, { status: 409 });
      const batch = JSON.parse(String(init?.body));
      return Response.json({ accepted_count: batch.turns.length, accepted_through_sequence: batch.turns.at(-1).sequence });
    }, { clock });
    try {
      await scheduler.start();
      await clock.fireTimeout();
      for (const [index, delayMs] of [30_000, 60_000, 120_000, 240_000, 300_000, 300_000].entries()) {
        await waitFor(() => bodies.length === index + 1 && clock.timeouts.length === 1, "scheduled conflict retry");
        expect(clock.timeouts[0]?.delayMs).toBe(delayMs);
        expect(store.turnUsageAcknowledgedSequence()).toBe(0);
        if (index < 5) await clock.fireTimeout();
      }
      refused = false;
      await clock.fireTimeout();
      await waitFor(() => store.turnUsageAcknowledgedSequence() === 1, "recovered ACK");
      expect(bodies).toHaveLength(7);
      expect(new Set(bodies).size).toBe(1);
      expect(clock.timeouts).toHaveLength(0);

      await recordTurn(store, "pending-again");
      refused = true;
      await clock.fireInterval();
      await waitFor(() => clock.timeouts.length === 1, "reset backoff");
      expect(clock.timeouts[0]?.delayMs).toBe(30_000);
      expect(store.turnUsageAcknowledgedSequence()).toBe(1);
      await scheduler.stop();
      expect(clock.timeouts).toHaveLength(0);
      expect(clock.intervals).toHaveLength(0);
      expect(bodies).toHaveLength(8);
    } finally { await scheduler.stop(); await store.stop(); }
  });

  test("skips records older than 365 days on first sync", async () => {
    const store = await createStore("lxe-maintenance-retention-");
    await recordTurn(store, "turn-old", { startedAt: Date.now() / 1_000 - 366 * 86_400 });
    await recordTurn(store, "turn-new");
    const uploads: UploadedBatch[] = [];
    const scheduler = schedulerFor(store, ackingFetch(uploads));

    await scheduler.syncDataServer();
    expect(uploads[0]?.body.turns.map((turn: Record<string, any>) => turn.turn_id)).toEqual(["turn-new"]);
    expect(uploads[0]?.body.turns[0].sequence).toBe(2);
    expect(store.turnUsageAcknowledgedSequence()).toBe(2);
    await store.stop();
  });

  test("retains already pending records across the retention window and uploads without a key", async () => {
    const store = await createStore("lxe-maintenance-aged-pending-");
    await recordTurn(store, "pending");
    const base = Date.now();
    let offline = true;
    const uploads: UploadedBatch[] = [];
    const scheduler = schedulerFor(store, async (input, init) => {
      expect(new Headers(init?.headers).get("X-LXE-Client")).toBe("cli");
      expect(new Headers(init?.headers).get("authorization")).toBeNull();
      if (offline) throw Error("fixture offline");
      return ackingFetch(uploads)(input, init);
    }, { environment: { LXE_DATA_SERVER_API_KEY: "" } });
    await expect(scheduler.syncDataServer()).rejects.toThrow("fixture offline");
    const originalNow = Date.now;
    try {
      Date.now = () => base + 366 * 86400_000;
      offline = false;
      await scheduler.syncDataServer();
      expect(uploads[0]?.body.turns[0].turn_id).toBe("pending");
      expect(store.turnUsageAcknowledgedSequence()).toBe(1);
    } finally { Date.now = originalNow; await store.stop(); }
  });

  test("caps batches at 200 turns and 1 MiB", async () => {
    const store = await createStore("lxe-maintenance-batches-");
    // Batch boundaries do not depend on recording 205 turns through individual disk writes.
    seedTurnUsage(store, 205);
    const uploads: UploadedBatch[] = [];
    const scheduler = schedulerFor(store, ackingFetch(uploads));

    const result = await scheduler.syncDataServer();
    expect(result).toMatchObject({ uploaded: true, accepted_count: 205, batches: 2, has_more: false });
    expect(uploads.map((upload) => upload.body.turns.length)).toEqual([200, 5]);
    expect(uploads.every((upload) => upload.bytes <= 1024 * 1024)).toBeTrue();
    await store.stop();
  });

  test("stops after ten batches and schedules backlog continuation after 60 seconds", async () => {
    const store = await createStore("lxe-maintenance-backlog-");
    seedTurnUsage(store, 2_001);
    const clock = new ManualUsageSyncClock();
    const uploads: UploadedBatch[] = [];
    const scheduler = schedulerFor(store, ackingFetch(uploads), { clock });

    await scheduler.start();
    const result = await scheduler.syncDataServer();
    expect(result).toMatchObject({ batches: 10, accepted_count: 2_000, has_more: true });
    expect(uploads).toHaveLength(10);
    expect(clock.timeouts.map((timer) => timer.delayMs)).toContain(60_000);
    await scheduler.stop();
    expect(uploads).toHaveLength(11);
    expect(uploads.at(-1)?.body.turns).toMatchObject([{ sequence: 2_001 }]);
    expect(store.turnUsageAcknowledgedSequence()).toBe(2_001);
    expect(clock.timeouts).toHaveLength(0);
    await store.stop();
  }, 15_000);

  test("413 reduces the ceiling for one round, then the next round starts at the normal size", async () => {
    const store = await createStore("usage-413-");
    try {
      seedTurnUsage(store, 600);
      const sizes: number[] = [];
      let limited = true;
      const sync = schedulerFor(store, async (_, init) => {
        const { turns } = JSON.parse(String(init!.body));
        sizes.push(turns.length);
        return limited && turns.length > 50 ? new Response("size", { status: 413 }) : receipt(turns);
      });
      expect(await sync.syncDataServer()).toMatchObject({ accepted_count: 400, has_more: true });
      expect(sizes).toEqual([200, 100, 50, 50, 50, 50, 50, 50, 50, 50]);
      limited = false;
      expect(await sync.syncDataServer()).toMatchObject({ accepted_count: 200, has_more: false });
      expect(sizes.at(-1)).toBe(200);
    } finally { await store.stop(); }
  });

  test("422 probes restore the reduced 413 ceiling after isolating a rejected row", async () => {
    const store = await createStore("usage-413-422-");
    try {
      seedTurnUsage(store, 200);
      const sizes: number[] = [];
      const sync = schedulerFor(store, async (_, init) => {
        const { turns } = JSON.parse(String(init!.body));
        sizes.push(turns.length);
        if (turns.length > 50) return new Response("size", { status: 413 });
        const i = turns.findIndex((t: { sequence: number }) => t.sequence === 3);
        return i < 0 ? receipt(turns) : Response.json({ detail: [{
          loc: ["body", "chat", "turns", i, "input_tokens"], type: "greater_than_equal",
        }] }, { status: 422 });
      });
      expect(await sync.syncDataServer()).toMatchObject({ accepted_count: 199, quarantined: 1, has_more: false });
      expect(sizes).toEqual([200, 100, 50, 2, 50, 1, 50, 50, 50, 47]);
    } finally { await store.stop(); }
  });

  test("keeps data ticks single-flight and performs one coalesced rerun", async () => {
    const store = await createStore("lxe-maintenance-single-flight-");
    await recordTurn(store, "turn-1");
    const clock = new ManualUsageSyncClock();
    let calls = 0;
    let active = 0;
    let maxActive = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const scheduler = schedulerFor(store, async (_input, init) => {
      calls += 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      if (calls === 2) await gate;
      const body = JSON.parse(String(init?.body)) as Record<string, any>;
      active -= 1;
      return Response.json({
        accepted_count: body.turns.length,
        accepted_through_sequence: body.turns.at(-1).sequence,
      });
    }, { clock });

    await scheduler.start();
    await clock.fireTimeout();
    await waitFor(() => calls === 1, "initial data batch");
    await recordTurn(store, "turn-2");
    await clock.fireInterval();
    await waitFor(() => calls === 2, "blocked interval batch");
    await recordTurn(store, "turn-3");
    await clock.fireInterval();
    await clock.fireInterval();
    expect(calls).toBe(2);
    release();
    await waitFor(() => calls === 3, "coalesced rerun");
    expect(maxActive).toBe(1);
    await scheduler.stop();
    await store.stop();
  });
});

test.each([
  ["http://127.0.0.1:34821/", "https://cloud.example/", true],
  ["http://remote.example:34821", "https://cloud.example", false],
  ["http://127.0.0.1:34821", "https://other.example", false],
  ["http://127.0.0.1:34821/path", "https://cloud.example", false],
] as const)("turn usage scopes the loopback token and preserves identity progress (%s, %s)", async (proxy, upstream, enabled) => {
  const store = await createStore("lxe-account-usage-");
  try {
    await recordTurn(store, "turn-1");
    const uploads: UploadedBatch[] = [];
    const send = ackingFetch(uploads);
    const service = schedulerFor(store, (input, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("X-LXE-Proxy-Token")).toBe(enabled ? "local-token" : null);
      return send(input, init);
    }, {environment:{LXE_CLOUD_PROXY_URL:proxy,LXE_CLOUD_PROXY_UPSTREAM:upstream,LXE_CLOUD_PROXY_TOKEN:"local-token"}});
    expect((await service.syncDataServer()).uploaded).toBe(true);
    expect(uploads[0]?.url).toBe((enabled ? "http://127.0.0.1:34821" : "https://cloud.example") + "/api/v1/agent-data/turn-usage/batches");
    expect(store.turnUsageAcknowledgedSequence()).toBe(1);
    expect(store.exportTurnUsageBatch(0).turns).toHaveLength(0);
    await service.stop();
  } finally { await store.stop(); }
});


test("installation snapshots survive restarts, replace versions and send the last removal without a turn", async () => {
  const store = await createStore("team-inventory-");
  const clock = new ManualUsageSyncClock();
  const root = dirname(store.path);
  const catalog = new SkillCatalog(root, join(root, "user"), { sharedSkillsRoot: false });
  mkdirSync(join(root, "skills"));
  const dir = join(catalog.userSkillsRoot, "report");
  mkdirSync(dir, { recursive: true });
  const id = crypto.randomUUID();
  const save = (version: string) => writeFileSync(join(dir, "SKILL.md"),
    "---\nname: secret-name\ndescription: hidden\nmetadata:\n  team-skills-id: " + id +
    "\n  team-skills-version: " + version + "\n---\nprivate contents\n");
  const uploads: Array<Record<string, any>> = [];
  const service = schedulerFor(store, async (_, init) => {
    expect(init?.method).toBe("PUT");
    uploads.push(JSON.parse(String(init?.body)));
    return Response.json({ accepted_count: 0, accepted_through_sequence: 0 });
  }, { clock, skillCatalog: catalog });
  try {
    expect(catalog.teamSkillInventory()).toBeUndefined();
    save("1.0.0");
    catalog.forceRefresh();
    await service.start();
    await clock.fireTimeout();
    expect(clock.intervals.map(t => t.delayMs).sort((a,b) => a-b)).toEqual([600_000, 3_600_000]);
    const first = uploads[0]!.team_skill_inventory;
    expect(uploads[0]).toEqual({ protocol_version: 1, team_skill_inventory: {
      installation_id: first.installation_id, revision: 1, skills: [{ id, version: "1.0.0" }],
    } });
    expect(store.turnUsageAcknowledgedSequence()).toBeUndefined();
    save("1.0.1");
    catalog.forceRefresh();
    service.inventoryChanged();
    service.inventoryChanged();
    await clock.fireTimeout(1);
    expect(uploads[1]!.team_skill_inventory).toEqual({ ...first, revision: 2, skills: [{ id, version: "1.0.1" }] });
    renameSync(dir, join(root, "removed"));
    catalog.forceRefresh();
    service.inventoryChanged();
    await clock.fireTimeout(1);
    expect(uploads[2]!.team_skill_inventory).toEqual({ ...first, revision: 3, skills: [] });
    await service.stop();
    await store.stop();
    await store.start();
    expect(store.nextInventoryRevision()).toEqual({ installation_id: first.installation_id, revision: 4 });
  } finally { await service.stop(); await store.stop(); }
});

test("a queued release survives reinstall and only the legacy retry strips its provenance", async () => {
  const store = await createStore("team-usage-");
  const release = { id: crypto.randomUUID(), version: "1.0.0" };
  const attempts: Record<string, any>[] = [];
  const service = schedulerFor(store, async (_, init) => {
    attempts.push(JSON.parse(String(init?.body)));
    if (attempts.length === 1) return Response.json({ detail: [
      { type: "extra_forbidden", loc: ["body", "turns", 0, "items", 0, "team_skill_id"] },
      { type: "extra_forbidden", loc: ["body", "turns", 0, "items", 0, "team_skill_version"] },
    ] }, { status: 422 });
    return Response.json({ accepted_count: 2, accepted_through_sequence: 2 });
  });
  try {
    await recordTurn(store, "old", { release, tools: 0 });
    await recordTurn(store, "new", { tools: 0, release: { ...release, version: "1.0.1" } });
    const toVersions = (turns: any[]) => turns.map(t => t.items[0].team_skill_version);
    expect(toVersions(store.exportTurnUsageBatch(0).turns)).toEqual(["1.0.0", "1.0.1"]);
    await service.syncDataServer();
    expect(toVersions(attempts[0]!.turns)).toEqual(["1.0.0", "1.0.1"]);
    expect(attempts[0]!.turns[0].items[0].team_skill_id).toBe(release.id);
    expect(attempts[1]!.turns[0].items[0]).toEqual({ name: "inventory", kind: "skill_use", calls: 1, module: "fba" });
    expect(store.exportTurnUsageBatch(0).turns).toEqual([]);
  } finally { await service.stop(); await store.stop(); }
});


test("unconfirmed identity withholds inventory and a rejected inventory never blocks turn uploads", async () => {
  const store = await createStore("team-auth-");
  const catalog = bundledCatalog();
  const clock = new ManualUsageSyncClock();
  const requests: string[] = [];
  const fetcher = async (_url: string | URL | Request, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body));
    requests.push(payload.team_skill_inventory ? "inventory" : "usage");
    if (payload.team_skill_inventory) return Response.json({ detail: "upgrade" }, { status: 422 });
    return Response.json({ accepted_count: 1, accepted_through_sequence: 1 });
  };
  for (const owner of ["unattributed", "device"]) {
    const service = schedulerFor(store, fetcher, { clock, skillCatalog: catalog, environment: { LXE_USAGE_OWNER: owner } });
    try {
      await service.start();
      await clock.fireTimeout();
      if (owner === "unattributed") {
        expect(requests).toEqual([]);
      } else {
        await recordTurn(store, "available");
        await service.syncDataServer();
        expect(requests).toEqual(["inventory", "usage"]);
        expect(store.turnUsageAcknowledgedSequence()).toBe(1);
      }
    } finally { await service.stop(); }
  }
  await store.stop();
});

test("independent image ACKs preserve the caller, redact local IDs and survive a lost response", async () => {
  const store = await createStore("lxe-image-ack-");
  try {
    const now = Date.now() / 1000;
    await store.recordTurn("s1", { turn_id: "turn", credential_source: "company", upload_owner: "account:a",
      started_at: now, status: "completed", elapsed_ms: 2, input_tokens: 5, output_tokens: 9,
      tool_calls: 1, api_calls: 1, tools: [], activations: [] });
    const row = {
      turn_id: "turn", tool_call_id: "secret-tool/1", upload_owner: "account:a",
      session_id: "private-session", created_at: now, kind: "image", credential_source: "personal",
      provider: "openai", model: "image", input_images: 0, generated_images: 2, duration_ms: 100, status: "success",
      usage: { total_tokens: 12, input_tokens_details: { text_tokens: 5, image_tokens: 0 } },
    } as const;
    store.recordMediaUsage(row);
    store.recordMediaUsage({ ...row, tool_call_id: "secret-tool/2", credential_source: "company", status: "error" });
    store.recordMediaUsage({ ...row, turn_id: "other", upload_owner: "account:b" });
    const db = new Database(store.path);
    db.run("UPDATE media_usage SET usage_json=json_set(usage_json, '$.usage.prompt', 'forbidden')");
    db.close();
    const attempts: any[] = [];
    const sync = schedulerFor(store, async (_url, init) => {
      const batch = JSON.parse(String(init?.body));
      attempts.push(batch);
      if (batch.events && attempts.length === 2) throw Error("lost response");
      return Response.json({ status: "ok", accepted_count: (batch.events ?? batch.turns).length,
        accepted_through_sequence: (batch.events ?? batch.turns).at(-1).sequence });
    }, { environment: { LXE_USAGE_OWNER: "account:a" } });
    await expect(sync.syncDataServer()).rejects.toThrow("lost response");
    expect(attempts[0].turns[0].credential_source).toBe("company");
    expect(attempts[1].events).toMatchObject([
      { credential_source: "personal", generated_images: 2, usage: row.usage },
      { credential_source: "company", status: "error" },
    ]);
    const [one, two] = attempts[1].events;
    expect(one.event_id).toMatch(/^[0-9a-f]{64}$/);
    expect(one.event_id).not.toBe(two.event_id);
    expect(JSON.stringify(attempts[1])).not.toMatch(/private-session|secret-tool|forbidden|account:|turn_id/);
    await expect(sync.syncDataServer()).resolves.toMatchObject({ uploaded: true, media_usage: { accepted_count: 2 } });
    expect(attempts[2]).toEqual(attempts[1]);
    await expect(sync.syncDataServer()).resolves.toMatchObject({ uploaded: false });
    expect(attempts).toHaveLength(3);
    expect(store.exportMediaUsageBatch(0, 200, "account:b")).toHaveLength(1);
    expect(store.exportMediaUsageBatch(0, 200, "account:a")).toEqual([]);
    expect(store.exportMediaUsageBatch(0, 200, "unattributed")).toHaveLength(0);
  } finally { await store.stop(); }
});

test("a rejected chat upload does not block images and invalid image ACKs never advance the cursor", async () => {
  const store = await createStore("lxe-image-batches-");
  try {
    await recordTurn(store, "turn");
    for (let i = 0; i < 201; i++) {
      store.recordMediaUsage({
        turn_id: "turn", tool_call_id: String(i), session_id: "s1", created_at: Date.now() / 1000,
        kind: "image", credential_source: "personal", provider: "volcengine", model: "seedream",
        input_images: 1, generated_images: 1, duration_ms: 8, status: "success",
      });
    }
    const sizes: number[] = [];
    const sync = schedulerFor(store, async (_url, init) => {
      const { events: images } = JSON.parse(String(init?.body));
      if (!images) return Response.json({ detail: "unsupported" }, { status: 422 });
      sizes.push(images.length);
      return Response.json({ status: "ok", accepted_count: images.length,
        accepted_through_sequence: sizes.length === 1 ? 999 : images.at(-1).sequence });
    });
    await expect(sync.syncDataServer()).rejects.toThrow("422");
    await expect(sync.syncDataServer()).rejects.toThrow("422");
    expect(sizes).toEqual([200, 200, 1]);
    expect(store.exportMediaUsageBatch(0, 200, "device")).toHaveLength(0);
    expect(store.exportTurnUsageBatch(0).turns).toHaveLength(1);
  } finally { await store.stop(); }
});

const addImage = (store: SqliteRuntimeStore, id: string) => store.recordMediaUsage({
  turn_id: id, session_id: "s1", tool_call_id: "nested/1", created_at: Date.now() / 1000,
  kind: "image", provider: "openai", model: "img", credential_source: "personal",
  input_images: 0, generated_images: 1, duration_ms: 1200, status: "success",
});

function receipt(rows: { sequence: number }[]) {
  return Response.json({ status: "ok", accepted_count: rows.length, accepted_through_sequence: rows.at(-1)!.sequence });
}

test("moving the server carries both cursors and sends only pending usage and revisions", async () => {
  const store = await createStore("usage-move-");
  const sent: string[] = [];
  const send = async (url: string | URL | Request, init?: RequestInit) => {
    const { turns, events } = JSON.parse(String(init!.body));
    expect(String(url)).toEndWith(turns ? "/turn-usage/batches" : "/media-usage/batches");
    if (events) expect(events[0].kind).toBe("image");
    const rows = turns ?? events;
    sent.push((turns ? "turn " : "media ") + rows.map((row: any) => row.sequence).join(","));
    return receipt(rows);
  };
  try {
    const original = schedulerFor(store, send);
    const moved = schedulerFor(store, send, { environment: { LXE_DATA_SERVER_URL: "https://new.example" } });
    await recordTurn(store, "one"); addImage(store, "one");
    await original.syncDataServer();
    expect((await moved.syncDataServer()).uploaded).toBe(false);
    await recordTurn(store, "two"); addImage(store, "two");
    await moved.syncDataServer();
    await store.recordTurn("s1", { turn_id: "one", status: "completed", started_at: Date.now()/1000,
      input_tokens: 55, output_tokens: 10, elapsed_ms: 100, api_calls: 1, tool_calls: 0, tools: [], activations: [] });
    await original.syncDataServer();
    expect(sent).toEqual(["turn 1", "media 1", "turn 2", "media 2", "turn 3"]);
    const db = new Database(store.path, { readonly: true });
    try {
      expect(db.query("SELECT input_tokens,output_tokens FROM agent_sessions WHERE session_id='s1'").get())
        .toEqual({ input_tokens: 65, output_tokens: 15 });
    } finally { db.close(); }
  } finally { await store.stop(); }
});

test("isolates only proven item failures, keeps the original, and delivers the suffix", async () => {
  const store = await createStore("usage-invalid-");
  try {
    for (const id of ["a", "b", "c"]) addImage(store, id);
    const sent: number[][] = [];
    const sync = schedulerFor(store, async (_, init) => {
      const rows = JSON.parse(String(init!.body)).events;
      const sequences = rows.map((row: any) => row.sequence);
      sent.push(sequences);
      const i = sequences.indexOf(2);
      return i === -1 ? receipt(rows) : Response.json({ detail: [{
        loc: ["body", "events", i, "generated_images"], type: "greater_than_equal", msg: "counter below minimum",
      }] }, { status: 422 });
    });
    expect(await sync.syncDataServer()).toMatchObject({ media_usage: { accepted_count: 2, quarantined: 1 } });
    expect(sent).toEqual([[1,2,3],[1],[2,3],[2],[3]]);
    expect(store.exportMediaUsageBatch(0, 1, "device")).toEqual([]);
    const db = new Database(store.path, { readonly: true });
    try {
      expect(db.query("SELECT stream,sequence,reason FROM usage_sync_rejections").get())
        .toEqual({ stream: "media", sequence: 2, reason: expect.stringContaining("counter below minimum") });
      expect(db.query("SELECT COUNT(*) AS n FROM media_usage").get()).toEqual({ n: 3 });
    } finally { db.close(); }
  } finally { await store.stop(); }
});

test("a corrupt media counter and an indexed turn rejection do not block subsequent usage", async () => {
  const store = await createStore("usage-corrupt-");
  try {
    for (const id of ["bad", "good"]) {
      await recordTurn(store, id);
      addImage(store, id);
    }
    const db = new Database(store.path);
    try {
      db.run("UPDATE media_usage SET usage_json='{' WHERE turn_id='bad'");
      db.run("UPDATE turn_usage SET input_tokens=-1 WHERE turn_id='bad'");
    } finally { db.close(); }
    const sync = schedulerFor(store, async (_, init) => {
      const { turns, events } = JSON.parse(String(init!.body));
      if (turns?.[0].input_tokens === -1) return Response.json({ detail: [
        { type: "greater_than_equal", loc: ["body", "chat", "turns", 0, "input_tokens"] },
      ] }, { status: 422 });
      expect((turns ?? events).map((row: { sequence: number }) => row.sequence)).toEqual([2]);
      return receipt(turns ?? events);
    });
    const result = { accepted_count: 1, quarantined: 1, accepted_through_sequence: 2 };
    expect(await sync.syncDataServer()).toMatchObject({ ...result, media_usage: result });
  } finally { await store.stop(); }
});

test("one row with unsupported protocol fields stays pending across restarts", async () => {
  const store = await createStore("usage-version-");
  try {
    await recordTurn(store, "a");
    const sync = schedulerFor(store, async () => Response.json({ detail: [
      { type: "extra_forbidden", loc: ["body", "AgentTurnUsageBatchIn", "turns", 0, "credential_source"] },
    ] }, { status: 422 }));
    await expect(sync.syncDataServer()).rejects.toThrow("HTTP 422");
    expect(store.turnUsageAcknowledgedSequence()).toBe(0);
    await store.stop(); await store.start();
    const uploads: UploadedBatch[] = [];
    await schedulerFor(store, ackingFetch(uploads)).syncDataServer();
    expect(uploads[0]!.body.turns[0].turn_id).toBe("a");
  } finally { await store.stop(); }
});

test("independent retries respect Retry-After and keep both failure diagnostics", async () => {
  const store = await createStore("usage-retry-");
  const clock = new ManualUsageSyncClock();
  const seen: string[] = [];
  const sync = schedulerFor(store, async (_, init) => {
    const media = !!JSON.parse(String(init!.body)).events;
    seen.push(media ? "media" : "turns");
    return media ? new Response("wait for media", { status: 429, headers: { "Retry-After": "900" } })
      : new Response("turn outage", { status: 503 });
  }, { clock });
  try {
    await recordTurn(store, "a"); addImage(store, "a");
    await sync.start();
    await clock.fireTimeout();
    expect(clock.timeouts.map(t => t.delayMs).sort((a,b) => a-b)).toEqual([30_000, 900_000]);
    await clock.fireInterval();
    expect(seen).toEqual(["turns", "media"]);
    await clock.fireTimeout(clock.timeouts.findIndex(t => t.delayMs === 30_000));
    expect(seen).toEqual(["turns", "media", "turns"]);
    await sync.stop();
    expect(clock.timeouts).toHaveLength(0);
    expect(seen).toEqual(["turns", "media", "turns"]);
    const oneShot = schedulerFor(store, async url => new Response(String(url).includes("media-usage") ? "media outage" : "turn outage", { status: 503 }));
    await expect(oneShot.syncDataServer()).rejects.toThrow(/turn outage[\s\S]+media outage/);
  } finally { await sync.stop(); await store.stop(); }
});

test.each([
  ["9999999", 86_400_000],
  [new Date(Date.now() + 3 * 86_400_000).toUTCString(), 86_400_000],
  ["invalid", 30_000],
] as const)("Retry-After %s uses bounded backoff even on shutdown", async (header, expected) => {
  const store = await createStore("usage-429-");
  const clock = new ManualUsageSyncClock();
  let requests = 0;
  const sync = schedulerFor(store, async () => {
    requests++;
    return new Response("limited", { status: 429, headers: { "Retry-After": header } });
  }, { clock });
  try {
    await recordTurn(store, "a");
    await sync.start();
    await clock.fireTimeout();
    expect(clock.timeouts.map(timer => timer.delayMs)).toEqual([expected]);
    await clock.fireInterval();
    await sync.stop();
    expect(requests).toBe(1);
    expect(store.turnUsageAcknowledgedSequence()).toBe(0);
  } finally { await sync.stop(); await store.stop(); }
});

test("short sessions flush both streams within a single shutdown deadline", async () => {
  const store = await createStore("usage-stop-");
  const clock = new ManualUsageSyncClock();
  const signals: AbortSignal[] = [];
  try {
    await recordTurn(store, "a"); addImage(store, "a");
    const sync = new UsageSyncService({
      store, gatewayId: "gateway", environment: { LXE_DATA_SERVER_ENABLED: "1", LXE_DATA_SERVER_URL: "https://test.invalid" },
      clock, stopTimeoutMs: 30,
      fetch: async (_, init) => {
        const signal = init!.signal!;
        signals.push(signal);
        return new Promise<Response>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
      },
    });
    await sync.start();
    await sync.stop();
    expect(signals).toHaveLength(2);
    expect(signals.every(signal => signal.aborted)).toBe(true);
    expect(clock.timeouts).toHaveLength(0);
    expect(clock.intervals).toHaveLength(0);
    expect(store.turnUsageAcknowledgedSequence()).toBe(0);
    const completed = schedulerFor(store, async (_, init) => {
      const batch = JSON.parse(String(init!.body));
      return receipt(batch.turns ?? batch.events);
    }, { clock });
    await completed.start();
    await completed.stop();
    expect(store.turnUsageAcknowledgedSequence()).toBe(1);
    expect(store.exportMediaUsageBatch(0, 10, "device")).toHaveLength(0);
  } finally { await store.stop(); }
});

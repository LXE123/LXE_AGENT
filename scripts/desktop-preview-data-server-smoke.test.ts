import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configureLogging } from "../packages/foundation/core/src/index";
import { resolveDataServerRuntimeEnvironment } from "../apps/desktop/src/main/cloud/data-server-policy";
import { usesPackagedRuntime } from "../apps/desktop/src/main/app-shell/launch-mode";
import { DesktopConfigStore } from "../apps/desktop/src/main/config-store";
import { TurnUsageSyncService } from "../packages/agent/runtime/src/operations/turn-usage-sync";
import { SqliteRuntimeStore } from "../packages/agent/runtime/src/state/storage";

const serveOnAvailablePort = (fetch: (request: Request) => Promise<Response>) => {
  const firstPort = 49_152 + (process.pid % 10_000);
  for (let offset = 0; offset < 100; offset += 1) {
    try {
      return Bun.serve({ hostname: "127.0.0.1", port: firstPort + offset, fetch });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    }
  }
  throw new Error("No available local port for Preview Data Server smoke test");
};

test.each(["packaged", "preview", "development"] as const)("%s schedules native turn uploads with scoped desktop configuration", async (mode) => {
  const root = mkdtempSync(join(tmpdir(), "lxe-preview-data-server-smoke-"));
  const dataRoot = join(root, "var");
  const apiKey = "lxe_run_" + "t".repeat(43);
  const managedSecret = "inherited-admin-secret-must-not-win";
  const uploads: Array<{ authorization: string; client: string; body: string }> = [];
  const server = serveOnAvailablePort(async (request) => {
    const body = await request.text();
    uploads.push({
      authorization: request.headers.get("authorization") ?? "",
      client: request.headers.get("x-lxe-client") ?? "",
      body,
    });
    const turns = (JSON.parse(body) as { turns: Array<{ sequence: number }> }).turns;
    return Response.json({
      accepted_count: turns.length,
      accepted_through_sequence: turns.at(-1)?.sequence ?? 0,
    });
  });
  const config = new DesktopConfigStore(dataRoot, root, {
    isEncryptionAvailable: () => true,
    encryptString: value => Buffer.from(value),
    decryptString: value => value.toString(),
  });
  const runtimeEnvironment = () => resolveDataServerRuntimeEnvironment({
    packaged: usesPackagedRuntime(mode),
    sourceEnvironment: { LXE_DATA_SERVER_API_KEY: managedSecret },
    managedEnvironment: config.environment(),
  });
  expect(runtimeEnvironment()).toEqual({ LXE_DATA_SERVER_ENABLED: "1", LXE_DATA_SERVER_URL: "http://10.88.0.1:8000" });
  config.saveCloudEnrollment({
    deviceId: "test-device", deviceName: "Desktop", vpnIp: "10.88.0.2", tunnelName: "test-tunnel",
    dataServerUrl: `http://127.0.0.1:${server.port}`, apiKey,
  });
  const environment = runtimeEnvironment();
  const logging = configureLogging({
    projectRoot: root,
    stateRoot: dataRoot,
    environment: {
      LOCAL_LOGS_ENABLED: "1",
      LOG_LEVEL: "ERROR",
      RUNTIME_LOG_LEVEL: "INFO",
    },
  });
  const store = new SqliteRuntimeStore(join(dataRoot, "db", "agent.sqlite3"));
  await store.start();
  await store.ensureSession({
    session_id: "preview-session",
    source: { platform: "preview-smoke" },
    workspace: { directory: root, worktree: root },
  });
  await store.appendMessage("preview-session", { role: "user", content: "preview upload" });
  await store.recordTurn("preview-session", {
    turn_id: "preview-turn",
    started_at: Date.now() / 1_000,
    platform: "preview-smoke",
    provider: "custom",
    model: "preview-model",
    status: "completed",
    elapsed_ms: 12,
    api_calls: 1,
    tool_calls: 0,
    input_tokens: 2,
    output_tokens: 3,
    tools: [],
    activations: [],
  });
  const intervals: unknown[] = [];
  const initialTasks: Array<() => void> = [];
  const scheduler = new TurnUsageSyncService({
    environment,
    store,
    gatewayId: "preview-gateway",
    clock: {
      setTimeout: (callback, _delayMs) => {
        initialTasks.push(callback);
        return callback;
      },
      clearTimeout: (callback) => {
        const index = initialTasks.indexOf(callback as () => void);
        if (index >= 0) initialTasks.splice(index, 1);
      },
      setInterval: (_callback, _delayMs) => {
        const interval = Symbol("interval");
        intervals.push(interval);
        return interval;
      },
      clearInterval: (interval) => {
        const index = intervals.indexOf(interval);
        if (index >= 0) intervals.splice(index, 1);
      },
    },
  });

  try {
    await scheduler.start();
    expect(uploads).toHaveLength(0);
    initialTasks.shift()?.();
    for (let attempt = 0; attempt < 100 && uploads.length === 0; attempt += 1) await Bun.sleep(1);
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.authorization).toBe("");
    expect(uploads[0]?.client).toBe("cli");
    expect(JSON.parse(uploads[0]?.body ?? "{}")).toMatchObject({
      protocol_version: 1,
      gateway_id: "preview-gateway",
      turns: [{ turn_id: "preview-turn", platform: "preview-smoke" }],
    });
    expect(uploads[0]?.body).not.toContain("preview-session");
    expect(uploads[0]?.body).not.toContain("preview upload");
    let log = "";
    for (let attempt = 0; attempt < 100; attempt += 1) {
      log = readFileSync(logging.filePath!, "utf8");
      if (log.includes('"message":"data_sync_uploaded"')) break;
      await Bun.sleep(1);
    }
    expect(log).toContain('"message":"turn_usage_sync_configured"');
    expect(log).toContain('"data_sync_enabled":true');
    expect(log).toContain('"message":"data_sync_uploaded"');
    expect(log).toContain('"target":"cloud"');
    expect(log).not.toContain(apiKey);
    expect(log).not.toContain(managedSecret);
  } finally {
    await scheduler.stop();
    await store.stop();
    await logging.close();
    await server.stop(true);
    rmSync(root, { recursive: true, force: true });
  }
});

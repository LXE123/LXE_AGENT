import { afterAll, beforeAll, expect, test } from "bun:test";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import nativeFocusSuites from "./native-focus-suites.json";
import { buildCatalogGuest, serveRenderer } from "./renderer-server";

let server: ReturnType<typeof Bun.serve> | undefined;
let output: string;
let url: string;
const require = createRequire(import.meta.url);
beforeAll(async () => {
  output = mkdtempSync(resolve(tmpdir(), "lxe-renderer-build-"));
  ({ server, url } = await serveRenderer(output));
  await Bun.write(resolve(output, "chat-image.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="576" height="1024"><rect width="100%" height="100%" fill="teal"/></svg>');
}, 120_000);
afterAll(async () => {
  try { await worker?.close(); }
  finally {
    server?.stop(true);
    if (output) rmSync(output, { recursive: true, force: true });
  }
});

const suiteTimeout = 45_000;
let worker: ReturnType<typeof startWorker> | undefined;

function createProfile() {
  return mkdtempSync(resolve(tmpdir(), "lxe-renderer-test-"));
}
function removeProfile(profile: string) {
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
type WorkerMessage = "ready" | {
  id: number; suite: string; passed: string[]; ok: boolean;
  error?: string; errors?: string[]; state?: unknown;
};
function spawnRenderer(mode: string, profile: string, ipc?: (message: WorkerMessage) => void) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return Bun.spawn([
    require(resolve(import.meta.dirname, "../../../desktop/node_modules/electron")),
    // Electron on Windows rejects arguments after a URL; keep the URL last.
    resolve(import.meta.dirname, "runner.cjs"), mode, profile, url,
  ], {
    env, stdin: "ignore", stdout: "pipe", stderr: "pipe",
    ...(ipc ? { ipc, serialization: "json" as const } : {}),
  });
}

async function runNativeSuite(suite: string) {
  const profile = createProfile();
  try {
    if (suite === "overview-pages") await buildCatalogGuest(profile);
    const child = spawnRenderer(suite, profile);
    const timer = setTimeout(() => child.kill("SIGKILL"), suiteTimeout);
    try {
      const [exitCode, stdout, stderr] = await Promise.all([
        child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
      ]);
      expect(exitCode, `Renderer ${suite}\n${stdout}\n${stderr}`).toBe(0);
      const line = stdout.split("\n").find(line => line.startsWith("LXE_BEHAVIOR_RESULT="));
      expect(line, `Renderer did not report completed scenarios\n${stdout}\n${stderr}`).toBeDefined();
      return JSON.parse(line!.slice("LXE_BEHAVIOR_RESULT=".length));
    } finally {
      clearTimeout(timer);
      if (child.exitCode === null) { child.kill("SIGKILL"); await child.exited; }
    }
  } finally { removeProfile(profile); }
}

const logLimit = 16 * 1024;
const truncated = Buffer.from("[truncated]\n");
function appendLog(tail: Buffer, chunk: Uint8Array): Buffer {
  const size = tail.length + chunk.length;
  if (size <= logLimit) return Buffer.concat([tail, chunk]);
  const skip = size - logLimit + truncated.length;
  return Buffer.concat([truncated, tail.subarray(skip), chunk.subarray(Math.max(0, skip - tail.length))]);
}

function startWorker() {
  const profile = createProfile();
  let reply = Promise.withResolvers<WorkerMessage>();
  let child: ReturnType<typeof spawnRenderer>;
  try { child = spawnRenderer("--worker", profile, message => reply.resolve(message)); }
  catch (error) { removeProfile(profile); throw error; }
  let stdout: Buffer = Buffer.alloc(0), stderr: Buffer = Buffer.alloc(0);
  const pipes = new AbortController();
  const stdoutDone = child.stdout.pipeTo(new WritableStream<Uint8Array>({
    write(chunk) { stdout = appendLog(stdout, chunk); },
  }), { signal: pipes.signal });
  const stderrDone = child.stderr.pipeTo(new WritableStream<Uint8Array>({
    write(chunk) { stderr = appendLog(stderr, chunk); },
  }), { signal: pipes.signal });
  const drained = Promise.allSettled([stdoutDone, stderrDone]);
  let id = 0;
  const stopped = child.exited.then(code => {
    throw new Error(`Renderer worker exited (${code}) waiting for ${id === 0 ? "startup" : "suite " + id}`);
  });
  async function request(suite: string) {
    if (id === 0) expect(await reply.promise).toBe("ready");
    else { stdout = Buffer.alloc(0); stderr = Buffer.alloc(0); }
    reply = Promise.withResolvers<WorkerMessage>();
    child.send({ id: ++id, suite });
    const report = await reply.promise;
    if (report === "ready") throw new Error("Unexpected second renderer worker handshake");
    expect(report.id).toBe(id);
    if (!report.ok) {
      expect(report.error).toBeTruthy();
      throw new Error(`${report.error}\nCompleted scenarios: ${JSON.stringify(report.passed)}\nRenderer errors: ${JSON.stringify(report.errors)}\nState: ${JSON.stringify(report.state)}`);
    }
    return report;
  }
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  let closing: Promise<void> | undefined;
  function close(force = false) {
    return closing ??= shutdown(force);
  }
  async function shutdown(force: boolean) {
    const timer = setTimeout(() => child.kill("SIGKILL"), 2_000);
    try {
      if (!exited()) {
        if (force) child.kill("SIGKILL");
        else child.disconnect();
      }
    } finally {
      try { await child.exited; }
      finally {
        clearTimeout(timer);
        // A descendant can keep the pipes open after Electron exits.
        await Promise.race([drained, Bun.sleep(1_000)]);
        pipes.abort();
        removeProfile(profile);
      }
    }
  }
  return {
    get exited() { return exited(); },
    close,
    async run(suite: string) {
      const deadline = Promise.withResolvers<never>();
      const timer = setTimeout(() => deadline.reject(new Error(`Renderer ${suite} timed out after ${suiteTimeout}ms`)), suiteTimeout);
      try {
        return await Promise.race([request(suite), deadline.promise, stopped]);
      } catch (error) {
        await close(true);
        throw new Error(`${error instanceof Error ? error.message : String(error)}\nstdout:\n${stdout}\nstderr:\n${stderr}`);
      } finally { clearTimeout(timer); }
    },
  };
}

async function runOffscreenSuite(suite: string) {
  if (worker?.exited) {
    const previous = worker;
    worker = undefined;
    await previous.close();
  }
  const current = worker ??= startWorker();
  try { return await current.run(suite); }
  catch (error) {
    // A timed-out test can finish cleanup after the next suite has started.
    if (worker === current) worker = undefined;
    await current.close(true);
    throw error;
  }
}

for (const suite of ["settings-shell", "app-frame", "session-fork", "workspace-deletion", "session-titles", "conversation-content", "conversation-showcase", "conversation-window", "dashboard-pages", "team-catalog", "needs-input", "navigation-rail", "overview-pages", "start-page", "workbench-details", "markdown", "streaming-markdown", "session-workspace", "app-actions", "conversation-events", "dialog", "composer", "references", "readiness", "sidebar", "windows-titlebar", "windows-menu", "workspaces", "mermaid", "permissions", "updates"] as const) {
  test(`Chromium renderer behavior: ${suite}`, async () => {
    const report = nativeFocusSuites.includes(suite) ? await runNativeSuite(suite) : await runOffscreenSuite(suite);
    expect(report.suite).toBe(suite);
    expect(report.passed).toHaveLength({ "settings-shell": 17, "app-frame": 9, "session-fork": 9, "workspace-deletion": 7, "session-titles": 5, "conversation-content": 9, "conversation-showcase": 2, "conversation-window": 21, "dashboard-pages": 16, "team-catalog": 10, "needs-input": 11, "navigation-rail": 10, "overview-pages": 5, "start-page": 6, "workbench-details": 14, markdown: 9, "streaming-markdown": 5, "session-workspace": 10, "app-actions": 7, "conversation-events": 4, dialog: 7, composer: 9, references: 15, readiness: 6, sidebar: 10, "windows-titlebar": 2, "windows-menu": 2, workspaces: 15, mermaid: 4, permissions: 14, updates: 4 }[suite]);
  }, 60_000);
}

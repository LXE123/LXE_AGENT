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
function spawnRenderer(mode: string, profile: string) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return Bun.spawn([
    require(resolve(import.meta.dirname, "../../../desktop/node_modules/electron")),
    // Electron on Windows rejects arguments after a URL; keep the URL last.
    resolve(import.meta.dirname, "runner.cjs"), mode, profile, url,
  ], { env, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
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
  let child: ReturnType<typeof spawnRenderer>;
  try { child = spawnRenderer("--worker", profile); }
  catch (error) { removeProfile(profile); throw error; }
  let stdout: Buffer = Buffer.alloc(0), stderr: Buffer = Buffer.alloc(0);
  let prefix = "LXE_BEHAVIOR_WORKER_READY";
  let reply = Promise.withResolvers<string>();
  let protocolLine: string | undefined = "";
  const pipes = new AbortController();
  const stdoutDone = child.stdout.pipeThrough(new TextDecoderStream()).pipeTo(new WritableStream<string>({
    write(text) {
      // Stream ordinary output straight into the tail, even for lines without a newline.
      for (const part of text.match(/[^\n]*\n|[^\n]+/g) ?? []) {
        if (protocolLine === undefined) stdout = appendLog(stdout, Buffer.from(part));
        else {
          protocolLine += part;
          if (protocolLine.startsWith(prefix)) {
            if (part.endsWith("\n")) reply.resolve(protocolLine.slice(prefix.length).trimEnd());
          } else if (!prefix.startsWith(protocolLine)) {
            stdout = appendLog(stdout, Buffer.from(protocolLine));
            protocolLine = undefined;
          }
        }
        if (part.endsWith("\n")) protocolLine = "";
      }
    },
  }), { signal: pipes.signal });
  const stderrDone = child.stderr.pipeTo(new WritableStream<Uint8Array>({
    write(chunk) { stderr = appendLog(stderr, chunk); },
  }), { signal: pipes.signal });
  const drained = Promise.allSettled([stdoutDone, stderrDone]);
  const stopped = Promise.all([stderrDone, stdoutDone.then(async () => {
    throw new Error(`Worker exited (${await child.exited}) waiting for ${prefix}`);
  })]);
  let id = 0;
  async function request(suite: string) {
    if (id === 0) await reply.promise;
    else { stdout = Buffer.alloc(0); stderr = Buffer.alloc(0); }
    prefix = "LXE_BEHAVIOR_WORKER_RESULT=";
    reply = Promise.withResolvers<string>();
    child.stdin.write(JSON.stringify({ id: ++id, suite }) + "\n");
    await child.stdin.flush();
    const report = JSON.parse(await reply.promise);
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
        else await child.stdin.end(); // EOF asks the worker to exit cleanly.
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
        if (protocolLine) stdout = appendLog(stdout, Buffer.from(protocolLine));
        throw new Error(`${error instanceof Error ? error.message : String(error)}\nstdout:\n${stdout}\nstderr:\n${stderr}`);
      } finally { clearTimeout(timer); }
    },
  };
}

async function runOffscreenSuite(suite: string) {
  if (worker?.exited) { await worker.close(); worker = undefined; }
  worker ??= startWorker();
  try { return await worker.run(suite); }
  catch (error) {
    const failed = worker;
    worker = undefined;
    await failed.close(true);
    throw error;
  }
}

for (const suite of ["settings-shell", "app-frame", "session-fork", "workspace-deletion", "session-titles", "conversation-content", "conversation-showcase", "conversation-window", "dashboard-pages", "needs-input", "navigation-rail", "overview-pages", "start-page", "workbench-details", "markdown", "streaming-markdown", "session-workspace", "app-actions", "conversation-events", "dialog", "composer", "references", "readiness", "sidebar", "windows-titlebar", "windows-menu", "workspaces", "mermaid", "permissions", "updates"] as const) {
  test(`Chromium renderer behavior: ${suite}`, async () => {
    const report = nativeFocusSuites.includes(suite) ? await runNativeSuite(suite) : await runOffscreenSuite(suite);
    expect(report.suite).toBe(suite);
    expect(report.passed).toHaveLength({ "settings-shell": 9, "app-frame": 6, "session-fork": 9, "workspace-deletion": 7, "session-titles": 5, "conversation-content": 9, "conversation-showcase": 2, "conversation-window": 14, "dashboard-pages": 15, "needs-input": 11, "navigation-rail": 8, "overview-pages": 5, "start-page": 5, "workbench-details": 9, markdown: 9, "streaming-markdown": 5, "session-workspace": 9, "app-actions": 7, "conversation-events": 4, dialog: 7, composer: 7, references: 14, readiness: 5, sidebar: 10, "windows-titlebar": 2, "windows-menu": 2, workspaces: 15, mermaid: 4, permissions: 10, updates: 4 }[suite]);
  }, 60_000);
}

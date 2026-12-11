import { afterAll, beforeAll, expect, test } from "bun:test";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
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

function startWorker() {
  const profile = createProfile();
  let child: ReturnType<typeof spawnRenderer>;
  try { child = spawnRenderer("--worker", profile); }
  catch (error) { removeProfile(profile); throw error; }
  const stderr = new Response(child.stderr).text();
  const lines = createInterface({ input: Readable.from(child.stdout), crlfDelay: Infinity })[Symbol.asyncIterator]();
  let id = 0;
  async function readLine(prefix: string) {
    let output = "";
    for (;;) {
      const line = await lines.next();
      if (line.done) throw new Error(`Worker exited (${await child.exited}) waiting for ${prefix}\n${output}\n${await stderr}`);
      if (line.value.startsWith(prefix)) return line.value.slice(prefix.length);
      output += line.value + "\n";
    }
  }
  async function request(suite: string) {
    if (id === 0) await readLine("LXE_BEHAVIOR_WORKER_READY");
    child.stdin.write(JSON.stringify({ id: ++id, suite }) + "\n");
    await child.stdin.flush();
    const report = JSON.parse(await readLine("LXE_BEHAVIOR_WORKER_RESULT="));
    expect(report.id).toBe(id);
    if (!report.ok) {
      expect(report.error).toBeTruthy();
      throw new Error(`${report.error}\nCompleted scenarios: ${JSON.stringify(report.passed)}\nRenderer errors: ${JSON.stringify(report.errors)}\nState: ${JSON.stringify(report.state)}`);
    }
    return report;
  }
  return {
    get exited() { return child.exitCode !== null || child.signalCode !== null; },
    async run(suite: string) {
      const deadline = Promise.withResolvers<never>();
      const timer = setTimeout(() => deadline.reject(new Error(`Renderer ${suite} timed out after ${suiteTimeout}ms`)), suiteTimeout);
      try { return await Promise.race([request(suite), deadline.promise]); }
      finally { clearTimeout(timer); }
    },
    async close(force = false) {
      const timer = setTimeout(() => child.kill("SIGKILL"), 2_000);
      try {
        if (!this.exited) {
          if (force) child.kill("SIGKILL");
          else await child.stdin.end(); // EOF asks the worker to exit cleanly.
        }
      } finally {
        try { await child.exited; }
        finally { clearTimeout(timer); removeProfile(profile); }
      }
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

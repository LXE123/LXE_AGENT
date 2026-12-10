import { afterAll, beforeAll, expect, test } from "bun:test";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { buildCatalogGuest, serveRenderer } from "./renderer-server";

let server: ReturnType<typeof Bun.serve> | undefined;
let output: string;
let url: string;
const require = createRequire(import.meta.url);
beforeAll(async () => {
  output = mkdtempSync(resolve(tmpdir(), "lxe-renderer-build-"));
  ({ server, url } = await serveRenderer(output));
}, 120_000);
afterAll(() => { server?.stop(true); if (output) rmSync(output, { recursive: true, force: true }); });

for (const suite of ["settings-shell", "app-frame", "session-fork", "workspace-deletion", "session-titles", "conversation-content", "conversation-showcase", "conversation-window", "dashboard-pages", "needs-input", "navigation-rail", "overview-pages", "start-page", "workbench-details", "fba-logistics", "markdown", "streaming-markdown", "session-workspace", "app-actions", "conversation-events", "dialog", "composer", "references", "readiness", "sidebar", "windows-titlebar", "windows-menu", "workspaces", "mermaid", "permissions", "updates"] as const) {
  test(`Chromium renderer behavior: ${suite}`, async () => {
    const profile = mkdtempSync(resolve(tmpdir(), "lxe-renderer-test-"));
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    if (suite === "overview-pages") await buildCatalogGuest(profile);
    const child = Bun.spawn([
      require(resolve(import.meta.dirname, "../../../desktop/node_modules/electron")),
      // Electron on Windows rejects arguments after a URL; keep the URL last.
      resolve(import.meta.dirname, "runner.cjs"), suite, profile, url,
    ], { env, stdout: "pipe", stderr: "pipe" });
    const timer = setTimeout(() => child.kill(), 45_000);
    try {
      const [exitCode, stdout, stderr] = await Promise.all([
        child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
      ]);
      expect(exitCode, `Renderer ${suite}\n${stdout}\n${stderr}`).toBe(0);
      const line = stdout.split("\n").find(line => line.startsWith("LXE_BEHAVIOR_RESULT="));
      expect(line, `Renderer did not report completed scenarios\n${stdout}\n${stderr}`).toBeDefined();
      const report = JSON.parse(line!.slice("LXE_BEHAVIOR_RESULT=".length));
      expect(report.suite).toBe(suite);
      expect(report.passed).toHaveLength({ "settings-shell": 6, "app-frame": 6, "session-fork": 9, "workspace-deletion": 7, "session-titles": 5, "conversation-content": 8, "conversation-showcase": 2, "conversation-window": 14, "dashboard-pages": 15, "needs-input": 11, "navigation-rail": 8, "overview-pages": 5, "start-page": 5, "workbench-details": 9, "fba-logistics": 2, markdown: 9, "streaming-markdown": 5, "session-workspace": 9, "app-actions": 7, "conversation-events": 4, dialog: 7, composer: 7, references: 14, readiness: 5, sidebar: 10, "windows-titlebar": 2, "windows-menu": 2, workspaces: 15, mermaid: 4, permissions: 10, updates: 4 }[suite]);
    } finally {
      clearTimeout(timer);
      if (child.exitCode === null) { child.kill(); await child.exited; }
      rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 60_000);
}

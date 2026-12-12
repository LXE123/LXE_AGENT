import { afterAll, beforeAll, expect, test } from "bun:test";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, sep } from "node:path";
import { build } from "vite";
import react from "@vitejs/plugin-react";

const require = createRequire(import.meta.url);
const dashboard = resolve(import.meta.dirname, "../..");
let server: ReturnType<typeof Bun.serve> | undefined;
let output: string;
let url: string;

beforeAll(async () => {
  output = mkdtempSync(resolve(tmpdir(), "lxe-cds-gallery-build-"));
  await build({ root: dashboard, configFile: false, base: "./", logLevel: "error",
    plugins: [react()], resolve: { dedupe: ["react", "react-dom"] },
    build: { outDir: output, emptyOutDir: true, target: "es2022", minify: false,
      rollupOptions: { input: resolve(import.meta.dirname, "cds-gallery.html") } } });
  server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const path = resolve(output, "." + decodeURIComponent(new URL(request.url).pathname));
    if (!path.startsWith(output + sep)) return new Response("Not found", { status: 404 });
    const file = Bun.file(path);
    return await file.exists() ? new Response(file) : new Response("Not found", { status: 404 });
  } });
  url = `http://127.0.0.1:${server.port}/test/behavior/cds-gallery.html`;
}, 120_000);
afterAll(() => { server?.stop(true); if (output) rmSync(output, { recursive: true, force: true }); });

// Shared choice controls, menus, feedback, session navigation rows and tool call rows in the component gallery,
// driven by real mouse and keyboard input in both themes.
test("Electron renderer behavior: component gallery states", async () => {
  const profile = mkdtempSync(resolve(tmpdir(), "lxe-cds-gallery-profile-"));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const started = performance.now();
  const child = Bun.spawn([
    require(resolve(dashboard, "../desktop/node_modules/electron")),
    // Electron on Windows rejects arguments after a URL; keep the URL last.
    resolve(import.meta.dirname, "cds-gallery-runner.cjs"), profile, url,
  ], { env, stdout: "pipe", stderr: "pipe" });
  // Both themes share one Electron process. Slow CI displays can take over 80s
  // across all 144 checks. Keep the runner's per-interaction deadlines intact.
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; child.kill(); }, 120_000);
  try {
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
    ]);
    if (timedOut) throw new Error(`Component gallery exceeded 120s\n${stdout}\n${stderr}`);
    expect(exitCode, `Component gallery\n${stdout}\n${stderr}`).toBe(0);
    const line = stdout.split("\n").find(line => line.startsWith("LXE_CDS_RESULT="));
    expect(line, `Runner did not report completed checks\n${stdout}\n${stderr}`).toBeDefined();
    const report = JSON.parse(line!.slice("LXE_CDS_RESULT=".length));
    expect(report.errors).toEqual([]);
    expect(report.passed).toHaveLength(146);
    for (const theme of ["light", "dark"]) {
      expect(Object.keys(report.contrast[theme]).sort()).toEqual(["--app-chrome-bg", "--bg", "--field", "--sidebar-bg", "--surface"]);
    }
    console.info("Gallery renderer", ((performance.now() - started) / 1000).toFixed(2) + "s",
      "including composer", Math.round(report.composerMs) + "ms, conversation", Math.round(report.conversationMs) + "ms, navigation",
      Math.round(report.navigationMs) + "ms, preview", Math.round(report.previewMs) + "ms, dashboard", Math.round(report.dashboardMs) + "ms", report.contrast);
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) { child.kill(); await child.exited; }
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}, 130_000);

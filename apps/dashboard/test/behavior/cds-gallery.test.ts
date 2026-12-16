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

type ThemeReport = {
  theme: "light" | "dark";
  passed: string[];
  errors: string[];
  contrast: Record<string, number>;
  timings: Record<string, number>;
};

beforeAll(async () => {
  const started = performance.now();
  output = mkdtempSync(resolve(tmpdir(), "lxe-cds-gallery-build-"));
  await build({ root: dashboard, configFile: false, base: "./", logLevel: "error",
    plugins: [react()], resolve: { dedupe: ["react", "react-dom"] },
    build: { outDir: output, emptyOutDir: true, target: "es2022", minify: false, reportCompressedSize: false,
      rollupOptions: { input: resolve(import.meta.dirname, "cds-gallery.html") } } });
  console.info("Gallery build", ((performance.now() - started) / 1000).toFixed(2) + "s");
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
  // Both isolated windows share one Electron process and a single deadline.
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
    const reports = JSON.parse(line!.slice("LXE_CDS_RESULT=".length)) as ThemeReport[];
    expect(reports.map(report => report.theme)).toEqual(["light", "dark"]);
    const totals: Record<string, number> = {};
    const checks = reports.map(({ theme, errors, passed, contrast, timings }) => {
      expect(errors, theme).toEqual([]);
      expect(passed, theme).toHaveLength(74);
      expect(new Set(passed).size, theme).toBe(passed.length);
      expect(passed.filter(name => !name.match(`^[^/]+/${theme}[:/]`))).toEqual([]);
      expect(Object.keys(contrast).sort()).toEqual(["--app-chrome-bg", "--bg", "--field", "--sidebar-bg", "--surface"]);
      for (const [component, ms] of Object.entries(timings)) totals[component] = (totals[component] ?? 0) + ms;
      return passed.map(name => name.replace(`/${theme}`, "/theme")).sort();
    });
    expect(checks[0]).toEqual(checks[1]);
    console.info("Gallery renderer", ((performance.now() - started) / 1000).toFixed(2) + "s",
      "component totals across both themes (ms)", totals, "contrast",
      Object.fromEntries(reports.map(({ theme, contrast }) => [theme, contrast])));
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) { child.kill(); await child.exited; }
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}, 130_000);

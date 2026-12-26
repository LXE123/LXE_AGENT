import { expect, test } from "bun:test";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { startAutomationFixture } from "./fixture-server";

const require = createRequire(import.meta.url);

// The real desktop shell and Automations page in Electron, with an in-memory store and fake execution.
test("Electron renderer behavior: automations page", async () => {
  const fixture = await startAutomationFixture(0);
  const profile = mkdtempSync(resolve(tmpdir(), "lxe-automations-page-"));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = Bun.spawn([
    require(resolve(import.meta.dirname, "../../../../desktop/node_modules/electron")),
    // Electron on Windows rejects arguments after a URL; keep the URL last.
    resolve(import.meta.dirname, "page-runner.cjs"), profile, fixture.url,
  ], { env, stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => child.kill(), 170_000);
  try {
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
    ]);
    expect(exitCode, `Automations page\n${stdout}\n${stderr}`).toBe(0);
    const line = stdout.split("\n").find(line => line.startsWith("LXE_AUTOMATIONS_RESULT="));
    expect(line, `Runner did not report completed checks\n${stdout}\n${stderr}`).toBeDefined();
    const report = JSON.parse(line!.slice("LXE_AUTOMATIONS_RESULT=".length));
    expect(report.errors).toEqual([]);
    const passed: string[] = report.passed;
    expect(passed.filter(check => check.startsWith("English "))).toHaveLength(1);
    expect(passed.filter(check => check.startsWith("light:"))).toHaveLength(24);
    expect(passed.filter(check => check.startsWith("dark:"))).toHaveLength(19);
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) { child.kill(); await child.exited; }
    await fixture.stop();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}, 180_000);

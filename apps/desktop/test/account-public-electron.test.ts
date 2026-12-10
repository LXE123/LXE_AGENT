import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("Electron 44 rejects Chromium business requests and accepts all native account clients", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-account-electron-"));
  try {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, "fixtures/account-public-electron.electron.ts")],
      outdir: root, naming: "fixture.cjs", target: "node", format: "cjs", external: ["electron"] });
    expect(built.success, built.logs.join("\n")).toBe(true);
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const electron = createRequire(import.meta.url)("electron");
    const child = Bun.spawn([electron, "--headless", join(root, "fixture.cjs"), root], { env, stdout: "pipe", stderr: "pipe" });
    const timer = setTimeout(() => child.kill(), 20_000);
    try {
      const [exit, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
      expect(exit, stdout + stderr).toBe(0);
      expect(stdout).toContain("account-public-electron-passed");
    } finally {
      clearTimeout(timer);
      if (child.exitCode === null) { child.kill(); await child.exited; }
    }
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
}, 25_000);

import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

test.skipIf(process.platform !== "win32")("migration probe rejects old writers but ignores its bootstrap process tree", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-idle-probe-"));
  const source = join(root, "var");
  const sleeper = `
    const fs = require("node:fs"), ready = process.argv[2];
    fs.writeFileSync(ready + ".tmp", String(process.pid));
    fs.renameSync(ready + ".tmp", ready);
    setTimeout(() => {}, 60000);`;
  const childReady = join(root, "bootstrap-child");
  const writerReady = join(root, "writer");
  const bootstrap = Bun.spawn([process.execPath, "-e",
    "Bun.spawn([process.execPath, '-e', ...process.argv.slice(1)]); setTimeout(() => {}, 60000)", sleeper, source, childReady]);
  const writer = Bun.spawn([process.execPath, "-e", sleeper, source, writerReady]);
  const probe = () => Bun.spawnSync(["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", resolve("apps/desktop/resources/data-migration-idle.ps1"), "-SourceRoot", source, "-OwnerPid", String(bootstrap.pid)], {stdout:"pipe",stderr:"pipe",timeout:15000});
  try {
    // Both fixtures must be alive before the real process snapshot. Never retry the probe.
    const deadline = performance.now() + 5000;
    while ((!existsSync(writerReady) || !existsSync(childReady)) && performance.now() < deadline) {
      await Bun.sleep(20);
    }
    expect(readFileSync(writerReady, "utf8")).toBe(String(writer.pid));
    const childPid = Number(readFileSync(childReady, "utf8"));
    expect(childPid).toBeGreaterThan(0);
    const blocked = probe();
    expect(blocked.exitCode).not.toBe(0);
    expect(blocked.stderr.toString()).toContain(String(writer.pid));
    writer.kill(); await writer.exited;
    process.kill(childPid, 0); // The ignored bootstrap helper is still running.
    const idle = probe();
    expect(idle.stderr.toString()).toBe("");
    expect(idle.exitCode).toBe(0);
  } finally {
    if (writer.exitCode === null) { writer.kill(); await writer.exited; }
    Bun.spawnSync(["taskkill", "/PID", String(bootstrap.pid), "/T", "/F"], {stdout:"ignore",stderr:"ignore"});
    await bootstrap.exited;
    rmSync(root,{recursive:true,force:true});
  }
}, 45000);

import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";

test("sidebar browser storage survives real restarts, isolates profiles and retires cleared data", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-browser-storage-"));
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () =>
    new Response("<title>Storage fixture</title>", { headers: { "Content-Type": "text/html" } }) });
  try {
    const build = await Bun.build({ entrypoints: [resolve(import.meta.dirname, "fixtures/browser-storage.electron.ts")],
      outdir: root, target: "node", format: "cjs", external: ["electron"] });
    expect(build.success, build.logs.join("\n")).toBe(true);
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const electron = createRequire(import.meta.url)("electron");
    for (const phase of ["initial", "workspace", "session", "temporary"]) {
      // Keep URLs out of the Windows Electron command line, which rejects arguments after a URL.
      const child = Bun.spawn([electron, build.outputs[0]!.path, root, String(server.port), phase],
        { env, stdout: "pipe", stderr: "pipe" });
      const timer = setTimeout(() => child.kill(), 25000);
      try {
        const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
        expect(code, phase + "\n" + out + err).toBe(0);
        expect(out).toContain("STORAGE_OK " + phase);
      } finally { clearTimeout(timer); }
    }
  } finally {
    server.stop(true);
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}, 110000);

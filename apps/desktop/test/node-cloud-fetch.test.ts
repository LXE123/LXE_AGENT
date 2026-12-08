import { expect, test } from "bun:test";
import { createRequire } from "node:module";
import { join } from "node:path";

test.each(["HTTP(S)", "SOCKS5"])("Node cloud transport handles %s PAC routing, credentials and cancellation", async suite => {
  // Run node:http, node:https and node:tls in the same Node runtime the desktop ships.
  const child = Bun.spawn([createRequire(import.meta.url)("electron"), join(import.meta.dir, "fixtures/node-cloud-fetch.node.ts"), suite],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => child.kill(), 20_000);
  try {
    const [exit, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(exit, stdout + stderr).toBe(0);
    expect(stdout).toContain(`node-cloud-fetch-passed ${suite}`);
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) { child.kill(); await child.exited; }
  }
}, 25_000);

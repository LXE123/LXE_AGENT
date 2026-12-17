import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentJob } from "@lxe/protocol";
import { RunHandle } from "../../gateway/src/orchestration/scheduler";
import { collectManagedMcps } from "../../agent-cli/src/managed-mcps";
import { connectHost } from "../../agent-cli/test/host-mcp.fixture";
import { OfficialMcpConnector } from "../../../packages/agent/runtime/src/tooling/mcp";
import { browserHostMcp } from "../src/main/gateway/browser-mcp";
import { browserInput } from "../src/main/gateway/browser-tools";
import type { ManualToolsService } from "../src/main/manual-tools/service";

test("browser MCP validates callers on one shared channel and exposes only nine tools", async () => {
  const service = { assertAvailable() {}, browsers: { tabs: () => [] } } as unknown as ManualToolsService;
  const active = new Map(["desktop", "feishu"].map(platform => [platform, new RunHandle({
    session_id: platform, job_id: "t", response_route_id: "route", source: { platform },
  } as AgentJob)]));
  const host = connectHost(browserHostMcp(() => service)(id => active.get(id)));
  const config = collectManagedMcps("", {}, host.servers).find(s => s.name === "browser")!;
  expect(config).toMatchObject({ enabled: true, transport: "host", shared: true, exposure: "codemode", platforms: ["desktop", "feishu"] });
  const client = await new OfficialMcpConnector({}, undefined, undefined, undefined, host.transport).connect(config);
  try {
    expect(host.servers[0]).not.toHaveProperty("instructions");
    expect(client.instructions).toContain("built-in sidebar browser");
    expect(client.instructions).toContain("tabs_context");
    expect(client.instructions).toContain("read_page");
    expect(client.instructions).toContain("Logins are shared across the workspace.");
    expect(client.tools.map(tool => tool.name).sort()).toEqual(["computer", "find", "form_input", "navigate", "read_page",
      "tabs_close", "tabs_context", "tabs_create", "tabs_select"]);
    expect((await client.callTool("tabs_context", {})).isError).toBe(true);
    for (const platform of active.keys()) {
      const meta = { "lxe.desktop/caller": { session_id: platform, turn_id: "t", tool_call_id: "call", platform } };
      const list = (args = {}) => client.callTool("tabs_context", args, undefined, meta);
      expect(JSON.parse(String((await list()).content[0]?.text))).toEqual({ tabs: [] });
      expect((await list({ sessionId: "other" })).isError).toBe(true);
      meta["lxe.desktop/caller"].turn_id = "expired";
      expect((await list()).isError).toBe(true);
    }
  } finally { await client.close(); }
}, 15000);

test("browser refuses malformed and out-of-scope operations", () => {
  for (const [name, args] of [
    ["javascript_tool", {}], ["read_page", { max_chars: -1 }], ["tabs_create", { background: "no" }],
    ["computer", { action: "key", key: "Control+V" }], ["computer", { action: "click" }],
    ["computer", { action: "screenshot", ref: "id" }], ["computer", { action: "scroll", direction: "down", amount: 0 }],
    ["find", { query: " " }], ["form_input", { ref: "x", value: {} }], ["tabs_select", {}],
  ] as const) expect(() => browserInput(name, args)).toThrow();
});

test("real sidebar WebContentsViews support nine browser operations, hidden Feishu tabs and scoped references", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-browser-mcp-"));
  const source = (path: string) => resolve(import.meta.dirname, path);
  try {
    const main = await Bun.build({ entrypoints: [source("fixtures/browser-mcp.electron.ts"), source("../src/preload.ts")],
      outdir: root, naming: "[name].cjs", target: "node", format: "cjs", external: ["electron"] });
    expect(main.success, main.logs.join("\n")).toBe(true);
    const renderer = await Bun.build({ entrypoints: [source("fixtures/browser-mcp.renderer.ts")],
      outdir: root, naming: "renderer.js", target: "browser", format: "iife" });
    expect(renderer.success, renderer.logs.join("\n")).toBe(true);
    const css = readFileSync(source("../../dashboard/src/features/file-preview/sidebar.css"), "utf8");
    writeFileSync(join(root, "index.html"), `<!doctype html><style>${css} main{width:450px;height:500px}</style>
      <main></main><script src="renderer.js"></script>`);
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = Bun.spawn([createRequire(import.meta.url)("electron"), join(root, "browser-mcp.electron.cjs"), root],
      { env, stdout: "pipe", stderr: "pipe" });
    const timer = setTimeout(() => child.kill(), 85000);
    try {
      const [exit, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
      expect(exit, out + "\n" + err).toBe(0);
      expect(out).toContain("BROWSER_MCP_OK");
      expect(out).toContain("BROWSER_OVERLAYS_OK");
      expect(out).toContain("BROWSER_CAPTURE_OK");
    } finally { clearTimeout(timer); if (child.exitCode === null) { child.kill(); await child.exited; } }
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
}, 90000);

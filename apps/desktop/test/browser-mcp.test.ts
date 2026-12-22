import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AgentJob } from "@lxe/protocol";
import { RunHandle } from "../../gateway/src/orchestration/scheduler";
import { collectManagedMcps } from "../../agent-cli/src/managed-mcps";
import { connectHost, scheduler } from "../../agent-cli/test/host-mcp.fixture";
import { renderMcpServerDirectory } from "../../agent-cli/src/mcp-server-directory";
import { loadMcpConfig, OfficialMcpConnector } from "../../../packages/agent/runtime/src/tooling/mcp";
import { browserHostMcp } from "../src/main/gateway/browser-mcp";
import { browserInput } from "../src/main/gateway/browser-tools";
import { parseKeys } from "../src/main/manual-tools/browser-keys";
import type { ManualToolsService } from "../src/main/manual-tools/service";

test("browser MCP validates callers on one shared channel and exposes fourteen tools", async () => {
  let lifetime!: AbortSignal;
  const service = { assertAvailable() {}, browsers: { tabs: () => [],
    recordDiagnostics(signal: AbortSignal) { lifetime = signal; },
  } } as unknown as ManualToolsService;
  const active = new Map(["desktop", "feishu"].map(platform => [platform, new RunHandle({
    session_id: platform, job_id: "t", response_route_id: "route", source: { platform },
  } as AgentJob)]));
  const host = connectHost(browserHostMcp(() => service)(id => active.get(id)));
  const managed = collectManagedMcps("", {}, [...host.servers, scheduler]);
  const config = managed.find(s => s.name === "browser")!;
  expect(config).toMatchObject({ enabled: true, transport: "host", shared: true, exposure: "codemode", platforms: ["desktop", "feishu"],
    toolTimeoutMs: 45_000 });
  const client = await new OfficialMcpConnector({}, undefined, undefined, undefined, host.transport).connect(config);
  try {
    expect(host.servers[0]).not.toHaveProperty("instructions");
    expect(client.instructions).toContain("built-in sidebar browser");
    expect(client.instructions).toContain("tabs_context");
    expect(client.instructions).toContain("read_page");
    expect(client.instructions).toContain("get_page_text");
    expect(client.instructions).toContain("ref_id");
    expect(client.instructions).toContain("screenshot");
    expect(client.instructions).toContain("until_text_gone");
    expect(client.instructions).toContain("status=met");
    expect(client.instructions).not.toMatch(/prefer (read_page|find|ref|screenshots?)\b|cannot see images/i);
    expect(client.instructions).toContain("By default, desktop and Feishu conversations share logins across all workspaces.");
    expect(client.instructions).toContain("javascript_tool");
    expect(lifetime.aborted).toBe(false);
    expect(client.instructions).toContain("read_network_requests");
    expect(client.instructions).toContain("read_console_messages");
    expect(client.instructions).toContain("viewportResetNotice");
    expect(client.instructions).toContain("userInputNotice");
    expect(client.instructions).toContain("typingNotice");
    const servers = [...managed, ...loadMcpConfig("config/mcp_servers.default.json", {}).servers];
    const directory = renderMcpServerDirectory({ servers }, "desktop", {
      serverInstructions: name => name === "browser" ? client.instructions : undefined,
    });
    expect(servers.map(s => s.name).sort()).toEqual(["browser", "imagegen", "scheduler", "team-skills", "videogen"]);
    for (const server of servers) expect(directory).toContain(server.connectorDescription);
    expect(directory.length).toBeLessThanOrEqual(4096);
    expect(directory).not.toContain("viewportResetNotice");
    const schema = (name: string) => client.tools.find(tool => tool.name === name)!.inputSchema!;
    // The in-process bridge shares these objects. Bun's nested asymmetric matchers can overwrite their values.
    const properties = (name: string) => schema(name).properties as Record<string, { description?: string }>;
    expect(schema("read_console_messages")).toMatchObject({
      required: [], additionalProperties: false, properties: {
        tabId: { type: "string" }, onlyErrors: { type: "boolean" }, pattern: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 200 },
      },
    });
    expect(Object.keys(properties("get_page_text")).sort()).toEqual(["max_chars", "tabId"]);
    expect(Object.keys(properties("read_page")).sort()).toEqual(["depth", "filter", "max_chars", "ref_id", "tabId"]);
    for (const name of ["tabs_select", "tabs_close"]) {
      expect(schema(name).required).toEqual(["tabId"]);
      const description = properties(name).tabId!.description;
      expect(description).toContain("tabs_context");
      expect(description).not.toMatch(/default|omit/i);
      expect(() => browserInput(name, {})).toThrow("Missing tabId");
    }
    expect(client.tools.map(tool => tool.name).sort()).toEqual(["computer", "find", "form_input", "get_page_text", "javascript_tool", "navigate",
      "read_console_messages", "read_network_requests", "read_page", "resize_window",
      "tabs_close", "tabs_context", "tabs_create", "tabs_select"]);
    expect(schema("javascript_tool")).toMatchObject({
      required: ["action", "text"], additionalProperties: false,
      properties: { tabId: { type: "string" }, action: { enum: ["javascript_exec"] }, text: { type: "string", maxLength: 32000 } },
    });
    expect(properties("javascript_tool").text!.description).toContain("serialized as JSON");
    expect(properties("computer").text!.description).toContain("typingNotice");
    expect(schema("computer")).toMatchObject({
      properties: {
        action: { enum: ["left_click", "right_click", "double_click", "triple_click", "hover", "left_click_drag",
          "scroll", "scroll_to", "type", "key", "wait", "screenshot", "zoom"] },
        ref: { type: "string" },
        coordinate: { type: "array" },
        duration: { type: "number", minimum: 0, maximum: 30 },
        until_text: { type: "string", maxLength: 200 },
        until_text_gone: { type: "string", maxLength: 200 },
        until_url: { type: "string", maxLength: 200 },
      },
    });
    expect((await client.callTool("tabs_context", {})).isError).toBe(true);
    for (const platform of active.keys()) {
      const meta = { "lxe.desktop/caller": { session_id: platform, turn_id: "t", tool_call_id: "call", platform } };
      const list = (args = {}) => client.callTool("tabs_context", args, undefined, meta);
      expect(JSON.parse(String((await list()).content[0]?.text))).toEqual({ tabs: [] });
      expect((await list({ sessionId: "other" })).isError).toBe(true);
      const run = () => client.callTool("javascript_tool", { action: "javascript_exec", text: "1" }, undefined, meta);
      expect((await run()).content[0]?.text).toContain("No matching browser tab");
      expect((await client.callTool("get_page_text", {}, undefined, meta)).content[0]?.text).toContain("No matching browser tab");
      expect((await client.callTool("read_network_requests", {}, undefined, meta)).content[0]?.text).toContain("No matching browser tab");
      expect((await client.callTool("read_console_messages", {}, undefined, meta)).content[0]?.text).toContain("No matching browser tab");
      meta["lxe.desktop/caller"].turn_id = "expired";
      expect((await list()).isError).toBe(true);
      expect((await run()).content[0]?.text).toContain("active turn");
    }
  } finally { await client.close(); }
  expect(lifetime.aborted).toBe(true);
}, 15000);

test("browser refuses malformed and out-of-scope operations", () => {
  for (const [name, args] of [
    ["resize_window", {}], ["resize_window", { tabId: "x" }], ["resize_window", { width: 100 }],
    ["resize_window", { width: 0, height: 1 }], ["resize_window", { width: 10000, height: 1 }],
    ["resize_window", { width: 12, height: 20, preset: "mobile" }], ["resize_window", { colorScheme: "auto" }],
    ["resize_window", { preset: "phone" }], ["resize_window", { preset: "tablet", source: "user" }],
    ["javascript_tool", {}], ["read_page", { max_chars: -1 }], ["tabs_create", { background: "no" }],
    ["get_page_text", { max_chars: 0 }], ["get_page_text", { max_chars: 200001 }], ["get_page_text", { ref: "x" }],
    ["read_page", { ref: "x" }], ["read_page", { mode: "text" }], ["read_page", { mode: "tree" }],
    ["read_page", { filter: "buttons" }], ["read_page", { ref_id: "" }], ["read_page", { depth: 101 }],
    ["read_console_messages", { onlyErrors: "true" }], ["read_console_messages", { pattern: 5 }],
    ["read_console_messages", { limit: 201 }], ["read_console_messages", { limit: 0 }],
    ["read_console_messages", { sessionId: "other" }], ["read_console_messages", { clear: true }],
    ["read_network_requests", { limit: 501 }], ["read_network_requests", { limit: 0 }],
    ["read_network_requests", { requestId: "x", limit: 1 }], ["read_network_requests", { requestId: "" }],
    ["read_network_requests", { urlPattern: "x".repeat(2049) }], ["read_network_requests", { includeHeaders: true }],
    ["computer", { action: "key", key: "Control+V" }], ["computer", { action: "click" }],
    ["computer", { action: "screenshot", ref: "id" }], ["computer", { action: "scroll", direction: "down", amount: 0 }],
    ["find", { query: " " }], ["form_input", { ref: "x", value: {} }], ["tabs_select", { tabId: "x", handoff: "true" }],
  ] as const) expect(() => browserInput(name, args)).toThrow();
});

test("only javascript_tool accepts page script input and the caller cannot choose a debugger target", () => {
  const valid = { action: "javascript_exec", text: "await Promise.resolve(1)" };
  expect(browserInput("javascript_tool", valid)).toEqual(valid);
  expect(() => browserInput("computer", valid)).toThrow();
  for (const patch of [{ action: "type" }, { text: " " }, { text: "1".repeat(32001) }, { text: 1 },
    { sessionId: "other" }, { uniqueContextId: "other" }, { timeout: 0 }, { url: "file:///test" }]) {
    expect(() => browserInput("javascript_tool", { ...valid, ...patch })).toThrow();
  }
});

test("computer separates fixed sleeps from conditional waits", () => {
  const wait = (fields: Record<string, unknown>) => browserInput("computer", { action: "wait", ...fields });
  expect(wait({ duration: 0 }).duration).toBe(0);
  expect(wait({ duration: 10 }).duration).toBe(10);
  expect(wait({ duration: 30, until_text: "ok", until_text_gone: "loading", until_url: "/two" }).duration).toBe(30);
  for (const key of ["until_text", "until_text_gone", "until_url"]) {
    expect(wait({ [key]: "x" })).toHaveProperty(key, "x");
    for (const invalid of ["", "  ", "x".repeat(201), false]) expect(() => wait({ [key]: invalid })).toThrow();
    for (const duration of [0, 30.1, NaN]) expect(() => wait({ [key]: "x", duration })).toThrow();
    expect(() => wait({ action: "screenshot", [key]: "x" })).toThrow();
  }
});

test("computer validates action-specific targets, bounds and key sequences before dispatch", () => {
  for (const args of [
    { action: "hover" }, { action: "right_click", ref: "ref", coordinate: [0, 1] },
    { action: "left_click", coordinate: [1, -1] }, { action: "double_click", coordinate: [1] },
    { action: "triple_click", coordinate: [1, NaN] }, { action: "left_click_drag", coordinate: [1, 1] },
    { action: "scroll", ref: "ref" }, { action: "scroll", ref: "ref", scroll_direction: "up", scroll_amount: 11 },
    { action: "scroll_to", coordinate: [1, 2] }, { action: "zoom", region: [1, 2, 3, 2] },
    { action: "zoom", region: [0, 0, 10, Infinity] }, { action: "screenshot", scale: 0 },
    { action: "key", text: " " }, { action: "key", text: "Tab", repeat: 1.5 },
    { action: "type", text: "" }, { action: "type", text: "abc", repeat: 1 },
    { action: "wait", duration: 11 }, { action: "wait", sessionId: "foreign" },
  ]) expect(() => browserInput("computer", args)).toThrow();
  expect(browserInput("computer", { action: "type", text: " " }).text).toBe(" ");
  expect(parseKeys("shift+tab Enter", 2).map(k => k.down.keyCode)).toEqual(["Tab", "Enter", "Tab", "Enter"]);
  expect(parseKeys("Shift+1 Shift+/ + Plus Shift+= ;", 1).map(k => k.char)).toEqual(["!", "?", "+", "+", "+", ";"]);
  expect(parseKeys("KP_Enter", 1)[0]?.down).toMatchObject({ keyCode: "Enter", modifiers: ["iskeypad"] });
  expect(parseKeys("F1 F12 Insert Ctrl+Shift+Left", 1).map(k => k.down.keyCode)).toEqual(["F1", "F12", "Insert", "Left"]);
  const primary = process.platform === "darwin" ? "cmd" : "ctrl";
  expect(parseKeys(`${primary}+z ${primary}+shift+z ${primary}+b`, 1).every(k => !k.char)).toBe(true);
  expect(() => parseKeys("Tab Enter", 51)).toThrow(/100/);
  for (const text of ["ctrl+c", "cmd+v", "Shift+Delete", "cmd+q", "ctrl++Enter", "Enter invalid",
    "F13", "Alt+F4", "Ctrl+F4", "ctrl+Insert", "Shift+Insert", "Ctrl++", "cmd+"]) {
    expect(() => parseKeys(text, 1)).toThrow();
  }
});

test("real sidebar WebContentsViews support fourteen browser operations, hidden Feishu tabs and scoped references", async () => {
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
      expect(out).toContain("BROWSER_LIFECYCLE_OK");
      if (env.LXE_BROWSER_LINGER_TEST === "1") {
        expect(out).toContain("BROWSER_LINGER_OK");
        console.log(out.match(/BROWSER_LINGER_OK \d+/)?.[0]);
      }
      expect(out).toContain("BROWSER_CAPTURE_OK");
      expect(out).toContain("BROWSER_COMPUTER_OK");
      expect(out).toContain("BROWSER_TYPING_OK");
      expect(out).toContain("BROWSER_USER_INPUT_OK");
      expect(out).toContain("BROWSER_READING_OK");
      expect(out).toContain("BROWSER_WAIT_OK");
      expect(out).toContain("BROWSER_RESIZE_OK");
      expect(out).toContain("BROWSER_VIEWPORT_NOTICE_OK");
      console.log(out.match(/BROWSER_VIEWPORT_NOTICE_OK[^\r\n]*/)?.[0]);
      console.log(out.match(/BROWSER_RESIZE_OK[^\r\n]*/)?.[0]);
      if (env.LXE_BROWSER_WAIT_TEST === "1") {
        const timing = out.match(/BROWSER_WAIT_30_OK (\d+)/);
        expect(timing).not.toBeNull();
        console.log(timing![0]);
      }
      expect(out).toContain("BROWSER_MASK_OK");
      expect(out).toContain("BROWSER_JAVASCRIPT_OK");
      expect(out).toContain("BROWSER_NETWORK_OK");
      expect(out).toContain("BROWSER_CONSOLE_OK");
      expect(out).toContain("BROWSER_CDP_GUARD_OK");
    } finally { clearTimeout(timer); if (child.exitCode === null) { child.kill(); await child.exited; } }
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
}, 90000);

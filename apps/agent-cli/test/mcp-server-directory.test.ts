import { expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repositoryRoot, resolveWorkspaceContext } from "@lxe/core";
import type { McpServerConfig } from "@lxe/runtime";
import { parseJSONRPCMessage } from "@modelcontextprotocol/client";
import { connectHost, scheduler, schedulerConfig } from "./host-mcp.fixture";
import { renderMcpServerDirectory } from "../src/mcp-server-directory";
import { AgentRunHandle } from "../src/run-handle";
import { createAgentRuntimeHost } from "../src/runtime-host";

import { legacyReply, serveModernFixture, type WireMessage } from "../../../packages/agent/runtime/test/tooling/protocol-mcp-server.fixture";

const source = repositoryRoot(import.meta.dir);
const desktop = schedulerConfig();
const server = (name: string, options: Partial<McpServerConfig> = {}): McpServerConfig => ({
  ...desktop, name, transport: "stdio", connectorDescription: "", ...options,
});

test("directory uses one line per visible indirect server and bounds model-facing text", () => {
  const config = { servers: [
    server("z", { connectorDescription: "Configured\nsecond line" }), server("a", { exposure: "deferred" }),
    server("b"), server("direct", { exposure: "direct" }), server("hidden", { exposure: "hidden" }),
    server("disabled", { enabled: false }),
  ] };
  const manager = { serverInstructions: (name: string) => name === "b" ? undefined : "Live instructions\r\nextra detail" };
  const lines = renderMcpServerDirectory(config, "desktop", manager).split("\n");
  expect(lines.filter(line => line.startsWith("-"))).toEqual([
    "- mcp__a (tool_search): Live instructions", "- mcp__b (codemode)", "- mcp__z (codemode): Configured",
  ]);
  expect(renderMcpServerDirectory(config, "cli", manager)).toBe("");
  const long = server("long", { connectorDescription: "好".repeat(400) });
  expect(renderMcpServerDirectory({ servers: [long] }, "desktop", manager)).toEndWith("好".repeat(249) + "…");
  const many = { servers: Array.from({ length: 250 }, (_, i) => ({ ...long, name: `test-server-${i}` })) };
  const directory = renderMcpServerDirectory(many, "desktop", manager);
  const listed = directory.split("\n").filter(line => line.startsWith("- ")).length;
  expect(listed).toBeGreaterThan(0);
  expect(listed).toBeLessThan(many.servers.length);
  expect(directory).toEndWith(`… ${many.servers.length - listed} more MCP servers`);
  expect(directory.length).toBeLessThanOrEqual(4096);
});

test("only listed Host MCPs contribute full instructions, once per service", () => {
  const config = { servers: [
    server("first", { transport: "host", connectorDescription: "Open a page" }),
    server("second", { transport: "host", platforms: ["desktop"] }),
    server("disabled", { transport: "host", enabled: false }),
    server("hidden", { transport: "host", exposure: "hidden" }),
    server("blank", { transport: "host" }), server("offline", { transport: "host" }),
    server("external", { transport: "streamable-http" }), server("local"),
  ] };
  const manager = { serverInstructions(name: string) {
    if (name === "offline") return undefined;
    if (name === "blank") return "  \n ";
    return `  Summary for ${name}\nDetailed rules for ${name}   `;
  } };
  const desktopPrompt = renderMcpServerDirectory(config, "desktop", manager);
  expect(desktopPrompt).toContain("- mcp__first (codemode): Open a page");
  expect(desktopPrompt).toContain("### mcp__first instructions\nSummary for first\nDetailed rules for first");
  expect(desktopPrompt.match(/Summary for second/g)).toHaveLength(1);
  expect(desktopPrompt).toEndWith("Detailed rules for second");
  expect(desktopPrompt).toContain("- mcp__external (codemode): Summary for external");
  expect(desktopPrompt).not.toMatch(/Detailed rules for (external|local)|disabled|hidden|### mcp__(blank|offline)/);
  const feishu = renderMcpServerDirectory(config, "feishu", manager);
  expect(feishu).toContain("Detailed rules for first");
  expect(feishu).not.toContain("second");
  expect(renderMcpServerDirectory(config, "cli", manager)).toBe("");
});

test("large Host MCP instructions keep the directory bounded without losing names or splitting a rule", () => {
  const config = { servers: [
    server("alpha", { transport: "host" }),
    server("beta", { transport: "host", connectorDescription: "Beta" }),
  ] };
  const text = renderMcpServerDirectory(config, "desktop", {
    serverInstructions: name => name === "alpha" ? "Long rule " + "a".repeat(4096) : "Complete rule",
  });
  expect(text.length).toBeLessThanOrEqual(4096);
  expect(text).toContain("- mcp__alpha (codemode)");
  expect(text).not.toContain("Long rule");
  expect(text).toContain("### mcp__beta instructions\nComplete rule");
});

test("desktop and CLI turns send platform-scoped MCP directories to the model", async () => {
  type WireRequest = { messages: Array<{ role: string; content: string }>; tools?: Array<{ function: { name: string; description: string } }> };
  const received: WireRequest[] = [];
  let nextExec: string | undefined;
  let onModelRequest: (() => Promise<void>) | undefined;
  const endpoint = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    async fetch(request) {
      const body = await request.json() as WireRequest;
      if (body.tools?.length) { received.push(body); await onModelRequest?.(); }
      const command = body.tools?.length ? nextExec : undefined;
      if (command) nextExec = undefined;
      const chunk = { id: "test", choices: [command ? { index: 0, delta: { tool_calls: [{
        index: 0, id: "call_" + crypto.randomUUID(), type: "function", function: { name: "exec", arguments: JSON.stringify({ command }) },
      }] }, finish_reason: "tool_calls" } : { index: 0, delta: { content: "ok" }, finish_reason: "stop" }] };
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    },
  });
  let handshake: "normal" | "fail" | "slow" = "normal";
  let browserOpens = 0;
  const protectedServer = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
    const { pathname, origin } = new URL(request.url);
    if (pathname === "/browser") {
      browserOpens++;
      const auth = new URL(await request.text()), callback = new URL(auth.searchParams.get("redirect_uri")!);
      callback.searchParams.set("state", auth.searchParams.get("state")!);
      callback.searchParams.set("code", "approved");
      return new Response(null, { status: (await fetch(callback)).status });
    }
    if (pathname === "/resource") return Response.json({ resource: origin + "/", authorization_servers: [origin] });
    if (pathname === "/.well-known/oauth-authorization-server") return Response.json({ issuer: origin,
      authorization_endpoint: origin + "/authorize", token_endpoint: origin + "/token", registration_endpoint: origin + "/register",
      response_types_supported: ["code"], code_challenge_methods_supported: ["S256"] });
    if (pathname === "/register") return Response.json({ ...await request.json() as Record<string, unknown>, client_id: "test-client" }, { status: 201 });
    if (pathname === "/token") return Response.json({ access_token: "oauth-fixture", token_type: "Bearer" });
    if (request.headers.get("Authorization") !== "Bearer oauth-fixture") return new Response("Sign in first", {
      status: 401, headers: { "WWW-Authenticate": `Bearer scope="orders.read", resource_metadata="${origin}/resource"` },
    });
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const message = await request.json() as WireMessage;
    if (message.method === "server/discover") {
      if (handshake === "fail") return new Response("fixture discovery temporarily unavailable", { status: 503 });
      if (handshake === "slow") await Bun.sleep(2_200);
    }
    const reply = legacyReply(message);
    return reply ? Response.json(reply) : new Response(null, { status: 202 });
  } });
  const root = mkdtempSync(join(tmpdir(), "lxe-mcp-prompt-"));
  const llmConfigRoot = join(root, "config/llm");
  cpSync(join(source, "config/llm"), llmConfigRoot, { recursive: true });
  const providerFile = join(llmConfigRoot, "providers/zhipuai.json");
  const provider = JSON.parse(readFileSync(providerFile, "utf8"));
  writeFileSync(providerFile, JSON.stringify({ ...provider, base_url: endpoint.url.origin }));
  writeFileSync(join(root, "config/auth.json"), JSON.stringify({ zhipuai: { type: "api_key", key: "fixture" } }));
  writeFileSync(join(root, "config/mcp_servers.local.json"), JSON.stringify({ servers: { orders: {
    command: process.execPath, args: [join(source, "packages/agent/runtime/test/tooling/protocol-mcp-server.fixture.ts")], exposure: "deferred", connector_description: "查询订单",
  } } }));
  const skillsRoot = join(root, "skills");
  mkdirSync(skillsRoot);
  const workspace = resolveWorkspaceContext(root);
  const host = createAgentRuntimeHost({
    dataRoot: root, legacyWorkspace: workspace, skillsRoot, userSkillsRoot: join(root, "user-skills"), llmConfigRoot,
    hostMcp: connectHost({ manifest: scheduler, connect(channel) {
      serveModernFixture(channel.transport(parseJSONRPCMessage));
    } }),
    environment: { ...process.env, LXE_SOURCE_ROOT: source, AGENT_LLM_PROVIDER: "zhipuai", LOCAL_LOGS_ENABLED: "0", LXE_DATA_SERVER_ENABLED: "0" },
    emitter: { emit: async () => {}, typing: async () => {} },
  });
  const shellQuote = (value: string) => "'" + value.replaceAll("'", process.platform === "win32" ? "''" : "'\\''") + "'";
  const loginArgs = [process.execPath, join(import.meta.dir, "mcp-command.fixture.ts"), protectedServer.url.origin + "/browser", "login", "team-skills"];
  const login = (process.platform === "win32" ? "& " : "") + loginArgs.map(shellQuote).join(" ");
  async function turn(session: string, platform: string, command?: string) {
    nextExec = command;
    const id = crypto.randomUUID();
    const before = received.length;
    const result = await host.runTurn({ job_id: id, session_id: session, session_key: session, response_route_id: id,
      user_id: "tester", conversation_id: session, is_group: false, message_id: id, job_kind: "turn", sender_nick: "test",
      source: { platform }, user_input: "hello", raw_data: {}, user_content_blocks: [], diagnostics: [], workspace }, new AgentRunHandle());
    expect(result).toMatchObject({ status: "completed", reply: "ok" });
    expect(received).toHaveLength(before + (command ? 2 : 1));
    const request = received[before]!;
    expect(request.messages[0]?.role).toBe("system");
    const descriptions = new Map(request.tools!.map(({ function: tool }) => [tool.name, tool.description]));
    for (const name of ["grep", "find", "ls"]) expect(descriptions.has(name)).toBe(false);
    expect(request.messages[0]!.content).toContain("Use exec to list directories, find files, and search their contents.");
    return { prompt: request.messages[0]!.content, tools: [...descriptions.keys()], descriptions };
  }
  try {
    await host.start();
    for (const platform of ["desktop", "cli"]) await host.ensureSession({ session_id: platform, source: { platform }, workspace });
    const first = await turn("desktop", "desktop");
    expect(first.prompt).toContain(JSON.stringify(join(source, "apps", "agent-cli", "docs", "mcp.md")));
    expect(first.prompt).toContain("agent-cli mcp list");
    // A fresh desktop turn has the harness schemas only; the MCP tools are indirect.
    expect(JSON.stringify(received[0]!.tools)).not.toMatch(/\p{Script=Han}/u);
    expect(first.prompt).toContain("- mcp__scheduler (codemode): Manage scheduled tasks in the desktop app.");
    expect(first.prompt).toContain("batch independent tool calls with Promise.allSettled, chain dependent calls in order, or filter large results");
    for (const name of ["write", "edit"]) {
      expect(first.descriptions.get(name)).toEndWith(`Codemode: \`tools.${name}(args)\` resolves to a string.`);
    }
    const readSuffix = first.descriptions.get("read")!.split("\n\nCodemode: ").at(-1)!;
    expect(readSuffix).toContain("`tools.read(args)` resolves to `string |");
    expect(readSuffix).toContain('type: "image"');
    expect(first.descriptions.get("exec")).toContain("`tools.exec(args)` resolves to `{ status, exec_id, output,");
    expect(first.descriptions.get("wait")).toContain("`tools.wait(args)` resolves to `{ status, exec_id, new_output,");
    expect(first.tools.filter(name => first.descriptions.get(name)!.includes("\n\nCodemode: ")).sort())
      .toEqual(["edit", "exec", "read", "wait", "write"]);
    expect(first.tools).toContain("codemode");
    expect(first.tools.some(name => name.startsWith("mcp__scheduler__"))).toBe(false);
    expect(first.prompt).toContain("- mcp__imagegen (codemode)");
    expect(first.tools.some(name => name.includes("imagegen"))).toBe(false);
    expect(first.prompt).toContain("- mcp__videogen (codemode)");
    expect(first.tools.some(name => name.includes("videogen"))).toBe(false);
    await host.dashboardCall({ operation: "mcp.servers.update", input: { name: "videogen", enabled: false } });
    await host.dashboardCall({ operation: "mcp.servers.update", input: { name: "imagegen", enabled: false } });
    const cli = await turn("cli", "cli");
    expect(cli.prompt).not.toContain("## mcp_servers");
    expect(cli.prompt).toContain("agent-cli mcp list");
    expect(cli.tools).not.toContain("codemode");
    await host.dashboardCall({ operation: "mcp.servers.update", input: { name: "scheduler", enabled: false } });
    const next = await turn("desktop", "desktop");
    expect(next.prompt).toBe(first.prompt.split("\n\n## mcp_servers")[0]!);
    expect(next.tools).not.toContain("codemode");
    expect(next.descriptions.get("read")).toBe(first.descriptions.get("read")!.split("\n\nCodemode: ")[0]!);
    await host.dashboardCall({ operation: "mcp.servers.update", input: { name: "orders", enabled: true } });
    const orders = await turn("cli", "cli");
    expect(orders.prompt).toContain("- mcp__orders (tool_search): 查询订单");
    expect(orders.prompt).not.toContain("mcp__scheduler");
    expect(orders.tools).toContain("tool_search");
    expect(orders.prompt).not.toContain("Use codemode");
    expect(orders.descriptions.get("exec")).toBe(cli.descriptions.get("exec"));
    expect(orders.descriptions.get("exec")).not.toContain("Codemode: ");
    await host.dashboardCall({ operation: "mcp.servers.add", input: { name: "team-skills", transport: "streamable-http", url: protectedServer.url.href } });
    const current = async () => (await host.dashboardCall({ operation: "mcp.servers.list", input: {} })).items.find(x => x.name === "team-skills");
    const waiting = await turn("desktop", "desktop");
    expect(waiting.prompt).toContain("- mcp__team_skills (codemode)");
    expect(waiting.prompt).not.toContain("401");
    expect(waiting.tools.some(name => name.startsWith("mcp__team_skills__"))).toBe(false);
    const configured = await current();
    expect(configured).toMatchObject({ name: "team-skills", enabled: true, transport: "streamable-http" });
    expect(configured).not.toHaveProperty("can_login");
    expect(configured).not.toHaveProperty("has_credentials");
    // Exercise the normal macOS exec sandbox. Other test hosts have no packaged ACL runner.
    if (process.platform !== "darwin") await host.dashboardCall({ operation: "sessions.permission.set", input: { session_id: "desktop", permission_mode: "danger-full-access" } });
    await turn("desktop", "desktop", "agent-cli mcp list");
    expect(received.at(-1)?.messages.at(-1)?.content).toContain("sign in with: agent-cli mcp login team-skills");
    if (process.platform !== "darwin") await host.dashboardCall({ operation: "sessions.permission.set", input: { session_id: "cli", permission_mode: "danger-full-access" } });
    await turn("cli", "cli", "agent-cli mcp list");
    expect(received.at(-1)?.messages.at(-1)?.content).toContain("team-skills: needs sign-in");
    handshake = "fail";
    await turn("desktop", "desktop", login);
    const failed = received.at(-1)?.messages.at(-1)?.content;
    expect(failed).toContain("OAuth credentials were saved");
    expect(failed).toContain("503");
    expect(failed).toContain('MCP server "team-skills"');
    expect(failed).not.toContain("If prompted, approve access");
    expect(await current()).toEqual(configured);
    expect(browserOpens).toBe(1);
    // The retry uses the saved grant, even when HTTP discovery takes longer than two seconds.
    handshake = "slow";
    await turn("desktop", "desktop", login);
    handshake = "normal";
    expect(browserOpens).toBe(1);
    expect(received.at(-1)?.messages.at(-1)?.content).toContain('Already signed in to MCP server "team-skills"');
    expect(received.at(-1)?.messages.at(-1)?.content).not.toContain("Signed in");
    await turn("cli", "cli", "agent-cli mcp list");
    expect(received.at(-1)?.messages.at(-1)?.content).toContain("team-skills: connected");
    expect(browserOpens).toBe(1);
    expect(await current()).toEqual(configured);
    // A second process uses only the data root while this same turn is between provider calls.
    const external = "terminal-login";
    await host.dashboardCall({ operation: "mcp.servers.add", input: { name: external, transport: "streamable-http", url: protectedServer.url.href } });
    let observed = 0;
    onModelRequest = async () => {
      observed++;
      if (observed !== 1) return;
      const script = `import { runMcpCommand } from "./apps/agent-cli/src/mcp-command.ts";
        const approve = async link => {
          const auth = new URL(link), cb = new URL(auth.searchParams.get("redirect_uri"));
          cb.searchParams.set("state", auth.searchParams.get("state")); cb.searchParams.set("code", "approved");
          if (!(await fetch(cb)).ok) throw new Error("callback rejected");
        };
        await runMcpCommand(["login", "terminal-login"], approve);
        await runMcpCommand(["list"]);`;
      const child = Bun.spawn([process.execPath, "-e", script], {
        cwd: source, env: { PATH: process.env.PATH, LXE_DATA_ROOT: root },
        stdout: "pipe", stderr: "pipe",
      });
      const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      expect(code, stderr).toBe(0);
      expect(stdout).toContain('Signed in to MCP server "terminal-login"');
      expect(stdout).toContain("terminal-login: connected, 2 tools (codemode, global)");
      expect(stdout).not.toContain("oauth-fixture");
    };
    await turn("desktop", "desktop", "agent-cli mcp list");
    expect(observed).toBe(2);
    // list reads the freshly saved grant immediately, independent of this chat's connection snapshot.
    expect(received.at(-1)?.messages.at(-1)?.content).toContain("terminal-login: connected");
    onModelRequest = undefined;
    await turn("desktop", "desktop", "agent-cli mcp list");
    expect(received.at(-1)?.messages.at(-1)?.content).toContain("terminal-login: connected");
    await turn("desktop", "desktop", "agent-cli mcp logout team-skills");
    expect(await current()).toEqual(configured);
    onModelRequest = undefined;
    const logout = Bun.spawn([process.execPath, join(source, "apps/agent-cli/src/main.ts"), "mcp", "logout", external], {
      cwd: root, env: { PATH: process.env.PATH, LXE_DATA_ROOT: root }, stdout: "pipe", stderr: "pipe",
    });
    expect(await logout.exited, await new Response(logout.stderr).text()).toBe(0);
    await turn("desktop", "desktop", "agent-cli mcp list");
    expect(received.at(-1)?.messages.at(-1)?.content).toContain("terminal-login: needs sign-in");
    expect(JSON.stringify(received)).not.toContain("oauth-fixture");
    expect(readFileSync(join(root, "config/mcp_servers.local.json"), "utf8")).not.toContain("oauth-fixture");
  } finally {
    await host.stop();
    protectedServer.stop(true);
    endpoint.stop(true);
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 60_000);

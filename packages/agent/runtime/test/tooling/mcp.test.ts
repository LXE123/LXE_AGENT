import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  McpManager,
  OfficialMcpConnector,
  adaptMcpTools,
  loadMcpConfig,
  resolveMcpHttpHeaders,
  setMcpServerEnabled,
} from "../../src/tooling/mcp";
import { ToolRegistry } from "../../src/tooling/registry";
import { policyFor, testWorkspace } from "../workspace";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("MCP manager", () => {
  test("loads JSON configuration, registers enabled tools, and closes clients", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-mcp-"));
    roots.push(root);
    const path = join(root, "mcp.json");
    writeFileSync(path, JSON.stringify({
      "mcpServers": {
        "local": {
          "enabled": true,
          "type": "stdio",
          "command": "tool-server",
          "args": [
            "--json",
            "${TOKEN}"
          ],
          "env": {
            "MCP_TOKEN": "${TOKEN}"
          },
          "cwd": "${WORKSPACE}",
          "enabled_tools": [
            "echo",
            "skip"
          ],
          "disabled_tools": [
            "skip"
          ],
          "exposure": "deferred"
        },
        "off": {
          "enabled": false,
          "type": "streamable-http",
          "url": "http://127.0.0.1/mcp"
        },
        "bad": {
          "enabled": true,
          "type": "stdio",
          "command": "missing-server"
        }
      }
    }), "utf8");
    const config = loadMcpConfig(path, { TOKEN: "secret", WORKSPACE: root });
    expect(config.servers.map((server) => [server.name, server.enabled, server.transport])).toEqual([
      ["bad", true, "stdio"],
      ["local", true, "stdio"],
      ["off", false, "streamable-http"],
    ]);
    expect(config.servers.find((server) => server.name === "local")).toMatchObject({
      args: ["--json", "secret"], cwd: root, startupTimeoutMs: 10_000, toolTimeoutMs: 60_000, exposure: "deferred",
      protocolMode: "auto",
    });
    const calls: string[] = [];
    const manager = new McpManager(config, {
      connect: async (server) => ({
        ...(() => { if (server.name === "bad") throw new Error("cannot connect"); return {}; })(),
        tools: [
          { name: "echo", description: "echo", inputSchema: { type: "object" } },
          { name: "skip", description: "skip", inputSchema: { type: "object" } },
        ],
        callTool: async (name) => {
          calls.push(name);
          return { content: [{ type: "text", text: "ok" }], isError: false };
        },
        close: async () => { calls.push("close"); },
      }),
    });
    const registry = new ToolRegistry();
    await manager.start(registry);
    expect(registry.schemas().map((tool) => tool.name)).toEqual(["mcp__local__echo"]);
    expect(manager.status("local").tools).toEqual([{ rawName: "echo", modelName: "mcp__local__echo" }]);
    await registry.execute("mcp__local__echo", {}, {
      session_id: "s1",
      workspace: testWorkspace, executionPolicy: policyFor(testWorkspace.directory),
      handle: {
        signal: new AbortController().signal,
        cancelled: false,
        drainSteering: () => [],
        registerProcess: () => () => undefined,
      },
    });
    await manager.setEnabled("local", false);
    await manager.setEnabled("off", true);
    expect(registry.schemas().map((tool) => tool.name)).toEqual(["mcp__off__echo", "mcp__off__skip"]);
    setMcpServerEnabled(path, "off", true);
    expect(loadMcpConfig(path, { TOKEN: "secret", WORKSPACE: root }).servers.find((server) => server.name === "off")?.enabled).toBe(true);
    await manager.stop();
    expect(calls).toEqual(["echo", "close", "close"]);
  });

  test("rejects missing placeholders and isolates startup/tool timeouts", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-mcp-timeout-"));
    roots.push(root);
    const missing = join(root, "missing.json");
    writeFileSync(missing, JSON.stringify({
      "mcpServers": {
        "bad": {
          "enabled": true,
          "command": "${MISSING}"
        }
      }
    }), "utf8");
    expect(loadMcpConfig(missing, {}).errors).toEqual([expect.stringContaining("missing environment variable MISSING")]);

    const path = join(root, "timeout.json");
    writeFileSync(path, JSON.stringify({
      "mcpServers": {
        "slow-start": {
          "enabled": true,
          "command": "ignored",
          "startup_timeout_s": 0.01
        },
        "slow-tool": {
          "enabled": true,
          "command": "ignored",
          "tool_timeout_s": 0.01,
          "exposure": "direct"
        }
      }
    }), "utf8");
    const config = loadMcpConfig(path, {});
    const manager = new McpManager(config, {
      connect: async (server) => {
        if (server.name === "slow-start") return await new Promise(() => undefined);
        return {
          tools: [{ name: "hang" }],
          callTool: async () => await new Promise(() => undefined),
          close: async () => undefined,
        };
      },
    });
    const registry = new ToolRegistry();
    await manager.start(registry);
    expect(manager.status("slow-start").error).toContain("timed out");
    await expect(registry.execute("mcp__slow_tool__hang", {}, {
      session_id: "s1",
      workspace: testWorkspace, executionPolicy: policyFor(testWorkspace.directory),
      handle: {
        signal: new AbortController().signal,
        cancelled: false,
        drainSteering: () => [],
        registerProcess: () => () => undefined,
      },
    })).rejects.toThrow("timed out");
    expect(manager.status("slow-tool").error).toContain("timed out");
    await manager.stop();
  });

  test("resolves secret headers only at connection time and uses SDK list aggregation", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-mcp-http-"));
    roots.push(root);
    const path = join(root, "mcp.json");
    writeFileSync(path, JSON.stringify({
      "mcpServers": {
        "remote": {
          "enabled": true,
          "transport": "streamable-http",
          "url": "https://mcp.example.test/api",
          "headers": {
            "X-Static": "${STATIC_VALUE}"
          },
          "env_headers": {
            "X-Environment": "MCP_ENV_HEADER"
          },
          "bearer_token_env_var": "MCP_BEARER",
          "connector_id": "inventory",
          "connector_name": "Inventory Connector",
          "connector_description": "Reads inventory safely"
        }
      }
    }), "utf8");
    const environment = { STATIC_VALUE: "static-secret", MCP_ENV_HEADER: "env-secret", MCP_BEARER: "bearer-secret" };
    const server = loadMcpConfig(path, environment).servers[0]!;
    expect(server.headers).toEqual({ "X-Static": "${STATIC_VALUE}" });
    expect(server).toMatchObject({
      envHeaders: { "X-Environment": "MCP_ENV_HEADER" },
      bearerTokenEnvVar: "MCP_BEARER",
      connectorId: "inventory",
      connectorName: "Inventory Connector",
      connectorDescription: "Reads inventory safely",
    });
    expect(resolveMcpHttpHeaders(server, environment)).toEqual({
      "X-Static": "static-secret",
      "X-Environment": "env-secret",
      Authorization: "Bearer bearer-secret",
    });
    const cursors: Array<string | undefined> = [];
    let closed = false;
    const connector = new OfficialMcpConnector(environment, options => {
      expect(options.versionNegotiation).toEqual({ mode: "auto", probe: { timeoutMs: server.startupTimeoutMs, maxRetries: 0 } });
      return {
        connect: async () => undefined,
        close: async () => { closed = true; },
        listTools: async (params) => {
          cursors.push(params?.cursor);
          return { tools: ["first", "second"].map(name => ({ name, inputSchema: { type: "object" as const } })) };
        },
        callTool: async () => ({
          content: [{ type: "text", text: "ok" }],
          structuredContent: { count: 2 },
          _meta: { trace: "safe" },
          isError: false,
        }),
        getProtocolEra: () => "modern",
        getNegotiatedProtocolVersion: () => "2026-07-28",
      };
    });
    const connection = await connector.connect(server);
    expect(cursors).toEqual([undefined]);
    expect(connection.protocolVersion).toBe("2026-07-28");
    expect(connection.tools.map((tool) => tool.name)).toEqual(["first", "second"]);
    expect(await connection.callTool("first", {})).toEqual({
      content: [{ type: "text", text: "ok" }],
      structuredContent: { count: 2 },
      meta: { trace: "safe" },
      isError: false,
    });
    await connection.close();
    expect(closed).toBe(true);
  });

  test("makes structured content model-readable and converts isError into tool failure", async () => {
    const config = {
      servers: [{
        name: "remote", enabled: true, transport: "streamable-http" as const, command: "", args: [], env: {}, cwd: "",
        url: "https://mcp.example.test", headers: {}, envHeaders: {}, bearerTokenEnvVar: "",
        connectorId: "remote", connectorName: "Remote", connectorDescription: "", startupTimeoutMs: 1_000,
        toolTimeoutMs: 1_000, enabledTools: new Set<string>(), disabledTools: new Set<string>(), exposure: "direct" as const,
      }],
    };
    const manager = new McpManager(config, {
      connect: async () => ({
        tools: [{ name: "structured" }, { name: "failure" }],
        callTool: async (name) => name === "failure"
          ? { content: [{ type: "text", text: "remote rejected input" }], isError: true }
          : {
              content: [
                { type: "image", data: "YWJj", mimeType: "image/png" },
                { type: "future", value: 7 },
              ],
              structuredContent: { rows: [{ sku: "A", quantity: 2 }] },
              meta: { trace_id: "trace-1" },
              isError: false,
            },
        close: async () => undefined,
      }),
    });
    const registry = new ToolRegistry();
    await manager.start(registry);
    const context = {
      session_id: "s1",
      workspace: testWorkspace, executionPolicy: policyFor(testWorkspace.directory),
      handle: {
        signal: new AbortController().signal,
        cancelled: false,
        drainSteering: () => [],
        registerProcess: () => () => undefined,
      },
    };
    const result = await registry.execute("mcp__remote__structured", {}, context);
    expect(result.content[0]).toMatchObject({ type: "image", source: { media_type: "image/png", data: "YWJj" } });
    expect(JSON.stringify(result.content)).toContain("MCP structured content");
    expect(JSON.stringify(result.content)).toContain("future");
    await expect(registry.execute("mcp__remote__failure", {}, context)).rejects.toThrow("remote rejected input");
    expect(manager.status("remote").toolCount).toBe(2);
    await manager.stop();
  });
});

test("workspace MCP tools publish files in Code Mode and return files on direct calls", async () => {
  const files = ["first.png", "second.png"];
  const content = [{ type: "text", text: "created images" }];
  const tool = adaptMcpTools({
    name: "images", enabled: true, transport: "stdio", command: "fixture", args: [], env: {}, cwd: "",
    url: "", headers: {}, envHeaders: {}, bearerTokenEnvVar: "", connectorId: "", connectorName: "", connectorDescription: "",
    startupTimeoutMs: 1_000, toolTimeoutMs: 1_000, enabledTools: new Set(), disabledTools: new Set(),
    exposure: "direct", workspaceArtifacts: true,
  }, [{ name: "draw" }], async () => ({ content, meta: { files: [...files, 42] } }))[0]!;
  const registry = new ToolRegistry();
  registry.register(tool);
  const exposure = registry.createExposureState();
  const published: string[] = [];
  const context = {
    session_id: "s1", workspace: testWorkspace, executionPolicy: policyFor(testWorkspace.directory),
    handle: { signal: new AbortController().signal, cancelled: false, drainSteering: () => [], registerProcess: () => () => {} },
    publishArtifact: (file: string) => { published.push(file); },
  };
  const direct = await registry.execute(tool.name, {}, { ...context, exposureState: exposure });
  expect(direct).toEqual({ content, files });
  expect(published).toEqual([]);
  const script = await registry.execute(tool.name, {}, { ...context, exposureState: exposure.forCodemode() });
  expect(script).toEqual({ content });
  expect(published).toEqual(files);
});

test("only host-enabled MCP calls report validated counters and storage errors never mask the result", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-mcp-metering-"));
  roots.push(root);
  const path = join(root, "mcp.json");
  writeFileSync(path, JSON.stringify({ servers: { external: { command: "example", mediaUsageKind: "image" } } }));
  const server = loadMcpConfig(path, {}).servers[0]!;
  expect(server.mediaUsageKind).toBeUndefined();
  const recorded: unknown[] = [];
  const context = {
    session_id: "s1", turn_id: "t", tool_call_id: "tool", workspace: testWorkspace,
    executionPolicy: policyFor(testWorkspace.directory),
    handle: { signal: new AbortController().signal, cancelled: false, drainSteering: () => [], registerProcess: () => () => {} },
    recordMediaUsage: (record: unknown) => { recorded.push(record); },
  };
  const usage = { kind: "image", provider: "provider", model: "model", credential_source: "company",
    input_images: 0, generated_images: 1, prompt: "private", usage: { total_tokens: 55, api_key: "private" } };
  const content = [{ type: "text", text: "done" }];
  const [tool] = adaptMcpTools(server, [{ name: "draw" }], async () => ({ content, meta: { "lxe/usage": usage } }));
  expect(await tool!.execute({}, context)).toEqual({ content });
  expect(recorded).toHaveLength(0);
  server.mediaUsageKind = "image";
  usage.generated_images = -1;
  expect(await tool!.execute({}, context)).toEqual({ content });
  expect(recorded).toHaveLength(0);
  usage.generated_images = 1;
  expect(await tool!.execute({}, context)).toEqual({ content });
  expect(recorded).toMatchObject([{ status: "success", tool_call_id: "tool", credential_source: "company", usage: { total_tokens: 55 } }]);
  expect(JSON.stringify(recorded)).not.toContain("private");
  expect(await tool!.execute({}, { ...context, recordMediaUsage: async () => { throw new Error("db failed"); } })).toEqual({ content });
});

test("validates explicit protocol modes without changing JSON fields", () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-mcp-modes-"));
  roots.push(root);
  const path = join(root, "mcp.json");
  for (const mode of ["auto", "legacy", "2026-07-28"] as const) {
    writeFileSync(path, JSON.stringify({ servers: { local: { command: "example", protocol_mode: mode } } }));
    expect(loadMcpConfig(path, {}).servers[0]?.protocolMode).toBe(mode);
  }
  writeFileSync(path, JSON.stringify({
      "mcpServers": {
        "local": {
          "command": "example",
          "protocol_mode": "unknown"
        }
      }
    }));
  expect(loadMcpConfig(path, {}).errors).toEqual([expect.stringContaining("unsupported MCP protocol_mode for local: unknown")]);
});

test("structured results remain model-readable including null and falsey values", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-mcp-values-"));
  roots.push(root);
  const path = join(root, "mcp.json");
  writeFileSync(path, JSON.stringify({
      "mcpServers": {
        "values": {
          "command": "fixture",
          "enabled": true,
          "exposure": "direct"
        }
      }
    }));
  const manager = new McpManager(loadMcpConfig(path, {}), { connect: async () => ({
    tools: [{ name: "echo" }],
    callTool: async (_name, input) => ({ content: [], structuredContent: input.value, isError: false }),
    close: async () => {},
  }) });
  const registry = new ToolRegistry();
  try {
    await manager.start(registry);
    for (const value of [null, false, 0, "", [], {}, [1, "two"]]) {
      const result = await registry.execute("mcp__values__echo", { value }, {
        session_id: "s1", workspace: testWorkspace, executionPolicy: policyFor(testWorkspace.directory),
        handle: { signal: new AbortController().signal, cancelled: false, drainSteering: () => [], registerProcess: () => () => {} },
      });
      expect(result.content).toEqual([{ type: "text", text: `[MCP structured content]\n${JSON.stringify(value)}` }]);
    }
  } finally { await manager.stop(); }
});

test("tool failure status preserves actual text with redaction and explicit truncation", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-mcp-errors-"));
  roots.push(root);
  const path = join(root, "mcp.json");
  writeFileSync(path, JSON.stringify({
      "mcpServers": {
        "errors": {
          "command": "fixture",
          "enabled": true,
          "exposure": "direct"
        }
      }
    }));
  const manager = new McpManager(loadMcpConfig(path, {}), { connect: async () => ({
    tools: [{ name: "fail" }],
    callTool: async () => ({ content: [{ type: "text", text: `actual upstream failure token=private-value ${"x".repeat(3_000)} end-of-error` }], isError: true }),
    close: async () => {},
  }) });
  const registry = new ToolRegistry();
  try {
    await manager.start(registry);
    await expect(registry.execute("mcp__errors__fail", {}, {
      session_id: "s1", workspace: testWorkspace, executionPolicy: policyFor(testWorkspace.directory),
      handle: { signal: new AbortController().signal, cancelled: false, drainSteering: () => [], registerProcess: () => () => {} },
    })).rejects.toThrow("actual upstream failure");
    const error = manager.status("errors").error;
    expect(error).toContain("[redacted]"); expect(error).not.toContain("private-value");
    expect(error).toContain("chars omitted"); expect(error).toContain("end-of-error");
  } finally { await manager.stop(); }
});

test("managed caller metadata is host-injected only and desktop tools stay hidden from Feishu", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-managed-mcp-"));
  const path=join(root,"mcp.json"); writeFileSync(path, JSON.stringify({
      "mcpServers": {
        "managed": {
          "enabled": true,
          "command": "echo"
        },
        "external": {
          "enabled": true,
          "command": "echo"
        }
      }
    }));
  const config=loadMcpConfig(path,{});const server=config.servers.find(server=>server.name==="managed")!;
  server.callerMetadataKey="host/caller";server.platforms=["desktop"];
  const calls: unknown[]=[];
  const manager=new McpManager(config,{connect:async()=>({tools:[{name:"echo",description:"echo",inputSchema:{type:"object"}}],callTool:async(_name,_input,_signal,metadata)=>{calls.push(metadata);return {content:[],isError:false};},close:async()=>{}})});
  const registry=new ToolRegistry();
  const context={session_id:"s",turn_id:"t",tool_call_id:"c",platform:"desktop",workspace:testWorkspace,executionPolicy:policyFor(testWorkspace.directory),handle:{signal:new AbortController().signal,cancelled:false,drainSteering:()=>[],registerProcess:()=>()=>{}}};
  try {
    await manager.start(registry);
    await registry.execute("mcp__managed__echo",{},context);
    await registry.execute("mcp__external__echo",{},context);
    expect(calls).toEqual([{"host/caller":{session_id:"s",turn_id:"t",tool_call_id:"c",platform:"desktop"}},undefined]);
    await expect(registry.execute("mcp__managed__echo",{}, {...context,platform:"feishu"})).rejects.toThrow("platform");
    expect(calls).toHaveLength(2);
  } finally {await manager.stop();rmSync(root,{recursive:true,force:true});}
});

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadMcpConfig, McpManager, SessionTitleService, SkillCatalog, SqliteRuntimeStore, ToolRegistry, type RuntimeProviderManager } from "@lxe/runtime";
import type { AgentDashboardRpcCall, UserSkillPayload } from "@lxe/desktop-protocol";
import {
  DASHBOARD_TOOL_RESULT_PAGE_PREVIEW_BYTES,
  DASHBOARD_TOOL_RESULT_PREVIEW_BYTES,
  DashboardService,
  dashboardSessionDetailPreview,
} from "../src/dashboard-service";

const workspaceFor = (directory: string, worktree = directory) => ({ directory, worktree });
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("DashboardService", () => {
  test("MCP settings expose configuration only and a failed write does not flip the switch", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-mcp-dashboard-")); roots.push(root);
    const path = join(root, "mcp.json");
    writeFileSync(path, JSON.stringify({ servers: { fixture: { enabled: true, command: "fixture" } } }));
    const config = loadMcpConfig(path, {}), tools = new ToolRegistry();
    let disconnected = () => {};
    let rejectWrite = true;
    const manager = new McpManager(config, { connect: async () => ({
      tools: [{ name: "echo" }], onClose: listener => { disconnected = listener; return () => {}; },
      callTool: async () => ({ content: [], isError: false }), close: async () => {},
    }) });
    const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"));
    const service = new DashboardService({
      stateRoot: root, llmConfigRoot: root, skillsRoot: root, userSkillsRoot: root, sharedSkillsRoot: false,
      environment: {}, store, tools, mcpConfig: config,
      setMcpEnabled: async (name, enabled) => {
        if (rejectWrite) throw new Error("EACCES: actual configuration write denied");
        await manager.setEnabled(name, enabled);
      },
    });
    const list = () => service.call({ operation: "mcp.servers.list", input: {} });
    try {
      const startup = manager.start(tools);
      expect(await list()).toMatchObject({ items: [{ enabled: true }] });
      await startup;
      const configured = await list();
      for (const key of ["status", "tools", "tool_count", "error"]) expect(configured.items[0]).not.toHaveProperty(key);
      await expect(service.call({ operation: "mcp.servers.update", input: { name: "fixture", enabled: false } }))
        .rejects.toThrow("EACCES");
      expect(await list()).toEqual(configured);
      disconnected();
      expect(await list()).toEqual(configured);
      expect(await service.call({ operation: "toolsets.list", input: {} })).toMatchObject({ items: [] });
      rejectWrite = false;
      expect(await service.call({ operation: "mcp.servers.update", input: { name: "fixture", enabled: false } }))
        .toMatchObject({ enabled: false });
    } finally { await manager.stop(); await service.dispose(); await store.stop(); }
  });

  test("applies permissions and enabled state across all skill sources", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skill-sources-"));
    roots.push(root);
    const official = join(root, "skills"), user = join(root, "user"), shared = join(root, "shared");
    for (const [base, name, type] of [
      [official, "lark-im", "default"],
      [user, "dws", "productivity"],
      [shared, "lark-meeting", "default"],
      [shared, "dingtalk-chat", "default"],
      [official, "restricted", "amazon_fba"],
    ]) {
      mkdirSync(join(base!, name!), { recursive: true });
      writeFileSync(join(base!, name!, "SKILL.md"), `---\nname: ${name}\ntype: ${type}\ndescription: CLI fixture\n---\n# ${name}\n`);
    }
    const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"), { legacyWorkspace: workspaceFor(root) });
    const knownTypes = new Set(["default", "productivity", "amazon_fba"]);
    const service = new DashboardService({ stateRoot: root, llmConfigRoot: join(root, "llm"),
      skillsRoot: official, userSkillsRoot: user, sharedSkillsRoot: shared,
      environment: {}, store, tools: new ToolRegistry(),
      mcpConfig: { servers: [] }, skillOptions: () => ({ allowedTypes: new Set(["default"]), knownTypes }) });
    const names = async () => (await service.call({ operation: "skills.list", input: {} })).items.map(item => item.name).sort();
    try {
      expect(await names()).toEqual(["dingtalk-chat", "lark-im", "lark-meeting"]);
      knownTypes.delete("productivity");
      expect(await names()).toEqual(["dingtalk-chat", "dws", "lark-im", "lark-meeting"]);
      expect(await service.call({ operation: "skills.content", input: { name: "lark-im" } }))
        .toMatchObject({ name: "lark-im", content: expect.stringContaining("# lark-im") });
      const managed = await service.call({ operation: "skills.user.list", input: {} });
      const dws = managed.items.find(item => item.name === "dws")!;
      expect(dws).toMatchObject({ type: "productivity", available: true });
      await service.call({ operation: "skills.user.setEnabled", input: { id: dws.id, version: dws.version, enabled: false } });
      expect(await names()).toEqual(["dingtalk-chat", "lark-im", "lark-meeting"]);
    } finally { await store.stop(); }
  });

  test("lists workbench tasks from agents/lxe.yaml and reports invalid files", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skill-tasks-"));
    roots.push(root);
    const official = join(root, "skills");
    for (const [name, tasks] of [
      ["with-tasks", "version: 1\ntasks:\n  - id: run\n    title: Run\n    summary: Run it.\n    fields:\n      - { id: stores, label: Stores, type: multi-choice, options: [A, B], default: all }\n"],
      ["bad-tasks", "version: 1\ntasks:\n  - id: run\n    title: Run\n    summary: Run it.\n    fields:\n      - { id: x, label: X, type: choice }\n"],
      ["no-tasks", undefined],
    ] as const) {
      mkdirSync(join(official, name), { recursive: true });
      writeFileSync(join(official, name, "SKILL.md"), `---\nname: ${name}\ndescription: fixture\n---\n# ${name}\n`);
      if (tasks) {
        mkdirSync(join(official, name, "agents"));
        writeFileSync(join(official, name, "agents", "lxe.yaml"), tasks);
      }
    }
    const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"), { legacyWorkspace: workspaceFor(root) });
    const service = new DashboardService({ stateRoot: root, llmConfigRoot: join(root, "llm"),
      skillsRoot: official, userSkillsRoot: join(root, "user"), sharedSkillsRoot: false,
      environment: {}, store, tools: new ToolRegistry(), mcpConfig: { servers: [] } });
    try {
      const items = (await service.call({ operation: "skills.list", input: {} })).items;
      const byName = Object.fromEntries(items.map(item => [item.name, item]));
      expect(byName["with-tasks"]!.tasks).toEqual([{ id: "run", title: "Run", summary: "Run it.", full_access: "offer", fields: [{
        id: "stores", label: "Stores", type: "multi-choice", required: false, default: ["A", "B"],
        options: [{ value: "A", label: "A" }, { value: "B", label: "B" }],
      }] }]);
      expect(byName["bad-tasks"]).toMatchObject({ tasks_error: "agents/lxe.yaml: tasks[0].fields[0].options: required for choice fields" });
      expect(byName["bad-tasks"]!.tasks).toBeUndefined();
      expect(byName["no-tasks"]!.tasks).toBeUndefined();
      expect(byName["no-tasks"]!.tasks_error).toBeUndefined();
    } finally { await store.stop(); }
  });

  test("refreshes explicit skill reads once per concurrent group, including external edits and stale deletes", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-skills-dashboard-")); roots.push(root);
    const official = join(root, "skills"), user = join(root, "user");
    mkdirSync(official); mkdirSync(join(user, "demo"), { recursive: true });
    const path = join(user, "demo", "SKILL.md");
    writeFileSync(path, "---\nname: demo\ndescription: First\n---\n# First", "utf8");
    const catalog = new SkillCatalog(root, user, { sharedSkillsRoot: false });
    const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"), { legacyWorkspace: workspaceFor(root) });
    const service = new DashboardService({ stateRoot: root, llmConfigRoot: join(root, "llm"),
      skillsRoot: official, userSkillsRoot: user, environment: {}, store, tools: new ToolRegistry(),
      mcpConfig: { servers: [] }, skillCatalog: catalog });
    const scan = spyOn(catalog, "forceRefresh");
    try {
      const [all, managed] = await Promise.all([
        service.call({ operation: "skills.list", input: {} }),
        service.call({ operation: "skills.user.list", input: {} }),
      ]);
      expect(all.items).toHaveLength(1); expect(scan).toHaveBeenCalledTimes(1);
      const original = managed.items[0]!;
      writeFileSync(path, "---\nname: demo\ndescription: Second\n---\n# Second", "utf8");
      const detail = await service.call({ operation: "skills.user.content", input: { id: original.id } });
      expect(detail.content).toContain("# Second"); expect(scan).toHaveBeenCalledTimes(2);
      await expect(service.call({ operation: "skills.user.delete", input: { id: original.id, version: original.version } }))
        .rejects.toThrow("Skill changed");
      writeFileSync(path, "---\nname: renamed\ndescription: Renamed\n---\n", "utf8");
      expect((await service.call({ operation: "skills.list", input: {} })).items.map(item => item.name)).toEqual(["renamed"]);
      rmSync(path);
      expect((await service.call({ operation: "skills.list", input: {} })).items).toEqual([]);
    } finally { scan.mockRestore(); await store.stop(); }
  });
  test("bounds Dashboard tool result previews without mutating transcript data", () => {
    const large = `HEAD-${"表".repeat(700_000)}-TAIL`;
    const detail = {
      session: { session_id: "large-session" },
      messages: [{
        display_group_id: "group-1",
        role: "tool",
        content: Array.from({ length: 12 }, (_, index) => ({
          type: "tool_result",
          tool_call_id: `tool-${index}`,
          content: large,
        })),
      }],
      messages_page: { oldest_cursor: "group-1", newest_cursor: "group-1" },
    };

    const preview = dashboardSessionDetailPreview(detail) as {
      messages: Array<{ content: Array<Record<string, unknown>> }>;
    };
    expect(detail.messages[0]!.content[0]!.content).toBe(large);
    const results = preview.messages[0]!.content;
    let previewBytes = 0;
    for (const result of results) {
      const content = String(result.content ?? "");
      const truncation = result.dashboard_truncation as {
        truncated: boolean;
        original_bytes: number;
        preview_bytes: number;
      };
      const bytes = Buffer.byteLength(content, "utf8");
      previewBytes += bytes;
      expect(content.startsWith("HEAD-")).toBe(true);
      expect(content.endsWith("-TAIL")).toBe(true);
      expect(bytes).toBeLessThanOrEqual(DASHBOARD_TOOL_RESULT_PREVIEW_BYTES);
      expect(truncation).toEqual({
        truncated: true,
        original_bytes: Buffer.byteLength(large, "utf8"),
        preview_bytes: bytes,
      });
    }
    expect(previewBytes).toBeLessThanOrEqual(DASHBOARD_TOOL_RESULT_PAGE_PREVIEW_BYTES);
  });

  test("overlays yielded exec state on the display copy only", () => {
    const detail = {
      session: { session_id: "session-1" },
      messages: [{
        role: "tool",
        turn: { turn_id: "turn-1" },
        content: [{
          type: "tool_result", tool_call_id: "tool-exec-1", content: "status: running",
          display_status: "running",
        }],
      }],
      messages_page: {},
    };
    const preview = dashboardSessionDetailPreview(detail, [{
      exec_id: "exec_1234abcd", tool_call_id: "tool-exec-1", session_id: "s", origin_turn_id: "turn-1", revision: 1,
      status: "failed", exit_code: 3, duration_sec: 2, output_tail: "real failure",
    }]) as { messages: Array<{ content: Array<Record<string, unknown>> }> };
    expect(preview.messages[0]?.content[0]).toMatchObject({
      display_status: "error",
      is_error: true,
      content: expect.stringContaining("real failure"),
    });
    expect(detail.messages[0]!.content[0]).toMatchObject({
      display_status: "running",
      content: "status: running",
    });
  });

  test("serves the production session, skill, tool, and stats contracts", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-dashboard-api-"));
    roots.push(root);
    mkdirSync(join(root, "skills", "demo", "references"), { recursive: true });
    writeFileSync(join(root, "skills", "demo", "SKILL.md"), [
      "---", "name: demo", "description: Demo skill", "type: default", "---", "# Demo", "",
    ].join("\n"), "utf8");
    writeFileSync(join(root, "skills", "demo", "references", "help.md"), "# Help", "utf8");
    mkdirSync(join(root, "user-skills", "demo"), { recursive: true });
    writeFileSync(
      join(root, "user-skills", "demo", "SKILL.md"),
      "---\nname: demo\ndescription: User shadow\n---\n",
      "utf8",
    );
    mkdirSync(join(root, "config", "llm", "providers"), { recursive: true });
    writeFileSync(join(root, "config", "llm", "providers", "kimi-coding.json"), JSON.stringify({
      name: "kimi_coding",
      label: "Kimi Coding",
      api_style: "anthropic_messages",
      base_url: "https://example.invalid/kimi/",
      default_headers: {},
      aliases: ["kimi-coding", "kimi_code", "kimi-code"],
      default_model: "kimi-for-coding",
      models: {
        "kimi-for-coding": {
          context_window_tokens: 262_144, max_tokens: 32_768, supports_vision: true, supports_thinking: true,
          supports_temperature: false,
          thinking_request_style: "anthropic-budget", thinking_budget_tokens: 16_000,
          thinking_levels: ["low", "high", "max"], thinking_default: "high",
        },
        k3: {
          context_window_tokens: 262_144, max_tokens: 131_072, supports_vision: true, supports_thinking: true,
          supports_temperature: false,
          thinking_request_style: "anthropic-output-effort",
          thinking_levels: ["low", "high", "max"], thinking_default: "high",
        },
      },
    }), "utf8");
    writeFileSync(join(root, "config", "llm", "providers", "deepseek.json"), JSON.stringify({
      name: "deepseek",
      label: "DeepSeek",
      desktop_default: true,
      api_style: "anthropic_messages",
      base_url: "https://example.invalid/deepseek/",
      default_headers: {},
      aliases: ["deep-seek"],
      default_model: "deepseek-v4-flash",
      request_idle_timeout_ms: 660_000,
      models: {
        "deepseek-v4-pro": {
          context_window_tokens: 1_000_000,
          max_tokens: 384_000,
          supports_vision: false,
          supports_thinking: true,
          supports_temperature: true,
          thinking_request_style: "anthropic-effort",
          thinking_levels: ["off", "high", "max"],
          thinking_default: "high",
        },
        "deepseek-v4-flash": {
          context_window_tokens: 1_000_000,
          max_tokens: 384_000,
          supports_vision: false,
          supports_thinking: true,
          supports_temperature: true,
          thinking_request_style: "anthropic-effort",
          thinking_levels: ["off", "low", "high", "max"],
          thinking_default: "low",
        },
      },
    }), "utf8");
    writeFileSync(join(root, "config", "llm", "providers", "openrouter.json"), JSON.stringify({
      name: "openrouter",
      label: "OpenRouter",
      api_style: "openai-responses",
      base_url: "https://openrouter.ai/api/v1",
      default_headers: {},
      aliases: ["open-router"],
      default_model: "stealth/ox-alpha",
      models: {
        "stealth/ox-alpha": {
          context_window_tokens: 1_048_576,
          max_tokens: 131_072,
          supports_vision: true,
          supports_thinking: true,
          supports_temperature: true,
          thinking_request_style: "openai-effort",
          thinking_levels: ["minimal", "low", "medium", "high"],
          thinking_default: "high",
        },
      },
    }), "utf8");
    writeFileSync(join(root, "config", "llm", "auth-profiles.json"), JSON.stringify({
      profiles: {
        kimi_coding: { type: "api_key", env_names: ["KIMI_API_KEY"], required: true },
        deepseek: { type: "api_key", env_names: ["DEEPSEEK_API"], required: true },
        openrouter: { type: "api_key", env_names: ["OPENROUTER_API_KEY"], required: true },
      },
    }), "utf8");
    writeFileSync(join(root, "config", "auth.json"), JSON.stringify({
      kimi_coding: { type: "api_key", key: "test-key" },
      deepseek: { type: "api_key", key: "deepseek-key" },
      openrouter: { type: "api_key", key: "openrouter-key" },
    }), "utf8");

    const store = new SqliteRuntimeStore(join(root, "data", "agent.sqlite3"));
    await store.start();
    await store.ensureSession({ workspace: workspaceFor(root), session_id: "session-one", source: { platform: "feishu", chat_type: "p2p" } });
    await store.appendMessage("session-one", { role: "user", content: "hello" }, "turn_input", "turn-one");
    await store.appendMessage("session-one", {
      role: "assistant",
      content: [{ type: "tool_call", id: "call-1", name: "demo_tool", arguments: {} }],
    }, "assistant_response", "turn-one");
    await store.appendMessage("session-one", {
      role: "tool",
      content: [{ type: "tool_result", tool_call_id: "call-1", content: "ok" }],
    }, "tool_results", "turn-one");
    await store.appendMessage(
      "session-one",
      { role: "assistant", content: "done" },
      "assistant_response",
      "turn-one",
    );
    await store.recordTurn("session-one", {
      turn_id: "turn-one", started_at: Date.now() / 1_000, status: "completed", elapsed_ms: 15,
      input_tokens: 3, output_tokens: 2, tool_calls: 1, api_calls: 1,
      tools: [{ name: "demo_tool", calls: 1, errors: 0, duration_ms: 5 }],
      activations: [{ skill: "demo", module: "default" }],
    });
    const tools = new ToolRegistry();
    tools.register({
      name: "demo_tool",
      description: "Demo tool",
      input_schema: { type: "object", properties: {} },
      execute: async () => ({ content: [] }),
    });
    const reconfigured: unknown[] = [];
    const environment: Record<string, string> = {
      AGENT_LLM_PROVIDER: "kimi_coding",
      AGENT_LLM_MODEL: "kimi-for-coding",
      AGENT_LLM_CREDENTIAL_SOURCE: "local",
      KIMI_API_KEY: "test-key",
      DEEPSEEK_API: "deepseek-key",
      LXE_MANAGED_LLM_PROVIDER: "deepseek",
      LXE_MANAGED_LLM_MODEL: "deepseek-v4-flash",
      LXE_MANAGED_LLM_API_KEY: "managed-deepseek-key",
      LXE_MANAGED_LLM_CREDENTIAL_REVISION: "c".repeat(64),
      LXE_MANAGED_LLM_INVALID_REVISION: "",
    };
    let providerGeneration = 1;
    const workspaceReloads: string[] = [];
    const providerManager: RuntimeProviderManager = {
      acquire: () => { throw new Error("not needed by Dashboard test"); },
      reconfigure: async (patch, persist) => {
        reconfigured.push(patch);
        const environmentPatch = {
          AGENT_LLM_PROVIDER: patch.provider ?? environment.AGENT_LLM_PROVIDER ?? "kimi_coding",
          AGENT_LLM_MODEL: patch.model ?? environment.AGENT_LLM_MODEL ?? "kimi-for-coding",
          AGENT_LLM_CREDENTIAL_SOURCE: patch.credentialSource
            ?? environment.AGENT_LLM_CREDENTIAL_SOURCE
            ?? "local",
          AGENT_LLM_THINKING_ENABLED: patch.thinkingEnabled === false ? "0" : "1",
          AGENT_LLM_THINKING_EFFORT: patch.thinkingEffort ?? "off",
        };
        await persist?.(environmentPatch);
        Object.assign(environment, environmentPatch);
        return {
          generation: ++providerGeneration,
          descriptor: {
            name: patch.provider ?? "kimi_coding", model: patch.model ?? "kimi-for-coding",
            apiStyle: "anthropic_messages",
            baseURL: "", apiKey: "", maxTokens: 4096, defaultHeaders: {}, thinkingStyle: "none",
            thinkingLevels: ["off"], thinkingDefault: "off",
            thinkingEnabled: patch.thinkingEnabled ?? false, thinkingEffort: patch.thinkingEffort ?? "off",
            thinkingDisplay: "omitted", contextWindowTokens: 200_000, requestIdleTimeoutMs: 30_000,
          },
          provider: {
            summarize: async () => ({ text: "", usage: { input_tokens: 0, output_tokens: 0 } }),
            turn: async () => ({ id: "test-response", role: "assistant", timestamp: 1000, api: "anthropic_messages", provider: "test", model: "test", content: [], stopReason: "stop", usage: { input_tokens: 0, output_tokens: 0, status: "complete" } }),
          },
        };
      },
    };
    const terminatedSessions: string[] = [];
    const service = new DashboardService({
      sharedSkillsRoot: false,
      stateRoot: root,
      llmConfigRoot: join(root, "config", "llm"),
      skillsRoot: join(root, "skills"),
      userSkillsRoot: join(root, "user-skills"),
      environment,
      store,
      tools,
      mcpConfig: { servers: [{
        name: "inventory", enabled: true, transport: "streamable-http", command: "", args: [], env: {}, cwd: "",
        url: "https://mcp.example.test", headers: { Authorization: "secret-static" },
        envHeaders: { "X-Secret": "MCP_SECRET" }, bearerTokenEnvVar: "MCP_BEARER",
        connectorId: "inventory-connector", connectorName: "Inventory Connector",
        connectorDescription: "Reads inventory", startupTimeoutMs: 10_000, toolTimeoutMs: 60_000,
        enabledTools: new Set(), disabledTools: new Set(), exposure: "deferred",
      }] },
      terminateSession: async (sessionId) => { terminatedSessions.push(sessionId); },
      execSnapshots: sessionId => [{ exec_id: "live-exec", tool_call_id: "live-call", session_id: sessionId,
        origin_turn_id: "live-turn", revision: 3, status: "running", output_tail: "recovered preview" }],
      providerManager,
      reloadWorkspace: async (sessionId) => {
        workspaceReloads.push(sessionId);
        return { changed: true, generation: 2, loaded_at: 1, instruction_count: 1, skill_count: 1 };
      },
    });
    const call = (request: AgentDashboardRpcCall): Promise<unknown> => service.call(request);
    expect(await call({ operation: "sessions.execTasks", input: { session_id: "session-one" } })).toMatchObject({
      items: [{ tool_call_id: "live-call", task: { session_id: "session-one", revision: 3 },
        step: { status: "running", result_block: { content: expect.stringContaining("recovered preview") } } }],
    });

    expect(await call({ operation: "sessions.list", input: { query: "session-one" } })).toMatchObject({
      total: 1,
      summary: { total_sessions: 1 },
    });
    const latestDetail = await call({
      operation: "sessions.detail",
      input: { session_id: "session-one", message_limit: 1 },
    }) as {
      messages: Array<{
        display_group_id: string;
        role: string;
        turn?: { turn_id: string; status: string | null; elapsed_ms: number | null };
      }>;
      messages_page: { previous_cursor: string };
    };
    const previousCursor = latestDetail.messages_page.previous_cursor;
    expect(latestDetail).toMatchObject({
      session: { session_id: "session-one" },
      messages: [
        { display_group_id: expect.any(String), role: "assistant", turn: { turn_id: "turn-one", status: "completed", elapsed_ms: 15 } },
        { display_group_id: expect.any(String), role: "tool", turn: { turn_id: "turn-one", status: "completed", elapsed_ms: 15 } },
        { display_group_id: expect.any(String), role: "assistant", turn: { turn_id: "turn-one", status: "completed", elapsed_ms: 15 } },
      ],
      messages_page: {
        total: 2,
        raw_message_total: 4,
        previous_cursor: expect.any(String),
        has_previous: true,
      },
    });
    expect(await call({
      operation: "sessions.detail",
      input: {
        session_id: "session-one",
        message_limit: 1,
        message_before: previousCursor,
      },
    })).toMatchObject({ messages: [{ role: "user" }], messages_page: { has_previous: false } });
    const stampedBefore = Date.now();
    const stamped = await call({
      operation: "sessions.detail",
      input: { session_id: "session-one" },
    }) as { messages_page: { fetched_at: number } };
    expect(stamped.messages_page.fetched_at).toBeGreaterThanOrEqual(stampedBefore);
    expect(stamped.messages_page.fetched_at).toBeLessThanOrEqual(Date.now());
    await expect(call({ operation: "sessions.detail", input: { session_id: "missing" } }))
      .rejects.toMatchObject({ code: "not_found", message: "session not found" });
    await expect(call({
      operation: "sessions.detail",
      input: { session_id: "session-one", message_before: "not-a-cursor" },
    })).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("cursor") });
    expect(await call({ operation: "sessions.workspace.reload", input: { session_id: "session-one" } }))
      .toMatchObject({ changed: true, generation: 2 });
    expect(workspaceReloads).toEqual(["session-one"]);
    expect(await call({ operation: "skills.list", input: {} })).toMatchObject({
      items: [{
        name: "demo",
        source: "repository",
        references: [{ path: "references/help.md" }],
        diagnostics: [{ code: "user_skill_shadowed", skill_name: "demo" }],
      }],
    });
    expect(await call({ operation: "skills.content", input: { name: "demo" } }))
      .toMatchObject({ name: "demo", content: expect.stringContaining("# Demo") });
    await expect(call({ operation: "skills.content", input: { name: "missing" } }))
      .rejects.toMatchObject({ code: "not_found", message: "skill not found" });
    expect(await call({ operation: "skills.reference", input: { name: "demo", path: "references/help.md" } }))
      .toMatchObject({ skill_name: "demo", content: "# Help" });
    const managed = await call({ operation: "skills.user.list", input: {} }) as { items: UserSkillPayload[] };
    const personal = managed.items[0]!;
    expect(personal).toMatchObject({ name: "demo", source: "user", enabled: true, available: false });
    expect(await call({ operation: "skills.user.content", input: { id: personal.id } }))
      .toMatchObject({ content: expect.stringContaining("User shadow"), files: [{ path: "SKILL.md" }] });
    const disabled = await call({ operation: "skills.user.setEnabled", input: { id: personal.id, version: personal.version, enabled: false } }) as UserSkillPayload;
    expect(disabled.enabled).toBe(false);
    await expect(call({ operation: "skills.user.delete", input: { id: personal.id, version: personal.version } })).rejects.toThrow("Skill changed");
    const removed = await call({ operation: "skills.user.delete", input: { id: personal.id, version: disabled.version } }) as { recycled_path: string };
    expect(readFileSync(join(removed.recycled_path, "SKILL.md"), "utf8")).toContain("User shadow");
    expect(await call({ operation: "skills.user.list", input: {} })).toMatchObject({ items: [], total: 0 });
    expect(await call({ operation: "skills.content", input: { name: "demo" } })).toMatchObject({ content: expect.stringContaining("# Demo") });
    const toolsets = await call({ operation: "toolsets.list", input: {} }) as { items: Array<Record<string, unknown>> };
    expect(toolsets.items.find((item) => item.name === "coding")).toMatchObject({ tools: [{ name: "demo_tool" }] });
    expect(toolsets.items.find((item) => item.name === "mcp:inventory")).toBeUndefined();
    expect(toolsets.items.every(item => !Object.hasOwn(item, "servers"))).toBe(true);
    const mcp = await call({ operation: "mcp.servers.list", input: {} }) as Record<string, unknown>;
    expect(mcp).toMatchObject({
      items: [{ connector_id: "inventory-connector", connector_name: "Inventory Connector", connector_description: "Reads inventory" }],
    });
    expect(JSON.stringify(mcp)).not.toContain("secret-static");
    expect(JSON.stringify(mcp)).not.toContain("MCP_SECRET");
    expect(JSON.stringify(mcp)).not.toContain("MCP_BEARER");
    expect(await call({ operation: "mcp.servers.update", input: { name: "inventory", enabled: false } }))
      .toMatchObject({ name: "inventory", enabled: false });
    expect(await call({ operation: "stats.overview", input: { days: 7 } })).toMatchObject({
      days: 7,
      totals: { turns: 1, input_tokens: 3, skill_activations: 1 },
    });
    expect(await call({ operation: "stats.skills.list", input: { days: 7 } })).toMatchObject({
      days: 7,
      total: 1,
      items: [{
        name: "demo", module: "default", activations: 1,
      }],
    });
    expect(await call({ operation: "stats.skills.detail", input: { name: "demo", days: 7 } })).toMatchObject({
      name: "demo", days: 7,
      daily: [{ activations: 1 }],
    });
    expect(await call({ operation: "stats.tools.list", input: { days: 7 } })).toMatchObject({
      days: 7,
      items: [{ name: "demo_tool", calls: 1 }],
    });
    const modelList = await call({ operation: "models.list", input: {} }) as { items: Array<Record<string, unknown>> };
    expect(modelList.items
      .filter((model) => model.credential_source === "local")
      .map((provider) => ({
        provider: provider.provider,
        models: (provider.model_options as Array<Record<string, unknown>>)
          .map((option) => option.model),
      })))
      .toEqual([
        { provider: "deepseek", models: ["deepseek-v4-pro", "deepseek-v4-flash"] },
        { provider: "kimi_coding", models: ["kimi-for-coding", "k3"] },
        { provider: "openrouter", models: ["stealth/ox-alpha"] },
      ]);
    const kimiModel = modelList.items.find((model) => model.provider === "kimi_coding")!;
    expect(kimiModel).toMatchObject({ provider: "kimi_coding", model: "kimi-for-coding", configured: true });
    const kimiOptions = kimiModel.model_options as Array<Record<string, unknown>>;
    expect(kimiOptions.find((option) => option.model === "kimi-for-coding")).toMatchObject({
      thinking_levels: ["low", "high", "max"], thinking_default: "high",
      capabilities: { context_window_tokens: 262_144, max_output_tokens: 32_768 },
    });
    expect(kimiOptions.find((option) => option.model === "k3")).toMatchObject({
      model: "k3", thinking_levels: ["low", "high", "max"], thinking_default: "high",
      capabilities: { context_window_tokens: 262_144, max_output_tokens: 131_072 },
    });
    const deepseekModel = modelList.items.find((model) => model.provider === "deepseek")!;
    expect(deepseekModel).toMatchObject({
      provider: "deepseek", model: "deepseek-v4-flash", configured: true,
    });
    const deepseekOptions = deepseekModel.model_options as Array<Record<string, unknown>>;
    expect(deepseekOptions.find((option) => option.model === "deepseek-v4-flash")).toMatchObject({
      thinking_levels: ["off", "low", "high", "max"],
      thinking_default: "low",
      capabilities: { context_window_tokens: 1_000_000, max_output_tokens: 384_000 },
    });
    expect(modelList.items.find((model) => model.provider === "openrouter")).toMatchObject({
      provider: "openrouter",
      model: "stealth/ox-alpha",
      configured: true,
      selectable: true,
      thinking_levels: ["minimal", "low", "medium", "high"],
      thinking_state: { enabled: true, level: "high", editable: true },
      capabilities: {
        context_window_tokens: 1_048_576,
        max_output_tokens: 131_072,
        supports_vision: true,
      },
    });
    expect(modelList.items.find((model) =>
      model.provider === "deepseek" && model.credential_source === "cloud"
    )).toMatchObject({
      provider: "deepseek",
      credential_source: "cloud",
      model: "deepseek-v4-flash",
      configured: true,
      selectable: true,
      capabilities: { context_window_tokens: 1_000_000, max_output_tokens: 384_000 },
      thinking_levels: ["off", "low", "high", "max"],
    });
    Object.assign(environment, {
      LXE_MANAGED_LLM_PROVIDER: "kimi_coding",
      LXE_MANAGED_LLM_MODEL: "kimi-for-coding",
      LXE_MANAGED_LLM_API_KEY: "managed-kimi-key",
      LXE_MANAGED_LLM_CREDENTIAL_REVISION: "d".repeat(64),
    });
    const kimiManagedModels = await call({ operation: "models.list", input: {} }) as {
      items: Array<Record<string, unknown>>;
    };
    expect(kimiManagedModels.items.find((model) =>
      model.provider === "kimi_coding" && model.credential_source === "cloud"
    )).toMatchObject({
      model: "kimi-for-coding",
      configured: true,
      selectable: true,
      capabilities: { context_window_tokens: 262_144, max_output_tokens: 32_768 },
    });
    Object.assign(environment, {
      LXE_MANAGED_LLM_PROVIDER: "future_vendor",
      LXE_MANAGED_LLM_MODEL: "future-model",
      LXE_MANAGED_LLM_API_KEY: "",
      LXE_MANAGED_LLM_CREDENTIAL_REVISION: "",
    });
    const unsupportedManagedModels = await call({ operation: "models.list", input: {} }) as {
      items: Array<Record<string, unknown>>;
    };
    expect(unsupportedManagedModels.items.find((model) =>
      model.provider === "future_vendor" && model.credential_source === "cloud"
    )).toMatchObject({
      model: "future-model",
      configured: false,
      selectable: false,
      disabled_reason: "unsupported managed model",
    });
    Object.assign(environment, {
      LXE_MANAGED_LLM_PROVIDER: "deepseek",
      LXE_MANAGED_LLM_MODEL: "deepseek-v4-flash",
      LXE_MANAGED_LLM_API_KEY: "managed-deepseek-key",
      LXE_MANAGED_LLM_CREDENTIAL_REVISION: "c".repeat(64),
    });
    const activeEnvironment = {
      AGENT_LLM_PROVIDER: environment.AGENT_LLM_PROVIDER,
      AGENT_LLM_MODEL: environment.AGENT_LLM_MODEL,
      AGENT_LLM_THINKING_ENABLED: environment.AGENT_LLM_THINKING_ENABLED,
      AGENT_LLM_THINKING_EFFORT: environment.AGENT_LLM_THINKING_EFFORT,
    };
    delete environment.AGENT_LLM_PROVIDER;
    delete environment.AGENT_LLM_MODEL;
    delete environment.AGENT_LLM_THINKING_ENABLED;
    delete environment.AGENT_LLM_THINKING_EFFORT;
    expect(await call({ operation: "models.current", input: {} })).toMatchObject({
      provider: "deepseek",
      model: "deepseek-v4-flash",
      thinking_state: { enabled: true, level: "low" },
    });
    Object.assign(environment, activeEnvironment);
    expect(await call({ operation: "models.current", input: {} })).toMatchObject({ provider: "kimi_coding" });
    Object.assign(environment, {
      AGENT_LLM_MODEL: "k3",
      AGENT_LLM_THINKING_ENABLED: "0",
      AGENT_LLM_THINKING_EFFORT: "off",
    });
    expect(await call({ operation: "models.current", input: {} })).toMatchObject({
      provider: "kimi_coding", model: "k3",
      thinking_state: { enabled: true, level: "high", editable: true },
    });
    const deepseekSwitch = await call({
      operation: "models.update",
      input: { provider: "deepseek", model: "deepseek-v4-pro" },
    });
    expect(deepseekSwitch).toMatchObject({
      provider: "deepseek", model: "deepseek-v4-pro", generation: 2, effective_from: "next_turn",
    });
    expect(await call({ operation: "models.current", input: {} }))
      .toMatchObject({ provider: "deepseek", model: "deepseek-v4-pro" });
    const modelsAfterDeepseek = await call({ operation: "models.list", input: {} }) as { items: Array<Record<string, unknown>> };
    expect(modelsAfterDeepseek.items.find((model) => model.provider === "kimi_coding")).toMatchObject({
      model: "k3",
      thinking_state: { enabled: true, level: "high", editable: true },
    });
    expect(environment).toMatchObject({
      AGENT_LLM_MODEL_KIMI_CODING: "k3",
      AGENT_LLM_THINKING_ENABLED_KIMI_CODING: "1",
      AGENT_LLM_THINKING_EFFORT_KIMI_CODING: "high",
      AGENT_LLM_MODEL_DEEPSEEK: "deepseek-v4-pro",
      AGENT_LLM_THINKING_EFFORT_DEEPSEEK: "high",
    });
    expect(existsSync(join(root, ".env.local"))).toBeFalse();

    const restartedService = new DashboardService({
      sharedSkillsRoot: false,
      stateRoot: root,
      llmConfigRoot: join(root, "config", "llm"),
      skillsRoot: join(root, "skills"),
      userSkillsRoot: join(root, "user-skills"),
      environment: { ...environment },
      store,
      tools,
      mcpConfig: { servers: [] },
    });
    const restartedModels = await restartedService.call({
      operation: "models.list",
      input: {},
    }) as { items: Array<Record<string, unknown>> };
    expect(restartedModels.items.find((model) => model.provider === "kimi_coding")).toMatchObject({
      model: "k3",
      thinking_state: { enabled: true, level: "high", editable: true },
    });
    await expect(restartedService.call({
      operation: "sessions.workspace.reload",
      input: { session_id: "session-one" },
    })).rejects.toMatchObject({ code: "unavailable", message: "workspace reload is unavailable" });

    const kimiSwitch = await call({ operation: "models.update", input: { provider: "kimi_coding" } });
    expect(kimiSwitch).toMatchObject({
      provider: "kimi_coding", model: "k3", generation: 3, effective_from: "next_turn",
      thinking_state: { enabled: true, level: "high", editable: true },
    });

    const k3Max = await call({ operation: "models.thinking.update", input: { level: "max" } });
    expect(k3Max).toMatchObject({
      provider: "kimi_coding", model: "k3", generation: 4, effective_from: "next_turn",
      thinking_levels: ["low", "high", "max"],
      thinking_state: { enabled: true, level: "max", editable: true },
      capabilities: { context_window_tokens: 262_144, max_output_tokens: 131_072 },
    });

    expect(await call({ operation: "models.update", input: { provider: "deepseek" } }))
      .toMatchObject({ provider: "deepseek", model: "deepseek-v4-pro", generation: 5 });
    expect(await call({ operation: "models.update", input: { provider: "kimi_coding" } })).toMatchObject({
      provider: "kimi_coding", model: "k3", generation: 6,
      thinking_state: { enabled: true, level: "max", editable: true },
    });
    environment.AGENT_LLM_MODEL_DEEPSEEK = "retired-model";
    const modelsWithRetiredPreference = await call({ operation: "models.list", input: {} }) as { items: Array<Record<string, unknown>> };
    expect(modelsWithRetiredPreference.items.find((model) => model.provider === "deepseek")).toMatchObject({
      model: "deepseek-v4-flash",
    });

    const kimiAliasSwitch = await call({
      operation: "models.update",
      input: { provider: "kimi-code", model: "kimi-for-coding" },
    });
    expect(kimiAliasSwitch).toMatchObject({
      provider: "kimi_coding", model: "kimi-for-coding", generation: 7,
    });
    await expect(call({
      operation: "models.update",
      input: { provider: "../kimi_coding", model: "kimi-for-coding" },
    })).rejects.toMatchObject({ code: "invalid_argument", message: "Unsupported model provider" });
    await expect(call({ operation: "models.thinking.update", input: { level: "impossible" } }))
      .rejects.toMatchObject({ code: "invalid_argument" });
    writeFileSync(join(root, "config", "auth.json"), JSON.stringify({
      kimi_coding: { type: "api_key", key: "test-key" },
    }), "utf8");
    await expect(call({ operation: "models.update", input: { provider: "deepseek" } }))
      .rejects.toMatchObject({ code: "failed_precondition", message: "missing API key" });
    writeFileSync(join(root, "config", "auth.json"), JSON.stringify({
      kimi_coding: { type: "api_key", key: "test-key" },
      deepseek: { type: "api_key", key: "deepseek-key" },
    }), "utf8");
    expect(reconfigured).toEqual([
      expect.objectContaining({ provider: "deepseek", model: "deepseek-v4-pro" }),
      expect.objectContaining({ provider: "kimi_coding", model: "k3", thinkingEffort: "high" }),
      expect.objectContaining({ thinkingEnabled: true, thinkingEffort: "max" }),
      expect.objectContaining({ provider: "deepseek", model: "deepseek-v4-pro" }),
      expect.objectContaining({ provider: "kimi_coding", model: "k3", thinkingEffort: "max" }),
      expect.objectContaining({ provider: "kimi_coding", model: "kimi-for-coding" }),
    ]);
    expect(await call({
      operation: "models.update",
      input: {
        provider: "deepseek",
        model: "deepseek-v4-flash",
        credential_source: "cloud",
      },
    })).toMatchObject({
      provider: "deepseek",
      model: "deepseek-v4-flash",
      credential_source: "cloud",
      generation: 8,
    });
    expect(await call({ operation: "models.current", input: {} })).toMatchObject({
      provider: "deepseek",
      model: "deepseek-v4-flash",
      credential_source: "cloud",
    });
    expect(reconfigured.at(-1)).toMatchObject({
      provider: "deepseek",
      model: "deepseek-v4-flash",
      credentialSource: "cloud",
    });

    expect(await call({ operation: "sessions.pin", input: { session_id: "session-one", pinned: true } }))
      .toMatchObject({ session_id: "session-one", pinned_at: expect.any(Number) });
    await expect(call({ operation: "sessions.pin", input: { session_id: "missing", pinned: true } }))
      .rejects.toMatchObject({ code: "not_found", message: "session not found" });
    await expect(call({ operation: "sessions.delete", input: { session_id: "missing" } }))
      .rejects.toMatchObject({ code: "not_found", message: "session not found" });
    expect(terminatedSessions).toEqual([]);
    expect(await call({ operation: "sessions.delete", input: { session_id: "session-one" } }))
      .toEqual({ session_id: "session-one", deleted: true });
    expect(terminatedSessions).toEqual(["session-one"]);
    expect(await call({ operation: "sessions.list", input: { query: "session-one" } }))
      .toMatchObject({ total: 0, items: [] });
    await store.stop();
  });
});


test("sessions.create validates workspace identity and directory availability, reuses blanks, and never invokes tools", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-blank-rpc-")); roots.push(root);
  const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"), { legacyWorkspace: workspaceFor(root) }); await store.start();
  const service = new DashboardService({ stateRoot: root, llmConfigRoot: root, skillsRoot: root, userSkillsRoot: root,
    environment: {}, store, tools: new ToolRegistry(), mcpConfig: { servers: [] } });
  try {
    const first = await service.call({ operation: "sessions.create", input: { workspace_id: (await service.call({ operation: "workspaces.register", input: { directory: root } })).workspace_id } });
    const other = await service.call({ operation: "sessions.create", input: { workspace_id: (await service.call({ operation: "workspaces.register", input: { directory: root } })).workspace_id } });
    expect(first).toEqual(other); expect(first.blank).toBe(true);
    expect((await service.call({ operation: "sessions.list", input: {} })).total).toBe(0);
    await expect(service.call({ operation: "sessions.create", input: { workspace_id: store.registerWorkspace(join(root, "missing")).workspace_id } })).rejects.toThrow("ENOENT");
  } finally { await store.stop(); }
});

test("composer candidates and skills use the session workspace and current catalog permissions", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-composer-rpc-")); roots.push(root);
  const skillsRoot = join(root, "skills"), userRoot = join(root, "user"), a = join(root, "a"), b = join(root, "b");
  for (const dir of [skillsRoot, userRoot, a, b]) mkdirSync(dir);
  for (const [name, type] of [["office-demo", "default"], ["blocked", "amazon_fba"]]) {
    mkdirSync(join(skillsRoot, name!));
    writeFileSync(join(skillsRoot, name!, "SKILL.md"), `---\nname: ${name}\ntype: ${type}\ndescription: fixture\n---\n# ${name}`);
  }
  writeFileSync(join(a, "中文 file.md"), "a"); writeFileSync(join(b, "other.md"), "b");
  const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"));
  await store.start();
  await store.ensureSession({ session_id: "a", workspace: workspaceFor(a), source: { platform: "desktop" } });
  await store.ensureSession({ session_id: "b", workspace: workspaceFor(b), source: { platform: "desktop" } });
  const service = new DashboardService({ stateRoot: root, llmConfigRoot: join(root, "llm"), skillsRoot, userSkillsRoot: userRoot,
    sharedSkillsRoot: false, environment: {}, store, tools: new ToolRegistry(), mcpConfig: { servers: [] }, skillOptions: () => ({ allowedTypes: new Set(["default"]) }) });
  const candidates = (session_id: string, query = "") => service.call({ operation: "sessions.files.candidates", input: { session_id, query } });
  try {
    expect((await candidates("a")).items).toEqual([{ path: "中文 file.md", kind: "file" }]);
    expect((await candidates("b")).items).toEqual([{ path: "other.md", kind: "file" }]);
    expect((await candidates("a", "../b/")).items).toEqual([]);
    await expect(candidates("absent")).rejects.toThrow("session not found");
    expect((await service.call({ operation: "skills.list", input: { session_id: "a" } })).items.map(s => s.name)).toEqual(["office-demo"]);
    expect(await service.call({ operation: "skills.content", input: { name: "office-demo", session_id: "a" } })).toMatchObject({ content: expect.stringContaining("# office-demo"), location: join(skillsRoot, "office-demo", "SKILL.md") });
    await expect(service.call({ operation: "skills.content", input: { name: "blocked", session_id: "a" } })).rejects.toThrow("skill not found");
    await expect(service.call({ operation: "skills.content", input: { name: "../office-demo", session_id: "a" } })).rejects.toThrow("skill not found");
    await expect(service.call({ operation: "skills.list", input: { session_id: "absent" } })).rejects.toThrow("session not found");
    expect((await service.call({ operation: "skills.list", input: {} })).items).toHaveLength(1);
    await candidates("a", "中文"); writeFileSync(join(a, "中文 new.md"), "new"); service.invalidateFileCandidates("a");
    await candidates("a", "中文");
    for (let i = 0; i < 100 && (await candidates("a", "中文")).items.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 5));
    expect((await candidates("a", "中文")).items).toHaveLength(2);
    await service.call({ operation: "sessions.delete", input: { session_id: "a" } });
    await expect(candidates("a")).rejects.toThrow("session not found");
  } finally { service.dispose(); await store.stop(); }
});


test("session rename returns accepted metadata and updates list/detail/search while preserving actual failures", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-rename-rpc-")); roots.push(root);
  const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"));
  await store.start(); await store.ensureSession({ session_id: "s", workspace: workspaceFor(root), source: {} });
  await store.appendMessage("s", { role: "user", content: "First prompt" }, "turn_input");
  const titles = new SessionTitleService({ store });
  const service = new DashboardService({ stateRoot: root, llmConfigRoot: join(root, "llm"), skillsRoot: join(root, "skills"),
    userSkillsRoot: join(root, "user"), environment: {}, store, tools: new ToolRegistry(), mcpConfig: { servers: [] }, sessionTitles: titles });
  try {
    const renamed = await service.call({ operation: "sessions.rename", input: { session_id: "s", title: "新\n名称" } });
    expect(renamed).toMatchObject({ title: "新 名称", title_version: 2, title_source: "user" });
    expect((await service.call({ operation: "sessions.detail", input: { session_id: "s" } })).session.title).toBe("新 名称");
    expect((await service.call({ operation: "sessions.list", input: { query: "新 名称" } })).items).toHaveLength(1);
    expect((await service.call({ operation: "sessions.list", input: { query: "First prompt" } })).items).toHaveLength(0);
    const failure = spyOn(store, "acceptTitle").mockRejectedValueOnce(new Error("SQLITE_READONLY: actual database error"));
    await expect(service.call({ operation: "sessions.rename", input: { session_id: "s", title: "Retry" } })).rejects.toThrow("SQLITE_READONLY: actual database error");
    failure.mockRestore();
    expect((await service.call({ operation: "sessions.rename", input: { session_id: "s", title: "Retry" } })).title_version).toBe(3);
  } finally { await titles.stop(); await store.stop(); }
});

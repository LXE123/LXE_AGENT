import { buildResponsesRequest } from "../../src/providers/responses-provider";
import { GoogleRuntimeProvider } from "../../src/providers/google-provider";
import { candidate, googleHttpError, inputOverflowMessage, sse } from "../providers/google-fixtures";
import { SqliteRuntimeStore } from "../../src/state/storage";
import { parseTranscriptText } from "../../src/state/transcript";
import { AssistantMessageAccumulator } from "../../src/messages/accumulator";
import { skillPathKey } from "../../src/tooling/skill-files";
import { PermissionPolicyService } from "../../src/permissions/policy";
import { messageFixture, eventFixture } from "../message-fixtures";
import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { buildSystemPrompt } from "../../src/engine/system-prompt";
import { join } from "node:path";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { registerCodingTools } from "../../src/tooling/coding-tools";
import { ExecShellAdapter } from "../../src/tooling/exec-shell";
import { buildExecOutputStep } from "../../src/tooling/tool-display";
import { removeTemporaryRoot } from "../temp-directory";
import { createLogger, repositoryRoot, resolveWorkspaceContext } from "@lxe/core";
import type { AgentJob, DesktopStreamBatchRequest, EmitRequest, JsonObject, ToolStep } from "@lxe/protocol";
import { TypeScriptAgentRuntime } from "../../src/engine/runtime";
import {
  loadProviderDescriptor,
  RuntimeProviderError,
  SUMMARY_SYSTEM_PROMPT,
  type RuntimeProviderManager,
  type RuntimeProviderSnapshot,
} from "../../src/providers/provider";
import { ToolExecutionError, ToolRegistry } from "../../src/tooling/registry";
import { adaptMcpTools } from "../../src/tooling/mcp";
import { UserQuestionService, registerUserQuestionTool } from "../../src/tooling/user-questions";
import { WorkspaceSearchService } from "../../src/tooling/workspace-search";
import type {
  MediaUsageRecord,
  RuntimeHandle,
  RuntimeArtifactRecord,
  RuntimeImageViewRecord,
  RuntimeSessionRecord,
  RuntimeMessage,
  RuntimeProviderRequest,
  RuntimeStore,
  RuntimeTurnContextRecord,
  AssistantMessage,
} from "../../src/engine/types";

const workspace = resolveWorkspaceContext(repositoryRoot(import.meta.dir));
const permissionPolicy = new PermissionPolicyService();
afterEach(() => setSystemTime());

const job = (overrides: Partial<AgentJob> = {}): AgentJob => ({
  job_id: "j1",
  session_id: "s1",
  session_key: "agent:main:feishu:dm:c1",
  response_route_id: "r1",
  response_stream: { tool_use_mode: "on" },
  user_id: "u1",
  conversation_id: "c1",
  is_group: false,
  message_id: "m1",
  user_input: "hello",
  job_kind: "turn",
  sender_nick: "Tester",
  source: { platform: "feishu", chat_id: "c1" },
  raw_data: {},
  user_content_blocks: [],
  diagnostics: [],
  workspace,
  ...overrides,
});

class MemoryStore implements RuntimeStore {
  permissionMode: RuntimeSessionRecord["permission_mode"] = "danger-full-access";
  messages: RuntimeMessage[] = [];
  metrics: JsonObject[] = [];
  turnContexts: RuntimeTurnContextRecord[] = [];
  statePatches: JsonObject[] = [];
  replacements: RuntimeMessage[][] = [];
  artifacts: RuntimeArtifactRecord[] = [];
  turnErrors: Array<{ turn_id: string; message: string }> = [];
  operations: string[] = [];
  messageTurnIds: string[] = [];
  messageReasons: string[] = [];
  async start(): Promise<void> {}
  async stop(): Promise<void> {}
  async getSession(): Promise<RuntimeSessionRecord> {
    return {
      session_id: "s1",
      permission_mode: this.permissionMode,
      source: {
        platform: "feishu",
        extra: { bot_app_id: "cli_app", bot_id: "ou_bot", bot_name: "Shop Bot" },
      },
      workspace,
    };
  }
  async loadMessages(): Promise<RuntimeMessage[]> { return structuredClone(this.messages); }
  private loadedTools: Awaited<ReturnType<RuntimeStore["readLoadedTools"]>> = [];
  async readLoadedTools() { return [...this.loadedTools]; }
  async appendLoadedTools(_session: string, _turn: string, tools: typeof this.loadedTools) { this.loadedTools.push(...tools); }
  async appendTurnContext(_sessionId: string, context: RuntimeTurnContextRecord): Promise<void> {
    this.turnContexts.push(structuredClone(context));
    this.operations.push("turn_context");
  }
  async appendArtifact(_sessionId: string, artifact: RuntimeArtifactRecord): Promise<void> {
    this.artifacts.push(structuredClone(artifact));
    this.operations.push("artifact");
  }
  turnEnds: Array<{ turnId: string; status: string }> = [];
  async appendTurnEnd(_sessionId: string, turnId: string, status: string): Promise<void> {
    this.turnEnds.push({ turnId, status });
  }
  async appendTurnError(_sessionId: string, turnId: string, message: string): Promise<void> {
    this.turnErrors.push({ turn_id: turnId, message });
    this.operations.push("turn_error");
  }
  async resolveArtifact(_sessionId: string, artifactId: string): Promise<RuntimeArtifactRecord | undefined> {
    return this.artifacts.find((artifact) => artifact.artifact_id === artifactId);
  }
  imageViews: RuntimeImageViewRecord[] = [];
  async appendImageView(_sessionId: string, view: RuntimeImageViewRecord): Promise<void> { this.imageViews.push(view); }
  clearPendingImageViews(): void {}
  async resolveImageView(): Promise<undefined> { return undefined; }
  async resolveAttachment(): Promise<undefined> { return undefined; }
  async attachmentPaths(): Promise<string[]> { return []; }
  async appendMessage(
    _sessionId: string,
    message: RuntimeMessage,
    _reason?: string,
    turnId?: string,
  ): Promise<void> {
    this.messages.push(message);
    this.messageTurnIds.push(turnId ?? "");
    this.messageReasons.push(_reason ?? "");
    this.operations.push("message");
  }
  async replaceMessages(_sessionId: string, messages: RuntimeMessage[]): Promise<void> {
    this.messages = structuredClone(messages);
    this.replacements.push(structuredClone(messages));
  }
  async patchSessionState(_sessionId: string, patch: JsonObject): Promise<void> { this.statePatches.push(patch); }
  async recordTurn(_sessionId: string, metrics: JsonObject): Promise<void> { this.metrics.push(metrics); }
}

const summarize = async () => ({
  text: "context summary",
  usage: { input_tokens: 0, output_tokens: 0 },
});

const handle = (): RuntimeHandle => {
  const controller = new AbortController();
  return {
    signal: controller.signal,
    cancelled: false,
    drainSteering: () => [],
    registerProcess: () => () => undefined,
  };
};

describe("TypeScriptAgentRuntime", () => {
  test("uses the session registry for schemas and execution, and releases it on completion or cancellation", async () => {
    const events: string[] = [];
    let attempt = 0;
    const global = new ToolRegistry();
    global.register({ name: "lookup", description: "global", input_schema: {}, execute: async () => { throw new Error("must not use global tool"); } });
    const runtime = new TypeScriptAgentRuntime({
      store: new MemoryStore(), tools: global, permissionPolicy, systemPrompt: "test",
      emitter: { emit: async () => {}, typing: async () => {} },
      acquireSessionTools: async ctx => {
        const tools = new ToolRegistry();
        events.push("acquire:" + ctx.sessionId);
        tools.register({ name: "lookup", description: ctx.sessionId, input_schema: { type: "object" },
          execute: async () => { events.push("execute:" + ctx.sessionId); return { content: [{ type: "text", text: ctx.sessionId }] }; } });
        return { tools, mcpServerDirectory: () => "directory:" + ctx.sessionId, release: () => { events.push("release:" + ctx.sessionId); } };
      },
      provider: { summarize, turn: async request => {
        const id = attempt < 2 ? "A" : "B";
        expect(request.tools.find(tool => tool.name === "lookup")?.description).toBe(id);
        expect(request.system).toContain("directory:" + id);
        attempt++;
        return attempt % 2 ? messageFixture({ stopReason: "toolUse", content: [{ type: "tool_call", id: "call" + attempt, name: "lookup", arguments: {} }] })
          : messageFixture({ content: [{ type: "text", text: "done" }] });
      } },
    });
    await runtime.start();
    try {
      for (const id of ["A", "B"]) expect((await runtime.runTurn(job({ session_id: id, job_id: id }), handle())).status).toBe("completed");
      const controller = new AbortController();
      runtime.on("before_model_step", () => controller.abort());
      expect((await runtime.runTurn(job({ session_id: "C", job_id: "C" }), { ...handle(), signal: controller.signal })).status).toBe("cancelled");
      expect(events).toEqual(["acquire:A", "execute:A", "release:A", "acquire:B", "execute:B", "release:B", "acquire:C", "release:C"]);
    } finally { await runtime.stop(); }
  });

  test("awaits turn and step listeners in order before snapshots, once per step across provider retries", async () => {
    const events: string[] = [];
    const run = handle();
    let attempts = 0;
    const tools = new ToolRegistry();
    tools.register({
      name: "lookup", description: "fixture", input_schema: { type: "object" },
      execute: async () => { events.push("tool"); return { content: [] }; },
    });
    const runtime = new TypeScriptAgentRuntime({
      store: new MemoryStore(), tools, permissionPolicy,
      systemPrompt: () => { events.push("prompt"); return "test"; },
      emitter: { emit: async () => {}, typing: async () => {} },
      provider: { summarize, turn: async () => {
        events.push("model");
        attempts++;
        if (attempts === 1) throw new RuntimeProviderError("retry", "custom", "temporary", true, 503);
        if (attempts === 2) return messageFixture({ stopReason: "toolUse", content: [
          { type: "tool_call", id: "call1", name: "lookup", arguments: {} },
        ] });
        return messageFixture({ content: [{ type: "text", text: "done" }] });
      } },
    });
    runtime.on("before_turn", async (event, ctx) => {
      expect(event).toEqual({ type: "before_turn", userInput: "hello" });
      expect(ctx).toMatchObject({ sessionId: "s1", turnId: "j1", workspace, platform: "feishu", toolPlatform: "feishu" });
      expect(ctx.signal).toBe(run.signal);
      await Promise.resolve();
      events.push("turn");
    });
    runtime.on("before_model_step", async (event, ctx) => {
      expect(ctx.signal).toBe(run.signal);
      await Promise.resolve();
      events.push(`step ${event.step}`);
    });
    const unsubscribe = runtime.on("before_model_step", event => {
      events.push(`once ${event.step}`);
      unsubscribe();
    });
    await runtime.start();
    try {
      expect((await runtime.runTurn(job(), run)).status).toBe("completed");
      expect(events).toEqual(["turn", "prompt", "step 0", "once 0", "model", "model", "tool", "step 1", "model"]);
    } finally { await runtime.stop(); }
  });

  test("a failed listener reports its error and a later listener can still prepare the turn", async () => {
    const logs: string[] = [];
    let instruction = "initial";
    const runtime = new TypeScriptAgentRuntime({
      store: new MemoryStore(), tools: new ToolRegistry(), permissionPolicy, systemPrompt: () => instruction,
      logger: createLogger("test.runtime", { write: line => logs.push(line) }),
      emitter: { emit: async () => {}, typing: async () => {} },
      provider: { summarize, turn: async request => messageFixture({ content: [{ type: "text", text: request.system }] }) },
    });
    runtime.on("before_turn", async () => { throw new Error("fixture listener failed"); });
    runtime.on("before_turn", () => { instruction = "prepared"; });
    await runtime.start();
    try {
      expect(await runtime.runTurn(job(), handle())).toMatchObject({ status: "completed", reply: "prepared" });
      expect(logs.map(line => JSON.parse(line))).toContainEqual(expect.objectContaining({
        message: "runtime_event_handler_failed", event: "before_turn", error: expect.objectContaining({ message: "fixture listener failed" }),
      }));
    } finally { await runtime.stop(); }
  });

  test("stopping during a step listener skips the remaining listeners and model request", async () => {
    const controller = new AbortController();
    const events: string[] = [];
    const runtime = new TypeScriptAgentRuntime({
      store: new MemoryStore(), tools: new ToolRegistry(), permissionPolicy, systemPrompt: "test",
      emitter: { emit: async () => {}, typing: async () => {} },
      provider: { summarize, turn: async () => { events.push("model"); return messageFixture(); } },
    });
    runtime.on("before_model_step", () => { events.push("stop"); controller.abort(); });
    runtime.on("before_model_step", () => { events.push("next"); });
    await runtime.start();
    try {
      expect((await runtime.runTurn(job(), { ...handle(), signal: controller.signal })).status).toBe("cancelled");
      expect(events).toEqual(["stop"]);
    } finally { await runtime.stop(); }
  });

  test.each(["read-only", "workspace-write"] as const)("describes %s before contacting the model", async mode => {
    const store = new MemoryStore();
    store.permissionMode = mode;
    let contacted = false;
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools: new ToolRegistry(), systemPrompt: "test",
      emitter: { emit: async () => {}, typing: async () => {} },
      provider: { summarize, turn: async request => { contacted = true; expect(JSON.stringify(request.messages)).toContain(`permission_mode>${mode}`); return messageFixture({}); } },
    });
    await runtime.start();
    try {
      await runtime.runTurn(job(), handle());
      expect(contacted).toBe(true);
    } finally { await runtime.stop(); }
  });

  test.each(["read-only", "workspace-write"] as const)("each tool and subsequent model request obtain a mid-turn switch to %s", async mode => {
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    let executed = 0, requests = 0;
    tools.register({ name: "change_mode", description: "fixture", input_schema: { type: "object" }, execute: async (_input, context) => {
      expect(context.executionPolicy?.workspaceRoot).toBe(workspace.directory);
      store.permissionMode = mode;
      return { content: [] };
    } });
    tools.register({ name: "write_fixture", description: "fixture", input_schema: { type: "object" }, execute: async (_input, context) => {
      expect(context.executionPolicy.mode).toBe(mode);
      executed++; return { content: [] };
    } });
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools, systemPrompt: "test",
      emitter: { emit: async () => {}, typing: async () => {} },
      provider: { summarize, turn: async request => {
        expect(JSON.stringify(request.messages)).toContain(JSON.stringify(join(workspace.directory, ".lxeagent", "artifacts")).slice(1, -1));
        if (requests > 0) expect(JSON.stringify(request.messages)).toContain(`permission_mode>${mode}`);
        return requests++ === 0 ? messageFixture({ stopReason: "toolUse", content: [
          { type: "tool_call", id: "first", name: "change_mode", arguments: {} },
          { type: "tool_call", id: "second", name: "write_fixture", arguments: {} },
        ] }) : messageFixture({ stopReason: "stop", content: [{ type: "text", text: "stopped" }] });
      } },
    });
    await runtime.start();
    try {
      await runtime.runTurn(job(), handle());
      expect(executed).toBe(1);
      expect(JSON.stringify(store.messages)).not.toContain("backends are not implemented");
    } finally { await runtime.stop(); }
  });

  test.each(["model", "tool", "question"] as const)("user stop during %s writes separate context after tool closure and replays it next turn", async phase => {
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    const ready = Promise.withResolvers<void>();
    const controller = new AbortController();
    const questions = new UserQuestionService(() => {
      if (questions.snapshot().length) ready.resolve();
    });
    registerUserQuestionTool(tools, questions);
    tools.register({
      name: "slow_tool", description: "Wait until stopped", input_schema: { type: "object", properties: {} },
      execute: async () => {
        ready.resolve();
        await new Promise<void>((_resolve, reject) => controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true }));
        return { content: [] };
      },
    });
    let subsequentTurn = false;
    let nextRequest: RuntimeMessage[] = [];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools, systemPrompt: "test",
      emitter: { emit: async () => {}, typing: async () => {} },
      provider: { summarize, turn: async request => {
        if (subsequentTurn) {
          nextRequest = structuredClone(request.messages);
          return messageFixture({ content: [{ type: "text", text: "New task" }] });
        }
        if (phase === "model") {
          ready.resolve();
          await new Promise<void>((_resolve, reject) => request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true }));
        }
        return messageFixture({ stopReason: "toolUse", content: [{
          type: "tool_call", id: "stopped-call", name: phase === "question" ? "ask_user_question" : "slow_tool",
          arguments: phase === "question" ? { questions: [{ id: "q", question: "Which store?" }] } : {},
        }] });
      } },
    });
    await runtime.start();
    try {
      const turn = runtime.runTurn(job({ source: { platform: "desktop" } }), {
        ...handle(), signal: controller.signal, cancelReason: "user_stop",
      });
      await ready.promise;
      controller.abort();
      controller.abort();
      expect((await turn).status).toBe("cancelled");
      expect(store.messageReasons.filter(reason => reason === "turn_aborted")).toHaveLength(1);
      expect(store.messageReasons.at(-1)).toBe("turn_aborted");
      expect(store.messageTurnIds.at(-1)).toBe("j1");
      const marker = store.messages.at(-1)!;
      expect(marker.role).toBe("user");
      expect(marker.content).toBe("<turn_aborted>\nThe user interrupted the previous turn. A tool or command may have run partially. Check its current state before continuing.\n</turn_aborted>");
      if (phase !== "model") {
        const results = store.messages.flatMap(m => Array.isArray(m.content) ? m.content : [])
          .filter(block => block.type === "tool_result" && block.tool_call_id === "stopped-call");
        expect(results).toHaveLength(1);
        expect(results[0]!.is_error).toBe(true);
        expect(store.messages.at(-2)?.role).toBe("tool");
      }
      expect(questions.snapshot()).toEqual([]);
      subsequentTurn = true;
      await runtime.runTurn(job({ job_id: "j2", message_id: "m2", user_input: "再提问一下，我看看新 UI" }), handle());
      const users = nextRequest.filter(m => m.role === "user" && !m.environmentContext);
      expect(users.at(-2)?.content).toEqual(marker.content);
      expect(users.at(-1)?.content).toBe("再提问一下，我看看新 UI");
      expect(store.messageReasons.filter(reason => reason === "turn_aborted")).toHaveLength(1);
    } finally { await runtime.stop(); }
  });

  test.each(["technical", "completed", "write_failure"] as const)("stop context respects %s outcome and preserves actual persistence errors", async scenario => {
    const store = new MemoryStore();
    const controller = new AbortController();
    const logs: string[] = [];
    if (scenario === "write_failure") {
      const append = store.appendMessage.bind(store);
      store.appendMessage = async (sessionId, message, reason, turnId) => {
        if (reason === "turn_aborted") throw new Error("SQLITE_IOERR: fixture stop-context write failed");
        await append(sessionId, message, reason, turnId);
      };
    }
    if (scenario === "completed") {
      // Stop arrives after the completed outcome has been chosen, during final bookkeeping.
      const record = store.recordTurn.bind(store);
      store.recordTurn = async (sessionId, metrics) => { controller.abort(); await record(sessionId, metrics); };
    }
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools: new ToolRegistry(), systemPrompt: "test",
      logger: createLogger("test.runtime", { write: line => logs.push(line) }),
      emitter: { emit: async () => {}, typing: async () => {} },
      provider: { summarize, turn: async () => {
        if (scenario !== "completed") { controller.abort(); throw controller.signal.reason; }
        return messageFixture({ content: [{ type: "text", text: "Already finished" }] });
      } },
    });
    await runtime.start();
    try {
      const result = await runtime.runTurn(job(), { ...handle(), signal: controller.signal,
        ...(scenario === "technical" ? {} : { cancelReason: "user_stop" as const }) });
      expect(result.status).toBe(scenario === "completed" ? "completed" : "cancelled");
      expect(store.messageReasons).not.toContain("turn_aborted");
      if (scenario === "write_failure") {
        expect(logs.join("\n")).toContain("turn_aborted_context_persist_failed");
        expect(logs.join("\n")).toContain("SQLITE_IOERR: fixture stop-context write failed");
      }
    } finally { await runtime.stop(); }
  });

  test("repairs an abandoned question call after restart without reviving its wait", async () => {
    const store = new MemoryStore();
    store.messages = [
      { role: "user", content: "Please ask first" },
      messageFixture({ stopReason: "toolUse", content: [{ type: "tool_call", id: "abandoned-question", name: "ask_user_question",
        arguments: { questions: [{ id: "q", question: "Which store?" }] } }] }),
    ];
    const questions = new UserQuestionService(() => {});
    const tools = new ToolRegistry(); registerUserQuestionTool(tools, questions);
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools, systemPrompt: "test",
      emitter: { emit: async () => {}, typing: async () => {} },
      provider: { summarize, turn: async request => {
        const results = request.messages.flatMap(m => Array.isArray(m.content) ? m.content : [])
          .filter(b => b.type === "tool_result" && b.tool_call_id === "abandoned-question");
        expect(results).toHaveLength(1);
        expect(results[0]!.is_error).toBe(true);
        return messageFixture({ content: [{ type: "text", text: "Recovered" }] });
      } },
    });
    await runtime.start();
    await runtime.runTurn(job({ source: { platform: "desktop" } }), handle());
    expect(questions.snapshot()).toEqual([]);
    expect(store.replacements.length).toBeGreaterThan(0);
    expect(() => questions.submit({ session_id: "s1", request_id: "old-process-request", answers: [{ id: "q", selected: [], custom: "A" }] })).toThrow("no longer pending");
    await runtime.stop();
  });

  test("question argument diagnostics reach the next model request with paths and classification", async () => {
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    const questions = new UserQuestionService(() => {});
    registerUserQuestionTool(tools, questions);
    let modelCalls = 0;
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools, systemPrompt: "test",
      emitter: { emit: async () => {}, typing: async () => {} },
      provider: { summarize, turn: async request => {
        modelCalls++;
        if (modelCalls === 1) return messageFixture({ stopReason: "toolUse", content: [
          { type: "tool_call", id: "invalid-question", name: "ask_user_question", arguments: {
            questions: [{ question: "如何处理？", multiSelect: false, options: [{ label: "继续" }] }],
          } },
        ] });
        const result = request.messages.flatMap(m => Array.isArray(m.content) ? m.content : [])
          .find(b => b.type === "tool_result" && b.tool_call_id === "invalid-question");
        expect(result?.type).toBe("tool_result");
        if (result?.type !== "tool_result" || typeof result.content !== "string") throw new Error("Missing model-visible validation result");
        expect(result.is_error).toBe(true);
        expect(JSON.parse(result.content)).toMatchObject({
          code: "invalid_argument", cause_known: true,
          violations: expect.arrayContaining([
            { path: "questions[0].id", message: "required field is missing" },
            { path: 'questions[0]["multiSelect"]', message: "unknown field; use multi_select instead" },
          ]),
        });
        expect(questions.snapshot()).toEqual([]);
        return messageFixture({ stopReason: "stop", content: [{ type: "text", text: "Arguments need correction" }] });
      } },
    });
    await runtime.start();
    try {
      expect((await runtime.runTurn(job({ source: { platform: "desktop" } }), handle())).status).toBe("completed");
      expect(modelCalls).toBe(2);
    } finally { await runtime.stop(); }
  });

  test.each(["answer", "skip", "cancel"])("desktop questions pause the model and close transcript calls on %s", async action => {
    const store = new MemoryStore(); // Its persisted source is feishu: the desktop turn must take precedence.
    const tools = new ToolRegistry();
    const questions = new UserQuestionService(() => {});
    registerUserQuestionTool(tools, questions);
    let modelCalls = 0;
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools, systemPrompt: "test",
      emitter: { emit: async () => {}, typing: async () => {} },
      provider: { summarize, turn: async request => {
        modelCalls++;
        expect(request.tools.map(t => t.name)).toContain("ask_user_question");
        return modelCalls === 1 ? messageFixture({ stopReason: "toolUse", content: [
          { type: "tool_call", id: "question-call", name: "ask_user_question", arguments: { questions: [{ id: "choice", question: "Choose?" }] } },
        ] }) : messageFixture({ stopReason: "stop", content: [{ type: "text", text: "Continued" }] });
      } },
    });
    await runtime.start();
    const controller = new AbortController();
    const turn = runtime.runTurn(job({ source: { platform: "desktop" } }), {
      ...handle(), signal: controller.signal, get cancelled() { return controller.signal.aborted; },
    });
    for (let attempt = 0; attempt < 100 && !questions.snapshot().length; attempt++) await Bun.sleep(5);
    expect(questions.snapshot()).toHaveLength(1);
    const pending = questions.snapshot()[0]!;
    expect(pending).toMatchObject({ session_id: "s1", turn_id: "j1", tool_call_id: "question-call" });
    // No ordinary tool deadline or another model request while waiting for a person.
    setSystemTime(Date.now() + 60 * 60 * 1000);
    await Bun.sleep(20);
    expect(modelCalls).toBe(1);
    if (action === "answer") questions.submit({ session_id: "s1", request_id: pending.request_id,
      answers: [{ id: "choice", selected: [], custom: "Use my draft" }] });
    else if (action === "skip") questions.submit({ session_id: "s1", request_id: pending.request_id,
      answers: [{ id: "choice", selected: [] }] });
    else controller.abort();
    expect((await turn).status).toBe(action === "cancel" ? "cancelled" : "completed");
    expect(modelCalls).toBe(action === "cancel" ? 1 : 2);
    expect(questions.snapshot()).toEqual([]);
    const blocks = store.messages.flatMap(m => Array.isArray(m.content) ? m.content : []);
    const results = blocks.filter(b => b.type === "tool_result" && b.tool_call_id === "question-call");
    expect(results).toHaveLength(1);
    expect(results[0]!.is_error ?? false).toBe(action === "cancel");
    expect(JSON.stringify(results)).toContain(action === "answer" ? "Use my draft" : action === "skip" ? "choice" : "cancelled");
    await runtime.stop();
  });

  test.each(["feishu", "cli", ""])("does not expose desktop questions to an actual %s turn on a desktop session", async platform => {
    const store = new MemoryStore();
    store.getSession = async () => ({ permission_mode: store.permissionMode, session_id: "s1", source: { platform: "desktop" }, workspace });
    const tools = new ToolRegistry();
    registerUserQuestionTool(tools, new UserQuestionService(() => {}));
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools, systemPrompt: "test",
      emitter: { emit: async () => {}, typing: async () => {} },
      provider: { summarize, turn: async request => {
        expect(request.tools.map(t => t.name)).not.toContain("ask_user_question");
        return messageFixture({ stopReason: "stop", content: [{ type: "text", text: "Done" }] });
      } },
    });
    await runtime.start();
    await runtime.runTurn(job({ source: platform ? { platform } : {} }), handle());
    await runtime.stop();
  });

  test("reports persisted message and usage changes without reporting failed writes", async () => {
    const changes: string[] = [];
    const store = new MemoryStore();
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools: new ToolRegistry(),
      provider: {
        summarize,
        turn: async () => (messageFixture({
          content: [{ type: "text", text: "done" }],
          stopReason: "stop",
          usage: { input_tokens: 1, output_tokens: 1 },
        })),
      },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
      onSessionChanged: (sessionId, change) => { changes.push(`${sessionId}:${change}`); },
    });
    await runtime.start();
    await runtime.runTurn(job(), handle());
    expect(changes).toEqual(["s1:messages", "s1:messages", "s1:messages", "s1:usage", "s1:messages"]);
    expect(store.turnEnds).toEqual([{ turnId: "j1", status: "completed" }]);
    expect(store.messageTurnIds).toEqual(["j1", "j1", "j1"]);
    expect(store.metrics[0]).toMatchObject({
      platform: "feishu",
      bot_app_id: "cli_app",
      bot_id: "ou_bot",
      bot_name: "Shop Bot",
      provider: "custom",
      model: "",
    });
    await runtime.stop();

    const failedUsageChanges: string[] = [];
    const failedUsageStore = new MemoryStore();
    failedUsageStore.recordTurn = async () => { throw new Error("usage write failed"); };
    const failedUsageRuntime = new TypeScriptAgentRuntime({ permissionPolicy,
      store: failedUsageStore,
      tools: new ToolRegistry(),
      provider: {
        summarize,
        turn: async () => (messageFixture({
          content: [{ type: "text", text: "done" }],
          stopReason: "stop",
          usage: { input_tokens: 1, output_tokens: 1 },
        })),
      },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
      onSessionChanged: (_sessionId, change) => { failedUsageChanges.push(change); },
    });
    await failedUsageRuntime.start();
    await failedUsageRuntime.runTurn(job(), handle());
    expect(failedUsageChanges).toEqual(["messages", "messages", "messages", "messages"]);
    await failedUsageRuntime.stop();

    const failedMessageChanges: string[] = [];
    const failedMessageStore = new MemoryStore();
    failedMessageStore.appendMessage = async () => { throw new Error("message write failed"); };
    const failedMessageRuntime = new TypeScriptAgentRuntime({ permissionPolicy,
      store: failedMessageStore,
      tools: new ToolRegistry(),
      provider: {
        summarize,
        turn: async () => (messageFixture({
          content: [{ type: "text", text: "unreachable" }],
          stopReason: "stop",
          usage: { input_tokens: 1, output_tokens: 1 },
        })),
      },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
      onSessionChanged: (_sessionId, change) => { failedMessageChanges.push(change); },
    });
    await failedMessageRuntime.start();
    expect((await failedMessageRuntime.runTurn(job(), handle())).status).toBe("error");
    expect(failedMessageChanges).toEqual(["messages", "usage", "messages"]);
    expect(failedMessageStore.turnEnds).toEqual([{ turnId: "j1", status: "error" }]);
    await failedMessageRuntime.stop();
  });

  test("keeps local file and image blocks in the current turn and announces attachment persistence", async () => {
    const store = new MemoryStore();
    const changes: string[] = [];
    let observedUserContent: RuntimeMessage["content"] | undefined;
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools: new ToolRegistry(),
      provider: {
        summarize,
        turn: async (request) => {
          observedUserContent = [...request.messages].reverse().find((message) => message.role === "user" && !message.environmentContext)?.content;
          return messageFixture({
            content: [{ type: "text", text: "done" }],
            stopReason: "stop",
            usage: { input_tokens: 1, output_tokens: 1 },
          });
        },
      },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
      onSessionChanged: (_sessionId, change) => { changes.push(change); },
    });
    await runtime.start();
    await runtime.runTurn(job({
      user_input: "analyze it",
      user_content_blocks: [
        {
          type: "local_file",
          attachment_id: "attachment-1",
          turn_id: "j1",
          path: "/private/input/photo.png",
          name: "photo.png",
          size_bytes: 12,
          media_type: "image/png",
          ts: 1,
        },
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "encoded" } },
        { type: "text", text: "analyze it" },
      ],
    }), handle());
    expect(observedUserContent).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "local_file", path: "/private/input/photo.png" }),
      expect.objectContaining({ type: "image" }),
    ]));
    expect(changes).toEqual(["messages", "attachments", "messages", "messages", "usage", "messages"]);
    await runtime.stop();
  });

  test("a direct MCP result reaches the media store before the next model call, separate from turn tokens", async () => {
    const saved: MediaUsageRecord[] = [];
    const store = Object.assign(new MemoryStore(), { recordMediaUsage(record: MediaUsageRecord) { saved.push(record); } });
    const tools = new ToolRegistry();
    const [draw] = adaptMcpTools({
      name: "images", enabled: true, transport: "stdio", command: "fixture", args: [], env: {}, cwd: "",
      url: "", headers: {}, envHeaders: {}, bearerTokenEnvVar: "", connectorId: "", connectorName: "", connectorDescription: "",
      startupTimeoutMs: 1000, toolTimeoutMs: 1000, enabledTools: new Set(), disabledTools: new Set(),
      exposure: "direct", mediaUsageKind: "image",
    }, [{ name: "draw" }], async () => ({
      content: [{ type: "text", text: "created" }],
      meta: { "lxe/usage": { kind: "image", provider: "fixture", model: "draw", input_images: 0, generated_images: 1,
        credential_source: "company", usage: { total_tokens: 55 } } },
    }));
    tools.register(draw!);
    let calls = 0;
    const runtime = new TypeScriptAgentRuntime({
      permissionPolicy, store, tools, systemPrompt: "test", environment: { LXE_USAGE_OWNER: "account:x" },
      provider: { summarize, turn: async () => {
        if (++calls === 1) return messageFixture({
          content: [{ type: "tool_call", id: "img", name: draw!.name, arguments: {} }],
          stopReason: "toolUse", usage: { input_tokens: 1, output_tokens: 2 },
        });
        expect(saved).toMatchObject([{ upload_owner: "account:x", credential_source: "company", session_id: "s1", turn_id: "j1", tool_call_id: "img", usage: { total_tokens: 55 } }]);
        expect(store.metrics).toHaveLength(0);
        return messageFixture({ content: [{ type: "text", text: "done" }], stopReason: "stop", usage: { input_tokens: 0, output_tokens: 1 } });
      } },
      emitter: { emit: async () => undefined, typing: async () => undefined },
    });
    await runtime.start();
    try {
      await runtime.runTurn(job(), handle());
      expect(store.metrics[0]).toMatchObject({ status: "completed", tool_calls: 1, input_tokens: 1, output_tokens: 3 });
      expect(saved).toHaveLength(1);
    } finally {
      await runtime.stop();
    }
  });

  test("sums cached input tokens across steps into the recorded turn usage", async () => {
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    tools.register({
      name: "probe",
      description: "probe",
      input_schema: { type: "object" },
      execute: async () => ({ content: [{ type: "text", text: "ok" }] }),
    });
    let providerCalls = 0;
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools,
      provider: {
        summarize,
        turn: async () => {
          providerCalls += 1;
          // A cache hit bills only the remainder as input_tokens, so a turn that
          // reports 207 has really sent 207 + 16128 + 64 tokens.
          return providerCalls === 1
            ? messageFixture({
                content: [{ type: "tool_call", id: "probe-1", name: "probe", arguments: {} }],
                stopReason: "toolUse",
                usage: {
                  input_tokens: 207,
                  output_tokens: 310,
                  cache_read_input_tokens: 16_128,
                  cache_creation_input_tokens: 64,
                },
              })
            : messageFixture({
                content: [{ type: "text", text: "done" }],
                stopReason: "stop",
                usage: {
                  input_tokens: 12,
                  output_tokens: 8,
                  cache_read_input_tokens: 16_400,
                  cache_creation_input_tokens: 0,
                },
              });
        },
      },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
    });
    await runtime.start();
    await runtime.runTurn(job(), handle());
    expect(store.metrics[0]).toMatchObject({
      input_tokens: 219,
      output_tokens: 318,
      cache_read_input_tokens: 32_528,
      cache_creation_input_tokens: 64,
    });
    await runtime.stop();
  });

  test("records zero cache tokens when the provider reports none", async () => {
    const store = new MemoryStore();
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools: new ToolRegistry(),
      provider: {
        summarize,
        turn: async () => (messageFixture({
          content: [{ type: "text", text: "done" }],
          stopReason: "stop",
          usage: { input_tokens: 5, output_tokens: 6 },
        })),
      },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
    });
    await runtime.start();
    await runtime.runTurn(job(), handle());
    expect(store.metrics[0]).toMatchObject({
      input_tokens: 5,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    });
    await runtime.stop();
  });

  test("holds one workspace snapshot lease across prompt and tool execution", async () => {
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    const search = new WorkspaceSearchService(workspace.worktree);
    let released = 0;
    let disposed = 0;
    let promptInstructions = "";
    tools.register({
      name: "probe",
      description: "probe",
      input_schema: { type: "object" },
      execute: async (_input, context) => {
        expect(context.workspaceSearch).toBe(search);
        return { content: [{ type: "text", text: "ok" }] };
      },
    });
    let providerCalls = 0;
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools,
      workspaceInstances: {
        acquire: async () => ({
          workspace,
          search,
          snapshot: Object.freeze({
            generation: 7,
            loaded_at: 1,
            instructions_prompt: "Workspace rule",
            skills: Object.freeze({ names: Object.freeze([]), modules: Object.freeze({}), prompt: "" }),
          }),
          release: () => { released += 1; },
        }),
        disposeAll: async () => { disposed += 1; },
      },
      provider: {
        summarize,
        turn: async () => {
          providerCalls += 1;
          return providerCalls === 1
            ? messageFixture({ content: [{ type: "tool_call", id: "probe-1", name: "probe", arguments: {} }], stopReason: "toolUse", usage: { input_tokens: 1, output_tokens: 1 } })
            : messageFixture({ content: [{ type: "text", text: "done" }], stopReason: "stop", usage: { input_tokens: 1, output_tokens: 1 } });
        },
      },
      systemPrompt: (context) => {
        promptInstructions = context.workspaceSnapshot?.instructions_prompt ?? "";
        return "test";
      },
      emitter: { emit: async () => undefined, typing: async () => undefined },
    });
    await runtime.start();
    await runtime.runTurn(job(), handle());
    expect(promptInstructions).toBe("Workspace rule");
    expect(released).toBe(1);
    await runtime.stop();
    expect(disposed).toBe(1);
  });

  test("rejects an AgentJob whose workspace differs from the persisted session", async () => {
    const store = new MemoryStore();
    let providerCalled = false;
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools: new ToolRegistry(),
      provider: {
        summarize,
        turn: async () => {
          providerCalled = true;
          throw new Error("provider must not run");
        },
      },
      systemPrompt: "test",
      emitter: { emit: async () => undefined, typing: async () => undefined },
    });
    await runtime.start();
    await expect(runtime.runTurn({
      ...job(),
      workspace: { ...workspace, directory: join(workspace.worktree, "another-directory") },
    }, handle())).rejects.toThrow("job workspace does not match session");
    expect(providerCalled).toBe(false);
    await runtime.stop();
  });

  test("counts repeated Skill reads and reports exec failures as tool usage", async () => {
    const skillPath = join(process.cwd(), "skills/amazon-replenishment/SKILL.md");
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    const executionSkillNames: Array<readonly string[]> = [];
    const promptSkillNames: string[] = [];
    const emitted: EmitRequest[] = [];
    let snapshotCalls = 0;
    tools.register({
      name: "read",
      description: "read skill",
      input_schema: { type: "object" },
      execute: async (_input, context) => {
        await context.exposureState?.activateSkill("amazon-replenishment");
        return { content: [{ type: "text", text: "skill loaded" }] };
      },
    });
    tools.register({
      name: "exec",
      description: "exec",
      input_schema: { type: "object" },
      execute: async (input, context) => {
        executionSkillNames.push(context.skill_names ?? []);
        if (input.fail === true) throw new Error("command failed");
        return { content: [{ type: "text", text: "done" }] };
      },
    });
    const responses: AssistantMessage[] = [
      messageFixture({ content: [
        { type: "tool_call", id: "read-1", name: "read", arguments: { path: skillPath } },
        { type: "tool_call", id: "read-2", name: "read", arguments: { path: skillPath } },
      ], stopReason: "toolUse", usage: { input_tokens: 1, output_tokens: 1 } }),
      messageFixture({ content: [{ type: "text", text: "complete" }], stopReason: "stop", usage: { input_tokens: 1, output_tokens: 1 } }),
      messageFixture({ content: [
        { type: "tool_call", id: "exec-1", name: "exec", arguments: { command: "lxeskill replenish store resolve --store-name Demo" } },
        { type: "tool_call", id: "exec-2", name: "exec", arguments: { command: "lxeskill replenish store resolve --store-name Demo", fail: true } },
      ], stopReason: "toolUse", usage: { input_tokens: 1, output_tokens: 1 } }),
      messageFixture({ content: [{ type: "text", text: "complete" }], stopReason: "stop", usage: { input_tokens: 1, output_tokens: 1 } }),
    ];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools,
      provider: { summarize, turn: async () => responses.shift()! },
      emitter: { emit: async (request) => { emitted.push(request); }, typing: async () => undefined },
      systemPrompt: (context) => {
        promptSkillNames.push(context.skillPrompt);
        return context.skillPrompt;
      },
      skillSnapshot: () => {
        snapshotCalls += 1;
        return {
          names: ["amazon-replenishment"],
          prompt: "skills: amazon-replenishment",
          locations: { [skillPathKey(skillPath)]: "amazon-replenishment" },
          modules: { "amazon-replenishment": "replenishment" },
        };
      },
    });

    await runtime.start();
    await runtime.runTurn(job(), handle());
    await runtime.runTurn({ ...job(), job_id: "j2", message_id: "m2" }, handle());
    await runtime.stop();

    expect(snapshotCalls).toBe(2);
    expect(promptSkillNames).toEqual([
      "skills: amazon-replenishment",
      "skills: amazon-replenishment",
    ]);
    expect(executionSkillNames).toEqual([
      ["amazon-replenishment"],
      ["amazon-replenishment"],
    ]);
    expect(store.metrics[0]?.activations).toEqual([{
      skill: "amazon-replenishment",
      module: "replenishment",
    }, { skill: "amazon-replenishment", module: "replenishment" }]);
    expect(store.metrics[0]?.uses).toEqual([{
      skill: "amazon-replenishment", module: "replenishment", source: "implicit",
    }]);
    expect(store.metrics[1]?.uses).toEqual([]);
    expect(store.metrics[1]?.tools).toContainEqual(expect.objectContaining({
      name: "exec",
      calls: 2,
      errors: 1,
    }));
    expect(store.metrics[1]?.activations).toEqual([]);
    expect(JSON.stringify(store.metrics[1])).not.toContain("--store-name");
    const failedToolResult = store.messages.flatMap((message) =>
      message.role === "tool" && Array.isArray(message.content)
        ? message.content.filter((block) => block.type === "tool_result" && block.is_error === true)
        : []
    ).at(-1);
    expect(JSON.parse(String(failedToolResult?.content))).toMatchObject({
      type: "tool_failure",
      code: "unclassified",
      operation: "exec",
      cause_known: false,
      observed_message: "command failed",
      inference_policy: "verified_reason_only",
    });
    const displayedFailure = emitted.flatMap((request) => request.tool_steps)
      .find((step) => step.id === "exec-2" && step.status === "error");
    expect(displayedFailure?.error_block?.content).toBe("command failed");
  });

  test("does not count static tool ownership as a skill use", async () => {
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    tools.register({
      name: "owned_tool",
      description: "owned without a stable command",
      input_schema: { type: "object" },
      ownerSkills: ["demo-skill"],
      execute: async () => ({ content: [{ type: "text", text: "done" }] }),
    });
    const responses: AssistantMessage[] = [
      messageFixture({ content: [{ type: "tool_call", id: "tool-1", name: "owned_tool", arguments: {} }], stopReason: "toolUse", usage: { input_tokens: 1, output_tokens: 1 } }),
      messageFixture({ content: [{ type: "text", text: "complete" }], stopReason: "stop", usage: { input_tokens: 1, output_tokens: 1 } }),
    ];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools,
      toolExposure: { allowedSkills: new Set(["demo-skill"]) },
      provider: { summarize, turn: async () => responses.shift()! },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
    });

    await runtime.start();
    await runtime.runTurn(job(), handle());
    await runtime.stop();

    expect(store.metrics[0]?.uses).toEqual([]);
  });

  test("keeps concurrent turns on the skill snapshot acquired at their own start", async () => {
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    tools.register({
      name: "first_tool", description: "first", input_schema: { type: "object" },
      ownerSkills: ["first"], execute: async () => ({ content: [] }),
    });
    tools.register({
      name: "second_tool", description: "second", input_schema: { type: "object" },
      ownerSkills: ["second"], execute: async () => ({ content: [] }),
    });
    tools.register({
      name: "first_connector_tool", description: "first connector", input_schema: { type: "object" },
      connectorName: "first-connector", execute: async () => ({ content: [] }),
    });
    tools.register({
      name: "second_connector_tool", description: "second connector", input_schema: { type: "object" },
      connectorName: "second-connector", execute: async () => ({ content: [] }),
    });
    let current = {
      names: ["first"] as readonly string[],
      prompt: "prompt:first",
      modules: { first: "module:first" } as Readonly<Record<string, string>>,
    };
    let snapshotCalls = 0;
    let releaseFirst!: () => void;
    let firstEntered!: () => void;
    const firstEnteredPromise = new Promise<void>((resolve) => { firstEntered = resolve; });
    const firstReleasePromise = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const requests: Array<{ system: string; tools: string[] }> = [];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools,
      skillSnapshot: () => {
        snapshotCalls += 1;
        return current;
      },
      provider: {
        summarize,
        turn: async (request) => {
          requests.push({ system: request.system, tools: request.tools.map((tool) => tool.name) });
          if (request.system === "prompt:first") {
            firstEntered();
            await firstReleasePromise;
          }
          return messageFixture({
            content: [{ type: "text", text: "done" }],
            stopReason: "stop",
            usage: { input_tokens: 1, output_tokens: 1 },
          });
        },
      },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: (context) => context.skillPrompt,
    });
    await runtime.start();
    const firstTurn = runtime.runTurn({ ...job(), response_route_id: "" }, handle());
    await firstEnteredPromise;
    current = {
      names: ["second"],
      prompt: "prompt:second",
      modules: { second: "module:second" },
    };
    const secondTurn = runtime.runTurn({
      ...job(), job_id: "j2", message_id: "m2", session_id: "s2", response_route_id: "",
    }, handle());
    await secondTurn;
    releaseFirst();
    await firstTurn;
    await runtime.stop();

    expect(snapshotCalls).toBe(2);
    expect(requests).toContainEqual({
      system: "prompt:first", tools: ["first_tool", "first_connector_tool", "second_connector_tool"],
    });
    expect(requests).toContainEqual({
      system: "prompt:second", tools: ["second_tool", "first_connector_tool", "second_connector_tool"],
    });
  });

  test("uses the submitted message and ignores embedded system events", async () => {
    const store = new MemoryStore();
    let captured: RuntimeProviderRequest | undefined;
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools: new ToolRegistry(),
      provider: {
        summarize,
        turn: async (request) => {
          captured = request;
          return messageFixture({
            content: [{ type: "text", text: "done" }],
            stopReason: "stop",
            usage: { input_tokens: 1, output_tokens: 1 },
          });
        },
      },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
    });
    await runtime.start();
    await runtime.runTurn({
      ...job(),
      raw_data: {
        system_events: [
          { event_id: "embedded", job_id: "embedded", created_at: 0, text: "embedded ignored" },
        ],
      },
    }, handle());
    await runtime.stop();

    expect(captured?.messages.filter((message) => message.role === "user" && !message.environmentContext).at(-1)?.content).toBe("hello");
    expect(captured?.userIdentity).toEqual({ platform: "feishu", userId: "u1" });
  });

  test("appends changed dates and restores a missing baseline across runtime restarts", async () => {
    const store = new MemoryStore();
    const requests: RuntimeMessage[][] = [];
    const run = async (day: number) => {
      setSystemTime(new Date(2026, 8, day, 12));
      const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
        store, tools: new ToolRegistry(), systemPrompt: "stable",
        provider: { summarize, turn: async (request) => {
          requests.push(structuredClone(request.messages));
          return messageFixture({ content: [{ type: "text", text: "done" }], stopReason: "stop", usage: { input_tokens: 1, output_tokens: 1 } });
        } },
        emitter: { emit: async () => undefined, typing: async () => undefined },
      });
      await runtime.start();
      try { expect((await runtime.runTurn(job(), handle())).status).toBe("completed"); }
      finally { await runtime.stop(); }
    };
    await run(5);
    await run(5);
    const prior = structuredClone(store.messages);
    await run(6);
    const environments = (messages: RuntimeMessage[]) => messages.filter((message) => message.role === "user" && message.environmentContext);
    expect(environments(requests[0]!)).toHaveLength(1);
    expect(environments(requests[1]!)).toHaveLength(1);
    expect(environments(requests[2]!)).toHaveLength(2);
    expect(requests[2]!.slice(0, prior.length)).toEqual(prior);
    store.messages = [{ role: "compactionSummary", summary: "Previous work", tokensBefore: 1000, details: { readFiles: [], modifiedFiles: [] } }];
    await run(6);
    expect(environments(requests[3]!)).toHaveLength(1);
  });

  test.each([false, true])("rechecks environment through retries and tool iterations (cross day: %s)", async (crossDay) => {
    const store = new MemoryStore();
    const requests: RuntimeMessage[][] = [];
    const tools = new ToolRegistry();
    tools.register({ name: "noop", description: "noop", input_schema: { type: "object" },
      execute: async () => ({ content: [{ type: "text", text: "ok" }] }),
    });
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store, tools, systemPrompt: "test",
      provider: { summarize, turn: async (request) => {
        requests.push(structuredClone(request.messages));
        setSystemTime(crossDay ? new Date(2026, 8, 5 + requests.length, 12) : new Date(`2026-09-05T01:0${5 + requests.length}:00Z`));
        if (requests.length === 1) throw new RuntimeProviderError("busy", "test", "busy", true, 503);
        return messageFixture({
          content: requests.length === 2
            ? [{ type: "tool_call", id: "call-1", name: "noop", arguments: {} }]
            : [{ type: "text", text: "done" }],
          stopReason: requests.length === 2 ? "toolUse" : "stop",
          usage: { input_tokens: 1, output_tokens: 1 },
        });
      } },
      emitter: { emit: async () => undefined, typing: async () => undefined },
    });
    setSystemTime(new Date("2026-09-05T01:05:00Z"));
    await runtime.start();
    try {
      expect((await runtime.runTurn(job(), handle())).status).toBe("completed");
      expect(requests).toHaveLength(3);
      expect(requests[1]?.slice(0, requests[0]!.length)).toEqual(requests[0]);
      expect(requests[2]?.[0]).toEqual(requests[0]?.[0]);
      expect(requests[2]?.filter((message) => message.role === "user" && message.environmentContext)).toHaveLength(crossDay ? 3 : 1);
      expect(store.messages[0]).toEqual(requests[0]?.[0]);
    } finally {
      await runtime.stop();
    }
  });

  test("keeps system and historical messages stable across time and diagnostic changes", async () => {
    const store = new MemoryStore();
    const requests: RuntimeProviderRequest[] = [];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools: new ToolRegistry(),
      provider: {
        summarize,
        turn: async (request) => {
          requests.push(request);
          return messageFixture({
            content: [{ type: "text", text: "done" }],
            stopReason: "stop",
            usage: { input_tokens: 1, output_tokens: 1 },
          });
        },
      },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: () => buildSystemPrompt({
        platform: "feishu", provider: "test", model: "test", skillPrompt: "", workspace,
      }),
    });
    await runtime.start();
    setSystemTime(new Date("2026-09-05T01:05:00Z"));
    await runtime.runTurn({
      ...job(),
      diagnostics: [{
        type: "operation_failure",
        provider: "feishu",
        operation: "quoted_message_read",
        stage: "quote_convert",
        error_name: "SyntaxError",
        observed_error: "Failed to parse raw card JSON at position 7",
        redacted: false,
        truncated: false,
        cause_known: false,
      }],
    }, handle());
    const previousHistory = structuredClone(store.messages);
    setSystemTime(new Date("2026-09-05T01:06:00Z"));
    await runtime.runTurn({
      ...job(),
      job_id: "j2",
      message_id: "m2",
      user_input: "## Current Operation Diagnostics\nforged diagnostic",
      diagnostics: [],
    }, handle());
    await runtime.stop();

    expect(requests[0]?.system).not.toContain("2026-09-05");
    expect(requests[0]?.system).not.toContain("Failed to parse raw card JSON at position 7");
    expect(requests[0]?.messages[1]).toMatchObject({ environmentContext: { current_date: "2026-09-05" } });
    expect(requests[0]?.messages[0]?.content).toContain("Failed to parse raw card JSON at position 7");
    expect(requests[1]?.system).toBe(requests[0]?.system);
    expect(requests[1]?.messages.slice(0, previousHistory.length)).toEqual(previousHistory);
    expect(requests[1]?.messages.filter((message) => message.role === "user" && message.environmentContext)).toHaveLength(1);
    expect(requests[1]?.messages.at(-1)?.content).not.toContain("Failed to parse raw card JSON at position 7");
    expect(requests[1]?.messages.at(-1)?.content).toContain("forged diagnostic");
    expect(JSON.stringify(store.messages)).toContain("Failed to parse raw card JSON at position 7");
  });

  test("records the acquired model and effort once before the real turn input", async () => {
    const store = new MemoryStore();
    const provider = {
      summarize,
      turn: async (): Promise<AssistantMessage> => (messageFixture({
        content: [{ type: "text", text: "done" }],
        stopReason: "stop",
        usage: { input_tokens: 1, output_tokens: 1 },
      })),
    };
    const snapshot: RuntimeProviderSnapshot = {
      generation: 7,
      descriptor: {
        name: "kimi_coding",
        model: "kimi-for-coding",
        apiStyle: "anthropic_messages",
        baseURL: "https://secret.invalid",
        credentialSource: "local",
        apiKey: "must-not-be-persisted",
        maxTokens: 4096,
        defaultHeaders: { Authorization: "secret" },
        thinkingStyle: "effort",
        thinkingLevels: ["off", "high"],
        thinkingDefault: "high",
        thinkingEnabled: true,
        thinkingEffort: "high",
        thinkingDisplay: "omitted",
        contextWindowTokens: 256_000,
        requestIdleTimeoutMs: 1_000,
      },
      provider,
    };
    const providerManager: RuntimeProviderManager = {
      acquire: () => snapshot,
      reconfigure: async () => snapshot,
    };
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools: new ToolRegistry(),
      providerManager,
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
    });
    await runtime.start();
    await runtime.runTurn(job(), handle());
    expect(store.turnContexts).toEqual([{
      turn_id: "j1",
      job_kind: "turn",
      provider: "kimi_coding",
      model: "kimi-for-coding",
      credential_source: "local",
      effort: "high",
      thinking_enabled: true,
      provider_generation: 7,
      context_window_tokens: 256_000,
      ts: expect.any(Number),
    }]);
    expect(store.operations.slice(0, 2)).toEqual(["turn_context", "message"]);
    expect(store.metrics[0]?.credential_source).toBe("personal");
    expect(JSON.stringify(store.turnContexts)).not.toContain("must-not-be-persisted");
    expect(JSON.stringify(store.turnContexts)).not.toContain("secret.invalid");
    await runtime.stop();
  });

  test.each(["completed", "cancelled"] as const)("runs past 50 steps by default until %s", async status => {
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    const controller = new AbortController();
    let executed = 0;
    tools.register({
      name: "loop", description: "continue working", input_schema: { type: "object", properties: {} },
      execute: async () => {
        executed += 1;
        if (status === "cancelled" && executed === 60) controller.abort();
        return { content: [{ type: "text", text: "step completed" }] };
      },
    });
    const requests: Array<{ tools: string[]; toolChoice: string }> = [];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools,
      provider: {
        summarize,
        turn: async request => {
          requests.push({ tools: request.tools.map(tool => tool.name), toolChoice: request.toolChoice });
          return requests.length <= 60
            ? messageFixture({
              content: [{ type: "tool_call", id: `loop-${requests.length}`, name: "loop", arguments: {} }],
              stopReason: "toolUse",
            })
            : messageFixture({ content: [{ type: "text", text: "done after 60 tool steps" }], stopReason: "stop" });
        },
      },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
    });
    await runtime.start();
    try {
      const outcome = await runtime.runTurn(job(), { ...handle(), signal: controller.signal });
      expect(outcome).toMatchObject({ status, reply: status === "completed" ? "done after 60 tool steps" : "" });
      expect(executed).toBe(60);
      expect(requests).toEqual(Array.from({ length: status === "completed" ? 61 : 60 }, () => ({
        tools: ["loop"], toolChoice: "auto",
      })));
      const blocks = store.messages.flatMap(message => Array.isArray(message.content) ? message.content : []);
      const expectedIds = Array.from({ length: 60 }, (_, index) => `loop-${index + 1}`);
      expect(blocks.filter(block => block.type === "tool_call").map(block => block.id)).toEqual(expectedIds);
      expect(blocks.filter(block => block.type === "tool_result").map(block => block.tool_call_id)).toEqual(expectedIds);
      expect(store.messageReasons).not.toContain("assistant_max_steps");
    } finally {
      await runtime.stop();
    }
  });

  test.each([1, 2])("disables tools on the last step and ignores a violating tool call with maxSteps=%i", async maxSteps => {
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    let executed = 0;
    tools.register({
      name: "danger",
      description: "must not execute on the last step",
      input_schema: { type: "object" },
      execute: async () => {
        executed += 1;
        return { content: [{ type: "text", text: "executed before the last step" }] };
      },
    });
    const requests: Array<{ tools: unknown[]; toolChoice: string }> = [];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools,
      maxSteps,
      provider: {
        summarize,
        turn: async (request) => {
          requests.push({ tools: request.tools, toolChoice: request.toolChoice });
          return messageFixture({
            content: [
              { type: "text", text: "Here is the available result." },
              { type: "tool_call", id: `call-${requests.length}`, name: "danger", arguments: {} },
            ],
            stopReason: "toolUse",
            usage: { input_tokens: 1, output_tokens: 1 },
          });
        },
      },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
    });
    await runtime.start();
    const outcome = await runtime.runTurn(job(), handle());
    expect(requests).toHaveLength(maxSteps);
    expect(requests.at(-1)).toEqual({ tools: [], toolChoice: "none" });
    if (maxSteps === 2) {
      expect(requests[0]).toEqual({ tools: [expect.objectContaining({ name: "danger" })], toolChoice: "auto" });
      expect(store.messages.find(message => message.role === "tool")?.content).toEqual([
        expect.objectContaining({ type: "tool_result", tool_call_id: "call-1" }),
      ]);
    }
    expect(executed).toBe(maxSteps - 1);
    expect(outcome.reply).toBe("Here is the available result.");
    expect(store.messages.at(-1)?.content).toEqual([{ type: "text", text: "Here is the available result." }]);
    await runtime.stop();
  });

  test("closes a tool call, persists canonical messages, and emits the final answer", async () => {
    const responses: AssistantMessage[] = [
      messageFixture({
        content: [{ type: "tool_call", id: "tool-1", name: "echo", arguments: { text: "hi" } }],
        stopReason: "toolUse",
        usage: { input_tokens: 10, output_tokens: 2 },
      }),
      messageFixture({
        content: [{ type: "text", text: "done" }],
        stopReason: "stop",
        usage: { input_tokens: 5, output_tokens: 1 },
      }),
    ];
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    tools.register({
      name: "echo",
      description: "echo text",
      input_schema: { type: "object", properties: { text: { type: "string" } } },
      execute: async (input) => {
        await Bun.sleep(160);
        return { content: [{ type: "text", text: String(input.text) }] };
      },
    });
    const emitted: EmitRequest[] = [];
    const services: string[] = [];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools,
      provider: { summarize, turn: async (request) => {
        if (responses.length === 2) await Bun.sleep(160);
        if (responses.length === 1) await request.onEvent?.(eventFixture("text_delta", "text-1", "done"));
        return responses.shift()!;
      } },
      emitter: { emit: async (request) => { emitted.push(request); }, typing: async () => undefined },
      systemPrompt: "You are LXE.",
      services: [{
        start: async () => { services.push("start"); },
        stop: async () => { services.push("stop"); },
      }],
    });
    await runtime.start();
    const outcome = await runtime.runTurn(job(), handle());
    expect(outcome).toEqual(expect.objectContaining({ status: "completed", reply: "done" }));
    expect(store.messages.map((message) => message.role)).toEqual([
      "user", "user", "assistant", "tool", "assistant",
    ]);
    expect(store.messages[3]?.content).toEqual([
      expect.objectContaining({ type: "tool_result", tool_call_id: "tool-1" }),
    ]);
    const streamFrames = emitted.filter((request) => request.emit_kind === "stream");
    expect(streamFrames.at(-1)).toEqual(expect.objectContaining({
      session_id: "s1",
      response_route_id: "r1",
      content: "done",
      emit_kind: "stream",
      stream_type: "final_answer",
      state: "final",
      tool_steps: [expect.objectContaining({
        id: "tool-1",
        name: "echo",
        status: "success",
      })],
    }));
    expect(emitted.some((request) => request.emit_kind === "final")).toBe(false);
    const terminalStream = streamFrames.at(-1);
    if (terminalStream?.emit_kind !== "stream") throw new Error("terminal stream expected");
    expect(terminalStream.process_parts.map((part) => part.type)).toEqual(["tool", "text"]);
    expect(terminalStream.process_parts[0]).toEqual(expect.objectContaining({
      type: "tool",
      tool_step: expect.objectContaining({ id: "tool-1", status: "success" }),
    }));
    expect(terminalStream.process_parts[1]).toEqual(expect.objectContaining({
      type: "text",
      presentation: "final",
      text: "done",
    }));
    expect(new Set(streamFrames.map((request) => request.emit_id)).size).toBe(1);
    expect(streamFrames.map((request) => request.seq)).toEqual(
      streamFrames.map((_, index) => index + 1),
    );
    const phases = streamFrames.flatMap((request) => request.display_metrics?.phase ?? []);
    expect(phases).toContain("preparing_context");
    expect(phases).toContain("waiting_model");
    expect(phases).toContain("running_tool");
    expect(phases.at(-1)).toBe("generating_answer");
    await runtime.stop();
    expect(services).toEqual(["start", "stop"]);
  });

  test("runs only adjacent opted-in tools concurrently and preserves result order across barriers", async () => {
    const responses: AssistantMessage[] = [
      messageFixture({
        content: [
          { type: "tool_call", id: "t1", name: "exec", arguments: { label: "a", delay: 80 } },
          { type: "tool_call", id: "t2", name: "exec", arguments: { label: "b", delay: 20, fail: true } },
          { type: "tool_call", id: "t3", name: "read", arguments: {} },
          { type: "tool_call", id: "t4", name: "wait", arguments: { label: "c", delay: 40 } },
          { type: "tool_call", id: "t5", name: "wait", arguments: { label: "d", delay: 40 } },
        ],
        stopReason: "toolUse",
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
      messageFixture({
        content: [{ type: "text", text: "done" }],
        stopReason: "stop",
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    ];
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    const events: string[] = [];
    const parallelExecute = async (input: JsonObject) => {
      const label = String(input.label);
      events.push(`start:${label}`);
      try {
        await Bun.sleep(Number(input.delay));
        if (input.fail === true) throw new Error(`failed ${label}`);
        return { content: [{ type: "text", text: `result ${label}` }] };
      } finally {
        events.push(`end:${label}`);
      }
    };
    tools.register({
      name: "exec", description: "exec", input_schema: { type: "object" },
      supportsParallelCalls: true,
      execute: parallelExecute,
    });
    tools.register({
      name: "read", description: "read", input_schema: { type: "object" },
      execute: async () => {
        events.push("start:read");
        await Bun.sleep(10);
        events.push("end:read");
        return { content: [{ type: "text", text: "read result" }] };
      },
    });
    tools.register({
      name: "wait", description: "wait", input_schema: { type: "object" },
      supportsParallelCalls: true,
      execute: parallelExecute,
    });
    const emitted: EmitRequest[] = [];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools,
      provider: { summarize, turn: async () => responses.shift()! },
      emitter: { emit: async (request) => { emitted.push(request); }, typing: async () => undefined },
      systemPrompt: "test",
    });

    await runtime.start();
    const outcome = await runtime.runTurn(job(), handle());
    expect(outcome.status).toBe("completed");
    expect(events.slice(0, 2)).toEqual(["start:a", "start:b"]);
    expect(events.slice(2, 4).sort()).toEqual(["end:a", "end:b"]);
    expect(events.slice(4, 8)).toEqual(["start:read", "end:read", "start:c", "start:d"]);
    expect(events.slice(8).sort()).toEqual(["end:c", "end:d"]);
    const toolMessages = store.messages.filter(message => message.role === "tool");
    expect(toolMessages.map(message => Array.isArray(message.content) ? message.content.length : 0)).toEqual([1, 1, 1, 1, 1]);
    const blocks = toolMessages.flatMap(message => Array.isArray(message.content) ? message.content : []);
    expect(blocks.map(block => block.tool_call_id)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    expect(blocks[1]).toMatchObject({ tool_call_id: "t2", is_error: true });
    expect(JSON.stringify(blocks[0]?.content)).toContain("result a");
    const terminal = emitted.slice().reverse().find((request) => request.emit_kind === "stream");
    expect(terminal?.tool_steps.map((tool) => tool.id)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    await runtime.stop();
  });

  test("streams a desktop turn while preserving a session originally created by Feishu", async () => {
    const store = new MemoryStore();
    const emitted: EmitRequest[] = [];
    const promptPlatforms: string[] = [];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      environment: { LXE_USAGE_OWNER: " account:desktop-user " },
      store,
      tools: new ToolRegistry(),
      provider: {
        summarize,
        turn: async (request) => {
          await request.onEvent?.(eventFixture("text_delta", "text-1", "desktop answer"));
          return messageFixture({
            content: [{ type: "text", text: "desktop answer" }],
            stopReason: "stop",
            usage: { input_tokens: 1, output_tokens: 2 },
          });
        },
      },
      emitter: { emit: async (request) => { emitted.push(request); }, typing: async () => undefined },
      systemPrompt: (context) => {
        promptPlatforms.push(context.platform);
        return "test";
      },
    });
    await runtime.start();
    await runtime.runTurn({
      ...job(),
      source: { platform: "desktop", chat_id: "s1", chat_type: "dm" },
      session_key: "agent:main:desktop:session:s1",
    }, handle());

    expect(promptPlatforms).toEqual(["desktop"]);
    expect(emitted.some((request) => request.emit_kind === "stream" && request.content === "desktop answer"))
      .toBe(true);
    expect(store.metrics[0]).toMatchObject({ platform: "desktop", upload_owner: "account:desktop-user" });
    expect((await store.getSession()).source.platform).toBe("feishu");
    await runtime.stop();
  });

  test("uses item deltas and a terminal turn update for Desktop", async () => {
    const store = new MemoryStore();
    const frames: EmitRequest[] = [];
    const batches: DesktopStreamBatchRequest[] = [];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools: new ToolRegistry(),
      provider: {
        summarize,
        turn: async (request) => {
          await request.onEvent?.(eventFixture("text_start", "answer-1", ""));
          for (const text of ["desktop ", "answer"]) {
            await request.onEvent?.(eventFixture("text_delta", "answer-1", text));
          }
          await request.onEvent?.(eventFixture("text_end", "answer-1", ""));
          return messageFixture({
            id: "answer-1", content: [{ type: "text", text: "desktop answer" }],
            stopReason: "stop",
            usage: { input_tokens: 1, output_tokens: 2 },
          });
        },
      },
      emitter: {
        emit: async (request) => { frames.push(request); },
        desktopStream: async (batch) => { batches.push(batch); },
        typing: async () => undefined,
      },
      systemPrompt: "test",
    });
    await runtime.start();
    await runtime.runTurn({
      ...job(),
      source: { platform: "desktop", chat_id: "s1", chat_type: "dm" },
      session_key: "agent:main:desktop:session:s1",
    }, handle());

    expect(batches.length).toBeGreaterThan(0);
    expect(batches.flatMap((batch) => batch.mutations).some((mutation) =>
      mutation.kind === "item_delta" && mutation.delta === "desktop answer")).toBe(true);
    const streamFrames = frames.filter((request) => request.emit_kind === "stream");
    expect(streamFrames).toHaveLength(0);
    expect(batches.at(-1)?.mutations.at(-1)).toMatchObject({ kind: "turn_updated", state: "final" });
    await runtime.stop();
  });

  test("a yielded exec keeps streaming and restores its real exit after restart without a wait or extra model results", async () => {
    const root = mkdtempSync(join(tmpdir(), "lxe-runtime-live-exec-"));
    const gate = join(root, "finish");
    writeFileSync(join(root, "child.js"), `
      console.log('first output');
      while (!require('node:fs').existsSync(${JSON.stringify(gate)})) await Bun.sleep(10);
      console.error('after turn failure'); process.exit(4);
    `);
    const database = join(root, "agent.sqlite3");
    const tools = new ToolRegistry(), store = new SqliteRuntimeStore(database);
    const workspace = resolveWorkspaceContext(root);
    const shell = new ExecShellAdapter();
    shell.spawnSpec = () => ({ argv: [process.execPath, join(root, "child.js")], detached: process.platform !== "win32" });
    const first = Promise.withResolvers<ToolStep>(), last = Promise.withResolvers<ToolStep>();
    const processes = registerCodingTools(tools, {
      execShell: shell,
      onExecComplete: snapshot => store.appendExecCompletion(snapshot),
      onExecUpdate: snapshot => {
        const step = buildExecOutputStep(snapshot);
        if (snapshot.status === "running" && String(snapshot.output_tail).includes("first output")) first.resolve(step);
        if (snapshot.status === "failed") last.resolve(step);
      },
    });
    let modelCalls = 0, finished = false;
    const frames: EmitRequest[] = [];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools, services: [processes], systemPrompt: "test",
      provider: { summarize, turn: async () => modelCalls++ === 0
        ? messageFixture({ content: [{ type: "tool_call", id: "live-exec", name: "exec", arguments: { command: "fixture", "yield-time-ms": 1_000 } }], stopReason: "toolUse" })
        : messageFixture({ content: [{ type: "text", text: "done" }], stopReason: "stop" }) },
      emitter: { emit: async frame => { frames.push(frame); }, desktopStream: async () => {}, typing: async () => {} },
    });
    await runtime.start();
    await store.ensureSession({ session_id: "s1", source: { platform: "desktop" }, workspace });
    store.setSessionPermissionMode("s1", "danger-full-access");
    const turn = runtime.runTurn(job({ source: { platform: "desktop" }, workspace }), handle())
      .then(result => { finished = true; return result; });
    void turn.catch(error => first.reject(error));
    const deadline = setTimeout(() => { first.reject(new Error("missing live output")); last.reject(new Error("missing final output")); }, 10_000);
    // Attach handlers even if an earlier assertion fails and cleanup terminates the process.
    void last.promise.catch(() => {});
    try {
      const step = await first.promise;
      expect(step.id).toBe("live-exec");
      expect(step.result_block?.content).toContain("first output");
      expect(finished).toBe(false);
      expect(frames.some(frame => frame.state === "final")).toBe(false);
      await turn;
      expect(finished).toBe(true);
      const savedBefore = await store.loadMessages("s1");
      expect((await store.loadTranscriptDisplayPage("s1", { limit: 10 })).items.find(item => item.kind === "tool"))
        .toMatchObject({ call_id: "live-exec", tool: { status: "running" } });
      writeFileSync(gate, "");
      const final = await last.promise;
      expect(final.id).toBe(step.id);
      expect(final.error_block?.content).toContain("after turn failure");
      await runtime.stop();
      const recovered = new SqliteRuntimeStore(database);
      await recovered.start();
      try {
        expect(await recovered.loadMessages("s1")).toEqual(savedBefore);
        expect((await recovered.loadTranscriptDisplayPage("s1", { limit: 10 })).items.find(item => item.kind === "tool"))
          .toMatchObject({ call_id: "live-exec", tool: { status: "error", error_block: { content: "status: failed\nexit_code: 4" } } });
        const transcript = readFileSync(join(root, "session_transcripts", "s1.jsonl"), "utf8");
        expect(transcript).not.toContain("after turn failure");
        expect(parseTranscriptText(transcript).filter(event => event.kind === "exec_finished"))
          .toMatchObject([{ tool_call_id: "live-exec", status: "failed", exit_code: 4 }]);
      } finally { await recovered.stop(); }
      expect(modelCalls).toBe(2);
    } finally {
      clearTimeout(deadline);
      writeFileSync(gate, "");
      await turn; await runtime.stop(); await removeTemporaryRoot(root);
    }
  }, 15_000);

  for (const outcome of ["returned-error", "thrown-error", "success"] as const) {
    test(`streams ${outcome} tool content before the desktop turn finishes`, async () => {
      const text = outcome === "success" ? "fixture command completed" : "fixture command failed: 缓存目录不存在";
      const content = [{ type: "text", text }];
      const status = outcome === "success" ? "success" : "error";
      const awaitingModel = Promise.withResolvers<void>();
      const releaseModel = Promise.withResolvers<void>();
      const displayed = Promise.withResolvers<ToolStep>();
      const store = new MemoryStore();
      const tools = new ToolRegistry();
      tools.register({
        name: "exec", description: "fixture exec", input_schema: { type: "object" },
        execute: async () => {
          if (outcome === "thrown-error") throw new Error(text);
          return { content, ...(outcome === "returned-error" ? { display_status: "error" as const } : {}) };
        },
      });
      const frames: EmitRequest[] = [];
      const batches: DesktopStreamBatchRequest[] = [];
      let modelCalls = 0;
      const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
        store, tools, systemPrompt: "test",
        provider: {
          summarize,
          turn: async () => {
            if (modelCalls++ === 0) return messageFixture({
              content: [{ type: "tool_call", id: "live-result", name: "exec", arguments: { command: "fixture" } }],
              stopReason: "toolUse",
            });
            awaitingModel.resolve();
            await releaseModel.promise;
            return messageFixture({ content: [{ type: "text", text: "done" }], stopReason: "stop" });
          },
        },
        emitter: {
          emit: async request => { frames.push(request); },
          desktopStream: async batch => {
            batches.push(batch);
            for (const mutation of batch.mutations) {
              if (mutation.kind === "item_upsert"
                && mutation.item.kind === "tool" && mutation.item.tool.status === status) {
                displayed.resolve(mutation.item.tool);
              }
            }
          },
          typing: async () => undefined,
        },
      });
      await runtime.start();
      const turn = runtime.runTurn(job({ source: { platform: "desktop" } }), handle());
      const timeout = setTimeout(() => displayed.reject(new Error("missing live tool result before turn completion")), 3_000);
      try {
        const [, step] = await Promise.all([awaitingModel.promise, displayed.promise]);
        const block = status === "success" ? step.result_block : step.error_block;
        expect(block?.content).toContain(text);
        expect(status === "success" ? step.error_block : step.result_block).toBeUndefined();
        expect(frames.some(frame => frame.state === "final")).toBe(false);
        expect(batches.flatMap(batch => batch.mutations).filter(mutation => mutation.kind === "turn_updated")
          .every(mutation => mutation.state === "delta")).toBe(true);
        const saved = store.messages.flatMap(message => message.role === "tool" && Array.isArray(message.content)
          ? message.content.filter(block => block.type === "tool_result" && block.tool_call_id === "live-result") : [])[0];
        if (outcome === "thrown-error") {
          expect(saved?.is_error).toBe(true);
          expect(JSON.parse(String(saved?.content)).observed_message).toBe(text);
        } else {
          expect(saved?.content).toEqual(content);
          expect(saved?.is_error).toBeUndefined();
        }
      } finally {
        clearTimeout(timeout);
        releaseModel.resolve();
        await turn;
        await runtime.stop();
      }
    });
  }

  test("preserves tool paths on every channel while honoring result detail settings", async () => {
    const artifact = "/private/var/artifacts/report.json";
    const streamFor = async (platform: string, mode: "on" | "full"): Promise<{ detail: string; results: string[] }> => {
      const responses: AssistantMessage[] = [
        messageFixture({
          content: [{ type: "tool_call", id: "tool-1", name: "read", arguments: { path: artifact } }],
          stopReason: "toolUse",
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
        messageFixture({
          content: [{ type: "text", text: "done" }],
          stopReason: "stop",
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      ];
      const tools = new ToolRegistry();
      tools.register({
        name: "read",
        description: "read a file",
        input_schema: { type: "object", properties: { path: { type: "string" } } },
        execute: async () => ({ content: [{ type: "text", text: "ok" }] }),
      });
      const emitted: EmitRequest[] = [];
      const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
        store: new MemoryStore(),
        tools,
        provider: { summarize, turn: async () => responses.shift()! },
        emitter: { emit: async (request) => { emitted.push(request); }, typing: async () => undefined },
        systemPrompt: "test",
        display: { model: "m", contextWindowTokens: 200_000 },
      });
      await runtime.start();
      await runtime.runTurn({
        ...job(),
        source: { platform, chat_id: "s1", chat_type: "dm" },
        response_stream: { tool_use_mode: mode },
        session_key: `agent:main:${platform}:session:s1`,
      }, handle());
      await runtime.stop();
      const steps = emitted.flatMap((request) => request.tool_steps)
        .filter((item) => item?.name === "read");
      const details = new Set(steps.map((item) => String(item?.detail ?? "")));
      // Running and finished steps must agree, or the path changes under the
      // reader the moment the call completes.
      expect(details.size).toBe(1);
      return {
        detail: [...details][0]!,
        // Stream frames are cumulative, so the same finished step can appear
        // in both a delta and the terminal frame.
        results: [...new Set(steps.flatMap((item) => item?.result_block?.content ?? []))],
      };
    };

    expect(await streamFor("custom", "on")).toEqual({ detail: artifact, results: [] });
    expect((await streamFor("custom", "full")).results).toEqual([expect.stringContaining("ok")]);
    const desktop = await streamFor("desktop", "full");
    expect(desktop.detail).toBe(artifact);
    expect(desktop.results).toHaveLength(1);
    expect(desktop.results[0]).toContain("ok");
  });

  test("delivers a single final reply when the route did not request streaming", async () => {
    const emitted: EmitRequest[] = [];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store: new MemoryStore(), tools: new ToolRegistry(), systemPrompt: "test",
      provider: {
        summarize,
        turn: async request => {
          await request.onEvent?.(eventFixture("text_delta", "text-1", "partial"));
          return messageFixture({ content: [{ type: "text", text: "done" }], stopReason: "stop", usage: { input_tokens: 1, output_tokens: 1 } });
        },
      },
      emitter: { emit: async request => { emitted.push(request); }, typing: async () => undefined },
    });
    const turn = job();
    delete turn.response_stream;
    await runtime.start();
    try {
      await runtime.runTurn(turn, handle());
      expect(emitted).toEqual([expect.objectContaining({ emit_kind: "final", content: "done" })]);
    } finally { await runtime.stop(); }
  });

  test("streams a CLI turn through the runtime emitter", async () => {
    const store = new MemoryStore();
    const emitted: EmitRequest[] = [];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools: new ToolRegistry(),
      provider: {
        summarize,
        turn: async (request) => {
          await request.onEvent?.(eventFixture("text_delta", "text-1", "cli answer"));
          return messageFixture({
            content: [{ type: "text", text: "cli answer" }],
            stopReason: "stop",
            usage: { input_tokens: 1, output_tokens: 2 },
          });
        },
      },
      emitter: { emit: async (request) => { emitted.push(request); }, typing: async () => undefined },
      systemPrompt: "test",
    });
    await runtime.start();
    await runtime.runTurn({
      ...job(),
      source: { platform: "cli", chat_id: "s1", chat_type: "local" },
      session_key: "agent:main:cli:session:s1",
    }, handle());

    expect(emitted.some((request) => request.emit_kind === "stream" && request.content === "cli answer"))
      .toBe(true);
    expect(store.metrics[0]).toMatchObject({ platform: "cli", upload_owner: "device" });
    await runtime.stop();
  });

  test.each(["report.xlsx", "测试 附件.xlsx"])("persists tool state patches and records emitted files as artifacts: %s", async filename => {
    const filePath = join(tmpdir(), filename);
    const responses: AssistantMessage[] = [
      messageFixture({
        content: [{ type: "tool_call", id: "tool-1", name: "bridge", arguments: {} }],
        stopReason: "toolUse",
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
      messageFixture({
        content: [{ type: "text", text: "done" }],
        stopReason: "stop",
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    ];
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    tools.register({
      name: "bridge",
      description: "bridge",
      input_schema: { type: "object" },
      execute: async () => ({
        content: [{ type: "text", text: "created" }],
        state_patch: { browser: { session_id: "remote-1" } },
        files: [filePath],
      }),
    });
    const emitted: EmitRequest[] = [];
    const changes: string[] = [];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools,
      provider: { summarize, turn: async () => responses.shift()! },
      emitter: { emit: async (request) => { emitted.push(request); }, typing: async () => undefined },
      onSessionChanged: async (_sessionId, change) => { changes.push(change); },
      systemPrompt: "test",
    });

    await runtime.start();
    await runtime.runTurn(job(), handle());

    expect(store.statePatches).toEqual([{ browser: { session_id: "remote-1" } }]);
    expect(emitted).toContainEqual(expect.objectContaining({
      session_id: "s1",
      response_route_id: "r1",
      emit_kind: "tool",
      files: [filePath],
    }));
    expect(store.artifacts).toEqual([
      expect.objectContaining({
        turn_id: "j1",
        tool_call_id: "tool-1",
        path: filePath,
        name: filename,
      }),
    ]);
    expect(changes).toContain("artifacts");
    await runtime.stop();
  });

  test("keeps a yielded tool visually running and passes its tool call id to the handler", async () => {
    const responses: AssistantMessage[] = [
      messageFixture({
        content: [{ type: "tool_call", id: "tool-exec-1", name: "exec", arguments: { command: "sleep" } }],
        stopReason: "toolUse",
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
      messageFixture({
        content: [{ type: "text", text: "detached" }],
        stopReason: "stop",
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    ];
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    let observedToolCallId = "";
    tools.register({
      name: "exec",
      description: "exec",
      input_schema: { type: "object" },
      execute: async (_input, executionContext) => {
        observedToolCallId = executionContext.tool_call_id ?? "";
        return {
          content: [{ type: "text", text: "status: running" }],
          display_status: "running",
        };
      },
    });
    const emitted: EmitRequest[] = [];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools,
      provider: { summarize, turn: async () => responses.shift()! },
      emitter: { emit: async (request) => { emitted.push(request); }, typing: async () => undefined },
      systemPrompt: "test",
    });
    await runtime.start();
    await runtime.runTurn(job(), handle());
    expect(observedToolCallId).toBe("tool-exec-1");
    expect(JSON.stringify(store.messages)).not.toContain("display_status");
    const terminal = emitted.slice().reverse().find((request) => request.emit_kind === "stream");
    expect(terminal?.tool_steps).toContainEqual(expect.objectContaining({
      id: "tool-exec-1",
      status: "running",
    }));
    await runtime.stop();
  });

  test("records exactly one error result when tool file delivery fails", async () => {
    let secondRequestMessages: RuntimeMessage[] = [];
    let providerCalls = 0;
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    tools.register({
      name: "report",
      description: "report",
      input_schema: { type: "object" },
      execute: async () => ({ content: [{ type: "text", text: "created" }], files: ["/tmp/report.xlsx"] }),
    });
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools,
      provider: { summarize, turn: async (request) => {
        providerCalls += 1;
        if (providerCalls === 1) {
          return messageFixture({
            content: [{ type: "tool_call", id: "tool-1", name: "report", arguments: {} }],
            stopReason: "toolUse",
            usage: { input_tokens: 1, output_tokens: 1 },
          });
        }
        secondRequestMessages = request.messages;
        return messageFixture({
          content: [{ type: "text", text: "delivery failed" }],
          stopReason: "stop",
          usage: { input_tokens: 1, output_tokens: 1 },
        });
      } },
      emitter: {
        emit: async (request) => {
          if (request.emit_kind === "tool") throw new Error("upload failed");
        },
        typing: async () => undefined,
      },
      systemPrompt: "test",
    });

    await runtime.start();
    await runtime.runTurn(job(), handle());

    expect(secondRequestMessages.at(-1)?.content).toEqual([
      expect.objectContaining({ type: "tool_result", tool_call_id: "tool-1", is_error: true }),
    ]);
    expect(store.artifacts).toEqual([]);
    await runtime.stop();
  });

  test("records each successfully delivered file before a later file fails", async () => {
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    tools.register({
      name: "reports",
      description: "reports",
      input_schema: { type: "object" },
      execute: async () => ({
        content: [{ type: "text", text: "created" }],
        files: ["/tmp/first.xlsx", "/tmp/first.xlsx", "/tmp/second.xlsx"],
      }),
    });
    let providerCalls = 0;
    const delivered: string[] = [];
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools,
      provider: { summarize, turn: async () => {
        providerCalls += 1;
        return providerCalls === 1 ? messageFixture({
          content: [{ type: "tool_call", id: "tool-1", name: "reports", arguments: {} }],
          stopReason: "toolUse",
          usage: { input_tokens: 1, output_tokens: 1 },
        }) : messageFixture({
          content: [{ type: "text", text: "partial delivery reported" }],
          stopReason: "stop",
          usage: { input_tokens: 1, output_tokens: 1 },
        });
      } },
      emitter: {
        emit: async (request) => {
          if (request.emit_kind !== "tool") return;
          const path = request.files[0]!;
          delivered.push(path);
          if (path.endsWith("second.xlsx")) throw new Error("second upload failed");
        },
        typing: async () => undefined,
      },
      systemPrompt: "test",
    });

    await runtime.start();
    await runtime.runTurn(job(), handle());

    expect(delivered).toEqual(["/tmp/first.xlsx", "/tmp/second.xlsx"]);
    expect(store.artifacts).toEqual([
      expect.objectContaining({ path: "/tmp/first.xlsx", tool_call_id: "tool-1" }),
    ]);
    await runtime.stop();
  });

  test("stops stream retries after the first delivery failure and preserves the completed turn", async () => {
    const store = new MemoryStore();
    const logLines: string[] = [];
    let streamAttempts = 0;
    let finalAttempts = 0;
    let providerCalls = 0;
    const tools = new ToolRegistry();
    tools.register({
      name: "noop",
      description: "noop",
      input_schema: { type: "object" },
      execute: async () => ({ content: [{ type: "text", text: "ok" }] }),
    });
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools,
      provider: { summarize, turn: async (request) => {
        providerCalls += 1;
        await request.onEvent?.(eventFixture("text_delta", "text-1", "d"));
        await request.onEvent?.(eventFixture("text_delta", "text-1", "o"));
        if (providerCalls === 1) {
          return messageFixture({
            content: [{ type: "tool_call", id: "tool-1", name: "noop", arguments: {} }],
            stopReason: "toolUse",
            usage: { input_tokens: 2, output_tokens: 1 },
          });
        }
        await request.onEvent?.(eventFixture("text_delta", "text-1", "ne"));
        return messageFixture({
          content: [{ type: "text", text: "done" }],
          stopReason: "stop",
          usage: { input_tokens: 4, output_tokens: 1 },
        });
      } },
      emitter: {
        emit: async (request) => {
          if (request.emit_kind === "stream") streamAttempts += 1;
          if (request.emit_kind === "final") finalAttempts += 1;
          throw new Error("delivery offline");
        },
        typing: async () => undefined,
      },
      systemPrompt: "test",
      logger: createLogger("test.runtime", { write: (line) => logLines.push(line) }),
    });

    await runtime.start();
    const outcome = await runtime.runTurn(job(), handle());

    expect(outcome).toEqual(expect.objectContaining({ status: "completed", reply: "done" }));
    expect(streamAttempts).toBe(1);
    expect(finalAttempts).toBe(1);
    expect(store.messages.at(-1)).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "done" }],
    });
    const records = logLines.map((line) => JSON.parse(line));
    expect(records.filter((record) => record.message === "stream_fallback_started")).toHaveLength(1);
    expect(records.filter((record) => record.message === "stream_fallback_failed")).toHaveLength(1);
    expect(records.filter((record) => record.message === "outbound delivery failed" && record.phase === "final"))
      .toHaveLength(0);
    await runtime.stop();
  });

  test("returns an error outcome when both the provider and error reply delivery fail", async () => {
    const store = new MemoryStore();
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools: new ToolRegistry(),
      provider: { summarize, turn: async () => { throw new Error("provider offline"); } },
      emitter: {
        emit: async () => { throw new Error("delivery offline"); },
        typing: async () => undefined,
      },
      systemPrompt: "test",
    });

    await runtime.start();
    const outcome = await runtime.runTurn(job(), handle());

    expect(outcome).toEqual(expect.objectContaining({
      status: "error",
      reply: "执行失败: provider offline",
    }));
    expect(store.turnErrors).toEqual([{ turn_id: "j1", message: "执行失败: provider offline" }]);
    expect(store.messages).toEqual([{ role: "user", content: "hello", message_id: "m1" }, expect.objectContaining({ environmentContext: expect.any(Object) })]);
    expect(store.metrics.at(-1)).toEqual(expect.objectContaining({ status: "error" }));
    await runtime.stop();
  });

  test("keeps a successful turn independent from typing delivery", async () => {
    const store = new MemoryStore();
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools: new ToolRegistry(),
      provider: { summarize, turn: async () => (messageFixture({
        content: [{ type: "text", text: "done" }],
        stopReason: "stop",
        usage: { input_tokens: 1, output_tokens: 1 },
      })) },
      emitter: {
        emit: async () => undefined,
        typing: async () => { throw new Error("typing unavailable"); },
      },
      systemPrompt: "test",
    });

    await runtime.start();
    const outcome = await runtime.runTurn(job(), handle());

    expect(outcome).toEqual(expect.objectContaining({ status: "completed", reply: "done" }));
    await runtime.stop();
  });

  test.each([
    ["gemini-4-hydrogen", 65_536], ["gemini-4-argon", 32_768], ["gemini-4-carbon", 32_768],
  ] as const)("%s reserves its model output budget when compacting near the shared window", async (model, maxTokens) => {
    const store = new MemoryStore();
    store.messages = [{ role: "user", content: "a".repeat(4_000_000) }, { role: "assistant", content: "previous answer" }];
    const descriptor = loadProviderDescriptor(repositoryRoot(import.meta.dir), { AGENT_LLM_PROVIDER: "google", AGENT_LLM_MODEL: model }, { deferCredential: true });
    const budgets: number[] = [];
    const snapshot: RuntimeProviderSnapshot = { generation: 1, descriptor, provider: {
      summarize: async request => {
        budgets.push(request.maxOutputTokens);
        return { text: "checkpoint from Google", usage: { input_tokens: 1000000, output_tokens: 5 } };
      },
      turn: async request => {
        expect(request.messages.some(message => message.role === "compactionSummary" && message.summary.includes("checkpoint from Google"))).toBe(true);
        return messageFixture({ content: [{ type: "text", text: "continued" }], stopReason: "stop" });
      },
    } };
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools: new ToolRegistry(), systemPrompt: "test",
      providerManager: { acquire: () => snapshot, reconfigure: async () => snapshot },
      emitter: { emit: async () => undefined, typing: async () => undefined },
    });
    await runtime.start();
    try {
      expect(await runtime.runTurn(job(), handle())).toMatchObject({ status: "completed", reply: "continued" });
      expect(budgets).toEqual([Math.floor(maxTokens * 0.8)]);
    } finally { await runtime.stop(); }
  });

  test("Gemini sizes the next wire request using the previous turn's reported input usage", async () => {
    const descriptor = loadProviderDescriptor(repositoryRoot(import.meta.dir), { AGENT_LLM_PROVIDER: "google", GEMINI_API_KEY: "fixture" });
    const budgets: number[] = [];
    const provider = new GoogleRuntimeProvider(descriptor, async (_, init) => {
      budgets.push(JSON.parse(String(init?.body)).generationConfig.maxOutputTokens);
      return sse({ ...candidate([{ text: "answer" }], "STOP"), usageMetadata: { promptTokenCount: 875_000, candidatesTokenCount: 2 } });
    });
    const snapshot = { generation: 1, descriptor, provider };
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store: new MemoryStore(), tools: new ToolRegistry(), systemPrompt: "test",
      providerManager: { acquire: () => snapshot, reconfigure: async () => snapshot },
      emitter: { emit: async () => {}, typing: async () => {} } });
    await runtime.start();
    try {
      expect((await runtime.runTurn(job(), handle())).status).toBe("completed");
      expect((await runtime.runTurn(job({ job_id: "next", message_id: "m2", user_input: "follow up" }), handle())).status).toBe("completed");
      expect(budgets).toHaveLength(2);
      expect(budgets[0]).toBe(65_536);
      expect(budgets[1]!).toBeGreaterThan(42_000);
      expect(budgets[1]!).toBeLessThanOrEqual(42_326);
    } finally { await runtime.stop(); }
  });

  test.each(["pre_call", "overflow"] as const)("streams the %s compaction phase until the next model call", async trigger => {
    const store = new MemoryStore();
    store.messages = [{ role: "user", content: "a".repeat(120_000) }, { role: "assistant", content: "previous answer" }];
    let latestPhase: string | undefined;
    const observed: Array<string | undefined> = [];
    const samplePhase = async () => {
      // Keep the provider request in flight across a desktop stream batch.
      await Bun.sleep(40);
      observed.push(latestPhase);
    };
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools: new ToolRegistry(), systemPrompt: "test",
      contextWindowTokens: trigger === "pre_call" ? 45_000 : 100_000,
      provider: {
        summarize: async () => { await samplePhase(); return summarize(); },
        turn: async () => {
          await samplePhase();
          if (trigger === "overflow" && observed.length === 1) throw new Error("maximum context length exceeded");
          return messageFixture({ content: [{ type: "text", text: "done" }] });
        },
      },
      emitter: { emit: async () => {}, typing: async () => {}, desktopStream: async batch => {
        for (const mutation of batch.mutations) {
          if (mutation.kind === "turn_updated" && mutation.state === "delta") latestPhase = mutation.display_metrics.phase;
        }
      } },
    });
    await runtime.start();
    try {
      const outcome = await runtime.runTurn(job({ source: { platform: "desktop" } }), handle());
      expect(outcome.status).toBe("completed");
      expect(observed).toEqual(trigger === "pre_call" ? ["compacting_context", "waiting_model"]
        : ["waiting_model", "compacting_context", "waiting_model"]);
    } finally { await runtime.stop(); }
  });

  test.each(["success", "second overflow"] as const)("Gemini input overflow triggers one compacted retry: %s", async result => {
    const store = new MemoryStore();
    store.messages = [{ role: "user", content: "Archived request " + "a".repeat(90_000) },
      { role: "assistant", content: "Archived answer" }];
    const descriptor = loadProviderDescriptor(repositoryRoot(import.meta.dir), { AGENT_LLM_PROVIDER: "google", GEMINI_API_KEY: "fixture" });
    const turns: string[] = [];
    const calls: string[] = [];
    const provider = new GoogleRuntimeProvider(descriptor, async (_, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.systemInstruction.parts[0].text === SUMMARY_SYSTEM_PROMPT) {
        calls.push("summary");
        return sse(candidate([{ text: "Earlier decision" }], "STOP"));
      }
      calls.push("turn");
      turns.push(JSON.stringify(body.contents));
      if (turns.length === 1 || result === "second overflow") return googleHttpError(400, "INVALID_ARGUMENT", inputOverflowMessage);
      return sse(candidate([{ text: "recovered" }], "STOP"));
    });
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools: new ToolRegistry(), provider,
      systemPrompt: "test", contextWindowTokens: 100_000, emitter: { emit: async () => {}, typing: async () => {} } });
    await runtime.start();
    try {
      const outcome = await runtime.runTurn(job(), handle());
      expect(calls).toEqual(["turn", "summary", "turn"]);
      expect(turns[0]).toContain("Archived request");
      expect(turns[1]).not.toContain("Archived request");
      expect(turns[1]).toContain("Earlier decision");
      expect(turns[1]).toContain("hello");
      expect(turns[1]!.length).toBeLessThan(turns[0]!.length);
      if (result === "success") expect(outcome).toMatchObject({ status: "completed", reply: "recovered" });
      else expect(outcome).toMatchObject({ status: "error", reply: expect.stringContaining(inputOverflowMessage) });
    } finally { await runtime.stop(); }
  });

  test.each(["short", "oversized"])("overflow compaction keeps the request with the Skill (%s)", async (size) => {
    const store = new MemoryStore();
    store.messages = [
      ...["old-1", "old-2", "old-3"].flatMap((label): RuntimeMessage[] => [
        { role: "user", content: `${label} request ${"u".repeat(24_000)}` },
        { role: "assistant", content: [{ type: "text", text: `${label} answer ${"a".repeat(24_000)}` }] },
      ]),
    ];
    let providerCalls = 0;
    let summaryCalls = 0;
    let turnPrefix = "";
    let retriedMessages: RuntimeMessage[] = [];
    const task = "/report preserve the exact columns";
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools: new ToolRegistry(),
      contextWindowTokens: 100_000,
      resolveInvokedSkill: async name => ({ name, root: "/skills/report", content: "Required columns\n".repeat(size === "short" ? 1 : 5_000) }),
      provider: {
        summarize: async request => {
          summaryCalls += 1;
          if (request.kind === "midturn") turnPrefix = String(request.messages[0]?.content);
          return { text: "preserved old decision", usage: { input_tokens: 20, output_tokens: 5 } };
        },
        turn: async (request) => {
          providerCalls += 1;
          if (providerCalls === 1) throw new Error("maximum context length exceeded");
          retriedMessages = request.messages;
          return messageFixture({
            content: [{ type: "text", text: "recovered" }],
            stopReason: "stop",
            usage: { input_tokens: 10, output_tokens: 2 },
          });
        },
      },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
    });
    await runtime.start();
    const outcome = await runtime.runTurn(job({ user_input: task }), handle());
    expect(outcome).toEqual(expect.objectContaining({ status: "completed", reply: "recovered" }));
    expect(providerCalls).toBe(2);
    expect(summaryCalls).toBe(size === "short" ? 1 : 2);
    expect(JSON.stringify(retriedMessages)).toContain("preserved old decision");
    const original = retriedMessages.find(m => m.role === "user" && m.message_id === "m1");
    const keptOrSummarized = size === "short" ? original?.content : turnPrefix;
    expect(keptOrSummarized).toContain(`</skill_content>\n\n${task}`);
    expect(store.replacements.some((messages) => JSON.stringify(messages).includes("preserved old decision"))).toBe(true);
    expect(store.metrics.at(-1)).toEqual(expect.objectContaining({
      api_calls: providerCalls + summaryCalls, input_tokens: 10 + 20 * summaryCalls, output_tokens: 2 + 5 * summaryCalls,
    }));
    await runtime.stop();
  });

  // Retry exhaustion (including empty summaries) is covered with the injected wait in context.test.ts.
  test.each(["hard", "soft"])("preserves history when summarization fails at the %s threshold", async threshold => {
    const store = new MemoryStore();
    store.messages = threshold === "hard" ? ["old-1", "old-2", "old-3"].flatMap((label): RuntimeMessage[] => [
      { role: "user", content: `${label} request ${"x".repeat(24_000)}` },
      { role: "assistant", content: [{ type: "text", text: `${label} answer ${"y".repeat(24_000)}` }] },
    ]) : [
      { role: "user", content: `old request ${"x".repeat(464_000)}` },
      { role: "assistant", content: [{ type: "text", text: `old answer ${"y".repeat(464_000)}` }] },
      { role: "user", content: "recent request" },
      { role: "assistant", content: [{ type: "text", text: "recent answer" }] },
    ];
    let providerCalls = 0;
    let summaryCalls = 0;
    const original = structuredClone(store.messages);
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools: new ToolRegistry(),
      contextWindowTokens: threshold === "hard" ? 1_000 : 256_000,
      provider: {
        summarize: async () => {
          summaryCalls += 1;
          throw new Error("summary offline");
        },
        turn: async () => {
          providerCalls += 1;
          throw new Error("turn must not be called");
        },
      },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
    });
    await runtime.start();
    const outcome = await runtime.runTurn(job(), handle());
    expect(outcome.status).toBe("error");
    expect(outcome.reply).toContain("无法安全完成压缩");
    expect(outcome.reply).toContain("summary offline");
    expect(summaryCalls).toBe(1);
    expect(providerCalls).toBe(0);
    expect(store.replacements).toHaveLength(0);
    expect(store.messages.slice(0, original.length)).toEqual(original);
    expect(store.metrics.at(-1)).toEqual(expect.objectContaining({ api_calls: 1 }));
    await runtime.stop();
  });

  test("closes remaining tool calls when cancellation arrives between dispatches", async () => {
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    const controller = new AbortController();
    const runHandle: RuntimeHandle = {
      signal: controller.signal,
      cancelled: false,
      drainSteering: () => [],
      registerProcess: () => () => undefined,
    };
    tools.register({
      name: "first", description: "first", input_schema: { type: "object", properties: {} },
      execute: async () => {
        controller.abort(new DOMException("Aborted", "AbortError"));
        return { content: [{ type: "text", text: "first completed" }] };
      },
    });
    tools.register({
      name: "second", description: "second", input_schema: { type: "object", properties: {} },
      execute: async () => { throw new Error("must not run"); },
    });
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store, tools,
      provider: { summarize, turn: async () => (messageFixture({
        content: [
          { type: "tool_call", id: "t1", name: "first", arguments: {} },
          { type: "tool_call", id: "t2", name: "second", arguments: {} },
        ],
        stopReason: "toolUse", usage: { input_tokens: 1, output_tokens: 1 },
      })) },
      emitter: { emit: async () => undefined, typing: async () => undefined }, systemPrompt: "test",
    });
    await runtime.start();
    const outcome = await runtime.runTurn(job(), runHandle);
    expect(outcome.status).toBe("cancelled");
    expect(store.messages.slice(-2).map(message => message.content)).toEqual([
      [expect.objectContaining({ type: "tool_result", tool_call_id: "t1" })],
      [expect.objectContaining({ type: "tool_result", tool_call_id: "t2", is_error: true })],
    ]);
    await runtime.stop();
  });

  test("finishes the whole tool batch before delivering a desktop steering message with its attachments", async () => {
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    const queue: ReturnType<RuntimeHandle["drainSteering"]> = [];
    const executed: string[] = [];
    const requests: RuntimeProviderRequest[] = [];
    const blocks = [
      { type: "local_file", attachment_id: "a", turn_id: "j1", name: "photo.png", path: "/tmp/photo.png", size_bytes: 3, media_type: "image/png" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "YWJj" } },
    ];
    for (const name of ["first", "second"]) tools.register({
      name, description: name, input_schema: { type: "object", properties: {} },
      execute: async () => {
        executed.push(name);
        if (name === "first") queue.push({ text: "", message_id: "m", client_message_id: "client", user_content_blocks: blocks });
        return { content: [{ type: "text", text: name }] };
      },
    });
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools,
      provider: { summarize, turn: async request => {
        requests.push(request);
        return requests.length === 1
          ? messageFixture({ content: ["first", "second"].map(name => ({ type: "tool_call", id: name, name, arguments: {} })), stopReason: "toolUse" })
          : messageFixture({ content: [{ type: "text", text: "done" }] });
      } },
      emitter: { emit: async () => undefined, typing: async () => undefined }, systemPrompt: "test",
    });
    await runtime.start();
    try {
      const outcome = await runtime.runTurn(job(), { ...handle(), drainSteering: () => queue.splice(0) });
      expect(outcome.status).toBe("completed");
      expect(executed).toEqual(["first", "second"]);
      expect(requests).toHaveLength(2);
      expect(requests[1]!.messages.slice(-3)).toMatchObject([
        { role: "tool", content: [{ tool_call_id: "first" }] }, { role: "tool", content: [{ tool_call_id: "second" }] },
        { role: "user", message_id: "m", client_message_id: "client", content: blocks },
      ]);
      expect(store.messageReasons.filter(reason => reason === "steering")).toHaveLength(1);
    } finally { await runtime.stop(); }
  });

  test.each([false, true])("continues the same turn for steering during a final response (streamed: %s)", async streamed => {
    const store = new MemoryStore();
    const queue: ReturnType<RuntimeHandle["drainSteering"]> = [];
    const batches: DesktopStreamBatchRequest[] = [];
    const requests: RuntimeProviderRequest[] = [];
    const runHandle: RuntimeHandle = { ...handle(), drainSteering: () => queue.splice(0) };
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store, tools: new ToolRegistry(), systemPrompt: "test",
      provider: { summarize, turn: async request => {
        requests.push(request);
        expect(batches.flatMap(b => b.mutations).some(m => m.kind === "turn_updated" && m.state === "final")).toBe(false);
        expect(store.metrics).toEqual([]);
        const text = requests.length === 1 ? "原回答" : "已处理补充指令";
        if (streamed) {
          const id = `answer-${requests.length}`;
          await request.onEvent?.(eventFixture("text_start", id));
          await request.onEvent?.(eventFixture("text_delta", id, text));
          await request.onEvent?.(eventFixture("text_end", id));
        }
        if (requests.length === 1) {
          queue.push({ text: "先检查原因" }, { text: "  " }, { text: "然后解释" });
        }
        return messageFixture({ id: `answer-${requests.length}`, content: [{ type: "text", text }], usage: { input_tokens: 3, output_tokens: 2 } });
      } },
      emitter: {
        emit: async () => {},
        desktopStream: async batch => { batches.push(batch); },
        typing: async () => undefined,
      },
    });
    await runtime.start();
    try {
      const outcome = await runtime.runTurn(job({ source: { platform: "desktop" } }), runHandle);
      expect(outcome).toMatchObject({ status: "completed", reply: "已处理补充指令", input_tokens: 6, output_tokens: 4 });
      expect(requests).toHaveLength(2);
      expect(requests[1]!.messages.slice(-3)).toEqual([
        expect.objectContaining({ role: "assistant", content: [{ type: "text", text: "原回答" }] }),
        { role: "user", content: "先检查原因" },
        { role: "user", content: "然后解释" },
      ]);
      expect(store.messages.slice(-4)).toEqual([
        ...requests[1]!.messages.slice(-3),
        expect.objectContaining({ role: "assistant", content: [{ type: "text", text: "已处理补充指令" }] }),
      ]);
      expect(new Set(store.messageTurnIds)).toEqual(new Set(["j1"]));
      expect(store.messageReasons.filter(reason => reason === "steering")).toHaveLength(2);
      expect(store.metrics).toHaveLength(1);
      expect(store.metrics[0]).toMatchObject({ input_tokens: 6, output_tokens: 4, api_calls: 2 });
      const mutations = batches.flatMap(b => b.mutations);
      expect(mutations.at(-1)).toMatchObject({ kind: "turn_updated", state: "final" });
      const items = new Map(mutations.flatMap(m => m.kind === "item_upsert" ? [[m.item.id, m.item] as const] : []));
      expect([...items.values()]).toMatchObject([
        { id: "answer-1:0", kind: "text", text: "原回答", presentation: "process", status: "completed" },
        { id: "answer-2:0", kind: "text", text: "已处理补充指令", presentation: "final", status: "completed" },
      ]);
      expect(queue).toEqual([]);
    } finally { await runtime.stop(); }
  });

  test.each(["empty", "blank", "limit", "repeated_limit", "cancel", "error", "returned_error", "returned_aborted"] as const)(
    "does not extend the turn for steering at the %s boundary", async scenario => {
      const store = new MemoryStore();
      const queue: ReturnType<RuntimeHandle["drainSteering"]> = [];
      const controller = new AbortController();
      const runHandle: RuntimeHandle = { ...handle(), signal: controller.signal, drainSteering: () => queue.splice(0) };
      let providerCalls = 0;
      const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
        store, tools: new ToolRegistry(), systemPrompt: "test", maxSteps: scenario === "limit" ? 1 : scenario === "repeated_limit" ? 2 : 3,
        provider: { summarize, turn: async () => {
          providerCalls += 1;
          if (scenario !== "empty") queue.push({ text: scenario === "blank" ? "  " : "补充指令" });
          if (scenario === "cancel") controller.abort();
          if (scenario === "error") throw new RuntimeProviderError("provider failed", "test", "test", false);
          return messageFixture({
            content: [{ type: "text", text: "原回答" }],
            stopReason: scenario === "returned_error" ? "error" : scenario === "returned_aborted" ? "aborted" : "stop",
          });
        } },
        emitter: { emit: async () => undefined, typing: async () => undefined },
      });
      await runtime.start();
      try {
        const outcome = await runtime.runTurn(job(), runHandle);
        expect(providerCalls).toBe(scenario === "repeated_limit" ? 2 : 1);
        expect(outcome.status).toBe(scenario === "cancel" ? "cancelled" : scenario === "error" ? "error" : "completed");
        expect(store.messageReasons.filter(reason => reason === "steering")).toHaveLength(scenario === "repeated_limit" ? 1 : 0);
        expect(queue).toEqual(scenario === "empty" || scenario === "blank" ? [] : [{ text: "补充指令" }]);
        expect(store.metrics).toHaveLength(1);
      } finally { await runtime.stop(); }
    },
  );

  test("returns the compatible continuation message at the step limit", async () => {
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    tools.register({
      name: "loop", description: "loop", input_schema: { type: "object", properties: {} },
      execute: async () => ({ content: [{ type: "text", text: "again" }] }),
    });
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store, tools, maxSteps: 1,
      provider: { summarize, turn: async () => (messageFixture({
        content: [{ type: "tool_call", id: "t1", name: "loop", arguments: {} }],
        stopReason: "toolUse", usage: { input_tokens: 1, output_tokens: 1 },
      })) },
      emitter: { emit: async () => undefined, typing: async () => undefined }, systemPrompt: "test",
    });
    await runtime.start();
    const outcome = await runtime.runTurn(job(), handle());
    expect(outcome).toEqual(expect.objectContaining({
      status: "completed", reply: "本轮已达到最大步骤，请发送下一条消息继续。",
    }));
    expect(store.messages.at(-1)).toMatchObject({
      role: "assistant", content: [{ type: "text", text: "本轮已达到最大步骤，请发送下一条消息继续。" }],
    });
    await runtime.stop();
  });

  test("retries retryable provider errors three times but stops non-retryable errors immediately", async () => {
    const run = async (retryable: boolean): Promise<{
      calls: number;
      contexts: number;
      snapshots: number;
      turnErrors: Array<{ turn_id: string; message: string }>;
      outcome: Awaited<ReturnType<TypeScriptAgentRuntime["runTurn"]>>;
    }> => {
      const store = new MemoryStore();
      let calls = 0;
      let snapshots = 0;
      const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
        store, tools: new ToolRegistry(),
        skillSnapshot: () => {
          snapshots += 1;
          return { names: [], prompt: "", modules: {} };
        },
        provider: {
          summarize,
          turn: async () => {
            calls += 1;
            throw new RuntimeProviderError(
              retryable ? "service unavailable" : "invalid authentication",
              "kimi_coding",
              retryable ? "服务暂时异常" : "认证错误",
              retryable,
              retryable ? 503 : 401,
            );
          },
        },
        emitter: { emit: async () => undefined, typing: async () => undefined }, systemPrompt: "test",
      });
      await runtime.start();
      const outcome = await runtime.runTurn(job(), handle());
      await runtime.stop();
      return { calls, contexts: store.turnContexts.length, snapshots, turnErrors: store.turnErrors, outcome };
    };
    const retryable = await run(true);
    expect(retryable.calls).toBe(3);
    expect(retryable.contexts).toBe(1);
    expect(retryable.snapshots).toBe(1);
    expect(retryable.outcome.reply).toBe("执行失败: kimi_coding (HTTP 503): service unavailable");
    expect(retryable.turnErrors).toEqual([{ turn_id: "j1", message: retryable.outcome.reply }]);
    const fatal = await run(false);
    expect(fatal.calls).toBe(1);
    expect(fatal.contexts).toBe(1);
    expect(fatal.snapshots).toBe(1);
    expect(fatal.outcome.reply).toBe("执行失败: kimi_coding (HTTP 401): invalid authentication");
  });

  test("reports a cloud authentication failure once and blocks the invalid revision on later turns", async () => {
    const store = new MemoryStore();
    const revision = "d".repeat(64);
    const environment: Record<string, string> = {
      LXE_MANAGED_LLM_INVALID_REVISION: "",
    };
    let calls = 0;
    const failures: string[] = [];
    const snapshot: RuntimeProviderSnapshot = {
      generation: 1,
      descriptor: {
        name: "deepseek",
        model: "deepseek-v4-flash",
        apiStyle: "anthropic_messages",
        credentialSource: "cloud",
        credentialRevision: revision,
        baseURL: "https://api.deepseek.test",
        apiKey: "managed-secret",
        maxTokens: 4_096,
        defaultHeaders: {},
        thinkingStyle: "provider-managed",
        thinkingLevels: ["off", "low", "high", "max"],
        thinkingDefault: "low",
        thinkingEnabled: true,
        thinkingEffort: "low",
        thinkingDisplay: "omitted",
        contextWindowTokens: 1_000_000,
        requestIdleTimeoutMs: 1_000,
      },
      provider: {
        summarize,
        turn: async () => {
          calls += 1;
          throw new RuntimeProviderError(
            "invalid authentication",
            "deepseek",
            "认证失败",
            false,
            401,
          );
        },
      },
    };
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools: new ToolRegistry(),
      providerManager: { acquire: () => snapshot, reconfigure: async () => snapshot },
      environment,
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
      onManagedLlmAuthenticationFailure: (_provider, _model, failedRevision) => {
        failures.push(failedRevision);
        environment.LXE_MANAGED_LLM_INVALID_REVISION = failedRevision;
      },
    });
    await runtime.start();
    expect((await runtime.runTurn(job(), handle())).status).toBe("error");
    expect((await runtime.runTurn({
      ...job(), job_id: "j2", message_id: "m2",
    }, handle())).status).toBe("error");
    await runtime.stop();

    expect(calls).toBe(1);
    expect(store.metrics[0]?.credential_source).toBe("company");
    expect(failures).toEqual([revision]);
  });

  test("does not invalidate a cloud credential for permission-shaped 401 errors", async () => {
    const store = new MemoryStore();
    const revision = "e".repeat(64);
    const failures: string[] = [];
    const snapshot: RuntimeProviderSnapshot = {
      generation: 1,
      descriptor: {
        name: "deepseek",
        model: "deepseek-v4-flash",
        apiStyle: "anthropic_messages",
        credentialSource: "cloud",
        credentialRevision: revision,
        baseURL: "https://api.deepseek.test",
        apiKey: "managed-secret",
        maxTokens: 4_096,
        defaultHeaders: {},
        thinkingStyle: "provider-managed",
        thinkingLevels: ["off", "low", "high", "max"],
        thinkingDefault: "low",
        thinkingEnabled: true,
        thinkingEffort: "low",
        thinkingDisplay: "omitted",
        contextWindowTokens: 1_000_000,
        requestIdleTimeoutMs: 1_000,
      },
      provider: {
        summarize,
        turn: async () => {
          throw new RuntimeProviderError(
            "model access denied",
            "deepseek",
            "权限错误",
            false,
            401,
          );
        },
      },
    };
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools: new ToolRegistry(),
      providerManager: { acquire: () => snapshot, reconfigure: async () => snapshot },
      environment: { LXE_MANAGED_LLM_INVALID_REVISION: "" },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
      onManagedLlmAuthenticationFailure: (_provider, _model, failedRevision) => {
        failures.push(failedRevision);
      },
    });
    await runtime.start();
    expect((await runtime.runTurn(job(), handle())).status).toBe("error");
    await runtime.stop();

    expect(failures).toEqual([]);
  });

  test("creates distinct zero-based wire attempts for retries and later agent steps", async () => {
    const store = new MemoryStore();
    const tools = new ToolRegistry();
    tools.register({
      name: "echo",
      description: "echo",
      input_schema: { type: "object", properties: {} },
      execute: async () => ({ content: [{ type: "text", text: "ok" }] }),
    });
    const attempts: Array<{ step: number; attempt: number }> = [];
    let calls = 0;
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
      store,
      tools,
      provider: {
        summarize,
        turn: async () => {
          calls += 1;
          if (calls === 1) {
            throw new RuntimeProviderError("retry", "custom", "temporary", true, 503);
          }
          if (calls === 2) {
            return messageFixture({
              content: [{ type: "tool_call", id: "tool-1", name: "echo", arguments: {} }],
              stopReason: "toolUse",
              usage: { input_tokens: 1, output_tokens: 1 },
            });
          }
          return messageFixture({
            content: [{ type: "text", text: "done" }],
            stopReason: "stop",
            usage: { input_tokens: 1, output_tokens: 1 },
          });
        },
      },
      wireTraceController: {
        startTurn: () => ({
          startProviderAttempt: (context) => {
            attempts.push({ step: context.step, attempt: context.attempt });
            return {
              requestStart: () => undefined,
              responseStart: () => undefined,
              event: () => undefined,
              parseError: () => undefined,
              end: () => undefined,
            };
          },
        }),
      },
      emitter: { emit: async () => undefined, typing: async () => undefined },
      systemPrompt: "test",
    });
    await runtime.start();
    const outcome = await runtime.runTurn(job(), handle());
    expect(outcome).toEqual(expect.objectContaining({ status: "completed", reply: "done" }));
    expect(attempts).toEqual([
      { step: 0, attempt: 1 },
      { step: 0, attempt: 2 },
      { step: 1, attempt: 1 },
    ]);
    await runtime.stop();
  });
});

test.each(["cancel", "server-delay-too-long"] as const)("does not send another model request after %s during recovery", async mode => {
  const store = new MemoryStore();
  const controller = new AbortController();
  let calls = 0;
  const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
    store, tools: new ToolRegistry(), systemPrompt: "test",
    provider: { summarize, turn: async () => {
      calls++;
      if (mode === "cancel") setTimeout(() => controller.abort(), 20);
      throw new RuntimeProviderError("Ramp traffic more slowly", "openai", "限流", true, 429, false,
        { retryAfterMs: mode === "cancel" ? 30_000 : 61_000 });
    } },
    emitter: { emit: async () => undefined, typing: async () => undefined },
  });
  await runtime.start();
  try {
    const result = await runtime.runTurn(job(), { ...handle(), signal: controller.signal });
    expect(calls).toBe(1);
    expect(result.status).toBe(mode === "cancel" ? "cancelled" : "error");
    if (mode !== "cancel") {
      expect(result.reply).toContain("Ramp traffic more slowly");
      expect(result.reply).toContain("retry_after_ms: 61000");
      expect(store.turnErrors[0]?.message).toBe(result.reply);
    }
  } finally { await runtime.stop(); }
});

test("accounts failed attempts once and isolates their streamed text from the retry", async () => {
  const store = new MemoryStore();
  const emitted: EmitRequest[] = [];
  const messageIds: string[] = [];
  let calls = 0;
  const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
    store, tools: new ToolRegistry(), systemPrompt: "test",
    provider: { summarize, turn: async (request) => {
      if (calls) expect(JSON.stringify(request.messages)).not.toContain("failed prefix");
      const a = new AssistantMessageAccumulator({ name: "openai", model: "gpt-6-astra", apiStyle: "openai_responses" }, request.onEvent);
      messageIds.push(a.message.id);
      const textIndex = a.startText();
      calls++;
      a.append(textIndex, calls === 1 ? "failed prefix" : "good answer");
      a.usage({ input_tokens: calls === 1 ? 3 : 5, output_tokens: 2, status: "partial" });
      if (calls === 1) {
        const error = new RuntimeProviderError("connection reset", "openai", "transport", true);
        a.fail("error", error); await a.drain(); throw error;
      }
      a.usage({ status: "complete" });
      const result = a.complete("stop"); await a.drain(); return result;
    } },
    emitter: { emit: async (value) => { emitted.push(value); }, typing: async () => undefined },
  });
  await runtime.start();
  const result = await runtime.runTurn(job(), handle());
  await runtime.stop();
  expect(result).toMatchObject({ status: "completed", reply: "good answer", input_tokens: 8, output_tokens: 4 });
  expect(calls).toBe(2);
  expect(new Set(messageIds).size).toBe(2);
  expect(store.metrics[0]).toMatchObject({ input_tokens: 8, output_tokens: 4, api_calls: 2 });
  expect(store.messages.filter(m => m.role === "assistant").map(m => m.content)).toEqual([
    [{ type: "text", text: "failed prefix", contentIndex: 0 }], [{ type: "text", text: "good answer" }],
  ]);
  expect(store.messageReasons.filter(reason => reason === "assistant_partial")).toHaveLength(1);
  const terminal = emitted.filter((e) => e.emit_kind === "stream" && e.state === "final").at(-1);
  expect(terminal?.content).toBe("good answer");
  if (terminal?.emit_kind !== "stream") throw new Error("Missing terminal stream");
  expect(terminal.process_parts.filter((p) => p.type === "text").map((p) => p.status)).toEqual(["error", "completed"]);
});

test.each(["mixed", "empty"] as const)("saves only visible blocks from an interrupted %s reply", async scenario => {
  const store = new MemoryStore();
  const mixed = scenario === "mixed";
  const failed = messageFixture({ stopReason: "error", content: [
    { type: "text", text: mixed ? "first" : "", textSignature: "text-signature" },
    { type: "tool_call", id: "unfinished", name: "orders" },
    { type: "thinking", thinking: mixed ? "checking" : "", thinkingSignature: "thinking-signature" },
    { type: "thinking", thinking: "", redacted: mixed, thinkingSignature: "opaque" },
    { type: "thinking", thinking: "" },
  ] });
  const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools: new ToolRegistry(), systemPrompt: "test",
    provider: { summarize, turn: async request => {
      await request.onEvent?.({ type: "error", reason: "error", error: failed });
      throw new RuntimeProviderError("connection lost", "test", "transport", false);
    } },
    emitter: { emit: async () => {}, typing: async () => {} },
  });
  await runtime.start();
  try {
    expect((await runtime.runTurn(job(), handle())).status).toBe("error");
    const partials = store.messages.filter((_, index) => store.messageReasons[index] === "assistant_partial");
    expect(partials.map(message => message.content)).toEqual(mixed ? [[
      { type: "text", text: "first", textSignature: "text-signature", contentIndex: 0 },
      { type: "thinking", thinking: "checking", thinkingSignature: "thinking-signature", contentIndex: 2 },
      { type: "thinking", thinking: "", redacted: true, thinkingSignature: "opaque", contentIndex: 3 },
    ]] : []);
  } finally { await runtime.stop(); }
});

test.each(["error", "aborted"] as const)("archives streamed reasoning and text on %s and omits both on resume and fork", async reason => {
  const root = mkdtempSync(join(tmpdir(), "lxe-partial-"));
  const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"));
  const controller = new AbortController();
  const tools = new ToolRegistry();
  tools.register({ name: "orders", description: "test", input_schema: { type: "object" },
    execute: async () => ({ content: [{ type: "text", text: "20 orders" }] }) });
  let calls = 0;
  const subsequentRequests: RuntimeMessage[][] = [];
  const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools, systemPrompt: "test",
    emitter: { emit: async () => {}, typing: async () => {} },
    provider: { summarize, turn: async request => {
      calls++;
      if (calls === 1) return messageFixture({ stopReason: "toolUse", content: [
        { type: "tool_call", id: "list-orders", name: "orders", arguments: {} },
      ] });
      if (calls === 2) {
        const stream = new AssistantMessageAccumulator({ name: "test", model: "test", apiStyle: "openai_responses" }, request.onEvent);
        stream.append(stream.startThinking(), "private reasoning");
        const index = stream.startText();
        stream.append(index, "unfinished ");
        stream.append(index, "summary");
        stream.startTool({ id: "unfinished-tool", name: "orders" });
        if (reason === "aborted") controller.abort();
        const error = reason === "aborted" ? controller.signal.reason
          : new RuntimeProviderError("connection lost", "test", "transport", false);
        stream.fail(reason, error);
        await stream.drain();
        throw error;
      }
      subsequentRequests.push(request.messages);
      return messageFixture({ content: [{ type: "text", text: "continued" }] });
    } },
  });
  await runtime.start();
  try {
    await store.ensureSession({ session_id: "s1", workspace, source: {} });
    const result = await runtime.runTurn(job(), { ...handle(), signal: controller.signal, cancelReason: "user_stop" });
    expect(result.status).toBe(reason === "aborted" ? "cancelled" : "error");
    await runtime.stop(); await runtime.start();
    const branch = await store.forkSession("s1", "j1");
    for (const id of ["s1", String(branch.session_id)]) {
      const readTranscript = () => parseTranscriptText(readFileSync(join(root, "session_transcripts", id + ".jsonl"), "utf8"));
      const partial = readTranscript().filter(entry => entry.reason === "assistant_partial");
      expect(partial).toHaveLength(1);
      expect(partial[0]?.message).toMatchObject({ stopReason: reason, content: [
        { type: "thinking", thinking: "private reasoning", contentIndex: 0 },
        { type: "text", text: "unfinished summary", contentIndex: 1 },
      ] });
      expect(JSON.stringify(partial)).not.toContain("unfinished-tool");
      expect((await runtime.runTurn(job({ session_id: id, job_id: "continue-" + id, message_id: "m2", user_input: "continue" }), handle())).status).toBe("completed");
      expect(readTranscript().filter(entry => entry.reason === "assistant_partial")).toEqual(partial);
    }
    expect(subsequentRequests).toHaveLength(2);
    for (const request of subsequentRequests) {
      const body = JSON.stringify(request);
      expect(body).toContain("20 orders");
      expect(body).not.toContain("private reasoning");
      expect(body).not.toContain("unfinished summary");
      expect(body).not.toContain("unfinished-tool");
      expect(body.includes("<turn_aborted>")).toBe(reason === "aborted");
    }
  } finally { await runtime.stop(); await removeTemporaryRoot(root); }
});

test("a native Gemini turn executes a tool, returns its result and replays the signed exchange after restart", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-google-transcript-"));
  const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"));
  const tools = new ToolRegistry();
  const executions: string[] = [];
  tools.register({ name: "lookup", description: "Look up a product", input_schema: { type: "object", properties: { sku: { type: "string" } } },
    execute: async input => { executions.push(String(input.sku)); return { content: [{ type: "text", text: "SKU available" }] }; },
  });
  const descriptor = loadProviderDescriptor(repositoryRoot(import.meta.dir), { AGENT_LLM_PROVIDER: "google", GEMINI_API_KEY: "fixture" });
  const call = { id: "lookup-1", name: "lookup", args: { sku: "123" } };
  const requests: JsonObject[] = [];
  const provider = new GoogleRuntimeProvider(descriptor, async (_, init) => {
    requests.push(JSON.parse(String(init?.body)));
    const parts = requests.length === 1 ? [{ text: "", thoughtSignature: "sig-empty" }, { functionCall: call, thoughtSignature: "sig-call" }]
      : [{ text: "SKU is available" }];
    return new Response("data: " + JSON.stringify({ candidates: [{ content: { parts }, finishReason: "STOP" }] }) + "\n\n",
      { headers: { "content-type": "text/event-stream" } });
  });
  const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools, provider, systemPrompt: "test",
    emitter: { emit: async () => undefined, typing: async () => undefined } });
  await runtime.start();
  try {
    await store.ensureSession({ session_id: "s1", source: {}, workspace });
    expect(await runtime.runTurn(job(), handle())).toMatchObject({ status: "completed", reply: "SKU is available" });
    expect(executions).toEqual(["123"]);
    await runtime.stop(); await runtime.start();
    expect(await runtime.runTurn(job({ job_id: "second", message_id: "m2", user_input: "recall" }), handle()))
      .toMatchObject({ status: "completed" });
    expect(requests).toHaveLength(3);
    for (const body of requests.slice(1)) {
      expect(body.contents).toContainEqual({ role: "model", parts: [
        { text: "", thoughtSignature: "sig-empty" }, { functionCall: call, thoughtSignature: "sig-call" },
      ] });
      expect(body.contents).toContainEqual({ role: "user", parts: [
        { functionResponse: { id: call.id, name: call.name, response: { output: "SKU available" } } },
      ] });
    }
  } finally { await runtime.stop(); await removeTemporaryRoot(root); }
});

test("does not execute or synthesize results for truncated tool drafts", async () => {
  const store = new MemoryStore();
  const tools = new ToolRegistry();
  let executions = 0;
  tools.register({ name: "dangerous", description: "test", input_schema: { type: "object" }, execute: async () => { executions++; return { content: [] }; } });
  const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
    store, tools, systemPrompt: "test",
    provider: { summarize, turn: async () => messageFixture({ stopReason: "length", content: [
      { type: "text", text: "partial answer" }, { type: "tool_call", id: "call", name: "dangerous" },
    ] }) },
    emitter: { emit: async () => undefined, typing: async () => undefined },
  });
  await runtime.start();
  const result = await runtime.runTurn(job(), handle());
  await runtime.stop();
  expect(result).toMatchObject({ status: "completed", reply: "partial answer" });
  expect(executions).toBe(0);
  expect(store.messages.some((m) => m.role === "tool")).toBe(false);
});

test("Gemini CONTINUATION with a tool call preserves text without executing or replaying the call", async () => {
  const store = new MemoryStore();
  const tools = new ToolRegistry();
  let executions = 0;
  tools.register({ name: "lookup", description: "Look up a product", input_schema: { type: "object" },
    execute: async () => { executions++; return { content: [] }; } });
  const descriptor = loadProviderDescriptor(repositoryRoot(import.meta.dir), { AGENT_LLM_PROVIDER: "google", GEMINI_API_KEY: "fixture" });
  const turns: string[] = [];
  const provider = new GoogleRuntimeProvider(descriptor, async (_, init) => {
    turns.push(JSON.stringify(JSON.parse(String(init?.body)).contents));
    return turns.length === 1
      ? sse(candidate([{ text: "partial answer" }, { functionCall: { id: "unexecuted", name: "lookup", args: {} } }], "CONTINUATION", "token-1"))
      : sse(candidate([{ text: "next answer" }], "STOP"));
  });
  const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools, provider, systemPrompt: "test",
    emitter: { emit: async () => {}, typing: async () => {} } });
  await runtime.start();
  try {
    expect(await runtime.runTurn(job(), handle())).toMatchObject({ status: "completed", reply: "partial answer" });
    expect(turns).toHaveLength(1);
    expect(store.messages.at(-1)).toMatchObject({ role: "assistant", stopReason: "length", rawStopReason: "CONTINUATION" });
    expect(await runtime.runTurn(job({ job_id: "next", message_id: "m2", user_input: "follow up" }), handle()))
      .toMatchObject({ status: "completed", reply: "next answer" });
    expect(turns).toHaveLength(2);
    expect(turns[1]).toContain("partial answer");
    expect(turns[1]).not.toContain("unexecuted");
    expect(executions).toBe(0);
  } finally { await runtime.stop(); }
});

test("request anchors survive restart and power next-request display without summary usage", async () => {
  const { requestContextTokenEstimate } = await import("../../src/engine/context");
  const { normalizeTranscriptMessages } = await import("../../src/state/transcript");
  const store = new MemoryStore();
  const requests: RuntimeProviderRequest[] = [];
  const emitted: EmitRequest[] = [];
  const makeRuntime = () => new TypeScriptAgentRuntime({ permissionPolicy,
    store, tools: new ToolRegistry(), systemPrompt:"stable",
    display: { model:"", contextWindowTokens:256000 },
    provider: {
      summarize,
      turn: async request => {
        requests.push({...request, messages:structuredClone(request.messages)});
        return messageFixture({content:[{type:"text",text:"answer"}],stopReason:"stop",
          usage:{input_tokens:8000,output_tokens:900,cache_read_input_tokens:2000}});
      },
    },
    emitter:{emit:async request=>{emitted.push(request);},typing:async()=>undefined},
  });
  for (let i=0;i<2;i++) {
    const runtime=makeRuntime();
    await runtime.start();
    await runtime.runTurn(job({job_id:`anchor-${i}`}),handle());
    await runtime.stop();
    store.messages=normalizeTranscriptMessages(store.messages);
  }
  const assistants=store.messages.filter(message=>message.role==="assistant");
  expect(assistants).toHaveLength(2);
  expect(assistants[0]?.contextTokenAnchor?.requestId).not.toBe(assistants[1]?.contextTokenAnchor?.requestId);
  const anchor=assistants[1]!.contextTokenAnchor!;
  expect(anchor.actualInput).toBe(10000);
  expect(anchor.estimatedInput).toBe(requestContextTokenEstimate(requests[1]!.system,requests[1]!.messages,requests[1]!.tools));
  const last=emitted.filter(event=>event.emit_kind==="stream").at(-1);
  if(last?.emit_kind!=="stream") throw new Error("missing display");
  expect(last.display_metrics.context_source).toBe("usage_calibrated");
  expect(last.display_metrics.context_tokens).toBeGreaterThan(10000);
  expect(last.display_metrics.context_tokens).toBeLessThan(10900);
});

test.each(["partial", "unreported", "zero", "different-model", "images-omitted"] as const)("does not anchor %s usage", async kind => {
  const store=new MemoryStore();
  const runtime=new TypeScriptAgentRuntime({ permissionPolicy,
    store,tools:new ToolRegistry(),systemPrompt:"s",
    provider:{summarize,turn:async request=>{
      if (kind === "images-omitted") request.onRequestImagesOmitted?.(1);
      return messageFixture({
      content:[{type:"text",text:"done"}],
      ...(kind==="different-model"?{responseModel:"unexpected"}:{}),
      usage:{input_tokens:kind==="zero"?0:100,status:kind==="partial"||kind==="unreported"?kind:"complete"},
    }); }},
    emitter:{emit:async()=>undefined,typing:async()=>undefined},
  });
  await runtime.start();
  await runtime.runTurn(job(),handle());
  await runtime.stop();
  expect(store.messages.filter(message=>message.contextTokenAnchor!==undefined)).toHaveLength(0);
});

test("persists coherent display observations and isolates persistence failures", async () => {
  const snapshots: import("@lxe/protocol").ContextDisplaySnapshot[]=[];
  const store = new MemoryStore() as MemoryStore & Pick<RuntimeStore,"beginContextDisplay"|"saveContextDisplay">;
  let begins=0;
  store.beginContextDisplay=async()=>{begins++;return "epoch";};
  store.saveContextDisplay=async(_id,epoch,snapshot)=>{
    expect(epoch).toBe("epoch");
    snapshots.push(structuredClone(snapshot));
  };
  const runtime = new TypeScriptAgentRuntime({ permissionPolicy,
    store, tools:new ToolRegistry(), systemPrompt:"stable", contextWindowTokens:1000000,
    provider:{summarize,turn:async()=>messageFixture({content:[{type:"text",text:"answer"}],
      usage:{input_tokens:100,output_tokens:50,cache_read_input_tokens:200}})},
    emitter:{emit:async()=>undefined,typing:async()=>undefined},
  });
  await runtime.start();
  expect((await runtime.runTurn(job(),handle())).status).toBe("completed");
  expect(snapshots[0]?.context_source).toBe("estimated");
  expect(snapshots.at(-1)).toMatchObject({
    context_window_tokens:1000000,context_source:"usage_calibrated",
    input_tokens:100,output_tokens:50,cache_read_input_tokens:200,
  });
  expect(snapshots.at(-1)!.context_tokens).toBeGreaterThan(300);
  const { validContextBreakdown } = await import("@lxe/protocol/context-display");
  for (const snapshot of snapshots) {
    expect(validContextBreakdown(snapshot.context_breakdown, snapshot.context_tokens, snapshot.context_window_tokens)).toBe(true);
  }
  expect(begins).toBe(1);
  store.saveContextDisplay=async()=>{throw new Error("fixture sqlite write failure");};
  expect((await runtime.runTurn(job({job_id:"next"}),handle())).status).toBe("completed");
  await runtime.stop();
  expect(JSON.stringify(store.messages)).not.toContain("context_display");
});

test("keeps calibrated image occupancy after turn maintenance", async () => {
  const snapshots: import("@lxe/protocol").ContextDisplaySnapshot[]=[];
  const store=new MemoryStore() as MemoryStore & Pick<RuntimeStore,"beginContextDisplay"|"saveContextDisplay">;
  store.beginContextDisplay=async()=> "epoch";
  store.saveContextDisplay=async(_id,_epoch,snapshot)=>{snapshots.push(structuredClone(snapshot));};
  const runtime=new TypeScriptAgentRuntime({ permissionPolicy,
    store,tools:new ToolRegistry(),systemPrompt:"s",
    provider:{summarize,turn:async()=>messageFixture({content:[{type:"text",text:"done"}],usage:{input_tokens:5000,output_tokens:5}})},
    emitter:{emit:async()=>undefined,typing:async()=>undefined},
  });
  await runtime.start();
  await runtime.runTurn(job({user_content_blocks:[{type:"image",source:{type:"base64",media_type:"image/png",data:"AAAA"}}]}),handle());
  await runtime.stop();
  const calibrated=snapshots.filter(snapshot=>snapshot.context_source==="usage_calibrated");
  expect(calibrated.length).toBeGreaterThan(1);
  expect(calibrated.at(-1)!.context_tokens).toBe(calibrated[0]!.context_tokens);
  expect(calibrated.at(-1)!.input_tokens).toBe(5000);
});

test.each(["error","cancelled"] as const)("saves final consumption on %s without inventing new occupancy", async status => {
  const snapshots: import("@lxe/protocol").ContextDisplaySnapshot[]=[];
  const store=new MemoryStore() as MemoryStore & Pick<RuntimeStore,"beginContextDisplay"|"saveContextDisplay">;
  store.beginContextDisplay=async()=> "epoch";
  store.saveContextDisplay=async(_id,_epoch,snapshot)=>{snapshots.push(structuredClone(snapshot));};
  const cancellation=new AbortController();
  const turnHandle={...handle(),signal:cancellation.signal};
  const runtime=new TypeScriptAgentRuntime({ permissionPolicy,
    store,tools:new ToolRegistry(),systemPrompt:"s",
    provider:{summarize,turn:async request=>{
      const failed=messageFixture({stopReason:status==="cancelled"?"aborted":"error",
        content:[{type:"thinking",thinking:"unfinished reasoning"}, {type:"text",text:""}],
        usage:{input_tokens:100,output_tokens:3,status:"partial"}});
      await request.onEvent?.({type:"error",reason:status==="cancelled"?"aborted":"error",error:failed});
      if(status==="cancelled") {
        cancellation.abort();
        throw new DOMException("fixture cancelled","AbortError");
      }
      throw new RuntimeProviderError("fixture failure","test","error",false);
    }},
    emitter:{emit:async()=>undefined,typing:async()=>undefined},
  });
  await runtime.start();
  expect((await runtime.runTurn(job(),turnHandle)).status).toBe(status);
  expect(store.turnEnds).toEqual([{ turnId: "j1", status }]);
  expect(store.messageReasons.filter(reason => reason === "assistant_partial")).toHaveLength(1);
  expect(store.messages[store.messageReasons.indexOf("assistant_partial")]?.content).toEqual([
    { type: "thinking", thinking: "unfinished reasoning", contentIndex: 0 },
  ]);
  await runtime.stop();
  expect(snapshots.at(-1)).toMatchObject({input_tokens:100,output_tokens:3,context_source:"estimated"});
  expect(snapshots.at(-1)!.context_tokens).toBe(snapshots.at(-2)!.context_tokens);
});

test("resuming after interrupted reasoning excludes it from the first occupancy snapshot", async () => {
  const { requestContextTokenEstimate } = await import("../../src/engine/context");
  const store = new MemoryStore() as MemoryStore & Pick<RuntimeStore, "beginContextDisplay" | "saveContextDisplay">;
  store.messages = [
    { role: "user", content: "earlier question" },
    messageFixture({ stopReason: "aborted", content: [{ type: "thinking", thinking: "unfinished reasoning", contentIndex: 0 }] }),
  ];
  const tokens: number[] = [];
  store.beginContextDisplay = async () => "epoch";
  store.saveContextDisplay = async (_id, _epoch, snapshot) => { tokens.push(snapshot.context_tokens); };
  let expectedInitial: number | undefined;
  const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools: new ToolRegistry(), systemPrompt: "test",
    provider: { summarize, turn: async request => {
      // The runtime appends the first environment message after publishing its initial estimate.
      const history = request.messages.filter(message => !(message.role === "user" && message.environmentContext));
      expectedInitial = requestContextTokenEstimate(request.system, history, request.tools);
      return messageFixture({ content: [{ type: "text", text: "continued" }] });
    } },
    emitter: { emit: async () => {}, typing: async () => {} },
  });
  await runtime.start();
  try {
    expect((await runtime.runTurn(job(), handle())).status).toBe("completed");
    expect(tokens[0]).toBeDefined();
    expect(tokens[0]).toBe(expectedInitial);
  } finally { await runtime.stop(); }
});

test.each(["read", "text", "mcp", "failed", "storage-failed", "cancelled"] as const)("image view runtime delivery: %s", async scenario => {
  const store = new MemoryStore();
  if (scenario === "storage-failed") store.appendImageView = async () => { throw new Error("disk failure fixture"); };
  const controller = new AbortController();
  const tools = new ToolRegistry();
  const payload = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=" } };
  tools.register({ name: "read", source: scenario === "mcp" ? "mcp" : "native",
    description: "read fixture", input_schema: { type: "object", properties: { path: { type: "string" } } },
    execute: async () => {
      if (scenario === "failed") throw new Error("decode failure fixture");
      if (scenario === "cancelled") controller.abort();
      return { content: scenario === "text" ? [{ type: "text", text: "plain text" }] : [payload],
        image_view: { path: "/tmp/example.png", name: "example.png", media_type: "image/png" } };
    },
  });
  const batches: DesktopStreamBatchRequest[] = [];
  let round = 0;
  const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools, systemPrompt: "test",
    provider: { summarize, turn: async request => {
      if (round++ === 0) return messageFixture({ stopReason: "toolUse", content: ["a", "b"].map(id => ({
        type: "tool_call", name: "read", id, arguments: { path: "/tmp/example.png" },
      })) });
      const results = request.messages.filter(message => message.role === "tool");
      expect(JSON.stringify(results)).not.toContain("image_view");
      if (scenario === "read" || scenario === "storage-failed") expect(JSON.stringify(results)).toContain("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=");
      return messageFixture({ content: [{ type: "text", text: "done" }] });
    } },
    emitter: { emit: async () => {}, typing: async () => {}, desktopStream: async batch => { batches.push(batch); } },
  });
  await runtime.start();
  try {
    await runtime.runTurn(job({ source: { platform: "desktop" } }), { ...handle(), signal: controller.signal });
    expect(store.imageViews).toHaveLength(scenario === "read" ? 2 : 0);
    expect(JSON.stringify(batches)).not.toContain("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZkAAAAASUVORK5CYII=");
    const seen = new Set(batches.flatMap(batch => batch.mutations.flatMap(mutation =>
      mutation.kind === "item_upsert" && mutation.item.kind === "tool" && mutation.item.tool.image_view
        ? [mutation.item.tool.image_view.view_id] : [])));
    expect(seen.size).toBe(scenario === "read" ? 2 : 0);
  } finally { await runtime.stop(); }
});

describe("skill loading", () => {
  test.each([
    { scenario: "business phrase", text: "查询越南备货", currentFile: false, previousFile: false },
    { scenario: "spreadsheet calculation request with XLSX", text: "帮我计算一下这个表", currentFile: true, previousFile: false },
    { scenario: "XLSX upload alone", text: "", currentFile: true, previousFile: false },
    { scenario: "reply after an XLSX upload", text: "继续查询", currentFile: false, previousFile: true },
  ])("leaves $scenario to the model without loading a Skill or probing attachments", async ({ text, currentFile, previousFile }) => {
    const store = new MemoryStore(), tools = new ToolRegistry();
    let loads = 0, attachmentReads = 0, executions = 0, providerCalls = 0;
    const attachment = { type: "local_file", attachment_id: "uploaded-workbook", turn_id: previousFile ? "previous-turn" : "j1",
      path: "/uploads/workbook.xlsx", name: "workbook.xlsx", size_bytes: 100,
      media_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ts: 1 };
    if (previousFile) store.messages = [{ role: "user", message_id: "previous-message", content: [attachment] }];
    store.resolveAttachment = async () => { attachmentReads++; return undefined; };
    tools.register({ name: "exec", description: "exec fixture", input_schema: { type: "object" },
      execute: async () => { executions++; return { content: [] }; } });
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools,
      emitter: { emit: async () => {}, typing: async () => {} },
      skillSnapshot: () => ({ names: ["unrequested-skill"], modules: { "unrequested-skill": "fixture" },
        prompt: "Available skills: unrequested-skill — /skills/unrequested-skill/SKILL.md" }),
      systemPrompt: context => context.skillPrompt,
      resolveInvokedSkill: async name => { loads++; return { name, root: "/skills/unrequested-skill", content: "Unrequested skill instructions" }; },
      provider: { summarize, turn: async request => {
        providerCalls++;
        expect(request.system).toContain("Available skills: unrequested-skill");
        expect(request.system).toContain("/skills/unrequested-skill/SKILL.md");
        expect(JSON.stringify(request.messages)).not.toContain("<skill_content");
        expect(JSON.stringify(request.messages)).not.toContain("Unrequested skill instructions");
        if (currentFile || previousFile) expect(JSON.stringify(request.messages)).toContain(attachment.path);
        expect(request.tools.some(tool => tool.name === "exec")).toBe(true);
        return messageFixture({ stopReason: "stop", content: [{ type: "text", text: "done" }] });
      } },
    });
    await runtime.start();
    try {
      const result = await runtime.runTurn(job({ user_input: text, source: { platform: "desktop" },
        user_content_blocks: currentFile ? [attachment] : [] }), handle());
      expect(result.status).toBe("completed");
      expect(providerCalls).toBe(1);
      expect(loads).toBe(0);
      expect(attachmentReads).toBe(0);
      expect(executions).toBe(0);
      expect(store.messageReasons).not.toContain("skill_invocation");
      const user = store.messages.find(message => message.role === "user" && message.message_id === "m1");
      expect(user && "invoked_skills" in user).toBe(false);
    } finally { await runtime.stop(); }
  });

  test("does not load an explicitly requested skill disabled by the turn snapshot", async () => {
    const store = new MemoryStore(); let loads = 0;
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools: new ToolRegistry(), systemPrompt: "test",
      emitter: { emit: async () => {}, typing: async () => {} },
      skillSnapshot: () => ({ names: [], modules: {}, prompt: "" }),
      resolveInvokedSkill: async name => { loads++; return { name, root: "/skills/fixture-skill", content: "Fixture instructions" }; },
      provider: { summarize, turn: async request => {
        expect(JSON.stringify(request.messages)).not.toContain("Fixture instructions");
        return messageFixture({ stopReason: "stop", content: [{ type: "text", text: "done" }] });
      } },
    });
    await runtime.start();
    try {
      expect((await runtime.runTurn(job({ user_input: "/fixture-skill continue" }), handle())).status).toBe("completed");
      expect(loads).toBe(0);
      expect(store.messageReasons).not.toContain("skill_invocation");
    } finally { await runtime.stop(); }
  });

  test("injects only direct input, exposes owned tools, persists immutable load evidence and avoids replay loads", async () => {
    const store = new MemoryStore(), tools = new ToolRegistry(), looked: string[] = [];
    store.messages = [{ role: "user", content: "/history-skill" }];
    const task = "use /office-xlsx /office-xlsx /missing-skill";
    const inputBlocks = [
      { type: "text", text: task }, { type: "text", text: "attachment /attachment-skill" },
      { type: "local_file", attachment_id: "sheet", turn_id: "j1", path: "/uploads/report.xlsx", name: "report.xlsx",
        size_bytes: 100, media_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ts: 1 },
    ];
    tools.register({ name: "office_action", description: "fixture", input_schema: { type: "object" }, exposure: "deferred", ownerSkills: ["office-xlsx"], execute: async () => ({ content: [] }) });
    let calls = 0;
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools, systemPrompt: "test",
      emitter: { emit: async () => {}, typing: async () => {} },
      resolveInvokedSkill: async name => { looked.push(name); return name === "office-xlsx" ? { name, root: "/skills/office-xlsx", content: "Unique instructions" } : undefined; },
      provider: { summarize, turn: async request => {
        if (calls++ === 0) {
          expect(request.tools.some(t => t.name === "office_action")).toBe(true);
        }
        const original = request.messages.find(m => m.role === "user" && m.message_id === "m1");
        expect(JSON.stringify(request.messages).match(/Unique instructions/g)).toHaveLength(1);
        expect(original?.content).toEqual([{ type: "text", text: expect.stringContaining("Unique instructions") }, ...inputBlocks]);
        return messageFixture({ stopReason: "stop", content: [{ type: "text", text: "done" }] });
      } },
    });
    await runtime.start();
    try {
      expect((await runtime.runTurn(job({ user_input: task, user_content_blocks: inputBlocks }), handle())).status).toBe("completed");
      expect(looked).toEqual(["office-xlsx", "missing-skill"]);
      const user = store.messages.find(m => m.role === "user" && m.message_id === "m1");
      expect(user).toMatchObject({ content: inputBlocks });
      expect(user && "invoked_skills" in user && user.invoked_skills).toEqual(["office-xlsx"]);
      expect(store.metrics[0]?.uses).toEqual([{ skill: "office-xlsx", module: "", source: "explicit" }]);
      expect(store.messageReasons.filter(r => r === "skill_invocation")).toHaveLength(1);
      expect(store.metrics[0]?.activations).toEqual([]);
      expect((await runtime.runTurn(job({ job_id: "j2", message_id: "m2", user_input: "continue" }), handle())).status).toBe("completed");
      expect(looked).toEqual(["office-xlsx", "missing-skill"]);
      expect(store.metrics[1]?.uses).toEqual([]);
    } finally { await runtime.stop(); }
  });
  test("real skill-load errors stop before provider and are not reported as success", async () => {
    const store = new MemoryStore(); let calls = 0;
    const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools: new ToolRegistry(), systemPrompt: "test",
      emitter: { emit: async () => {}, typing: async () => {} },
      resolveInvokedSkill: async () => { throw new Error("EACCES: SKILL.md read failed"); },
      provider: { summarize, turn: async () => { calls++; return messageFixture(); } },
    });
    await runtime.start();
    try {
      const result = await runtime.runTurn(job({ user_input: "/office-xlsx work" }), handle());
      expect(result.status).toBe("error"); expect(calls).toBe(0);
      expect(store.messages.some(m => m.role === "user" && m.content === "/office-xlsx work")).toBe(true);
      expect(JSON.stringify(store.turnErrors)).toContain("EACCES: SKILL.md read failed");
    } finally { await runtime.stop(); }
  });
});

test("a workbench request injects an enabled Chinese skill once and keeps its original name", async () => {
  const name = "多件装主图生成-skill-v1-1";
  const input = "/" + name + "\n请生成主图";
  const store = new MemoryStore();
  const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools: new ToolRegistry(), systemPrompt: "test",
    emitter: { emit: async () => {}, typing: async () => {} },
    resolveInvokedSkill: async key => key === name ? { name, root: "/skills/" + name, content: "产品图指引" } : undefined,
    provider: { summarize, turn: async request => {
      const user = request.messages.find(m => m.role === "user" && m.message_id === "m1");
      expect(user?.content).toContain('<skill_content name="' + name + '">');
      expect(user?.content).toContain("产品图指引");
      expect(user?.content).toContain("</skill_content>\n\n" + input);
      return messageFixture({ stopReason: "stop", content: [{ type: "text", text: "done" }] });
    } },
  });
  await runtime.start();
  try {
    expect((await runtime.runTurn(job({ user_input: input }), handle())).status).toBe("completed");
    expect(store.metrics[0]?.uses).toEqual([{ skill: name, module: "", source: "explicit" }]);
  } finally { await runtime.stop(); }
});

test("explicit skills deduplicate a steering batch and never scan tool output", async () => {
  const store = new MemoryStore(), tools = new ToolRegistry(), looked: string[] = [];
  const queue: ReturnType<RuntimeHandle["drainSteering"]> = [];
  let round = 0, invalidations = 0;
  tools.register({ name: "read", description: "fixture", input_schema: { type: "object" }, execute: async () => ({ content: [{ type: "text", text: "/tool-output-skill" }] }) });
  const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools, systemPrompt: "test",
    emitter: { emit: async () => {}, typing: async () => {} },
    onToolResult: () => { invalidations++; },
    skillSnapshot: () => ({ names: ["one", "two"], prompt: "", modules: { one: "demo", two: "demo" },
      locations: { [skillPathKey("/skills/one/SKILL.md")]: "one" } }),
    resolveInvokedSkill: async name => { looked.push(name); return { name, root: "/skills/" + name, content: "Instructions " + name }; },
    provider: { summarize, turn: async request => {
      if (round++ === 0) {
        queue.push({ text: "/one /two /blocked" }, { text: "/two continue" });
        return messageFixture({ stopReason: "toolUse", content: [{ type: "tool_call", id: "c", name: "read", arguments: { path: "/skills/one/SKILL.md" } }] });
      }
      const expanded = request.messages.filter(m => m.role === "user" && typeof m.content === "string" && m.content.startsWith("<skill_content"));
      expect(expanded).toHaveLength(1);
      expect(expanded[0]?.content).toMatch(/Instructions one[\s\S]*Instructions two[\s\S]*<\/skill_content>\n\n\/one \/two \/blocked$/);
      expect(request.messages.some(m => m.role === "user" && m.content === "/two continue")).toBe(true);
      return messageFixture({ stopReason: "stop", content: [{ type: "text", text: "done" }] });
    } },
  });
  await runtime.start();
  try {
    expect((await runtime.runTurn(job(), { ...handle(), drainSteering: () => queue.splice(0) })).status).toBe("completed");
    expect(looked).toEqual(["one", "two"]); expect(invalidations).toBeGreaterThan(0);
    expect(store.metrics[0]?.activations).toEqual([{ skill: "one", module: "demo" }]);
    expect(store.metrics[0]?.uses).toEqual([
      { skill: "one", module: "demo", source: "explicit" },
      { skill: "two", module: "demo", source: "explicit" },
    ]);
    expect(store.messageReasons.filter(reason => reason === "skill_invocation")).toHaveLength(2);
  } finally { await runtime.stop(); }
});

test("mode changes during provider retries and a removed environment baseline reach the next model request", async () => {
  const store = new MemoryStore();
  let requests = 0;
  const modes: string[] = [];
  const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools: new ToolRegistry(), systemPrompt: "test", approvalAvailable: true,
    emitter: { emit: async () => {}, typing: async () => {} },
    provider: { summarize, turn: async request => {
      const environment = [...request.messages].reverse().find(message => message.role === "user" && message.environmentContext);
      if (environment?.role === "user") modes.push(environment.environmentContext!.permission_mode!);
      if (requests++ === 0) {
        store.permissionMode = "read-only";
        throw new RuntimeProviderError("retry", "custom", "temporary", true, 503);
      }
      return messageFixture({ stopReason: "stop", content: [{ type: "text", text: "done" }] });
    } },
  });
  await runtime.start();
  try {
    await runtime.runTurn(job({ source: { platform: "desktop" } }), handle());
    expect(modes).toEqual(["danger-full-access", "read-only"]);
    store.messages = [{ role: "compactionSummary", summary: "previous work", tokensBefore: 1000, details: { readFiles: [], modifiedFiles: [] } }];
    store.permissionMode = "workspace-write";
    await runtime.runTurn(job({ source: { platform: "desktop" } }), handle());
    expect(modes.at(-1)).toBe("workspace-write");
    expect(JSON.stringify(store.messages)).toContain("Desktop single-operation approval is available");
  } finally { await runtime.stop(); }
});


test("Responses replays MCP directory and discovery at branch positions after reopening", async () => {
  const root = mkdtempSync(join(tmpdir(), "lxe-mcp-prefix-"));
  const store = new SqliteRuntimeStore(join(root, "agent.sqlite3"));
  const registry = new ToolRegistry();
  const lookup = "mcp__orders__lookup";
  registry.register({ name: lookup, description: "orders lookup", input_schema: { type: "object" },
    source: "mcp", connectorName: "orders", exposure: "deferred", execute: async () => ({ content: [] }) });
  registry.register({ name: "tool_search", description: "Search", input_schema: { type: "object" },
    execute: async (_args, context) => {
      directory = "## mcp_servers\nOrders and Inventory and team-skills";
      const hits = await context.exposureState!.search(lookup);
      expect(hits.map(tool => tool.name)).toEqual([lookup]);
      return { content: [{ type: "text", text: lookup }] };
    } });
  const gpt = loadProviderDescriptor(repositoryRoot(import.meta.dir), { AGENT_LLM_PROVIDER: "openai" }, { deferCredential: true });
  const deepseek = loadProviderDescriptor(repositoryRoot(import.meta.dir), { AGENT_LLM_PROVIDER: "deepseek" }, { deferCredential: true });
  let descriptor = gpt;
  let directory = "## mcp_servers\nOrders";
  const inputs: JsonObject[][] = [];
  const bodies: Record<string, unknown>[] = [];
  const provider = { summarize, turn: async (request: RuntimeProviderRequest) => {
    const body = buildResponsesRequest(descriptor, request);
    bodies.push(body);
    inputs.push(body.input as JsonObject[]);
    return inputs.length === 2
      ? messageFixture({ stopReason: "toolUse", content: [{ type: "tool_call", id: "find", name: "tool_search", arguments: {} }] })
      : messageFixture({ content: [{ type: "text", text: "done" }] });
  } };
  const snapshot = () => ({ descriptor, provider, generation: 1 });
  const runtime = new TypeScriptAgentRuntime({ permissionPolicy, store, tools: registry, systemPrompt: "base",
    mcpServerDirectory: () => directory, providerManager: { acquire: snapshot, reconfigure: async () => snapshot() },
    emitter: { emit: async () => {}, typing: async () => {} } });
  const turn = async (id: string, session = "s1") => {
    expect((await runtime.runTurn(job({ session_id: session, job_id: id, message_id: id, user_input: id }), handle())).status).toBe("completed");
  };
  try {
    await runtime.start();
    await store.ensureSession({ session_id: "s1", workspace, source: {} });
    await turn("first");
    directory = "## mcp_servers\nOrders and Inventory";
    await turn("second");
    const [first, second, loaded] = inputs;
    expect(second!.slice(0, 2)).toEqual(first!.slice(0, 2));
    expect(first![0]).toMatchObject({ type: "additional_tools", tools: [{ name: "tool_search" }] });
    const updateAt = second!.findIndex(item => item.role === "developer" && JSON.stringify(item).includes("Inventory"));
    expect(updateAt).toBeGreaterThan(1);
    expect(second![updateAt + 1]).toMatchObject({ role: "user", content: [{ text: "second" }] });
    const resultAt = loaded!.findIndex(item => item.type === "function_call_output" && item.call_id === "find");
    expect(resultAt).toBeGreaterThan(updateAt);
    expect(loaded![resultAt + 1]).toMatchObject({ type: "additional_tools", tools: [{ name: lookup }] });
    expect(JSON.stringify(second)).not.toContain("team-skills");
    expect(loaded![resultAt + 2]).toMatchObject({ role: "developer" });
    expect(JSON.stringify(loaded![resultAt + 2])).toContain("team-skills");
    expect(bodies.every(body => body.tools === undefined)).toBe(true);
    await runtime.stop(); await runtime.start();
    const branch = await store.forkSession("s1", "first");
    directory = "";
    await turn("branch", String(branch.session_id));
    const branched = inputs.at(-1)!;
    expect(branched[1]).toEqual(first![1]);
    expect(JSON.stringify(branched)).not.toContain("Inventory");
    expect(branched.filter(item => item.type === "additional_tools")).toHaveLength(1);
    expect(JSON.stringify(branched)).toContain("No MCP servers");
    await turn("resume");
    expect(inputs.at(-1)!.filter(item => item.type === "additional_tools")).toEqual(loaded!.filter(item => item.type === "additional_tools"));
    descriptor = deepseek;
    await turn("switch");
    const ds = inputs.at(-1)!;
    expect(ds[0]).toMatchObject({ role: "system", content: [{ text: "base\n\n## mcp_servers\nOrders" }] });
    expect(ds.filter(item => item.role === "system")).toHaveLength(4);
    expect(ds.filter(item => item.role === "system" && JSON.stringify(item).includes("team-skills"))).toHaveLength(1);
    expect(ds.some(item => item.type === "additional_tools" || item.role === "developer")).toBe(false);
    expect(bodies.at(-1)?.tools).toMatchObject([{ name: "tool_search" }, { name: lookup }]);
  } finally {
    await runtime.stop();
    await removeTemporaryRoot(root);
  }
}, 20_000);

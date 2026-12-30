import { describe, expect, test } from "bun:test";
import type { DesktopStreamBatchRequest } from "@lxe/protocol";
import {
  AGENT_PROTOCOL_VERSION,
  AgentProtocolError,
  isAgentResponse,
  decodeAgentEvent,
  encodeAgentEvent,
  type AgentEvent,
  type AgentNotification,
  parseAgentRunTurnResult,
  parseAgentWireMessage,
  parseDashboardRpcCall,
  type ExecTaskSnapshotPayload,
} from "../src";

const roundTripEvent = (event: unknown): AgentEvent => decodeAgentEvent(
  parseAgentWireMessage(JSON.stringify(encodeAgentEvent(event as AgentEvent))) as AgentNotification,
);

describe("desktop agent protocol", () => {
  test("activity accepts calendar windows and only known credential sources", () => {
    expect(parseDashboardRpcCall({ operation: "stats.summary", input: {} }).input).toEqual({ days: 30 });
    expect(() => parseDashboardRpcCall({ operation: "stats.summary", input: { credential_source: "personal" } })).toThrow();
    expect(parseDashboardRpcCall({ operation: "stats.models", input: {} }).input).toEqual({ days: 30 });
    for (const op of ["stats.models", "stats.images"]) {
      for (const credential_source of ["personal", "company", "unknown"] as const) {
        expect(parseDashboardRpcCall({ operation: op, input: { days: 7, credential_source } }).input)
          .toEqual({ days: 7, credential_source });
      }
      expect(() => parseDashboardRpcCall({ operation: op, input: { credential_source: "local" } })).toThrow();
    }
    const operation = "stats.images";
    expect(parseDashboardRpcCall({ operation, input: { days: 0 } }).input).toEqual({ days: 1 });
    expect(parseDashboardRpcCall({ operation, input: { days: 366 } }).input).toEqual({ days: 365 });
    for (const input of [{ credential_source: "local" }, { source: "personal" }]) {
      expect(() => parseDashboardRpcCall({ operation, input })).toThrow();
    }
  });

  test("validates workspace registration and display-only rename inputs", () => {
    expect(parseDashboardRpcCall({ operation: "workspaces.register", input: { directory: "/work" } }))
      .toEqual({ operation: "workspaces.register", input: { directory: "/work" } });
    expect(parseDashboardRpcCall({ operation: "workspaces.rename", input: { workspace_id: "work", display_name: "  " } }).input)
      .toEqual({ workspace_id: "work", display_name: "" });
    for (const input of [{}, { directory: "" }, { directory: 3 }, { directory: "/work", sessionIds: [] }])
      expect(() => parseDashboardRpcCall({ operation: "workspaces.register", input })).toThrow();
    for (const input of [{ workspace_id: "work" }, { workspace_id: "work", display_name: null },
      { workspace_id: "work", display_name: 7 }, { workspace_id: "work", display_name: "name", worktree: "/new" }])
      expect(() => parseDashboardRpcCall({ operation: "workspaces.rename", input })).toThrow();
  });
  test("accepts workspace summaries and workspace membership but rejects rebinding existing chats", () => {
    expect(parseDashboardRpcCall({ operation: "sessions.workspaces", input: {} })).toEqual({ operation: "sessions.workspaces", input: {} });
    expect(parseDashboardRpcCall({ operation: "sessions.list", input: { workspace_id: "work" } }).input).toMatchObject({ workspace_id: "work" });
    expect(parseDashboardRpcCall({ operation: "sessions.send", input: { text: "hi", directory: "/work/demo" } }).input).toMatchObject({ directory: "/work/demo" });
    expect(() => parseDashboardRpcCall({ operation: "sessions.send", input: { session_id: "s", directory: "/work", text: "hi" } })).toThrow("cannot change workspace");
    expect(() => parseDashboardRpcCall({ operation: "sessions.send", input: { directory: "", text: "hi" } })).toThrow();
  });
  test("parses a valid response envelope", () => {
    const message = parseAgentWireMessage(JSON.stringify({
      jsonrpc: "2.0",
      id: "request-1",
      result: { ready: true },
    }));
    expect(isAgentResponse(message)).toBe(true);
  });

  test("rejects unsupported JSON-RPC versions", () => {
    expect(() => parseAgentWireMessage(JSON.stringify({ jsonrpc: "1.0", id: "wrong-version", result: null })))
      .toThrow("jsonrpc must equal 2.0");
  });

  test("strictly parses session change events", () => {
    expect(roundTripEvent({
      type: "session.changed",
      thread_id: "session-1",
      payload: { changes: ["messages", "usage", "artifacts", "title", "messages"] },
    })).toEqual({
      type: "session.changed",
      thread_id: "session-1",
      payload: { changes: ["messages", "usage", "artifacts", "title"] },
    });

    for (const payload of [
      { changes: [] },
      { changes: ["metadata"] },
      { changes: ["messages"], message: { role: "user", content: "must not cross the boundary" } },
    ]) {
      expect(() => roundTripEvent({
          type: "session.changed",
        thread_id: "session-1",
        payload,
      })).toThrow("session.changed");
    }
  });

  test("strictly parses versioned exec UI events", () => {
    const task = {
      revision: 1, exec_id: "exec_1234abcd",
      session_id: "session-1",
      origin_turn_id: "turn-1",
      status: "completed",
      pid: 123,
      command: "echo ok",
      cwd: "/work",
      started_at: 1,
      ended_at: 2,
      duration_sec: 1,
      exit_code: 0,
      truncated: false,
      output_tail: "ok",
    } satisfies ExecTaskSnapshotPayload;
    const event = {
      type: "background_task.changed",
      thread_id: "session-1",
      turn_id: "turn-1",
      payload: { tool_call_id: "tool-1", task, step: { id: "tool-1", name: "exec", title: "Run command", detail: "echo ok", icon_token: "setting_outlined", status: "success", duration_ms: 1000 } },
    } as const;
    expect(roundTripEvent(event)).toEqual(event);
    const running = { ...event, payload: { ...event.payload,
      task: { ...task, status: "running" as const, ended_at: null, exit_code: null },
      step: { ...event.payload.step, status: "running" as const, result_block: { language: "text" as const, content: "first output" } },
    } };
    expect(roundTripEvent(running)).toEqual(running);
    for (const revision of [-1, 1.5, NaN, undefined]) {
      expect(() => roundTripEvent({ ...running, payload: { ...running.payload, task: { ...running.payload.task, revision } } }))
        .toThrow("payload is invalid");
    }
    expect(() => roundTripEvent({ ...event, thread_id: "session-2" }))
      .toThrow("payload is invalid");
    expect(() => roundTripEvent({
      ...event,
      payload: { ...event.payload, task: { ...task, status: "running" } },
    })).toThrow("payload is invalid");
    expect(() => roundTripEvent({
      ...event,
      payload: { ...event.payload, task: { ...task, task_id: task.exec_id } },
    })).toThrow("payload is invalid");
    const { output_tail: _outputTail, ...incompleteTask } = task;
    expect(() => roundTripEvent({
      ...event,
      payload: { ...event.payload, task: incompleteTask },
    })).toThrow("payload is invalid");
  });

  test.each([undefined, "estimated", "usage_calibrated"] as const)("strictly parses desktop stream batches with context source %s and matching envelopes", (context_source) => {
    const payload: DesktopStreamBatchRequest = {
      session_id: "session-1",
      turn_id: "turn-1",
      response_route_id: "route-1",
      emit_id: "emit-1",
      seq: 1,
      mutations: [{
        kind: "turn_updated",
        revision: 3, state: "delta",
        display_metrics: {
          status: "running",
          phase: "waiting_model",
          elapsed_ms: 10,
          model: "model",
          input_tokens: 0,
          output_tokens: 0,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
          context_tokens: context_source === "usage_calibrated" ? 25 : 0,
          context_window_tokens: 100,
          ...(context_source === "usage_calibrated" ? { context_breakdown: {
            builtin_tools: 0, system_prompt: 5, mcp_tools: 0, workspace_instructions: 0,
            skills: 0, mcp_directory: 0, messages: 20, tool_results: 0, reserved: 10,
          } } : {}),
          ...(context_source === undefined ? {} : { context_source }),
        },
      }],
    };
    const event = {
      type: "conversation.stream.delta",
      thread_id: "session-1",
      turn_id: "turn-1",
      payload,
    } as const;
    expect(roundTripEvent(event)).toEqual(event);
    expect(() => roundTripEvent({ ...event, turn_id: "turn-other" }))
      .toThrow("envelope does not match");
    expect(() => roundTripEvent({ ...event, payload: { ...payload, seq: 0 } }))
      .toThrow("payload is invalid");
    const mutation = payload.mutations[0]!;
    if (mutation.kind !== "turn_updated") throw new Error("Expected turn_updated fixture");
    for (const invalidSource of ["unknown", null]) {
      expect(() => roundTripEvent({
        ...event,
        payload: {
          ...payload,
          mutations: [{ ...mutation, display_metrics: { ...mutation.display_metrics, context_source: invalidSource } }],
        },
      })).toThrow("payload is invalid");
    }
  });

  test("strictly parses run_turn results", () => {
    expect(parseAgentRunTurnResult({
      status: "completed",
      reply: "done",
      input_tokens: 1,
      output_tokens: 2,
      tool_calls: 3,
      remaining_steering: [
        { text: "  follow up  ", response_route_id: " route-2 ", message_id: " m-2 " },
      ],
    })).toEqual({
      status: "completed",
      reply: "done",
      input_tokens: 1,
      output_tokens: 2,
      tool_calls: 3,
      remaining_steering: [
        { text: "follow up", response_route_id: "route-2", message_id: "m-2" },
      ],
    });
  });

  test("rejects incomplete or malformed run_turn results", () => {
    const valid = {
      status: "completed",
      reply: "done",
      input_tokens: 1,
      output_tokens: 2,
      tool_calls: 3,
      remaining_steering: [],
    };
    expect(() => parseAgentRunTurnResult({ ...valid, remaining_steering: undefined }))
      .toThrow(AgentProtocolError);
    expect(() => parseAgentRunTurnResult({ ...valid, remaining_steering: {} }))
      .toThrow("remaining_steering must be an array");
    expect(() => parseAgentRunTurnResult({ ...valid, remaining_steering: [{ text: " " }] }))
      .toThrow("text must be a non-empty string");
    expect(() => parseAgentRunTurnResult({
      ...valid,
      remaining_steering: [{ text: "follow up", response_route_id: 1 }],
    })).toThrow("response_route_id must be a string");
    for (const counter of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, "1"]) {
      expect(() => parseAgentRunTurnResult({ ...valid, input_tokens: counter }))
        .toThrow("input_tokens must be a non-negative safe integer");
    }
  });

  test("rejects non-object payloads", () => {
    expect(() => parseAgentWireMessage(JSON.stringify({
      jsonrpc: "2.0",
      id: "request-1",
      method: "shutdown",
      params: null,
    }))).toThrow("params must be an object");
  });

  test("strictly validates hot Skill permission updates", () => {
    const request = {
      jsonrpc: "2.0",
      id: "permission-1",
      method: "update_skill_permissions",
      params: { allowed_skill_types: ["amazon_fba", "default"] as string[] },
    } as const;
    expect(parseAgentWireMessage(JSON.stringify(request))).toEqual(request);
    for (const allowedSkillTypes of ["*", ["default", 1], null]) {
      expect(() => parseAgentWireMessage(JSON.stringify({
        ...request,
        params: { allowed_skill_types: allowedSkillTypes },
      }))).toThrow("must be a string array");
    }
  });

  test("validates the optional registered Skill type dictionary on initialize and hot updates", () => {
    for (const request of [
      { method: "initialize", params: {
        protocol_version: AGENT_PROTOCOL_VERSION, skills_root: "/skills", user_skills_root: "/user",
        llm_config_root: "/llm", data_root: "/data", legacy_workspace: { directory: "/work", worktree: "/work" },
      } },
      { method: "update_skill_permissions", params: { allowed_skill_types: ["default"] } },
    ]) {
      const wire = { jsonrpc: "2.0", id: "permission", ...request };
      expect(parseAgentWireMessage(JSON.stringify(wire))).not.toHaveProperty("params.known_skill_types");
      for (const known_skill_types of [[], ["default", "amazon_fba"]]) {
        const message = { ...wire, params: { ...request.params, known_skill_types } };
        expect(parseAgentWireMessage(JSON.stringify(message))).toHaveProperty("params.known_skill_types", known_skill_types);
      }
      for (const known_skill_types of [null, "default", ["default", 1]]) {
        expect(() => parseAgentWireMessage(JSON.stringify({ ...wire, params: { ...request.params, known_skill_types } })))
          .toThrow(`${request.method}.known_skill_types must be a string array`);
      }
    }
  });

  test("strictly validates secret-bearing managed credential updates and public auth events", () => {
    const revision = "e".repeat(64);
    const request = {
      jsonrpc: "2.0",
      id: "managed-credential-1",
      method: "update_managed_llm_credential",
      params: {
        target: { provider: "kimi_coding", model: "kimi-for-coding" },
        credential: {
          provider: "kimi_coding",
          model: "kimi-for-coding",
          api_key: "secret",
          credential_revision: revision,
          fetched_at: 123,
          invalid_revision: "",
        },
      },
    } as const;
    expect(parseAgentWireMessage(JSON.stringify(request))).toEqual(request);
    expect(() => parseAgentWireMessage(JSON.stringify({
      ...request,
      params: { credential: { ...request.params.credential, api_key: "" } },
    }))).toThrow("credential is invalid");
    expect(() => parseAgentWireMessage(JSON.stringify({
      ...request,
      params: { ...request.params, target: { provider: "https://attacker.example", model: "x" } },
    }))).toThrow("target is invalid");

    const event = {
      type: "managed_llm.authentication_failed",
      payload: {
        provider: "kimi_coding",
        model: "kimi-for-coding",
        credential_revision: revision,
      },
    } as const;
    expect(roundTripEvent(event)).toEqual(event);
    expect(() => roundTripEvent({
      ...event,
      payload: { ...event.payload, api_key: "must-not-appear" },
    })).toThrow("authentication event is invalid");
    expect(() => roundTripEvent({
      ...event,
      payload: { ...event.payload, provider: "https://attacker.example" },
    })).toThrow("authentication event is invalid");
  });

  test("accepts only directory and worktree in workspace payloads", () => {
    const request = {
      jsonrpc: "2.0",
      id: "request-workspace",
      method: "initialize",
      params: {
        protocol_version: AGENT_PROTOCOL_VERSION,
        skills_root: "/runtime/resources/skills",
        user_skills_root: "/home/tester/.agents/skills",
        llm_config_root: "/runtime/resources/config/llm",
        data_root: "/runtime/data",
        legacy_workspace: { directory: "/workspace/project", worktree: "/workspace" },
      },
    };
    expect(parseAgentWireMessage(JSON.stringify(request))).toMatchObject(request);

    expect(() => parseAgentWireMessage(JSON.stringify({
      ...request,
      params: {
        ...request.params,
        legacy_workspace: { ...request.params.legacy_workspace, unexpected_field: true },
      },
    }))).toThrow("unsupported fields");
    expect(() => parseAgentWireMessage(JSON.stringify({
      ...request,
      params: { ...request.params, legacy_workspace: { directory: "/workspace" } },
    }))).toThrow("worktree must be a non-empty string");
  });

  test("cancel_turn accepts only an optional explicit user-stop reason", () => {
    const request = { jsonrpc: "2.0", id: "stop", method: "cancel_turn", params: { run_id: "turn" } } as const;
    expect(parseAgentWireMessage(JSON.stringify(request))).toEqual(request);
    const userStop = { ...request, params: { ...request.params, reason: "user_stop" } } as const;
    expect(parseAgentWireMessage(JSON.stringify(userStop))).toEqual(userStop);
    for (const reason of [null, "restart", "", true, 1]) {
      expect(() => parseAgentWireMessage(JSON.stringify({ ...request, params: { ...request.params, reason } })))
        .toThrow("cancel_turn.reason is invalid");
    }
  });

  test("rejects unknown commands and incomplete command payloads", () => {
    expect(() => parseAgentWireMessage(JSON.stringify({
      jsonrpc: "2.0",
      id: "request-1",
      method: "run_everything",
      params: {},
    }))).toThrow("Unknown method:");
    expect(() => parseAgentWireMessage(JSON.stringify({
      jsonrpc: "2.0",
      id: "request-2",
      method: "cancel_turn",
      params: {},
    }))).toThrow("cancel_turn.run_id");
    expect(() => parseAgentWireMessage(JSON.stringify({
      jsonrpc: "2.0",
      id: "request-3",
      method: "resolve_artifact",
      params: { session_id: "session-1" },
    }))).toThrow("resolve_artifact.artifact_id");
    expect(() => parseAgentWireMessage(JSON.stringify({
      jsonrpc: "2.0",
      id: "request-4",
      method: "resolve_attachment",
      params: { session_id: "session-1" },
    }))).toThrow("resolve_attachment.attachment_id");
  });

  test("normalizes typed Dashboard RPC inputs", () => {
    expect(parseDashboardRpcCall({
      operation: "sessions.list",
      input: { query: "  order  ", limit: 999, offset: -5 },
    })).toEqual({
      operation: "sessions.list",
      input: { query: "order", limit: 200, offset: 0 },
    });
    expect(parseDashboardRpcCall({
      operation: "sessions.detail",
      input: { session_id: "session-1", message_before: " cursor-2 " },
    })).toEqual({
      operation: "sessions.detail",
      input: { session_id: "session-1", message_limit: 10, message_before: "cursor-2" },
    });
    expect(parseDashboardRpcCall({
      operation: "sessions.send",
      input: { session_id: " session-1 ", text: "  hello  " },
    })).toEqual({
      operation: "sessions.send",
      input: { session_id: "session-1", text: "hello" },
    });
    expect(parseDashboardRpcCall({
      operation: "sessions.send",
      input: { text: " first message " },
    })).toEqual({ operation: "sessions.send", input: { text: "first message" } });
    expect(parseDashboardRpcCall({
      operation: "sessions.send",
      input: { text: "", attachment_ids: [" file-1 "] },
    })).toEqual({ operation: "sessions.send", input: { text: "", attachment_ids: ["file-1"] } });
    expect(parseDashboardRpcCall({
      operation: "sessions.file.open",
      input: { session_id: " session-1 ", artifact_id: " artifact-1 " },
    })).toEqual({
      operation: "sessions.file.open",
      input: { session_id: "session-1", artifact_id: "artifact-1" },
    });
    expect(parseDashboardRpcCall({
      operation: "sessions.attachment.open",
      input: { session_id: " session-1 ", attachment_id: " attachment-1 " },
    })).toEqual({
      operation: "sessions.attachment.open",
      input: { session_id: "session-1", attachment_id: "attachment-1" },
    });
    expect(parseDashboardRpcCall({
      operation: "sessions.pin",
      input: { session_id: " session-1 ", pinned: true },
    })).toEqual({ operation: "sessions.pin", input: { session_id: "session-1", pinned: true } });
    expect(parseDashboardRpcCall({
      operation: "sessions.delete",
      input: { session_id: " session-1 " },
    })).toEqual({ operation: "sessions.delete", input: { session_id: "session-1" } });
    expect(parseDashboardRpcCall({
      operation: "models.update",
      input: {
        provider: " deepseek ",
        model: " deepseek-v4-flash ",
        credential_source: "cloud",
      },
    })).toEqual({
      operation: "models.update",
      input: {
        provider: "deepseek",
        model: "deepseek-v4-flash",
        credential_source: "cloud",
      },
    });
  });

  test("validates conversation model scopes and optimistic versions", () => {
    expect(parseDashboardRpcCall({ operation: "models.current", input: { session_id: " a " } }))
      .toEqual({ operation: "models.current", input: { session_id: "a" } });
    expect(parseDashboardRpcCall({ operation: "models.current", input: {} }).input).toEqual({});
    for (const [operation, fields] of [
      ["models.update", { provider: "deepseek", model: "deepseek-v4-flash", credential_source: "local" }],
      ["models.thinking.update", { level: "high" }],
    ] as const) {
      expect(parseDashboardRpcCall({ operation, input: { ...fields, session_id: "a", selection_version: 0 } }).input)
        .toEqual({ ...fields, session_id: "a", selection_version: 0 });
      for (const remember_default of [true, false]) {
        expect(parseDashboardRpcCall({ operation, input: { ...fields, session_id: "a", remember_default } }).input)
          .toEqual({ ...fields, session_id: "a", remember_default });
      }
      for (const scope of [
        { selection_version: 1 }, { session_id: "" }, { session_id: null },
        { remember_default: false }, { session_id: "a", remember_default: "false" }, { session_id: "a", remember_default: null },
        ...[-1, 0.5, "1", NaN, Number.MAX_SAFE_INTEGER + 1].map(selection_version => ({ session_id: "a", selection_version })),
      ]) expect(() => parseDashboardRpcCall({ operation, input: { ...fields, ...scope } })).toThrow();
    }
  });

  test("rejects malformed and agent-local Dashboard RPC calls", () => {
    expect(() => parseDashboardRpcCall({ operation: "backgroundTasks.list", input: {} }))
      .toThrow("unsupported Dashboard RPC operation");
    expect(() => parseDashboardRpcCall({
      operation: "sessions.detail",
      input: { session_id: "session-1", message_page: 2 },
    })).toThrow("unsupported fields");
    expect(() => parseDashboardRpcCall({
      operation: "models.update",
      input: { provider: "kimi_coding", enabled: true },
    })).toThrow("unsupported fields");
    expect(() => parseAgentWireMessage(JSON.stringify({
      jsonrpc: "2.0",
      id: "request-dashboard",
      method: "dashboard_call",
      params: { operation: "channels.health", input: {} },
    }))).toThrow("owned by Electron Main");
    for (const operation of ["channels.feishu.owner", "channels.feishu.owner.pair", "channels.feishu.reconnect"] as const) {
      const input = { app_id: "cli_0123456789abcdef" };
      expect(parseDashboardRpcCall({ operation, input })).toEqual({ operation, input });
      expect(() => parseDashboardRpcCall({ operation, input: { app_secret: "ignored" } })).toThrow("unsupported fields");
    }
    expect(() => parseDashboardRpcCall({ operation: "channels.feishu.groups.update",
      input: { app_id: "team", chat_id: "oc_1", enabled: "false" } })).toThrow();
    const mainOwnedInput: Record<string, unknown> = {
      "channels.feishu.groups": { app_id: "team" },
      "channels.feishu.groups.update": { app_id: "team", chat_id: "oc_1", enabled: true },
      "sessions.send": { text: "hello" },
      "sessions.file.open": { session_id: "session-1", artifact_id: "artifact-1" },
      "sessions.file.reveal": { session_id: "session-1", artifact_id: "artifact-1" },
      "sessions.attachment.open": { session_id: "session-1", attachment_id: "attachment-1" },
      "sessions.attachment.preview": { session_id: "session-1", attachment_id: "attachment-1" },
      "sessions.image_view.preview": { session_id: "session-1", view_id: "view-1" },
      "channels.feishu.owner": {},
      "channels.feishu.owner.pair": {},
      "channels.feishu.reconnect": {},
    };
    for (const operation of [
      "sessions.send", "sessions.stop", "sessions.activity", "sessions.file.open",
      "sessions.file.reveal", "sessions.attachment.open", "sessions.attachment.preview", "sessions.image_view.preview",
      "channels.feishu.owner", "channels.feishu.owner.pair", "channels.feishu.reconnect",
      "channels.feishu.groups", "channels.feishu.groups.update",
    ]) {
      expect(() => parseAgentWireMessage(JSON.stringify({
        jsonrpc: "2.0",
        id: `request-${operation}`,
        method: "dashboard_call",
        params: { operation, input: mainOwnedInput[operation] ?? { session_id: "session-1" } },
      }))).toThrow("owned by Electron Main");
    }
    expect(() => parseDashboardRpcCall({ operation: "sessions.file.open", input: { session_id: "s" } }))
      .toThrow("sessions.file.open.artifact_id must be a string");
    expect(() => parseDashboardRpcCall({ operation: "sessions.file.reveal", input: { session_id: "s" } }))
      .toThrow("sessions.file.reveal.artifact_id must be a string");
    expect(parseDashboardRpcCall({
      operation: "sessions.file.reveal",
      input: { session_id: "s", artifact_id: "a" },
    })).toEqual({ operation: "sessions.file.reveal", input: { session_id: "s", artifact_id: "a" } });
    expect(() => parseDashboardRpcCall({
      operation: "sessions.file.open",
      input: { session_id: "s", artifact_id: "artifact-1", reveal: true },
    })).toThrow("unsupported fields");
    expect(() => parseDashboardRpcCall({ operation: "sessions.send", input: { text: " " } }))
      .toThrow("requires text or an attachment");
    expect(parseDashboardRpcCall({ operation: "sessions.attachment.preview",
      input: { session_id: "s", attachment_id: "a", variant: "expanded" },
    })).toEqual({ operation: "sessions.attachment.preview", input: { session_id: "s", attachment_id: "a", variant: "expanded" } });
    expect(() => parseDashboardRpcCall({ operation: "sessions.attachment.preview",
      input: { session_id: "s", attachment_id: "a", path: "/arbitrary" },
    })).toThrow("unsupported fields");
    expect(() => parseDashboardRpcCall({ operation: "sessions.attachment.preview",
      input: { session_id: "s", attachment_id: "a", variant: "original" },
    })).toThrow("variant must be");
    expect(() => parseDashboardRpcCall({
      operation: "sessions.send",
      input: { text: "", attachment_ids: ["same", "same"] },
    })).toThrow("duplicate IDs");
    const manyAttachmentIds = Array.from({ length: 25 }, (_, index) => `file-${index}`);
    expect(parseDashboardRpcCall({
      operation: "sessions.send",
      input: { text: "", attachment_ids: manyAttachmentIds },
    })).toEqual({
      operation: "sessions.send",
      input: { text: "", attachment_ids: manyAttachmentIds },
    });
    const largeMessage = { operation: "sessions.send" as const, input: { text: "字".repeat(460_000) } };
    expect(parseDashboardRpcCall(largeMessage)).toEqual(largeMessage);
    expect(() => parseDashboardRpcCall({ ...largeMessage, input: { text: "ok", directory: "x".repeat(1_000_001) } }))
      .toThrow("too large");
    expect(() => parseDashboardRpcCall({ operation: "sessions.stop", input: { session_id: "s", all: true } }))
      .toThrow("unsupported fields");
    expect(() => parseDashboardRpcCall({ operation: "sessions.pin", input: { session_id: "s", pinned: "yes" } }))
      .toThrow("sessions.pin.pinned must be a boolean");
    expect(() => parseDashboardRpcCall({ operation: "sessions.delete", input: { session_id: "s", force: true } }))
      .toThrow("unsupported fields");
    expect(() => parseDashboardRpcCall({
      operation: "models.update",
      input: { provider: "x".repeat(1_000_001) },
    })).toThrow("too large");
    expect(() => parseDashboardRpcCall({
      operation: "models.update",
      input: { provider: "界".repeat(400_000) },
    })).toThrow("too large");
  });
});

test("conversation identity and bidirectional cursor inputs are explicit", () => {
  expect(parseDashboardRpcCall({operation:"sessions.send",input:{text:"hello",client_message_id:"client-1"}})).toEqual({operation:"sessions.send",input:{text:"hello",client_message_id:"client-1"}});
  expect(parseDashboardRpcCall({operation:"sessions.detail",input:{session_id:"s",message_after:"cursor"}})).toEqual({operation:"sessions.detail",input:{session_id:"s",message_limit:10,message_after:"cursor"}});
  expect(()=>parseDashboardRpcCall({operation:"sessions.detail",input:{session_id:"s",message_before:"a",message_after:"b"}})).toThrow("mutually exclusive");
});


test("image preview RPC accepts registered references and rejects arbitrary paths", () => {
  for (const variant of ["thumbnail", "expanded"] as const) {
    const call = { operation: "sessions.image_view.preview" as const, input: { session_id: "s", view_id: "v", variant } };
    expect(parseDashboardRpcCall(call)).toEqual(call);
  }
  expect(() => parseDashboardRpcCall({ operation: "sessions.image_view.preview",
    input: { session_id: "s", view_id: "v", path: "/arbitrary" },
  })).toThrow("unsupported fields");
  expect(() => parseDashboardRpcCall({ operation: "sessions.image_view.preview",
    input: { session_id: "s", view_id: "v", variant: "original" },
  })).toThrow("variant must be");
});


test("session rename RPC preserves the title for runtime validation and rejects invalid shapes", () => {
  expect(parseDashboardRpcCall({ operation: "sessions.rename", input: { session_id: " s ", title: " 中文\n标题 " } }))
    .toEqual({ operation: "sessions.rename", input: { session_id: "s", title: "中文\n标题" } });
  for (const input of [{ session_id: "s", title: " " }, { session_id: "s", title: 12 }, { session_id: "s", title: "Name", force: true }]) {
    expect(() => parseDashboardRpcCall({ operation: "sessions.rename", input })).toThrow();
  }
});

test("workspace deletion and grouping selectors use stable ids, including an explicit ungrouped selector", () => {
  expect(parseDashboardRpcCall({ operation: "workspaces.delete", input: { workspace_id: "w" } })).toEqual({ operation: "workspaces.delete", input: { workspace_id: "w" } });
  expect(parseDashboardRpcCall({ operation: "sessions.list", input: { workspace_id: null } }).input).toMatchObject({ workspace_id: null });
  expect(parseDashboardRpcCall({ operation: "sessions.list", input: {} }).input).not.toHaveProperty("workspace_id");
  for (const input of [{}, { workspace_id: "" }, { workspace_id: null }, { workspace_id: "w", directory: "/old" }]) {
    expect(() => parseDashboardRpcCall({ operation: "workspaces.delete", input })).toThrow();
    expect(() => parseDashboardRpcCall({ operation: "sessions.create", input })).toThrow();
  }
});

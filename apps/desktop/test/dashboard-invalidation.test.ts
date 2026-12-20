import { describe, expect, test } from "bun:test";
import { type AgentEvent, type DesktopDashboardInvalidation } from "@lxe/desktop-protocol";

import {
  ALL_DASHBOARD_DATA_DOMAINS,
  DashboardInvalidationBatcher,
  dashboardDomainsForMutation,
  dashboardInvalidationForAgentEvent,
} from "../src/main/gateway/dashboard-invalidation";

const lifecycleEvent = (
  type: "thread.started" | "turn.started" | "turn.completed" | "turn.failed",
): AgentEvent => ({

  type,
  thread_id: "session-1",
  ...(type === "thread.started" ? {} : { turn_id: "turn-1" }),
  payload: {},
} as AgentEvent);

const sessionChanged = (changes: Array<"messages" | "usage" | "artifacts" | "questions" | "permission"> = ["messages"]): AgentEvent => ({

  type: "session.changed",
  thread_id: "session-1",
  payload: { changes },
});

const itemCompleted = (
  emitKind: "stream" | "final" | "tool" | "progress",
  state: "delta" | "final" | "error" | "" = "",
): AgentEvent => ({

  type: "item.completed",
  thread_id: "session-1",
  turn_id: "turn-1",
  payload: {
    session_id: "session-1",
    turn_id: "turn-1",
    response_route_id: "route-1",
    content: "secret",
    thinking: "",
    redacted_thinking_count: 0,
    thinking_elapsed_ms: 0,
    tool_pending: false,
    tool_elapsed_ms: 0,
    tool_steps: [],
    emit_id: "emit-1",
    ...(emitKind === "stream"
      ? {
          emit_kind: "stream" as const,
          stream_type: "final_answer" as const,
          state: state as "delta" | "final" | "error",
          seq: 1,
          process_parts: [],
          display_metrics: {
            status: "running" as const,
            phase: "generating_answer" as const,
            elapsed_ms: 1,
            model: "test",
            input_tokens: 0,
            output_tokens: 0,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: 0,
            context_tokens: 0,
            context_window_tokens: 1,
          },
        }
      : { emit_kind: emitKind, stream_type: "" as const, state: "" as const, seq: 0 as const }),
  },
} as AgentEvent);

describe("Dashboard invalidation bridge", () => {
  test("running output does not invalidate or refetch history", () => {
    expect(dashboardInvalidationForAgentEvent({ type: "background_task.changed", thread_id: "s", turn_id: "t",
      payload: { tool_call_id: "call", task: { revision: 1, exec_id: "exec", session_id: "s", origin_turn_id: "t", status: "running",
        pid: 1, command: "run", cwd: "/", started_at: 1, ended_at: null, duration_sec: 1, exit_code: null, truncated: false, output_tail: "first" },
        step: { id: "call", name: "exec", title: "Run command", detail: "run", icon_token: "setting_outlined", status: "running", duration_ms: 1000 } },
    })).toBeUndefined();
  });
  test("question changes and answer acknowledgements invalidate session snapshots", () => {
    expect(dashboardInvalidationForAgentEvent(sessionChanged(["questions"]))).toEqual({ domains: ["sessions"], sessionIds: ["session-1"] });
    expect(dashboardDomainsForMutation("sessions.answer")).toEqual(["sessions"]);
  });
  test("permission acknowledgements and events target one session without narrowing a restart", () => {
    const published: DesktopDashboardInvalidation[] = [];
    const batcher = new DashboardInvalidationBatcher(event => published.push(event));
    const permission = dashboardInvalidationForAgentEvent(sessionChanged(["permission"]))!;
    expect(permission).toEqual({ domains: ["sessions"], sessionIds: ["session-1"] });
    batcher.pushMutation({ operation: "sessions.permission.set", input: { session_id: "session-1", permission_mode: "read-only" } });
    batcher.flush();
    batcher.push(permission.domains, permission.sessionIds);
    batcher.pushMutation({ operation: "sessions.permission.set", input: { session_id: "session-1", permission_mode: "workspace-write" } });
    batcher.flush();
    batcher.push(ALL_DASHBOARD_DATA_DOMAINS);
    batcher.push(permission.domains, permission.sessionIds);
    batcher.flush();
    expect(published).toEqual([
      { revision: 1, domains: ["sessions"], session_ids: ["session-1"] },
      { revision: 2, domains: ["sessions"], session_ids: ["session-1"] },
      { revision: 3, domains: ALL_DASHBOARD_DATA_DOMAINS, session_ids: [] },
    ]);
  });
  test("maps runtime events to the minimum data domains", () => {
    expect(dashboardInvalidationForAgentEvent(sessionChanged(["messages", "usage", "artifacts"]))).toEqual({
      domains: ["sessions"],
      sessionIds: ["session-1"],
    });
    expect(dashboardInvalidationForAgentEvent(lifecycleEvent("turn.completed"))).toEqual({
      domains: ["stats"],
      sessionIds: [],
    });
    expect(dashboardInvalidationForAgentEvent(lifecycleEvent("turn.failed"))).toEqual({
      domains: ["stats"],
      sessionIds: [],
    });
    expect(dashboardInvalidationForAgentEvent(lifecycleEvent("thread.started"))).toBeUndefined();
    expect(dashboardInvalidationForAgentEvent(lifecycleEvent("turn.started"))).toBeUndefined();
    expect(dashboardInvalidationForAgentEvent({

      type: "background_task.changed",
      thread_id: "session-1",
      turn_id: "turn-1",
      payload: {
        tool_call_id: "tool-1",
        task: {
          revision: 1, exec_id: "exec_1234abcd", session_id: "session-1", origin_turn_id: "turn-1",
          status: "completed", pid: 1, command: "echo ok", cwd: "/work", started_at: 1,
          ended_at: 2, duration_sec: 1, exit_code: 0, truncated: false, output_tail: "ok",
        },
        step: { id: "tool-1", name: "exec", title: "Run command", detail: "command", icon_token: "setting_outlined", status: "success", duration_ms: 1000, result_block: { language: "text", content: "ok" } },
      },
    })).toEqual({ domains: ["sessions"], sessionIds: ["session-1"] });
  });

  test("never derives session invalidation from outbound item events", () => {
    expect(dashboardInvalidationForAgentEvent(itemCompleted("stream", "delta"))).toBeUndefined();
    expect(dashboardInvalidationForAgentEvent(itemCompleted("stream", "final"))).toBeUndefined();
    expect(dashboardInvalidationForAgentEvent(itemCompleted("stream", "error"))).toBeUndefined();
    expect(dashboardInvalidationForAgentEvent(itemCompleted("final"))).toBeUndefined();
    expect(dashboardInvalidationForAgentEvent(itemCompleted("tool"))).toBeUndefined();
    expect(dashboardInvalidationForAgentEvent(itemCompleted("progress"))).toBeUndefined();
  });

  test("maps successful mutation operations to their related domains", () => {
    expect(dashboardDomainsForMutation("models.update")).toEqual(["models"]);
    expect(dashboardDomainsForMutation("models.thinking.update")).toEqual(["models"]);
    expect(dashboardDomainsForMutation("mcp.servers.update")).toEqual(["tools"]);
    expect(dashboardDomainsForMutation("sessions.send")).toEqual(["sessions"]);
    expect(dashboardDomainsForMutation("sessions.stop")).toEqual(["sessions"]);
    expect(dashboardDomainsForMutation("sessions.pin")).toEqual(["sessions"]);
    expect(dashboardDomainsForMutation("sessions.delete")).toEqual(["sessions"]);
    expect(dashboardDomainsForMutation("workspaces.register")).toEqual(["sessions"]);
    expect(dashboardDomainsForMutation("workspaces.rename")).toEqual(["sessions"]);
    expect(dashboardDomainsForMutation("workspaces.delete")).toEqual(["sessions"]);
    expect(dashboardDomainsForMutation("sessions.activity")).toEqual([]);
    expect(dashboardDomainsForMutation("sessions.list")).toEqual([]);
  });

  test("coalesces events for two seconds and preserves a trailing window", () => {
    const published: DesktopDashboardInvalidation[] = [];
    let callback: (() => void) | undefined;
    let delay = 0;
    const batcher = new DashboardInvalidationBatcher(
      (invalidation) => published.push(invalidation),
      2_000,
      ((next, timeout) => {
        callback = next;
        delay = timeout;
        return 1 as unknown as ReturnType<typeof setTimeout>;
      }),
      () => undefined,
    );

    batcher.push(["sessions"], ["session-1"]);
    batcher.push(["stats", "sessions"], ["session-1", "session-2"]);
    expect(delay).toBe(2_000);
    expect(published).toEqual([]);
    callback?.();

    expect(published).toEqual([{
      revision: 1,
      domains: ["sessions", "stats"],
      session_ids: ["session-1", "session-2"],
    }]);
    const wire = JSON.stringify(published[0]);
    expect(wire).not.toContain("secret");
    expect(wire).not.toContain("password");
    expect(wire).not.toContain("path");

    batcher.push(["sessions"], ["session-3"]);
    expect(published).toHaveLength(1);
    expect(delay).toBe(2_000);
    callback?.();
    expect(published[1]).toEqual({
      revision: 2,
      domains: ["sessions"],
      session_ids: ["session-3"],
    });
  });
});


test("skill changes refresh all skill lists and details without sending a session message", () => {
  expect(dashboardInvalidationForAgentEvent({ type: "skills.changed", payload: { revision: 3 } }))
    .toEqual({ domains: ["skills"], sessionIds: [] });
  expect(dashboardDomainsForMutation("skills.user.setEnabled")).toEqual(["skills"]);
  expect(dashboardDomainsForMutation("skills.user.delete")).toEqual(["skills"]);
  expect(dashboardDomainsForMutation("skills.user.content")).toEqual([]);
});

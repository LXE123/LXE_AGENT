import { thinking, tool } from "./conversation-fixture";
import { describe, expect, test } from "bun:test";
import type {
  DesktopConversationActivityPayload,
  DesktopConversationStreamBatch,
} from "@lxe/desktop-protocol";
import { applyDesktopStreamBatch } from "../../../src/features/sessions/live-stream";

const metrics = {
  status: "running" as const,
  phase: "thinking" as const,
  elapsed_ms: 16,
  model: "model",
  input_tokens: 0,
  output_tokens: 1,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
  context_tokens: 0,
  context_window_tokens: 100,
};

const activity = (): DesktopConversationActivityPayload => ({
  session_id: "session-1",
  active: {
    turn_id: "turn-1",
    message_id: "message-1",
    text: "hello",
    state: "running",
    started_at: 1,
    user_persisted_at: 1,
    settled_at: 0,
    stream: { seq: 1, revision: 1, state: "delta", items: [
      thinking("thinking-1", "a", { turn_id: "turn-1", status: "streaming" }),
      tool("tool-1", "read", { status: "running" }, { turn_id: "turn-1" }),
    ],
      display_metrics: metrics,
    },
  },
  queued: [],
  latest: null,
});

const batch = (patch: Partial<DesktopConversationStreamBatch> = {}): DesktopConversationStreamBatch => ({
  session_id: "session-1",
  turn_id: "turn-1",
  emit_id: "emit-1",
  seq: 2,
  mutations: [
    { kind: "item_delta", revision: 2, item_id: "thinking-1", field: "text", delta: "bc" },
    { kind: "turn_updated", revision: 3, persisted_revision: 2, state: "delta", display_metrics: { ...metrics, elapsed_ms: 32 } },
  ],
  ...patch,
});

describe("desktop live stream state", () => {
  test("updates only the changed Part and preserves unaffected references", () => {
    const current = activity();
    const originalParts = current.active!.stream!.items;
    const result = applyDesktopStreamBatch(current, batch());
    expect(result.status).toBe("applied");
    expect(result.activity.active?.stream?.items[0]).toMatchObject({ text: "abc", revision: 2 });
    expect(result.activity.active?.stream?.items[0]).not.toBe(originalParts[0]);
    expect(result.activity.active?.stream?.items[1]).toBe(originalParts[1]);
    expect(result.activity.active?.stream?.seq).toBe(2);
  });

  test("rejects sequence gaps and unknown Part deltas without guessing", () => {
    const current = activity();
    expect(applyDesktopStreamBatch(current, batch({ seq: 4 })).status).toBe("gap");
    expect(applyDesktopStreamBatch(current, batch({
      mutations: [{ kind: "item_delta", revision: 2, item_id: "missing", field: "text", delta: "x" }],
    })).status).toBe("gap");
    expect(current.active?.stream?.items[0]).toMatchObject({ text: "a" });
  });

  test("ignores duplicate batches", () => {
    expect(applyDesktopStreamBatch(activity(), batch({ seq: 1 })).status).toBe("ignored");
  });
});

test("upserts keep existing positions, append new IDs once and advance the turn watermark", () => {
  const current = activity();
  const item = tool("second", "exec", { status: "running" }, { turn_id: "turn-1", revision: 2 });
  const finished = { ...item, revision: 3, tool: { ...item.tool, status: "success" as const } };
  const terminalMetrics = { ...metrics, elapsed_ms: 40 };
  const mutations: DesktopConversationStreamBatch["mutations"] = [
    { kind: "item_upsert", item },
    { kind: "item_upsert", item: finished },
    { kind: "turn_updated", state: "final", revision: 4, persisted_revision: 3, display_metrics: terminalMetrics },
  ];
  const result = applyDesktopStreamBatch(current, batch({ mutations }));
  expect(result.status).toBe("applied");
  expect(result.activity.active?.stream).toEqual({
    seq: 2, revision: 4, persisted_revision: 3, state: "final", display_metrics: terminalMetrics,
    items: [...current.active!.stream!.items, finished],
  });
  const stale = applyDesktopStreamBatch(current, batch({ mutations: [...mutations, { kind: "item_upsert", item }] }));
  expect(stale.status).toBe("gap");
  expect(stale.activity).toBe(current);
  expect(current.active!.stream!.items).toHaveLength(2);
});

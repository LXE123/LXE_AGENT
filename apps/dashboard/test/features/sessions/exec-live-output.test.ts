import { detail, liveTurn, meta, tool, user } from "./conversation-fixture";
import { expect, test } from "bun:test";
import type { BackgroundTaskChangedPayload, DesktopConversationTurnPayload } from "@lxe/desktop-protocol";
import { ConversationDisplayController } from "../../../src/features/sessions/display-controller";
import { conversationLayout } from "../../../src/features/sessions/conversation-layout";
import type { ConversationRow } from "../../../src/features/sessions/presentation";
const rowStep = (row?: ConversationRow) => row?.item?.kind === "tool" ? row.item.tool : undefined;
import { connectExecLiveOutput } from "../../../src/features/sessions/exec-live-output";

const update = (revision: number, status: "running" | "failed" = "running"): BackgroundTaskChangedPayload => ({
  tool_call_id: "call",
  task: { exec_id: "exec", session_id: "s", origin_turn_id: "turn", revision, status,
    pid: 1, command: "command", cwd: "/", started_at: 1, ended_at: status === "running" ? null : 2,
    duration_sec: 1, exit_code: status === "running" ? null : 4, truncated: false, output_tail: `output-${revision}` },
  step: { id: "call", name: "exec", title: "Run command", detail: "command", icon_token: "x",
    status: status === "running" ? "running" : "error", duration_ms: 1000,
    ...(status === "running" ? { result_block: { language: "text", content: `output-${revision}` } }
      : { error_block: { language: "text", content: `output-${revision}` } }) },
});

test("recovery subscribes first, merges newer events and discards reads after leaving the session", async () => {
  const controller = new ConversationDisplayController();
  controller.select("s");
  controller.receiveActivity({ session_id: "s", active: null, queued: [], latest: turn() });
  let receive!: (value: BackgroundTaskChangedPayload) => void;
  let resolve!: (value: { items: BackgroundTaskChangedPayload[] }) => void;
  let unsubscribed = false;
  const connection = connectExecLiveOutput(controller, callback => {
    receive = callback; return () => { unsubscribed = true; };
  }, () => {
    expect(receive).toBeDefined();
    return new Promise(done => { resolve = done; });
  }, error => { throw error; });
  const body = () => rowStep(controller.getSnapshot().rows.find(row => row.kind === "tool"))?.result_block?.content;
  const first = connection.refresh();
  await Promise.resolve();
  receive(update(3));
  resolve({ items: [update(2)] });
  await first;
  expect(body()).toBe("output-3");
  // A runtime restart has no retained processes; remove only snapshots predating this read.
  const restarted = connection.refresh();
  await Promise.resolve();
  resolve({ items: [] });
  await restarted;
  expect(body()).toBe("output-0");
  const leaving = connection.refresh();
  await Promise.resolve();
  connection.dispose();
  controller.select("other");
  resolve({ items: [update(4)] });
  await leaving;
  expect(unsubscribed).toBe(true);
  expect(controller.getSnapshot().rows).toHaveLength(0);
});

test("repeated call IDs in different turns do not share output and stale history cannot replace live previews", () => {
  const controller = new ConversationDisplayController();
  controller.select("s");
  controller.receiveActivity({ session_id: "s", active: { ...turn(), state: "running", settled_at: 0 }, latest: turn("other"), queued: [] });
  controller.receiveExecUpdate(update(9));
  const tool = (turnId: string) => rowStep(controller.getSnapshot().rows.find(row => row.kind === "tool" && row.turnId === turnId));
  expect(tool("turn")?.result_block?.content).toBe("output-9");
  expect(tool("other")?.result_block?.content).toBe("output-0");
  controller.receiveExecUpdate({ ...update(12), task: { ...update(12).task, session_id: "other-session" } });
  controller.receiveHistory(detail(), "latest");
  expect(tool("turn")?.result_block?.content).toBe("output-9");
});
const turn = (id = "turn"): DesktopConversationTurnPayload => liveTurn([tool("call","exec",update(0).step,{turn_id:id})],
  {turn_id:id,message_id:id,state:"completed",settled_at:2000});

test("a settled turn needs a live task to keep an exec and its folded summary running", () => {
  const controller = new ConversationDisplayController();
  controller.select("s");
  const exec = tool("call", "exec", { status: "running" });
  const items = [exec, tool("read", "read")];
  const batch = () => conversationLayout(controller.getSnapshot().rows).rows.find(row => row.toolBatch)!.toolBatch;
  const row = () => controller.getSnapshot().rows.find(row => row.id === exec.id)!;
  controller.receiveHistory(detail(items, [meta("turn", { status: "running" })]), "latest");
  expect(batch()).toMatchObject({ running: true, expanded: true });
  controller.receiveHistory(detail(items, [meta("turn", { revision: 2 })]), "latest");
  controller.receiveExecSnapshot([], controller.getRevision());
  expect(row().status).toBe("unconfirmed");
  expect(batch()).toMatchObject({ running: false, expanded: false, failures: 0 });
  controller.receiveExecUpdate(update(1));
  expect(row().status).not.toBe("unconfirmed");
  expect(batch()).toMatchObject({ running: true, expanded: true });
  controller.receiveExecUpdate(update(2, "failed"));
  expect(batch()).toMatchObject({ running: false, expanded: false, failures: 1 });
});

test("updates the original row after turn completion and ignores stale streams, snapshots and late running events", () => {
  const controller = new ConversationDisplayController();
  controller.select("s");
  controller.receiveExecUpdate(update(1)); // Output may beat the tool-start frame.
  controller.receiveActivity({ session_id: "s", active: null, queued: [], latest: turn() });
  const rows = () => controller.getSnapshot().rows.filter(row => row.kind === "tool" && row.turnId === "turn");
  expect(rows()).toHaveLength(1);
  const id = rows()[0]!.id;
  expect(rowStep(rows()[0])?.result_block?.content).toBe("output-1");
  // The settled turn hands off to history, which saved the call before the turn ended.
  controller.receiveHistory(detail([user("turn","run"),tool("call","exec",update(0).step)],[meta("turn",{revision:3})]), "latest");
  controller.receiveActivity({ session_id: "s", active: null, queued: [], latest: turn("next-turn") });
  controller.receiveExecUpdate(update(3));
  controller.receiveExecUpdate(update(2));
  expect(rowStep(rows()[0])?.result_block?.content).toBe("output-3");
  controller.receiveExecUpdate(update(4, "failed"));
  controller.receiveExecUpdate(update(5));
  controller.receiveActivity({ session_id: "s", active: null, queued: [], latest: turn() });
  expect(rows()).toHaveLength(1);
  expect(rows()[0]?.id).toBe(id);
  expect(rowStep(rows()[0])?.error_block?.content).toBe("output-4");
  controller.select("other");
  controller.receiveExecUpdate(update(6));
  expect(controller.getSnapshot().rows).toHaveLength(0);
  controller.select("s");
  controller.receiveActivity({ session_id: "s", active: null, queued: [], latest: turn() });
  expect(rowStep(rows()[0])?.result_block?.content).toBe("output-0");
});

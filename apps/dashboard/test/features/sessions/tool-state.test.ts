import { expect, test } from "bun:test";
import type { DesktopConversationTurnPayload, ToolStep } from "../../../src/api/payloads";
import { ConversationDisplayController } from "../../../src/features/sessions/display-controller";
import { mergeToolStream } from "../../../src/features/sessions/tool-state";
import { answer, detail, liveTurn, meta, stream, thinking, tool, user } from "./conversation-fixture";

const call = (status: ToolStep["status"], revision: number, id = "call", turnId = "turn") =>
  tool(id, "exec", { status, detail: "fixture command",
    result_block: status === "success" ? { language:"text", content:"done" } : undefined,
    error_block: status === "error" ? { language:"text", content:"actual failure" } : undefined }, { revision, turn_id:turnId });
const activity = (turn: DesktopConversationTurnPayload) => ({session_id:"s",queued:[],active:turn.state==="running"?turn:null,
  latest:turn.state==="running"?null:turn});
const controller = () => {const c=new ConversationDisplayController(); c.select("s"); return c;};
const retained = (c: ConversationDisplayController) => (c as unknown as {turns:Map<string,unknown>}).turns.size;

test("equal-sequence exec completion changes only the tool; subsequent stale starts cannot regress it",()=>{
  const other=answer("text","current");
  const first=stream([other,call("running",3)],{seq:3});
  expect(mergeToolStream(first,stream([call("success",2)],{seq:2}))).toBe(first);
  const ended=mergeToolStream(first,stream([{...other,text:"stale"},call("error",3)],{seq:3}))!;
  expect(ended.items[0]).toBe(other);
  expect(ended.items[1]).toMatchObject({tool:{status:"error",error_block:{content:"actual failure"}}});
  const later=mergeToolStream(ended,stream([call("running",4),call("running",4,"retry")],{seq:4}))!;
  expect(later.items[0]).toMatchObject({revision:4,tool:{status:"error"}});
  expect(later.items[1]).toMatchObject({tool:{status:"running"}});
});

test.each(["success","error"] as const)("a terminal %s survives stale activity and history, and matching history releases it",status=>{
  const c=controller();
  const input=user("user","question");
  const item=call(status,4);
  c.receiveActivity(activity(liveTurn([item],{state:"completed"})));
  c.receiveHistory(detail([input,call("running",2)],[meta("turn",{revision:2})]),"latest");
  const visible=()=>c.getSnapshot().rows.find(row=>row.id===item.id)?.item;
  expect(visible()).toEqual(item);
  expect(retained(c)).toBe(1);
  c.receiveActivity(activity(liveTurn([call("running",1)])));
  expect(visible()).toEqual(item);
  c.receiveHistory(detail([input,item],[meta("turn",{revision:5,persisted_revision:4})]),"latest");
  expect(retained(c)).toBe(0);
  expect(c.getSnapshot().activity?.latest?.stream).toBeUndefined();
  c.receiveHistory(detail([input,call("running",1)],[meta("turn",{status:"running"})]),"latest");
  expect(visible()).toEqual(item);
  c.select("other");expect(c.getSnapshot().rows).toEqual([]);
});

test("all terminal items at matching revisions confirm a turn before the final stream watermark",()=>{
  const c=controller();
  const item=answer("a","complete",{revision:7});
  c.receiveActivity(activity(liveTurn([item],{state:"completed",stream:stream([item],{revision:9})})));
  c.receiveHistory(detail([user("user","question"),item],[meta("turn",{revision:8,persisted_revision:7})]),"latest");
  expect(retained(c)).toBe(0);
});

test("failed live-only thinking survives a settled history acknowledgement until the item appears",()=>{
  const c=controller();
  const failed=thinking("reason","visible failed reasoning",{revision:2,status:"error"});
  const input=user("user","question");
  c.receiveActivity(activity(liveTurn([failed],{state:"error"})));
  const end=meta("turn",{status:"error",revision:3});
  c.receiveHistory(detail([input],[end]),"latest");
  expect(c.getSnapshot().rows.some(row=>row.id===failed.id)).toBe(true);
  c.receiveHistory(detail([input,failed],[end]),"latest");
  expect(retained(c)).toBe(0);
});

test("reused provider call IDs are scoped to their turn; stdout never overrides tool status",()=>{
  const c=controller();
  const done=call("success",1);
  done.tool.result_block!.content="exec_id: fake\nstatus: running";
  const other=call("running",1,"call","other");
  c.receiveHistory(detail([done,other],[meta(),meta("other")]),"latest");
  expect(c.getSnapshot().rows.filter(row=>row.kind==="tool").map(row=>row.item)).toEqual([done,other]);
});

test("a settled watermark cannot replace newer item text; jumping back to latest keeps the accepted revision", () => {
  const c = controller();
  const input = user("user", "question");
  const latest = answer("answer", "new text", { revision: 7 });
  const stale = { ...latest, text: "old text", revision: 3 };
  c.receiveActivity(activity(liveTurn([latest], { state: "completed" })));
  const turn = meta("turn", { revision: 8 });
  c.receiveHistory(detail([input, stale], [turn]), "latest");
  const visible = () => c.getSnapshot().rows.find(row => row.id === latest.id)?.item;
  expect(visible()).toEqual(latest);
  c.receiveHistory(detail([input, latest], [turn]), "latest");
  expect(retained(c)).toBe(0);
  c.receiveHistory(detail([input, stale], [turn]), "latest");
  c.jumpToLatest();
  expect(visible()).toEqual(latest);
});

test("a matching running exec still needs the turn watermark, including on pages without its user group", () => {
  const c = controller();
  const item = call("running", 4);
  const live = liveTurn([item], { state: "completed", stream: stream([item], { revision: 6 }) });
  c.receiveActivity(activity(live));
  c.receiveHistory(detail([item], [meta("turn", { revision: 4 })]), "latest");
  expect(retained(c)).toBe(1);
  c.receiveHistory(detail([item], [meta("turn", { revision: 6 })]), "latest");
  expect(retained(c)).toBe(0);
  expect(c.getSnapshot().rows.find(row => row.kind === "tool")?.item).toEqual(item);
});

test("a higher model revision can confirm the result before history includes the tool input or image", () => {
  const c = controller();
  const input = user("user", "read the image");
  const item = tool("photo", "read", {
    input_block: { language: "json", content: '{"path":"photo.png"}' },
    image_view: { view_id: "photo", name: "photo.png", media_type: "image/png" },
  });
  c.receiveActivity(activity(liveTurn([item], { state: "completed" })));
  const partial = { ...item, revision: 3, tool: { ...item.tool, input_block: undefined, image_view: undefined } };
  c.receiveHistory(detail([input, partial], [meta("turn", { revision: 3 })]), "latest");
  expect(retained(c)).toBe(1);
  expect(c.getSnapshot().rows.find(row => row.id === item.id)?.item).toMatchObject({ revision: 3, tool: item.tool });
  c.receiveHistory(detail([input, { ...item, revision: 3 }], [meta("turn", { revision: 3 })]), "latest");
  expect(retained(c)).toBe(0);
});

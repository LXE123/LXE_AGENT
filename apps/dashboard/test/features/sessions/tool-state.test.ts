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

// History revisions count transcript events across the whole session; stream revisions count display
// changes within one turn. The fixtures below use realistic values for both to keep them apart.
test.each(["success","error"] as const)("in a long session a terminal %s stays live until history records the turn end",status=>{
  const c=controller();
  const input=user("user","question");
  const item=call(status,4);
  c.receiveActivity(activity(liveTurn([item],{state:"completed",stream:stream([item],{revision:41})})));
  c.receiveHistory(detail([input,call("running",3000)],[meta("turn",{status:"running",revision:3000})]),"latest");
  const visible=()=>c.getSnapshot().rows.find(row=>row.id===item.id)?.item;
  expect(visible()).toEqual(item);
  expect(retained(c)).toBe(1);
  c.receiveActivity(activity(liveTurn([call("running",1)])));
  expect(visible()).toEqual(item);
  const saved={...item,revision:3005};
  c.receiveHistory(detail([input,saved],[meta("turn",{revision:3005,persisted_revision:3005})]),"latest");
  expect(retained(c)).toBe(0);
  expect(c.getSnapshot().activity?.latest?.stream).toBeUndefined();
  expect(visible()).toEqual(saved);
  c.receiveHistory(detail([input,call("running",3000)],[meta("turn",{status:"running",revision:3000})]),"latest");
  expect(visible()).toEqual(saved);
  c.select("other");expect(c.getSnapshot().rows).toEqual([]);
});

test("in a new session a long answer hands off as soon as history records the turn end",()=>{
  const c=controller();
  const item=answer("a","complete",{revision:298});
  c.receiveActivity(activity(liveTurn([item],{state:"completed",stream:stream([item],{revision:300})})));
  const saved={...item,revision:6};
  c.receiveHistory(detail([user("user","question"),saved],[meta("turn",{revision:6,persisted_revision:6})]),"latest");
  expect(retained(c)).toBe(0);
  expect(c.getSnapshot().rows.find(row=>row.id===item.id)?.item).toEqual(saved);
});

test("all terminal items at matching revisions confirm a turn before the final stream watermark",()=>{
  const c=controller();
  const item=answer("a","complete",{revision:7});
  c.receiveActivity(activity(liveTurn([item],{state:"completed",stream:stream([item],{revision:9})})));
  c.receiveHistory(detail([user("user","question"),item],[meta("turn",{revision:8,persisted_revision:7})]),"latest");
  expect(retained(c)).toBe(0);
});

test("older transcripts drop live-only interrupted reasoning once history records the turn end",()=>{
  const c=controller();
  const failed=thinking("reason","interrupted reasoning",{revision:2,status:"error"});
  const input=user("user","question");
  c.receiveActivity(activity(liveTurn([failed],{state:"cancelled"})));
  c.receiveHistory(detail([input],[meta("turn",{status:"running",revision:2})]),"latest");
  expect(c.getSnapshot().rows.some(row=>row.id===failed.id)).toBe(true);
  c.receiveHistory(detail([input],[meta("turn",{status:"cancelled",revision:4})]),"latest");
  expect(retained(c)).toBe(0);
  expect(c.getSnapshot().rows.some(row=>row.id===failed.id)).toBe(false);
});

test("saved interrupted reasoning hands off to the history text when the turn settles", () => {
  const c = controller();
  const live = thinking("partial:0", "checking", { revision: 2, status: "error" });
  const saved = { ...live, text: "checking the order", revision: 4 };
  const items = [user("user", "question"), saved];
  const reasoningRows = () => c.getSnapshot().rows.filter(row => row.item?.kind === "thinking").map(row => row.item);
  c.receiveActivity(activity(liveTurn([live], { state: "cancelled" })));
  c.receiveHistory(detail(items, [meta("turn", { status: "running", revision: 3 })]), "latest");
  expect(reasoningRows()).toEqual([live]);
  c.receiveHistory(detail(items, [meta("turn", { status: "cancelled", revision: 4 })]), "latest");
  expect(retained(c)).toBe(0);
  expect(reasoningRows()).toEqual([saved]);
});

test("reused provider call IDs are scoped to their turn; stdout never overrides tool status",()=>{
  const c=controller();
  const done=call("success",1);
  done.tool.result_block!.content="exec_id: fake\nstatus: running";
  const other=call("running",1,"call","other");
  c.receiveHistory(detail([done,other],[meta(),meta("other")]),"latest");
  expect(c.getSnapshot().rows.filter(row=>row.kind==="tool").map(row=>row.item)).toEqual([done,other]);
});

test("history read during the turn cannot replace newer live text, and stale pages cannot after the end", () => {
  const c = controller();
  const input = user("user", "question");
  const latest = answer("answer", "new text", { revision: 7 });
  c.receiveActivity(activity(liveTurn([latest], { state: "completed" })));
  c.receiveHistory(detail([input, { ...latest, text: "old text", revision: 8 }], [meta("turn", { status: "running", revision: 8 })]), "latest");
  const visible = () => c.getSnapshot().rows.find(row => row.id === latest.id)?.item;
  expect(visible()).toEqual(latest);
  const saved = { ...latest, revision: 10 };
  c.receiveHistory(detail([input, saved], [meta("turn", { revision: 10 })]), "latest");
  expect(retained(c)).toBe(0);
  c.receiveHistory(detail([input, { ...latest, text: "old text", revision: 8 }], [meta("turn", { status: "running", revision: 8 })]), "latest");
  c.jumpToLatest();
  expect(visible()).toEqual(saved);
});

test("a settled turn hands off even on pages without its user group", () => {
  const c = controller();
  const item = call("running", 4);
  c.receiveActivity(activity(liveTurn([item], { state: "completed", stream: stream([item], { revision: 6 }) })));
  c.receiveHistory(detail([item], [meta("turn", { revision: 4 })]), "latest");
  expect(retained(c)).toBe(0);
  expect(c.getSnapshot().rows.find(row => row.kind === "tool")?.item).toEqual(item);
});

test("a history read during the turn cannot strip the live tool input or image", () => {
  const c = controller();
  const input = user("user", "read the image");
  const item = tool("photo", "read", {
    input_block: { language: "json", content: '{"path":"photo.png"}' },
    image_view: { view_id: "photo", name: "photo.png", media_type: "image/png" },
  });
  c.receiveActivity(activity(liveTurn([item], { state: "running" })));
  const partial = { ...item, revision: 3000, tool: { ...item.tool, input_block: undefined, image_view: undefined } };
  c.receiveHistory(detail([input, partial], [meta("turn", { status: "running", revision: 3000 })]), "latest");
  expect(retained(c)).toBe(1);
  expect(c.getSnapshot().rows.find(row => row.id === item.id)?.item).toEqual(item);
  c.receiveHistory(detail([input, { ...item, revision: 3002 }], [meta("turn", { revision: 3002 })]), "latest");
  expect(retained(c)).toBe(0);
});

import { describe, expect, test } from "bun:test";
import { acknowledgeConversationSend, conversationRows, type PendingMessage } from "../../../src/features/sessions/presentation";
import { boundConversationWindow, appendConversationWindow, prependConversationWindow } from "../../../src/features/sessions/model";
import { answer, detail, meta, liveTurn, tool, user } from "./conversation-fixture";

const page = (start:number,end:number) => detail(Array.from({length:end-start},(_,i) =>
  user(String(start+i),"message",{display_group_id:"g"+(start+i),turn_id:undefined})));
const pending: PendingMessage = {pendingId:"client",sessionId:"s",text:"same text",attachments:[],createdAt:1000};
const stored = user("client",pending.text);
const turn = liveTurn([], {client_message_id:"client",message_id:"server",text:pending.text,state:"completed"});
test("only imagegen artifacts are shown as generated images across history and live reconciliation", () => {
  const generated = { artifact_id: "a", name: "image.png", turn_id: "turn", tool_call_id: "image-call" };
  const ordinary = { ...generated, artifact_id: "b", tool_call_id: "other-call" };
  const turns = [meta("turn", { artifacts: [ordinary, generated, generated] })];
  const calls = [tool("image-call", "imagegen"), tool("other-call", "exec")];
  for (const rows of [conversationRows(detail([stored, ...calls], turns), [], []),
    conversationRows(detail([stored], turns), [liveTurn(calls)], [])]) {
    expect(rows.find(row => row.kind === "artifacts")?.artifacts).toEqual([ordinary, { ...generated, generatedImage: true }]);
  }
});
test("steering stays between generations in history, partial history and live snapshots", () => {
  const before = answer("before","Checking",{presentation:"process"});
  const steering = user("second","New direction",{steering:true});
  const after = answer("after","After steering");
  const items = [stored,before,steering,after];
  const live = liveTurn([before,steering,after],{...turn,state:"running",stream:liveTurn([before,steering,after]).stream,
    steering:[{client_message_id:"second",message_id:"m2",text:steering.text,created_at:1000}]});
  for (const rows of [conversationRows(detail(items),[],[]),conversationRows(detail([stored,before,after]),[live],[]),
    conversationRows(detail(items),[live],[]),conversationRows(detail(),[live],[])]) {
    expect(rows.filter(row=>row.kind==="message").map(row=>row.id)).toEqual(items.map(item=>item.id));
  }
  expect(conversationRows(detail(),[{...live,stream:undefined}],[{...pending,pendingId:"second",steering:true,turnId:"turn"}])
    .filter(row=>row.id==="user:second").map(row=>row.status)).toEqual(["steering"]);
});
test("pending, activity and history share one user bubble; queue status applies only to waiting inputs",()=>{
  for(const items of [[],[stored]]) for(const turns of [[],[turn]]) {
    expect(conversationRows(detail(items),turns,[pending]).filter(row=>row.item?.kind==="user").map(row=>row.id)).toEqual([stored.id]);
  }
  const next = {...turn,state:"queued" as const,turn_id:"next",client_message_id:"next",created_at:1001};
  for (const items of [[],[stored]]) {
    expect(conversationRows(detail(items),[{...turn,state:"queued"},next],[pending]).map(row=>[row.id,row.status]))
      .toEqual([["user:client","queued"],["user:next","queued"]]);
    expect(conversationRows(detail(items),[{...turn,state:"running"},next],[]).filter(row=>row.status==="queued").map(row=>row.id)).toEqual(["user:next"]);
  }
});
test("user markup and slash commands remain literal; a textless cancelled turn can fork",()=>{
  const text = "<environment_context> /office-xlsx /unknown </environment_context> <turn_aborted>";
  const rows = conversationRows(detail([user("u",text)],[meta("turn",{status:"cancelled",forkable:true})]),[],[]);
  expect(rows[0]?.item).toMatchObject({text});
  expect(rows.at(-1)?.answerMeta).toMatchObject({text:"",forkable:true});
});
describe("bounded reading window", () => {
  test("1000 groups remain bounded while paging in both directions", () => {
    let current = page(990,1000);
    for (let i=980;i>=0;i-=10) {
      current = boundConversationWindow(prependConversationWindow(current,page(i,i+10)),[`g${i+10}`],"older");
      expect(current.messages_page.group_cursors!.length).toBeLessThanOrEqual(60);
    }
    expect(current.items[0]!.display_group_id).toBe("g0");
    expect(current.messages_page.has_next).toBe(true);
    for (let i=60;i<1000;i+=10) current=boundConversationWindow(appendConversationWindow(current,page(i,i+10)),[],"newer");
    expect(current.items.at(-1)!.display_group_id).toBe("g999");
    expect(new Set(current.items.map(m=>m.id)).size).toBe(current.items.length);
  });
  test("byte budget evicts distant groups but protects a single oversized visible group", () => {
    const current=page(0,3);current.items[1] = answer("large","x".repeat(17*1024*1024),{display_group_id:"g1"});
    const bounded=boundConversationWindow(current,["g1"]);
    expect(bounded.items.map(m=>m.display_group_id)).toEqual(["g1"]);
    expect(bounded.messages_page.has_previous).toBe(true);expect(bounded.messages_page.has_next).toBe(true);
  });
});


test("late send acknowledgements cannot overwrite a running or completed activity snapshot", () => {
  const current={session_id:"s",active:null,latest:turn,queued:[]};
  const result={session_id:"s",turn_id:"turn",message_id:"server",created:false,state:"running" as const};
  expect(acknowledgeConversationSend(current,result,pending)).toBe(current);
  const accepted=acknowledgeConversationSend(undefined,result,pending);
  expect(accepted.active?.client_message_id).toBe("client");
  expect(conversationRows(detail(),accepted.active?[accepted.active]:[],[pending]).filter(row=>row.item?.kind === "user")).toHaveLength(1);
});

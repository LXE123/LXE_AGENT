import { answer, detail, liveTurn, meta, stream, user } from "./conversation-fixture";
import { expect, test } from "bun:test";
import { ConversationDisplayController, sendConversationMessage } from "../../../src/features/sessions/display-controller";
import type { SessionDetailPayload, ConversationItem, DesktopConversationTurnPayload } from "../../../src/api/payloads";
import type { DesktopInputAttachmentPayload } from "@lxe/desktop-protocol";

const image: DesktopInputAttachmentPayload = {attachment_id:"image",name:"image.png",media_type:"image/png",size_bytes:12};
const history = (items: ConversationItem[], sessionId = "s", state: DesktopConversationTurnPayload["state"] = "running") =>
  detail(items, items.some(item => item.turn_id === "turn") ? [meta("turn", { status: state, revision: state === "completed" ? 3 : 1 })] : [], sessionId);
const saved = (id: string, attachments: DesktopInputAttachmentPayload[] = []) => user(id, "hello", { attachments, message_id: "m" });
const live = (id: string, state: DesktopConversationTurnPayload["state"] = "running", seq = 1, body = "new body") => {
  const item = answer("answer:0", body, { revision: seq, status: state === "running" ? "streaming" : "completed" });
  return liveTurn([item], { state, created_at: 10, started_at: 10, settled_at: state === "running" ? 0 : 20,
    message_id: "m", client_message_id: id, attachments: [image], stream: stream([item], { seq }) });
};
const activity=(turn:DesktopConversationTurnPayload)=>({session_id:"s",queued:[],active:turn.state==="running"?turn:null,latest:turn.state==="running"?null:turn});
const result={session_id:"s",message_id:"m",turn_id:"turn",state:"running" as const,created:false};
const users=(c:ConversationDisplayController)=>c.getSnapshot().rows.filter(row=>row.item?.kind==="user");
const setup=()=>{const c=new ConversationDisplayController();c.select("s");c.receiveHistory(history([]),"latest");return c;};

test("stopping before consumption settles an accepted steering bubble and clears the pending send", async () => {
  const controller = setup();
  controller.receiveActivity(activity(live("original")));
  const { ticket } = await sendConversationMessage(controller, "later", [], async () => ({
    session_id: "s", turn_id: "turn", state: "steered", message_id: "inserted", created: false,
  }));
  controller.receiveActivity(activity({ ...live("original", "cancelled"), steering: [{
    client_message_id: ticket.pendingId, message_id: "inserted", text: "later", created_at: 10,
  }] }));
  expect(controller.getSnapshot().pending).toBeEmpty();
  expect(users(controller).find(row => row.id === "user:" + ticket.pendingId)?.status).toBe("cancelled");
});

test("a steering activity or stream before the send receipt never duplicates the pending row", () => {
  for (const streamFirst of [false, true]) {
    const c = setup();
    const turn = live("original");
    c.receiveActivity(activity(turn));
    const ticket = c.beginSend("progress?", [image]);
    const inserted = user(ticket.pendingId, "progress?", { steering: true, message_id: "inserted" });
    const steering = [{ client_message_id: ticket.pendingId, message_id: "inserted", text: inserted.text, created_at: 20 }];
    const before = turn.stream!.items;
    const reply = answer("answer:1", "Almost done", { revision: 2 });
    const consumed = { ...turn, stream: stream([...before, inserted, reply], { seq: 2 }) };
    const check = () => {
      expect(users(c).map(row => row.id)).toEqual(["user:original", inserted.id]);
      expect(users(c)[1]?.item).toMatchObject({ steering: true, attachments: [image] });
    };
    c.receiveActivity(activity(streamFirst ? consumed : { ...turn, steering }));
    check();
    expect(users(c)[1]?.status).toBe(streamFirst ? "saved" : "steering");
    c.acceptSend(ticket, { ...result, state: "steered", message_id: "inserted" });
    check();
    c.receiveActivity(activity({ ...consumed, steering }));
    check();
    c.receiveHistory(history([saved("original"), ...before, { ...inserted, attachments: [image] }, reply], "s", "completed"), "latest");
    check();
    expect(c.getSnapshot().pending).toBeEmpty();
  }
});

test("two distinct steering inputs with identical text keep separate identities", () => {
  const c = setup();
  const turn = live("original");
  c.receiveActivity(activity(turn));
  const tickets = [c.beginSend("progress?", []), c.beginSend("progress?", [])];
  c.receiveActivity(activity({ ...turn, steering: tickets.map(({ pendingId }, index) => ({
    client_message_id: pendingId, message_id: "m" + index, text: "progress?", created_at: 20 + index,
  })) }));
  expect(users(c).map(row => row.id)).toEqual(["user:original", ...tickets.map(ticket => "user:" + ticket.pendingId)]);
});

test("an unread steering input requeued as a new turn takes its pending bubble with it", () => {
  const c = setup();
  c.receiveActivity(activity(live("original")));
  const ticket = c.beginSend("next", [image]);
  c.acceptSend(ticket, { ...result, state: "steered", message_id: "inserted" });
  const queued = liveTurn([], { state: "queued", turn_id: "next", client_message_id: ticket.pendingId, message_id: "inserted" });
  c.receiveActivity({ ...activity(live("original", "completed")), queued: [queued] });
  expect(users(c).map(row => row.turnId)).toEqual(["turn", "next"]);
  expect(users(c)[1]).toMatchObject({ status: "queued", item: { attachments: [image] } });
});

test("a fresh submission during stopping is a normal turn with its attachments", async () => {
  const controller = setup();
  controller.receiveActivity({ session_id: "s", active: live("original", "stopping"), latest: null, queued: [] });
  await sendConversationMessage(controller, "", [image], async input => {
    expect(input.steer_turn_id).toBeUndefined();
    expect(input.attachment_ids).toEqual(["image"]);
    return { session_id: "s", turn_id: "next", message_id: "next-message", state: "queued", created: false };
  });
  expect(controller.getSnapshot().activity?.queued[0]?.turn_id).toBe("next");
});

test("sending during a running desktop turn targets it and reconciles the attachment by message identity", async () => {
  const controller = setup();
  controller.receiveActivity(activity(live("original")));
  const { ticket } = await sendConversationMessage(controller, "", [image], async input => {
    expect(input).toMatchObject({ session_id: "s", steer_turn_id: "turn", text: "", attachment_ids: ["image"] });
    return { session_id: "s", turn_id: "turn", state: "steered", message_id: "inserted", created: false };
  });
  expect(controller.getSnapshot().activity?.active?.client_message_id).toBe("original");
  controller.receiveHistory(history([saved("original"), { ...saved(ticket.pendingId, [image]), message_id: "inserted", steering: true }]), "latest");
  expect(controller.getSnapshot().pending).toHaveLength(0);
  expect(users(controller).map(row => row.id)).toEqual(["user:original", "user:" + ticket.pendingId]);
});

test("draft directories survive navigation and failure, and a send captures the original directory", async () => {
  const c = new ConversationDisplayController();
  c.select("", true, undefined, "/project/a");
  const draft = c.getSnapshot().viewKey;
  let finish!: () => void;
  const sent: Array<{ directory?: string }> = [];
  const sending = sendConversationMessage(c, "hello", [image], async input => {
    sent.push(input);
    await new Promise<void>(resolve => { finish = resolve; });
    return result;
  });
  c.setDraftDirectory("/should-not-change");
  expect(c.getSnapshot().draftDirectory).toBe("/project/a");
  c.select("", true, undefined, "/project/b");
  finish();
  expect((await sending).selected).toBe(false);
  expect(sent[0]?.directory).toBe("/project/a");
  expect(c.getSnapshot().draftDirectory).toBe("/project/b");
  await expect(sendConversationMessage(c, "retry", [], async () => { throw new Error("EACCES: actual error"); })).rejects.toThrow("EACCES");
  c.setDraftDirectory("/project/c");
  expect(c.getSnapshot().draftDirectory).toBe("/project/c");
  const failedDraft = c.getSnapshot().viewKey;
  c.select("existing"); c.setDraftDirectory("/not-allowed");
  expect(c.getSnapshot().draftDirectory).toBeUndefined();
  c.select("", true, failedDraft);
  expect(c.getSnapshot().draftDirectory).toBe("/project/c");
  expect(c.getSnapshot().pending[0]?.error).toContain("EACCES");
  expect(draft).not.toBe(failedDraft);
});

test("empty history then first text, image or attachment-only send keeps bubble visible at every handoff",()=>{
  for(const attachments of [[],[image]]) for(const body of ["hello",""]) {
    const c=setup();const ticket=c.beginSend(body,attachments);
    expect(users(c).map(row=>row.id)).toEqual([`user:${ticket.pendingId}`]);
    c.receiveHistory(history([saved(ticket.pendingId)]),"latest");
    expect(c.getSnapshot().connection).toBe("attached");expect(users(c)).toHaveLength(1);
    expect(users(c)[0]!.item).toMatchObject({ attachments });
    expect(c.getSnapshot().pending.length).toBe(attachments.length?1:0);
    c.acceptSend(ticket,result);c.receiveActivity(activity(live(ticket.pendingId)));
    c.receiveHistory(history([saved(ticket.pendingId,attachments)]),"latest");
    expect(users(c)).toHaveLength(1);expect(c.getSnapshot().pending).toHaveLength(0);
  }
});

test("all acknowledgement/activity/history orderings and duplicates keep one bubble and terminal state",()=>{
  const orders=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
  for(const order of orders){const c=setup(),ticket=c.beginSend("hello",[image]);
    const steps=[()=>c.acceptSend(ticket,result),()=>c.receiveActivity(activity(live(ticket.pendingId,"error"))),()=>c.receiveHistory(history([saved(ticket.pendingId,[image])],"s","error"),"latest")];
    for(const index of [...order,...order]) {steps[index]!();expect(users(c)).toHaveLength(1);}
    expect(c.getSnapshot().rows.find(row=>row.kind==="status")?.status).toBe("error");
  }
});

test("same body is not an identity and local send failures retain actual error",async()=>{
  const c=setup();c.beginSend("same",[]);c.beginSend("same",[]);expect(users(c)).toHaveLength(2);
  await expect(sendConversationMessage(c,"failed",[],async()=>{throw new Error("actual network error");})).rejects.toThrow("actual network error");
  expect(users(c).at(-1)?.error).toBe("actual network error");
});

test("history started before new stream and terminal updates cannot revert either",()=>{
  const c=setup();const ticket=c.beginSend("hello",[]);c.acceptSend(ticket,result);c.receiveActivity(activity(live(ticket.pendingId)));
  const request=c.beginHistory();c.receiveActivity(activity(live(ticket.pendingId,"error",2,"newest body")));
  const assistant = answer("answer:0", "stale body");
  c.completeHistory(request,history([saved(ticket.pendingId),assistant]),"latest");
  expect(c.getSnapshot().rows.find(row=>row.id==="answer:0")?.item).toMatchObject({ text: "newest body" });
  expect(c.getSnapshot().rows.find(row=>row.kind==="status")?.status).toBe("error");
  c.receiveActivity(activity(live(ticket.pendingId,"running",1,"older body")));
  expect(c.getSnapshot().rows.find(row=>row.kind==="status")?.status).toBe("error");
});

const page = (start: number, end: number) => history(Array.from({ length: end-start }, (_, i) =>
  user(`g${start+i}:0`, `message ${start+i}`, { turn_id: undefined, created_at: start+i, display_group_id: `g${start+i}` })));

test("continuous anchored view keeps live rows; only disconnected history separates the tail; send rejoins",()=>{
  const c=setup();c.receiveHistory(page(0,10),"latest");c.setFollowing(false);
  c.receiveActivity(activity(live("new")));expect(users(c)).toHaveLength(11);
  c.receiveHistory(page(20,30),"latest");expect(c.getSnapshot().connection).toBe("detached");
  expect(c.getSnapshot().detail?.items[0]?.display_group_id).toBe("g0");expect(users(c)).toHaveLength(10);
  c.beginSend("new send",[]);expect(c.getSnapshot()).toMatchObject({connection:"attached",following:true});
  expect(c.getSnapshot().detail?.items[0]?.display_group_id).toBe("g20");expect(users(c).at(-1)?.item).toMatchObject({ text: "new send" });
  const following=setup();following.receiveHistory(page(0,10),"latest");following.receiveHistory(page(20,30),"latest");
  expect(following.getSnapshot().detail?.items[0]?.display_group_id).toBe("g20");
});

test("draft adoption keeps display identity, and late send response cannot navigate another selection",()=>{
  const c=new ConversationDisplayController();const key=c.getSnapshot().viewKey,ticket=c.beginSend("hello",[image]);
  expect(c.acceptSend(ticket,result)).toBe(true);expect(c.getSnapshot().viewKey).toBe(key);expect(users(c)[0]?.id).toBe(`user:${ticket.pendingId}`);
  const late=c.beginSend("next",[]);c.select("other");expect(c.acceptSend(late,result)).toBe(false);expect(c.getSnapshot().sessionId).toBe("other");expect(users(c)).toHaveLength(0);
  c.select("s");expect(users(c)).toHaveLength(2);
});

test("obsolete history after jump or session switch is ignored and failure keeps window",()=>{
  const c=setup();c.receiveHistory(page(0,10),"latest");const request=c.beginHistory();c.jumpToLatest();
  expect(c.completeHistory(request,page(10,20),"older")).toBe(false);
  const switched=c.beginHistory();c.select("other");expect(c.completeHistory(switched,page(0,10),"latest")).toBe(false);
  c.receiveHistory(history([saved("x")],"other"),"latest");c.failHistory(new Error("history failed"));expect(users(c)).toHaveLength(1);expect(c.getSnapshot().error).toBe("history failed");
});

test("1000 groups can be reloaded bidirectionally within combined tail/window budget",()=>{
  const c=setup();c.receiveHistory(page(990,1000),"latest");c.setFollowing(false);
  for(let i=980;i>=0;i-=10){c.setVisibleGroups([`g${i+10}`]);c.receiveHistory(page(i,i+10),"older");
    const ids=new Set([...c.getSnapshot().detail!.items,...c.getSnapshot().latest!.items].map(m=>m.display_group_id));expect(ids.size).toBeLessThanOrEqual(60);}
  expect(c.getSnapshot().detail!.items[0]!.display_group_id).toBe("g0");
  while(c.getSnapshot().detail!.items.at(-1)!.display_group_id!=="g999"){
    const next=Number(c.getSnapshot().detail!.items.at(-1)!.display_group_id.slice(1))+1;
    c.setVisibleGroups([`g${next-1}`]);c.receiveHistory(page(next,Math.min(1000,next+10)),"newer");
  }
  expect(c.getSnapshot().connection).toBe("attached");
});

test("a delayed running activity cannot revive a fully persisted completed turn",()=>{
  const c=setup(),ticket=c.beginSend("hello",[image]);
  c.acceptSend(ticket,result);c.receiveActivity(activity(live(ticket.pendingId,"completed")));
  c.receiveHistory(history([saved(ticket.pendingId,[image]),answer("answer:0","new body",{revision:3})],"s","completed"),"latest");
  c.receiveActivity(activity(live(ticket.pendingId,"running",1,"stale")));
  expect(c.getSnapshot().activity?.active).toBeNull();
  expect(c.getSnapshot().rows.find(row=>row.kind==="status")?.status).toBe("completed");
  expect(c.getSnapshot().rows.find(row=>row.id==="answer:0")?.item).toMatchObject({ text: "new body" });
});


test("starting another blank draft isolates the previous send and its late acknowledgement",()=>{
  const c=new ConversationDisplayController(),ticket=c.beginSend("old draft",[]);
  c.select("",true);expect(users(c)).toHaveLength(0);
  expect(c.acceptSend(ticket,result)).toBe(false);expect(c.getSnapshot().sessionId).toBe("");
});

test("a nonoverlapping latest replacement invalidates pagination from its former window",()=>{
  const c=setup();c.receiveHistory(page(0,10),"latest");const obsolete=c.beginHistory();
  c.receiveHistory(page(50,60),"latest");
  expect(c.completeHistory(obsolete,page(10,20),"newer")).toBe(false);
  expect(c.getSnapshot().detail!.items[0]!.display_group_id).toBe("g50");
});

test("opening a run before latest history arrives stays detached and retains a target", () => {
  const c = new ConversationDisplayController(); c.select("s");
  const latest = c.beginHistory();
  const target = c.beginTargetHistory();
  const old = history([saved("old")]);
  old.messages_page.has_next = true; old.messages_page.next_cursor = "g";
  expect(c.openHistory(old, "turn", target)).toBe(true);
  expect(c.getSnapshot().following).toBe(false);
  expect(c.getSnapshot().connection).toBe("detached");
  expect(c.getSnapshot().historyTarget?.turnId).toBe("turn");
  expect(c.completeHistory(latest, history([saved("latest")]), "latest")).toBe(false);
  expect(c.getSnapshot().detail?.items[0]).toMatchObject({ client_message_id: "old" });
  c.jumpToLatest();
  expect(c.getSnapshot().following).toBe(true); expect(c.getSnapshot().historyTarget).toBeUndefined();
});

test("a run response cannot replace a newer navigation, jump or run request", () => {
  const c = setup(), old = history([saved("old")]);
  let ticket = c.beginTargetHistory();
  c.select("other"); c.select("s");
  expect(c.openHistory(old, "turn", ticket)).toBe(false);
  ticket = c.beginTargetHistory(); c.jumpToLatest();
  expect(c.openHistory(old, "turn", ticket)).toBe(false);
  ticket = c.beginTargetHistory(); const next = c.beginTargetHistory();
  expect(c.openHistory(old, "turn", ticket)).toBe(false);
  expect(c.openHistory(old, "turn", next)).toBe(true);
});

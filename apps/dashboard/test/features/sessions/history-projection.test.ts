import { expect, spyOn, test } from "bun:test";
import { ConversationDisplayController } from "../../../src/features/sessions/display-controller";
import { composeConversationRows, conversationRows, projectConversationHistory, type ConversationHistoryProjection, type PendingMessage } from "../../../src/features/sessions/presentation";
import { answer, detail, liveTurn, meta, stream, tool, user } from "./conversation-fixture";
import type { DesktopConversationTurnPayload } from "../../../src/api/payloads";

const message = (id:string,text:string,turnId="old") => user(id,text,{turn_id:turnId,display_group_id:"g:"+turnId});
const live = (seq:number,state:DesktopConversationTurnPayload["state"]="running") => {
  const item = answer("live-answer:0","answer "+seq,{turn_id:"live",status:"streaming",revision:seq,created_at:2000});
  return liveTurn([item],{turn_id:"live",message_id:"live-user",state,created_at:2000,stream:stream([item],{seq})});
};
const activity = (turn: DesktopConversationTurnPayload) => ({ session_id: "s", active: turn.state === "running" ? turn : null, latest: turn.state === "running" ? null : turn, queued: [] });
const projection = (controller: ConversationDisplayController) => (controller as unknown as { historyProjection: ConversationHistoryProjection }).historyProjection;
function freeze(value: unknown): void {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
  Object.freeze(value);
  if (value instanceof Map) for (const entry of value.values()) freeze(entry);
  else for (const entry of Object.values(value)) freeze(entry);
}

const history = () => detail([message("user","inspect"),tool("c","read",{detail:"file.txt"},{turn_id:"old",display_group_id:"g:old"}),
  answer("answer:0","done",{turn_id:"old",display_group_id:"g:old"})],
  [meta("old",{artifacts:[{artifact_id:"a",turn_id:"old",tool_call_id:"c",name:"report.txt"}]})]);
test("text updates reuse history projection, rows and footers without reading history content or pruning", () => {
  const c = new ConversationDisplayController(); c.select("s");
  let reads = 0;
  const page = history();
  page.items = page.items.map(item => {
    if (item.kind !== "text") return item;
    const text = item.text;
    return { ...item, get text() { reads++; return text; } };
  });
  c.receiveHistory(page,"latest");
  c.receiveActivity(activity(live(1)));
  const cached = projection(c), rows = c.getSnapshot().rows.filter(row => row.turnId === "old");
  const before = reads;
  const cleanup = spyOn(c as unknown as { pruneUnreferencedTurns(): void }, "pruneUnreferencedTurns");
  try {
    for (let seq = 2; seq < 12; seq++) {
      c.receiveActivity(activity(live(seq)));
      expect(projection(c)).toBe(cached);
      for (const row of rows) expect(c.getSnapshot().rows.find(value => value.id === row.id)).toBe(row);
    }
    expect(reads).toBe(before);
    expect(cleanup).not.toHaveBeenCalled();
    c.receiveActivity(activity(live(12, "completed")));
    expect(cleanup).toHaveBeenCalledTimes(1);
  } finally { cleanup.mockRestore(); }
});

test("history replacement, paging, detached tail jumps and selection replace the single cache", () => {
  const c = new ConversationDisplayController(); c.select("s"); c.receiveHistory(history(), "latest");
  const first = projection(c);
  c.receiveHistory(history(), "latest");
  expect(projection(c)).not.toBe(first);
  c.setFollowing(false);
  const beforeOlder = projection(c);
  c.receiveHistory(detail([message("earlier", "earlier", "earlier")]), "older");
  expect(projection(c)).not.toBe(beforeOlder);
  expect(projection(c).byId.has("user:earlier")).toBe(true);
  const beforeNewer = projection(c);
  c.receiveHistory(detail([message("later", "later", "later")]), "newer");
  expect(projection(c)).not.toBe(beforeNewer);
  expect(projection(c).byId.has("user:later")).toBe(true);
  c.receiveHistory(detail([message("latest", "latest", "latest")]), "latest");
  expect(c.getSnapshot().connection).toBe("detached");
  expect(projection(c).byId.has("user:latest")).toBe(false);
  c.jumpToLatest();
  expect(projection(c).source.items).toBe(c.getSnapshot().detail!.items);
  expect([...projection(c).byId.keys()]).toEqual(["user:latest"]);
  c.select("other");
  expect(projection(c).source.items).toHaveLength(0);
  expect(projection(c).byId.size).toBe(0);
});

test("pending attachment and error overlays cannot mutate frozen history or contaminate later composition", () => {
  const attachment = { attachment_id: "image", name: "image.png", media_type: "image/png", size_bytes: 12 };
  const messages = detail([user("client","hello",{attachments:[]})]);
  const cached = projectConversationHistory(messages);
  const original = cached.byId.get("user:client")!;
  freeze(cached);
  const pending: PendingMessage = { pendingId: "client", sessionId: "s", text: "hello", createdAt: 1000, attachments: [attachment], error: "actual send failure" };
  const row = composeConversationRows(cached, [], [pending]).find(row => row.id === original.id)!;
  expect(row).not.toBe(original);
  expect(row.item).toMatchObject({ attachments: [attachment] });
  expect(row.error).toBe("actual send failure");
  expect(original.item).toMatchObject({ attachments: [] });
  expect(original.error).toBeUndefined();
  expect(composeConversationRows(cached, [], []).find(row => row.id === original.id)).toBe(original);
});

test("live handoff updates final metadata without changing the cached answer", () => {
  const cached = projectConversationHistory(history()); freeze(cached);
  const turn = liveTurn([answer("answer:0","new answer",{turn_id:"old",revision:3})],{turn_id:"old",message_id:"user"});
  const rows=composeConversationRows(cached,[turn],[]);
  expect(rows.find(row => row.kind === "answer_meta")?.answerMeta?.text).toBe("new answer");
  expect(cached.rows.find(row=>row.kind==="answer_meta")?.answerMeta?.text).toBe("done");
  expect(rows.at(-2)?.kind).toBe("artifacts");
  expect(rows.at(-1)?.kind).toBe("answer_meta");
});

test("empty historical answers are cached without reparsing their text on unrelated updates", () => {
  let reads = 0;
  const item = { ...answer("empty",""), get text() { reads++; return "   "; } };
  const cached = projectConversationHistory(detail([item]));
  const before = reads;
  for(let seq=1;seq<5;seq++) composeConversationRows(cached,[live(seq)],[]);
  expect(reads).toBe(before);
});

test("large tool histories project in wire order without decoding inputs or results",()=>{
  const items=Array.from({length:400},(_,i)=>tool("call"+i,"read",{detail:"file"+i,
    result_block:{language:"text",get content(): never { throw new Error("unexpanded tool payload was read"); }}}));
  const rows=projectConversationHistory(detail(items)).rows;
  expect(rows.map(row=>row.id)).toEqual(items.map(item=>item.id));
});

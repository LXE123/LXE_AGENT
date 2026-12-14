import { answer, detail, liveTurn, meta, thinking, tool, user } from "./conversation-fixture";
import { expect, test } from "bun:test";
import { conversationRows, type ConversationRow } from "../../../src/features/sessions/presentation";
import { batchId, conversationLayout } from "../../../src/features/sessions/conversation-layout";
import type { ConversationTurnMeta } from "../../../src/api/payloads";
import { compactionLive } from "./compaction-fixture-data";

const history = (status: ConversationTurnMeta["status"] = "completed") => detail([
  user("client","question",{attachments:[{attachment_id:"attachment",name:"file",media_type:"text/plain",size_bytes:1}]}),
  thinking("first:0","reason"),answer("first:1","checking",{presentation:"process"}),tool("call","read"),
  thinking("last:0","conclusion"),answer("last:1","answer"),
],[meta("turn",{status,elapsed_ms:14000})]);
const visible = (rows: ConversationRow[]) => conversationLayout(rows).rows;
const batch = batchId("tool:turn:call");

test("completed history shows intermediate notes and step summaries directly in transcript order", () => {
  const source = conversationRows(history(), [], []);
  const rows = visible(source);
  expect(rows.map(row => row.id)).toEqual(["user:client", "first:0", "first:1", batch, "last:1", "answer-meta:turn:turn"]);
  expect(rows[0]?.item).toMatchObject({ attachments: [expect.anything()] });
  expect(rows.at(-1)?.answerMeta?.text).toBe("answer");
  expect(source.find(row => row.kind === "status")).toMatchObject({ status: "completed", elapsedMs: 14000 });
});

test("manual step expansion survives completion and repeated history delivery", () => {
  const choices = new Map([[batch, true]]);
  for (const status of ["running", "completed", "completed"] as const) {
    const { rows } = conversationLayout(conversationRows(history(status), [], []), choices);
    expect(rows.filter(row => row.presentation === "process").map(row => row.id))
      .toEqual(["first:0", "first:1", batch, "tool:turn:call", "last:0"]);
    expect(rows.some(row => row.kind === "status")).toBe(status === "running");
  }
});

test("error, cancellation and stopping keep a visible status and never repeat the timer in the footer", () => {
  for (const status of ["error", "cancelled", "stopping"] as const) {
    const rows = visible(conversationRows(history(status), [], []));
    expect(status === "stopping" ? rows.at(-2) : rows[1]).toMatchObject({ kind: "status", status, elapsedMs: 14000 });
    expect(rows.some(row => row.id === "first:1")).toBe(true);
    expect(rows.some(row => row.id === "last:1")).toBe(true);
    expect(rows.at(-1)?.elapsedMs).toBeUndefined();
  }
});

test("completed replies keep the timestamp without a duration or a completion heading", () => {
  for (const elapsed_ms of [null, 0, 999, 1000, 166000]) {
    const rows = visible(conversationRows(detail([answer("answer", "only answer")], [meta("turn", { elapsed_ms })]), [], []));
    expect(rows.map(row => row.kind)).toEqual(["message", "answer_meta"]);
    expect(rows.at(-1)?.answerMeta?.createdAt).toBe(1000);
    expect(rows.at(-1)?.elapsedMs).toBeUndefined();
  }
});

test("blank thinking at the beginning, middle and end of a saved reply adds no rows or disclosure", () => {
  const items = [thinking("reply:0",""),answer("reply:1","First"),thinking("reply:2"," \t\n"),answer("reply:3","Last"),thinking("reply:4","")];
  const rows = conversationRows(detail(items), [], []);
  expect(rows.filter(row => row.kind === "message").map(row => row.id)).toEqual(["reply:1", "reply:3"]);
  expect(visible(rows)).toHaveLength(3);
  expect(items).toHaveLength(5);
});

test("a streamed thinking part first becomes visible with text, a redaction notice or an error", () => {
  const turn = compactionLive();
  const part = thinking("reply:0"," \n",{status:"streaming"});
  for (const [update, visible] of [
    [{}, false], [{ text: "A check" }, true], [{ redacted_count: 1 }, true], [{ status: "error" }, true],
  ] as const) {
    turn.stream!.items = [{ ...part, ...update }];
    const rows = conversationRows(detail(), [turn], []);
    expect(rows.some(row => row.id === part.id)).toBe(visible);
    expect(conversationLayout(rows).rows.some(row => row.id === part.id)).toBe(visible);
    expect(rows.some(row => row.kind === "status" && row.status === "running")).toBe(true);
  }
});

test("saved redaction and failed thinking remain visible without text",()=>{
  for (const item of [thinking("r","",{redacted_count:1}),thinking("r","",{status:"error"})]) {
    expect(conversationRows(detail([item]),[],[]).some(row=>row.id==="r")).toBe(true);
  }
});
test("direct replies keep elapsed time out of the footer through live completion and history handoff",()=>{
  const item = answer("answer:0","only answer",{status:"streaming"});
  const turn = liveTurn([item],{client_message_id:"client"});
  const completed = {...turn,state:"completed" as const,settled_at:25000};
  const saved = detail([user("client","question"),{...item,status:"completed"}],[meta("turn",{elapsed_ms:24000})]);
  for(const rows of [conversationRows(detail(),[turn],[]),conversationRows(detail(),[completed],[]),conversationRows(saved,[completed],[]),conversationRows(saved,[],[])]) {
    const rendered = visible(rows);
    const running = rows[1]?.status === "running";
    expect(rendered.map(row => row.id)).toEqual(["user:client", "answer:0", ...(running ? ["status:turn"] : []), "answer-meta:turn:turn"]);
    expect(rendered.at(-1)?.elapsedMs).toBeUndefined();
  }
});
test("partial history cannot move a live retry or overwrite a newer process classification",()=>{
  const part = answer("first","Checking",{presentation:"process",revision:3});
  const turn = liveTurn([answer("retry","failed partial",{presentation:"process",status:"error"}),part,tool("call","read"),
    thinking("last:0","reason"),answer("last:1","answer")]);
  const page = detail([{...part,revision:1,presentation:"final"}]);
  const rows=conversationRows(page,[turn],[]);
  expect(rows.filter(row=>row.presentation==="process").map(row=>row.id)).toEqual(["retry","first","tool:turn:call","last:0"]);
  expect(visible(rows).at(-2)).toMatchObject({ kind: "status", status: "running" });
  const end = conversationRows(page, [{ ...turn, state: "completed" }], []);
  expect(visible(end).map(row => row.id))
    .toEqual(["user:user", "retry", "first", batch, "last:1", "answer-meta:turn:turn"]);
});

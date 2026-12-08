import { answer, detail, liveTurn, meta, thinking, tool, user } from "./conversation-fixture";
import { expect, test } from "bun:test";
import { conversationRows, type ConversationRow } from "../../../src/features/sessions/presentation";
import { processHeaders, reconcileProcesses, visibleProcessRows } from "../../../src/features/sessions/process";
import type { ConversationTurnMeta } from "../../../src/api/payloads";
import { compactionLive } from "./compaction-fixture-data";

const history = (status: ConversationTurnMeta["status"] = "completed") => detail([
  user("client","question",{attachments:[{attachment_id:"attachment",name:"file",media_type:"text/plain",size_bytes:1}]}),
  thinking("first:0","reason"),answer("first:1","checking",{presentation:"process"}),tool("call","read"),
  thinking("last:0","conclusion"),answer("last:1","answer"),
],[meta("turn",{status,elapsed_ms:14000})]);
test("history hides all process, keeps final text and user IDs; reopening preserves order",()=>{
  const rows=conversationRows(history(),[],[]);
  const headers=processHeaders(rows);
  const state=reconcileProcesses(new Map(),headers);
  expect(headers).toHaveLength(1);
  expect(visibleProcessRows(rows,headers,state).map(row=>row.id)).toEqual(["user:client","process:turn","last:1","answer-meta:turn:turn"]);
  state.set("process:turn",{status:"completed",expanded:true});
  expect(visibleProcessRows(rows,headers,state).map(row=>row.id)).toEqual(["user:client","process:turn","first:0","first:1","tool:turn:call","last:0","last:1","answer-meta:turn:turn"]);
  expect(rows.find(row=>row.id==="user:client")?.item).toMatchObject({attachments: [expect.anything()]});
});
test("completion collapses once, repeated persisted terminal never overwrites manual reopening",()=>{
  const header={id:"process:turn",kind:"process",status:"running"} as ConversationRow;
  let state=reconcileProcesses(new Map(),[header]);
  expect(state.get(header.id)?.expanded).toBe(true);
  state.set(header.id,{status:"running",expanded:false});
  expect(reconcileProcesses(state,[header])).toBe(state);
  state=reconcileProcesses(state,[{...header,status:"completed"}]);
  expect(state.get(header.id)?.expanded).toBe(false);
  state.set(header.id,{status:"completed",expanded:true});
  expect(reconcileProcesses(state,[{...header,status:"completed"}])).toBe(state);
  expect(state.get(header.id)?.expanded).toBe(true);
});
test("failed and cancelled history remains expanded and terminal status survives in header",()=>{
  for(const status of ["error","cancelled"] as const){
    const rows=conversationRows(history(status),[],[]), headers=processHeaders(rows);
    const state=reconcileProcesses(new Map(),headers);
    expect(state.get("process:turn")?.expanded).toBe(true);
    expect(headers[0]?.status).toBe(status);
    expect(visibleProcessRows(rows,headers,state).some(row=>row.id==="last:1")).toBe(true);
  }
});
test("a final-only reply has no empty process toggle",()=>{
  const rows=conversationRows(detail([answer("answer","only answer")]),[],[]);
  expect(processHeaders(rows)).toHaveLength(0);
});

test("blank thinking at the beginning, middle and end of a saved reply adds no rows or disclosure", () => {
  const items = [thinking("reply:0",""),answer("reply:1","First"),thinking("reply:2"," \t\n"),answer("reply:3","Last"),thinking("reply:4","")];
  const rows = conversationRows(detail(items), [], []);
  expect(rows.filter(row => row.kind === "message").map(row => row.id)).toEqual(["reply:1", "reply:3"]);
  expect(processHeaders(rows)).toHaveLength(0);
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
    expect(processHeaders(rows)).toHaveLength(visible ? 1 : 0);
    expect(rows.some(row => row.kind === "status" && row.status === "running")).toBe(true);
  }
});

test("saved redaction and failed thinking remain visible without text",()=>{
  for (const item of [thinking("r","",{redacted_count:1}),thinking("r","",{status:"error"})]) {
    expect(conversationRows(detail([item]),[],[]).some(row=>row.id==="r")).toBe(true);
  }
});
test("direct replies keep status above text through completion and history handoff",()=>{
  const item = answer("answer:0","only answer",{status:"streaming"});
  const turn = liveTurn([item],{client_message_id:"client"});
  const completed = {...turn,state:"completed" as const,settled_at:25000};
  const saved = detail([user("client","question"),{...item,status:"completed"}],[meta("turn",{elapsed_ms:24000})]);
  for(const rows of [conversationRows(detail(),[turn],[]),conversationRows(detail(),[completed],[]),conversationRows(saved,[completed],[]),conversationRows(saved,[],[])]) {
    expect(processHeaders(rows)).toHaveLength(0);
    expect(rows.map(row=>row.id)).toEqual(["user:client","status:turn","answer:0","answer-meta:turn:turn"]);
    if(rows[1]?.status==="completed") expect(rows[1]?.elapsedMs).toBe(24000);
  }
});
test("partial history cannot move a live retry or overwrite a newer process classification",()=>{
  const part = answer("first","Checking",{presentation:"process",revision:3});
  const turn = liveTurn([answer("retry","failed partial",{presentation:"process",status:"error"}),part,tool("call","read"),
    thinking("last:0","reason"),answer("last:1","answer")]);
  const page = detail([{...part,revision:1,presentation:"final"}]);
  const rows=conversationRows(page,[turn],[]);
  expect(rows.filter(row=>row.presentation==="process").map(row=>row.id)).toEqual(["retry","first","tool:turn:call","last:0"]);
  const headers=processHeaders(rows);
  expect(reconcileProcesses(new Map(),headers).get("process:turn")?.expanded).toBe(true);
  const end=conversationRows(page,[{...turn,state:"completed"}],[]), heads=processHeaders(end);
  expect(visibleProcessRows(end,heads,reconcileProcesses(new Map(),heads)).map(row=>row.id))
    .toEqual(["user:user","process:turn","last:1","answer-meta:turn:turn"]);
});

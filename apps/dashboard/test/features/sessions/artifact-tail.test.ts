import { expect, test } from "bun:test";
import { conversationRows } from "../../../src/features/sessions/presentation";
import { processHeaders, visibleProcessRows } from "../../../src/features/sessions/process";
import { answer, detail, liveTurn, meta, thinking, tool, user } from "./conversation-fixture";
const file = (id: string) => ({artifact_id:id,turn_id:"turn",tool_call_id:"call",name:"report.xlsx"});
const metadata = meta("turn",{artifacts:[file("a"),file("a"),file("b")]});
const input = user("user","question");
const process = [thinking("reason","private process"),tool("call","send_files")];
const final = [answer("answer:0","First"),answer("answer:1","Second")];
test("multiple final blocks, same-name files and the next user retain independent identities and one footer",()=>{
  const page=detail([input,...process,...final,user("next","next",{turn_id:"next",created_at:2000})],[metadata]);
  const rows=conversationRows(page,[],[]);
  expect(visibleProcessRows(rows,processHeaders(rows),new Map()).map(row=>row.id)).toEqual([
    input.id,"process:turn","answer:0","answer:1","artifacts:turn:turn","answer-meta:turn:turn","user:next"]);
  expect(rows.find(row=>row.kind==="artifacts")?.artifacts).toEqual([file("a"),file("b")]);
  expect(rows.find(row=>row.kind==="answer_meta")?.answerMeta).toEqual({text:"First\n\nSecond",createdAt:1000});
});
test("live answer and footer keep their IDs as artifacts and persisted text arrive",()=>{
  const live = liveTurn(final);
  const stages=[conversationRows(detail(),[live],[]),conversationRows(detail([input,...process],[metadata]),[live],[]),
    conversationRows(detail([input,...process,...final],[metadata]),[],[])];
  for (const rows of stages) {
    expect(rows.filter(row=>row.kind==="answer_meta").map(row=>row.id)).toEqual(["answer-meta:turn:turn"]);
    expect(rows.filter(row=>row.presentation==="final").map(row=>row.id)).toEqual(final.map(item=>item.id));
    if(rows.some(row=>row.kind==="artifacts")) expect(rows.at(-2)?.artifacts).toHaveLength(2);
  }
});
test("textless, failed and cancelled turns retain files outside the process",()=>{
  for(const status of ["completed","error","cancelled"] as const) {
    const rows = conversationRows(detail([input,...process],[{...metadata,status}]),[],[]);
    expect(visibleProcessRows(rows,processHeaders(rows),new Map()).at(-1)?.kind).toBe("artifacts");
    expect(rows.some(row=>row.kind==="answer_meta")).toBe(false);
  }
});
test("group-owned final replies get one footer; empty final text has no copy action",()=>{
  for(const text of ["answer"," "]) {
    const rows = conversationRows(detail([answer("id",text,{turn_id:undefined})]),[],[]);
    expect(rows.filter(row=>row.kind==="answer_meta").map(row=>row.id)).toEqual(text.trim()?["answer-meta:group:g"]:[]);
  }
});

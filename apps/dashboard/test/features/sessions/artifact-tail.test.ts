import { expect, test } from "bun:test";
import { conversationRows } from "../../../src/features/sessions/presentation";
import { batchId, conversationLayout } from "../../../src/features/sessions/conversation-layout";
import { answer, detail, liveTurn, meta, thinking, tool, user } from "./conversation-fixture";
const file = (id: string) => ({artifact_id:id,turn_id:"turn",tool_call_id:"call",name:"report.xlsx"});
const metadata = meta("turn",{artifacts:[file("a"),file("a"),file("b")]});
const input = user("user","question");
const process = [thinking("reason","private process"),tool("call","send_files")];
const final = [answer("answer:0","First"),answer("answer:1","Second")];
test("multiple final blocks, same-name files and the next user retain independent identities and one footer",()=>{
  const page=detail([input,...process,...final,user("next","next",{turn_id:"next",created_at:2000})],[metadata]);
  const rows=conversationRows(page,[],[]);
  expect(conversationLayout(rows).rows.map(row=>row.id)).toEqual([
    input.id,batchId("reason"),"answer:0","answer:1","artifacts:turn:turn","answer-meta:turn:turn","user:next"]);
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
test("file-only success keeps the timestamp without copy text; failed and cancelled turns still show files", () => {
  for (const status of ["completed", "error", "cancelled"] as const) {
    const source = conversationRows(detail([input, ...process], [{ ...metadata, status, elapsed_ms: null }]), [], []);
    const { rows } = conversationLayout(source);
    if (status === "completed") {
      expect(rows.at(-2)?.kind).toBe("artifacts");
      expect(rows.at(-1)).toMatchObject({ kind: "answer_meta", answerMeta: { text: "", createdAt: 1000 } });
      expect(rows.at(-1)?.elapsedMs).toBeUndefined();
    } else {
      expect(rows.at(-1)?.kind).toBe("artifacts");
      expect(rows.some(row => row.kind === "answer_meta")).toBe(false);
    }
  }
});
test("group-owned final replies get one footer; empty final text has no copy action",()=>{
  for(const text of ["answer"," "]) {
    const rows = conversationRows(detail([answer("id",text,{turn_id:undefined})]),[],[]);
    expect(rows.filter(row=>row.kind==="answer_meta").map(row=>row.id)).toEqual(text.trim()?["answer-meta:group:g"]:[]);
  }
});

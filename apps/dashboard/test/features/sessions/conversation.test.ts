import { expect, test } from "bun:test";
import { toolOperationPresentation } from "../../../src/features/sessions/conversation";
import { composeConversationRows, projectConversationHistory } from "../../../src/features/sessions/presentation";
import { answer, detail, liveTurn, meta, thinking, tool, user } from "./conversation-fixture";

test("live, partially persisted and saved timelines preserve each item, call, result and final block in order",()=>{
  const input=user("user","actual user text");
  const items=[thinking("one:0","think"),answer("one:1","I will check",{presentation:"process"}),
    tool("a","read",{detail:"notes.ts",result_block:{language:"text",content:"one"}}),
    tool("b","exec",{status:"error",error_block:{language:"text",content:"actual failure"}}),
    answer("two:0","continuing",{presentation:"process"}),tool("c","write"),thinking("three:0","verified"),answer("three:1","done")];
  const turn=liveTurn(items,{state:"completed",settled_at:3000});
  for(const rows of [composeConversationRows(projectConversationHistory(detail()),[turn],[]),
    composeConversationRows(projectConversationHistory(detail([input,...items.slice(0,4)])),[turn],[]),
    projectConversationHistory(detail([input,...items],[meta("turn",{elapsed_ms:2000})])).rows]){
    expect(rows.filter(row=>row.item).map(row=>row.id)).toEqual([input.id,...items.map(item=>item.id)]);
    expect(rows.filter(row=>row.kind==="tool").map(row=>row.item)).toEqual(items.filter(item=>item.kind==="tool"));
    expect(rows.find(row=>row.kind==="status")?.elapsedMs).toBe(2000);
    expect(rows.at(-1)?.answerMeta?.text).toBe("done");
  }
});
test("final classification changes in place as a tool appears, independently of phase",()=>{
  const initial=answer("a:0","I will check",{status:"streaming"});
  const history=projectConversationHistory(detail([initial]));
  const later=[{...initial,revision:2,presentation:"process" as const},tool("call","read")];
  const rows=composeConversationRows(history,[liveTurn(later)],[]);
  expect(rows.find(row=>row.id===initial.id)?.presentation).toBe("process");
  expect(rows.some(row=>row.kind==="answer_meta")).toBe(false);
  expect(history.rows.find(row=>row.id===initial.id)?.presentation).toBe("final");
});
test("a standalone failure and previously unmatched tool keep the supplied ID and diagnostic",()=>{
  const failed = {kind:"error" as const,id:"error:failed",message:"actual model failure",display_group_id:"g",created_at:12,revision:1};
  const operation = tool("orphan","read",{status:"error",error_block:{language:"text",content:"EACCES"}});
  const rows=projectConversationHistory(detail([failed,operation])).rows;
  expect(rows.map(row=>row.item)).toEqual([failed,operation]);
  expect(rows.some(row=>row.answerMeta)).toBe(false);
});
test.each([
  ["exec","uv run build","run","uv run build"],["read","/workspace/code.ts","read","code.ts"],
  ["edit","C:\\data\\notes.md","edit","notes.md"],["grep","matching text","search","matching text"],
  ["send_files","/tmp/report.csv","send","report.csv"],["codemode","private detail","tool","codemode"],
])("presents %s with its runtime detail", (name, detail, action, target)=>{
  expect(toolOperationPresentation(tool("id",name,{detail}).tool)).toMatchObject({action,target});
});

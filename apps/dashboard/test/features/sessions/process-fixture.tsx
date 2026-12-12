import { answer, detail, meta, thinking, tool, user } from "./conversation-fixture";
import React, {useState} from "react";
import {createRoot} from "react-dom/client";
import {conversationRows} from "../../../src/features/sessions/presentation";
import {useProcessRows} from "../../../src/features/sessions/process";
import {ConversationWindow} from "../../../src/features/sessions/virtual-window";
import {UnifiedConversationRow} from "../../../src/features/sessions/view";
import type { ConversationTurnMeta } from "../../../src/api/payloads";
import {compactionMessage} from "./compaction-fixture-data";
import "../../../src/styles.css";
const noop=async()=>{};
const toolAnswer = new URLSearchParams(location.search).get("toolAnswer");
// A finished turn shaped like a long real run: an answer taller than the viewport and a
// process whose first row is taller still, followed by many short rows.
const longProcess = new URLSearchParams(location.search).has("longProcess");
const read = (id: string, path: string, result = "Done") => tool(id, "read", { detail: path,
  input_block: { language: "json", content: JSON.stringify({ path }) }, result_block: { language: "text", content: result } }, { turn_id: "t" });
const longProcessItems = () => [
  user("u", "Inspect the file"), thinking("a:0", "Reading the request before choosing a tool.\n\n".repeat(60)),
  ...Array.from({length:8}, (_,i) => [answer(`step-${i}:0`, `Step ${i+1}.`, {presentation:"process"}), read(`call-${i}`, `part-${i}.md`)]).flat(),
  answer("b:0", "The final answer is long enough to fill the window before the process opens.\n\n".repeat(30)),
];
function Fixture(){
  const [status,setStatus]=useState<ConversationTurnMeta["status"]>("running");
  const [tools,setTools]=useState(new Map<string,boolean>());
  const [narrow,setNarrow]=useState(false);
  const [longUser,setLongUser]=useState(false);
  const [attached,setAttached]=useState(false);
  const [extraFile,setExtraFile]=useState(false);
  const [moreTools,setMoreTools]=useState(false);
  const [settled,setSettled]=useState(false);
  const [visibleThinking,setVisibleThinking]=useState(false);
  const files=[{artifact_id:"sheet",turn_id:"t",tool_call_id:"c",name:"备货建议.xlsx"},...(extraFile?[{artifact_id:"notes",turn_id:"t",tool_call_id:"c",name:"补充说明.md"}]:[])];
  const items = (longProcess ? longProcessItems() : toolAnswer ? [
    ...(toolAnswer === "blank" ? [thinking("read-request:0", "")] : []), read("c", "progress.md"),
    ...(toolAnswer === "compaction" ? [compactionMessage("compact", 244), read("next-read", "notes.md")] : []),
    ...(toolAnswer === "blank" ? [thinking("b:0"," \n ")] : []),
    answer(toolAnswer === "blank" ? "b:1" : "b:0", "**文件检查已完成**，请查看结果。"),
  ] : [
    user("u", longUser ? "请检查这个文件并给出建议。".repeat(20) : "Inspect the file", {attachments:attached ?
      [{attachment_id:"input",name:"input.xlsx",media_type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",size_bytes:20}] : []}),
    thinking("a:0", "I will inspect the file before answering.\n\nSecond paragraph with\n  indentation preserved.\n\n\nThird paragraph."),
    answer("a:1","Checking the implementation now.",{presentation:"process"}), read("c","example.ts","Example source\n".repeat(100)),
    ...(moreTools ? [thinking("next:0",visibleThinking ? "Checking a detail." : ""),
      tool("write","write",{detail:"notes.md", status:settled?"success":"running",input_block:{language:"json",content:'{"path":"notes.md"}'}},{turn_id:"t"}),
      thinking("next:2","  \n"),answer("next:3","\t\n",{presentation:"process"}),
      ...(visibleThinking ? [thinking("next:4","",{redacted_count:1})] : []),
      tool("check","exec",{detail:"ls notes.md",status:settled?"error":"running"},{turn_id:"t"}),
      answer("after:0","Checking the output.",{presentation:"process"}),read("last","notes.md")] : []),
    thinking("b:0","The result is consistent.\n".repeat(40)), answer("b:1","**Final answer** stays outside the process."),
  ]).map(item => ({...item, turn_id:"t"}));
  const process = useProcessRows(conversationRows(detail(items, [meta("t", {status, elapsed_ms:3723000,
    artifacts: toolAnswer || longProcess ? [] : files})]), [], []),"fixture");
  return <div style={{width:narrow?390:"100%",maxWidth:"100%",height:"100vh",display:"flex",flexDirection:"column"}}>
    {moreTools ? <button onClick={()=>setSettled(true)}>Finish tool calls</button>
      : <button onClick={()=>setMoreTools(true)}>Append tool calls</button>}
    {moreTools && <button onClick={()=>setVisibleThinking(true)}>Show thinking between calls</button>}
    <div><button onClick={()=>setNarrow(v=>!v)}>Toggle narrow column</button><button onClick={()=>setLongUser(v=>!v)}>Toggle long user</button><button onClick={()=>setAttached(v=>!v)}>Toggle attachment</button><button onClick={()=>setExtraFile(v=>!v)}>Toggle extra file</button><button onClick={()=>setStatus("completed")}>Complete</button><button onClick={()=>setStatus("error")}>Fail</button><button onClick={()=>setStatus("running")}>Run again</button></div>
    <ConversationWindow rows={process.rows} hasOlder={false} hasNewer={false} loadOlder={noop} loadNewer={noop} jumpToLatest={()=>{}} onVisibleGroups={()=>{}} pageError=""
      renderRow={row=><UnifiedConversationRow row={row} expanded={row.kind==="process"?process.states.get(row.id)?.expanded??false:tools.get(row.id)??false}
        onToggle={row.kind==="process"?process.toggle:id=>setTools(old=>new Map(old).set(id,!old.get(id)))} onOpenFile={noop} onRevealFile={noop} onOpenAttachment={noop}/>} />
  </div>;
}
const root=createRoot(document.getElementById("root")!);root.render(<Fixture/>);
if(import.meta.hot) import.meta.hot.dispose(()=>root.unmount());

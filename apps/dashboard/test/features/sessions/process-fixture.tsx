import React, {useState} from "react";
import {createRoot} from "react-dom/client";
import {conversationRows} from "../../../src/features/sessions/presentation";
import {useProcessRows} from "../../../src/features/sessions/process";
import {ConversationWindow} from "../../../src/features/sessions/virtual-window";
import {UnifiedConversationRow} from "../../../src/features/sessions/view";
import type {SessionMessage} from "../../../src/api/payloads";
import {compactionMessage} from "./compaction-fixture-data";
import "../../../src/styles.css";
const noop=async()=>{};
const toolAnswer = new URLSearchParams(location.search).get("toolAnswer");
// A finished turn shaped like a long real run: an answer taller than the viewport and a
// process whose first row is taller still, followed by many short rows.
const longProcess = new URLSearchParams(location.search).has("longProcess");
const longProcessMessages = () => [
  {role:"user",content:"Inspect the file",display_id:"u",client_message_id:"u"},
  {role:"assistant",id:"a",content:[{type:"thinking",thinking:"Reading the request before choosing a tool.\n\n".repeat(60)}]},
  ...Array.from({length:8},(_,i)=>[
    {role:"assistant",id:`step-${i}`,content:[{type:"text",text:`Step ${i + 1}.`},{type:"tool_call",id:`call-${i}`,name:"read",arguments:{path:`part-${i}.md`}}]},
    {role:"tool",content:[{type:"tool_result",tool_call_id:`call-${i}`,content:"Done"}]},
  ]).flat(),
  {role:"assistant",id:"b",content:[{type:"text",text:"The final answer is long enough to fill the window before the process opens.\n\n".repeat(30)}]},
];
function Fixture(){
  const [status,setStatus]=useState("running");
  const [tools,setTools]=useState(new Map<string,boolean>());
  const [narrow,setNarrow]=useState(false);
  const [longUser,setLongUser]=useState(false);
  const [attached,setAttached]=useState(false);
  const [extraFile,setExtraFile]=useState(false);
  const [moreTools,setMoreTools]=useState(false);
  const [visibleThinking,setVisibleThinking]=useState(false);
  const files=[{artifact_id:"sheet",turn_id:"t",tool_call_id:"c",name:"备货建议.xlsx"},...(extraFile?[{artifact_id:"notes",turn_id:"t",tool_call_id:"c",name:"补充说明.md"}]:[])];
  const messages=(longProcess ? longProcessMessages() : toolAnswer ? [
    {role:"assistant",id:"read-request",content:[
      ...(toolAnswer === "blank" ? [{type:"thinking",thinking:""}] : []),
      {type:"tool_call",id:"c",name:"read",arguments:{path:"progress.md"}},
    ]},
    {role:"tool",content:[{type:"tool_result",tool_call_id:"c",content:"Done"}]},
    ...(toolAnswer === "compaction" ? [
      compactionMessage("compact", 244),
      {role:"assistant",id:"second-request",content:[{type:"tool_call",id:"next-read",name:"read",arguments:{path:"notes.md"}}]},
      {role:"tool",content:[{type:"tool_result",tool_call_id:"next-read",content:"Done"}]},
    ] : []),
    {role:"assistant",id:"b",content:[
      ...(toolAnswer === "blank" ? [{type:"thinking",thinking:" \n "}] : []),
      {type:"text",text:"**文件检查已完成**，请查看结果。"},
    ]},
  ] : [
    {role:"user",content:longUser?"请检查这个文件并给出建议。".repeat(20):"Inspect the file",attachments:attached?[{attachment_id:"input",name:"input.xlsx",media_type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",size_bytes:20}]:undefined,display_id:"u",client_message_id:"u"},
    {role:"assistant",id:"a",content:[{type:"thinking",thinking:"I will inspect the file before answering.\n\nSecond paragraph with\n  indentation preserved.\n\n\nThird paragraph."},{type:"text",text:"Checking the implementation now."},{type:"tool_call",id:"c",name:"read",arguments:{path:"example.ts"}}]},
    {role:"tool",artifacts:files,content:[{type:"tool_result",tool_call_id:"c",content:"Example source\n".repeat(100)}]},
    ...(moreTools ? [
      {role:"assistant",id:"next",content:[
        {type:"thinking",thinking:visibleThinking ? "Checking a detail." : "",signature:"fixture"},
        {type:"tool_call",id:"write",name:"write",arguments:{path:"notes.md"}},
        {type:"thinking",thinking:"  \n"},
        {type:"text",text:"\t\n"},
        ...(visibleThinking ? [{type:"redacted_thinking",data:"fixture"}] : []),
        {type:"tool_call",id:"check",name:"exec",arguments:{cmd:"ls notes.md"}},
      ]},
      {role:"assistant",id:"after",content:[{type:"text",text:"Checking the output."},{type:"tool_call",id:"last",name:"read",arguments:{path:"notes.md"}}]},
    ] : []),
    {role:"assistant",id:"b",content:[{type:"thinking",thinking:"The result is consistent.\n".repeat(40)},{type:"text",text:"**Final answer** stays outside the process."}]},
  ]).map(m=>({...m,display_group_id:"g",created_at:1,turn:{turn_id:"t",status,elapsed_ms:3723000}})) as SessionMessage[];
  const process=useProcessRows(conversationRows(messages,[],[]),"fixture");
  return <div style={{width:narrow?390:"100%",maxWidth:"100%",height:"100vh",display:"flex",flexDirection:"column"}}>
    <button onClick={()=>setMoreTools(true)}>Append tool calls</button>
    {moreTools && <button onClick={()=>setVisibleThinking(true)}>Show thinking between calls</button>}
    <div><button onClick={()=>setNarrow(v=>!v)}>Toggle narrow column</button><button onClick={()=>setLongUser(v=>!v)}>Toggle long user</button><button onClick={()=>setAttached(v=>!v)}>Toggle attachment</button><button onClick={()=>setExtraFile(v=>!v)}>Toggle extra file</button><button onClick={()=>setStatus("completed")}>Complete</button><button onClick={()=>setStatus("error")}>Fail</button><button onClick={()=>setStatus("running")}>Run again</button></div>
    <ConversationWindow rows={process.rows} hasOlder={false} hasNewer={false} loadOlder={noop} loadNewer={noop} jumpToLatest={()=>{}} onVisibleGroups={()=>{}} pageError=""
      renderRow={row=><UnifiedConversationRow row={row} expanded={row.kind==="process"?process.states.get(row.id)?.expanded??false:tools.get(row.id)??false}
        onToggle={row.kind==="process"?process.toggle:id=>setTools(old=>new Map(old).set(id,!old.get(id)))} onOpenFile={noop} onRevealFile={noop} onOpenAttachment={noop}/>} />
  </div>;
}
const root=createRoot(document.getElementById("root")!);root.render(<Fixture/>);
if(import.meta.hot) import.meta.hot.dispose(()=>root.unmount());

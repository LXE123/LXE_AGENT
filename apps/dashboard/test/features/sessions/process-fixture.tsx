import { answer, detail, meta, thinking, tool, user } from "./conversation-fixture";
import React, {useState} from "react";
import {createRoot} from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {conversationRows} from "../../../src/features/sessions/presentation";
import {ConversationWindow} from "../../../src/features/sessions/virtual-window";
import {UnifiedConversationRow} from "../../../src/features/sessions/view";
import type { ConversationTurnMeta } from "../../../src/api/payloads";
import {compactionMessage} from "./compaction-fixture-data";
import "../../../src/styles.css";
const noop=async()=>{};
const toolAnswer = new URLSearchParams(location.search).get("toolAnswer");
const showProgress = toolAnswer === "progress";
// A finished turn shaped like a long real run: an answer taller than the viewport and a
// process whose first row is taller still, followed by many short rows.
const longProcess = new URLSearchParams(location.search).has("longProcess");
const liveThought = new URLSearchParams(location.search).has("liveThought");
const read = (id: string, path: string, result = "Done") => tool(id, "read", { detail: path,
  input_block: { language: "json", content: JSON.stringify({ path }) }, result_block: { language: "text", content: result } }, { turn_id: "t" });
const image = (id: string) => tool(id, "read", { image_view: { view_id: id, name: id + ".png", media_type: "image/png" } });
const longProcessItems = () => [
  user("u", "Inspect the file"), thinking("a:0", "Checking the requested files and their locations before choosing a tool.\n\n".repeat(60)),
  ...Array.from({length:8}, (_,i) => [answer(`step-${i}:0`, `Step ${i+1}.`, {presentation:"process"}),
    read(`call-${i}`, i === 0 ? "customer-orders-reconciliation-2026-11-summary-by-region.csv" : `part-${i}.md`)]).flat(),
  answer("b:0", "The final answer is long enough to fill the window before the process opens.\n\n".repeat(30)),
];
function Fixture(){
  const [status,setStatus]=useState<ConversationTurnMeta["status"]>(
    toolAnswer === "images" || toolAnswer === "separate-steps" ? "completed" : "running");
  const [stage,setStage]=useState(0);
  const [startedAt]=useState(()=>Date.now()-93000);
  const [tools,setTools]=useState(new Map<string,boolean>());
  const [narrow,setNarrow]=useState(false);
  const [longUser,setLongUser]=useState(false);
  const [attached,setAttached]=useState(false);
  const [extraFile,setExtraFile]=useState(false);
  const [moreTools,setMoreTools]=useState(toolAnswer === "background");
  const [settled,setSettled]=useState(false);
  const [visibleThinking,setVisibleThinking]=useState(false);
  const [continued,setContinued]=useState(false);
  const [thoughtText,setThoughtText]=useState("");
  const [thoughtStage,setThoughtStage]=useState<"streaming"|"between"|"resumed"|"done">("streaming");
  const files=[{artifact_id:"sheet",turn_id:"t",tool_call_id:"c",name:"备货建议.xlsx"},...(extraFile?[{artifact_id:"notes",turn_id:"t",tool_call_id:"c",name:"补充说明.md"}]:[])];
  const items = (showProgress ? [
    user("u", "画一只站在木桩上的鹈鹕，导出 SVG。"),
    thinking("plan", "先确认画布比例和配色。"), read("style", "设计规范.md"),
    tool("save", "write", { status: stage ? "success" : "running", detail: "images/pelican.svg" }),
    ...(stage ? [answer("update", "图画好了，我再看一下缩小后的效果。", { presentation: "process" })] : []),
    ...(stage === 2 ? [thinking("check", "检查喙和翅膀的轮廓。", {status: status === "running" ? "streaming" : "completed"})] : []),
    ...(status === "completed" ? [answer("final", "缩小后轮廓依然清晰，文件已保存为 pelican.svg。")] : []),
  ] : liveThought ? [
    thinking("live:0", "先核对订单。"),
    thinking("live:1", thoughtText, {status:thoughtStage === "streaming" ? "streaming" : "completed"}),
    ...(thoughtStage === "resumed" || thoughtStage === "done"
      ? [thinking("live:2", "Next part.", {status:thoughtStage === "resumed" ? "streaming" : "completed"})] : []),
    ...(thoughtStage === "done" ? [tool("orders", "read", {status:"running",detail:"orders.csv"})] : []),
  ] : longProcess ? longProcessItems() : toolAnswer === "background" ? [
    tool("render", "exec", { detail: "render", status: settled ? "success" : "running" }, { turn_id: "t" }),
    tool("poll", "wait", {}, { turn_id: "t" }),
    tool("earlier", "exec", { status: "error" }, { turn_id: "t" }),
    answer("done", "Done."),
  ] : toolAnswer === "images" || toolAnswer === "separate-steps" ? [
    read("a", "a.md"), read("b", "b.md"), image("first"), thinking("note", "Checking the image."),
    image("second"), read("c", "notes.md"),
  ] : toolAnswer ? [
    ...(toolAnswer === "blank" ? [thinking("read-request:0", "")] : []), read("c", "progress.md"),
    ...(toolAnswer === "compaction" ? [compactionMessage("compact", 244), read("next-read", "notes.md")] : []),
    ...(toolAnswer === "blank" ? [thinking("b:0"," \n ")] : []),
    answer(toolAnswer === "blank" ? "b:1" : "b:0", "**文件检查已完成**，请查看结果。"),
  ] : [
    user("u", longUser ? "请检查这个文件并给出建议。".repeat(20) : "Inspect the file", {attachments:attached ?
      [{attachment_id:"input",name:"input.xlsx",media_type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",size_bytes:20}] : []}),
    thinking("a:0", "I will inspect the file before answering.\n\nSecond paragraph with\n  indentation preserved.\n\n\nThird paragraph."),
    answer("a:1","Checking the implementation now.",{presentation:"process"}), read("c","example.ts","Example source\n".repeat(100)),
    ...(moreTools ? [thinking("next:0",visibleThinking ? "Checking a detail." + (continued ? " Done." : "") : "",{status:continued?"completed":"streaming"}),
      ...(continued ? [thinking("next:1","Another paragraph.\n  Still indented.")] : []),
      tool("write","write",{detail:"notes.md", status:settled?"success":"running",input_block:{language:"json",content:'{"path":"notes.md"}'}},{turn_id:"t"}),
      thinking("next:2","  \n"),answer("next:3","\t\n",{presentation:"process"}),
      ...(visibleThinking ? [thinking("next:4","",{redacted_count:1})] : []),
      tool("check","exec",{detail:"ls notes.md",status:settled?"error":"running"},{turn_id:"t"}),
      answer("after:0","Checking the output.",{presentation:"process"}),read("last","notes.md")] : []),
    thinking("b:0","The result is consistent.\n".repeat(40)), answer("b:1","**Final answer** stays outside the process."),
  ]).map((item, index) => ({...item,
    // Reuse the same sequence across turn boundaries to check standalone summary alignment.
    turn_id: toolAnswer === "separate-steps" && index > 1 ? `turn-${index}` : "t",
  }));
  const rows = conversationRows(detail(items, [meta("t", {status, elapsed_ms:showProgress ? null : 3723000,
    started_at: showProgress ? startedAt : undefined,
    phase: liveThought ? (thoughtStage === "done" ? "running_tool" : "thinking")
      : showProgress ? (stage === 0 ? "running_tool" : stage === 1 ? "generating_answer" : "thinking") : undefined,
    artifacts: toolAnswer || longProcess || liveThought ? [] : files})]), [], []);
  return <div style={{width:narrow?390:"100%",maxWidth:"100%",height:"100vh",display:"flex",flexDirection:"column"}}>
    {showProgress && <div>
      <button onClick={()=>setStage(1)}>Add message</button>
      <button onClick={()=>setStage(2)}>Start next thought</button>
    </div>}
    {liveThought && <div>
      <input id="thought" onInput={e=>setThoughtText(e.currentTarget.value)}/>
      <button onClick={()=>setThoughtStage("between")}>Finish part</button>
      <button onClick={()=>setThoughtStage("resumed")}>Next part</button>
      <button onClick={()=>setThoughtStage("done")}>Finish thinking</button>
    </div>}
    {moreTools ? <button onClick={()=>setSettled(true)}>Finish tool calls</button>
      : <button onClick={()=>setMoreTools(true)}>Append tool calls</button>}
    {moreTools && <button onClick={()=>setVisibleThinking(true)}>Show thinking between calls</button>}
    {visibleThinking && <button onClick={()=>setContinued(true)}>Continue thinking</button>}
    <div><button onClick={()=>setNarrow(v=>!v)}>Toggle narrow column</button><button onClick={()=>setLongUser(v=>!v)}>Toggle long user</button><button onClick={()=>setAttached(v=>!v)}>Toggle attachment</button><button onClick={()=>setExtraFile(v=>!v)}>Toggle extra file</button><button onClick={()=>setStatus("completed")}>Complete</button><button onClick={()=>setStatus("error")}>Fail</button><button onClick={()=>setStatus("running")}>Run again</button></div>
    <ConversationWindow rows={rows} hasOlder={false} hasNewer={false} loadOlder={noop} loadNewer={noop} jumpToLatest={()=>{}} onVisibleGroups={()=>{}} pageError=""
      renderRow={row=><UnifiedConversationRow row={row} expanded={tools.get(row.id)??false}
        onToggle={id=>setTools(old=>new Map(old).set(id,!old.get(id)))} onOpenFile={noop} onRevealFile={noop} onOpenAttachment={noop}/>} />
  </div>;
}
const root=createRoot(document.getElementById("root")!);
root.render(<QueryClientProvider client={new QueryClient()}><Fixture/></QueryClientProvider>);
if(import.meta.hot) import.meta.hot.dispose(()=>root.unmount());

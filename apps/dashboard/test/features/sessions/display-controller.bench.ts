// Run from the repository root: bun apps/dashboard/test/features/sessions/display-controller.bench.ts
import { ConversationDisplayController } from "../../../src/features/sessions/display-controller";
import { conversationRows } from "../../../src/features/sessions/presentation";
import type { ConversationItem } from "../../../src/api/payloads";
import { answer, detail, liveTurn, meta, stream, tool, user } from "./conversation-fixture";

function makeHistory(n:number,turnCount:number) {
  const items:ConversationItem[]=[];
  const turns=[];
  for(let t=0;t<turnCount;t++){
    const fields={turn_id:"old"+t,display_group_id:"g"+t,created_at:t+1};
    turns.push(meta(fields.turn_id));
    items.push(user("u"+t,"Please inspect files.",fields));
    for(let i=t;i<n;i+=turnCount) items.push(tool("call"+i,"read",{detail:"file"+i+".txt",result_block:{language:"text",content:"file content"}},fields));
    items.push(answer("a"+t,"Inspection complete.",fields));
  }
  return detail(items,turns,"bench");
}
function live(seq:number){
  const item=answer("new-answer:0","Streaming "+String(seq).padStart(6,"0"),{turn_id:"new",status:"streaming",revision:seq});
  return {session_id:"bench",queued:[],latest:null,active:liveTurn([item],{turn_id:"new",created_at:100000,stream:stream([item],{seq})})};
}
function measure(fn:()=>unknown) {
  for(let i=0;i<25;i++) fn();
  const samples:number[]=[];
  for(let i=0;i<60;i++){const start=performance.now();fn();samples.push(performance.now()-start);}
  samples.sort((a,b)=>a-b);
  const rounded=(x:number)=>Number(x.toFixed(3));
  return {median_ms:rounded(samples[30]!),mean_ms:rounded(samples.reduce((a,b)=>a+b,0)/samples.length),p95_ms:rounded(samples[57]!)};
}
console.log(JSON.stringify({runtime:Bun.version,warmup:25,samples:60,scope:"receiveActivity only; loaded history unchanged; 1 live text part; no React or network"}));
for(const turnCount of [1,20]) for(const n of [500,1000,2000]) {
  const page=makeHistory(n,turnCount);
  const c=new ConversationDisplayController(); c.select("bench");c.receiveHistory(page,"latest");
  let seq=0;c.receiveActivity(live(++seq));
  const before=c.getSnapshot(); const beforeTool=before.rows.find(r=>r.kind==="tool");
  c.receiveActivity(live(++seq));
  const after=c.getSnapshot();
  const retainedTools=after.rows.filter(r=>r.kind==="tool").length;
  if(retainedTools!==n) throw new Error(`History truncated: ${retainedTools}/${n}`);
  const update=measure(()=>c.receiveActivity(live(++seq)));
  const projection=measure(()=>conversationRows(after.detail!,[],[]));
  console.log(JSON.stringify({calls:n,history_turns:turnCount,retained_tools:retainedTools,history_bytes:new TextEncoder().encode(JSON.stringify(page.items)).byteLength,update,history_projection:projection,same_history_reference:before.detail===after.detail,same_first_tool_row_reference:beforeTool===after.rows.find(r=>r.kind==="tool")}));
}

// A large retained live turn, with no saved history, exercises whole-turn rebuilding.
for (const n of [500, 1000, 2000]) {
  const c = new ConversationDisplayController(); c.select("bench"); c.receiveHistory(makeHistory(0, 0), "latest");
  const parts = Array.from({length:n},(_,i)=>tool("live"+i,"read",{detail:"file"+i+".txt"},{turn_id:"new"}));
  let seq = 0;
  const update = measure(() => {
    const value = live(++seq);
    value.active.stream!.items = [...parts, ...value.active.stream!.items];
    c.receiveActivity(value);
  });
  const retained = c.getSnapshot().rows.filter(row=>row.kind==="tool").length;
  if (retained !== n) throw new Error(`Live tools truncated: ${retained}/${n}`);
  console.log(JSON.stringify({live_calls:n, update}));
}

import { answer, detail, liveTurn, meta, thinking, tool, user } from "./conversation-fixture";
// Local browser acceptance fixture. No IPC, model request, or production session is used.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useSessionConversationQuery } from "../../../src/api/queries";
import { setDashboardTransportForTests } from "../../../src/api/client";
import React, { useCallback, useRef, useState, useEffect, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { ConversationDisplayController } from "../../../src/features/sessions/display-controller";
import { ConversationWindow } from "../../../src/features/sessions/virtual-window";
import { UnifiedConversationRow } from "../../../src/features/sessions/view";
import { conversationRows } from "../../../src/features/sessions/presentation";
import { appendConversationWindow, prependConversationWindow, boundConversationWindow } from "../../../src/features/sessions/model";
import type { SessionDetailPayload, ConversationItem } from "../../../src/api/payloads";
import { compactionHistory, compactionLive, contentMessage } from "./compaction-fixture-data";
import "../../../src/styles.css";
const all: ConversationItem[] = Array.from({ length: 1000 }, (_, i) => {
  const fields = { display_group_id: `g${i}`, turn_id: undefined, created_at: (i+1)*1000 };
  const id = `g${i}:0`;
  if (i % 7 === 1) return thinking(id, `Thought ${i}\n${"detail ".repeat(200)}`, fields);
  if (i % 7 === 3) return tool(`tool-${i}`, "read", {detail:`fixture-${i}.md`,result_block:{language:"text",content:"output\n".repeat(500)}},
    {...fields, id:`tool:g${i}:tool-${i}`});
  const text = `Message ${i}\n\n**Markdown** paragraph. ${"Long text ".repeat(i % 5 * 20)}`;
  return i % 2 ? answer(id, text, fields) : user(id, text, fields);
});
function page(start: number, end: number): SessionDetailPayload {
  return { ...detail(all.slice(start,end), [], "fixture"), messages_page: {
    fetched_at:1,total:1000,raw_message_total:1000,limit:10,oldest_cursor:`g${start}`,newest_cursor:`g${end-1}`,
    previous_cursor:start?`g${start}`:null,has_previous:start>0,next_cursor:end<1000?`g${end-1}`:null,has_next:end<1000,
    group_cursors:all.slice(start,end).map(m=>m.display_group_id),
  }};
}
const queryClient = new QueryClient({defaultOptions:{queries:{retry:false}}});
setDashboardTransportForTests({call: async (call) => {
  if(call.operation !== "sessions.detail") throw new Error("fixture only supports history reads");
  const input=call.input as {session_id:string;message_before?:string;message_after?:string};
  if(input.message_before) await new Promise(resolve=>setTimeout(resolve,250));
  const result=page(input.message_before?980:990,input.message_before?990:1000);
  return {...result,session:{...result.session,session_id:input.session_id}} as never;
}});
function QueryProbe(){
  const [session,setSession]=useState("race-first");
  const query=useSessionConversationQuery(session);
  return <div><button onClick={()=>{void query.fetchPreviousPage();setSession("race-second")}}>Switch during history load</button>
    <span id="query-result">{JSON.stringify({requested:session,actual:query.data?.session.session_id,loading:query.isFetchingPreviousPage,oldest:query.data?.messages_page.oldest_cursor})}</span></div>;
}
const noop = async () => {};
function SteeringFixture() {
  const stages = ["activity", "receipt", "reply", "history"] as const;
  const [stage, setStage] = useState<typeof stages[number] | "pending">("pending");
  const original = user("original", "Create a drawing");
  const steps = [thinking("plan", "Checking the layout"), tool("draw", "write"), tool("check", "read")];
  const inserted = user("followup", "How far along?", { steering: true });
  const content = [...steps, inserted, thinking("review", "Checking progress"), answer("reply", "Almost finished.")];
  const live = liveTurn(stage === "reply" ? content : steps, {
    client_message_id: "original",
    steering: stage === "pending" ? [] : [{ client_message_id: "followup", message_id: "m2", text: inserted.text, created_at: 1100 }],
  });
  const rows = stage === "history"
    ? conversationRows(detail([original, ...content], [meta()]), [], [])
    : conversationRows(detail([original]), [live], [{
      pendingId: "followup", sessionId: "fixture", text: inserted.text, createdAt: 1100, attachments: [],
      ...((stage === "receipt" || stage === "reply") && { turnId: "turn", steering: true }),
    }]);
  return <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
    <div>{stages.map(name => <button key={name} onClick={() => setStage(name)}>{name}</button>)}</div>
    <ConversationWindow rows={rows} hasOlder={false} hasNewer={false} loadOlder={noop} loadNewer={noop}
      jumpToLatest={noop} onVisibleGroups={noop} pageError=""
      renderRow={row => <UnifiedConversationRow row={row} expanded={false} onToggle={noop}
        onOpenFile={noop} onRevealFile={noop} onOpenAttachment={noop} />} />
  </div>;
}
function Fixture({wheel = false}: {wheel?: boolean}) {
  const [data,setData]=useState(() => {
    const initial = page(990, 1000);
    // At the latest bottom the wheel must hit the tool, with room for the reply to grow below it.
    if (wheel) initial.items = initial.items.map(message => {
      if (message.display_group_id === "g998") return user(message.id, "Continue", { display_group_id: message.display_group_id, turn_id: undefined, created_at: message.created_at });
      if (message.display_group_id === "g999") return answer(message.id, "Reading the result.", { display_group_id: message.display_group_id, turn_id: undefined, created_at: message.created_at });
      return message;
    });
    return initial;
  });
  const [expanded,setExpanded]=useState(new Map<string,boolean>());
  const [phase,setPhase]=useState(0);
  const [imageGroup,setImageGroup]=useState("");
  const [imageHeight,setImageHeight]=useState(30);
  const visible=useRef<string[]>([]);
  const bubble = useRef<Element|null>(null);
  const [measurement,setMeasurement]=useState<Record<string,unknown>>({});
  useEffect(()=>{ if(phase===1) bubble.current=document.querySelector('[data-conversation-row="user:handoff"]');
    if(phase===2) setMeasurement(m=>({...m,sameBubbleNode:bubble.current===document.querySelector('[data-conversation-row="user:handoff"]')}));
  },[phase]);
  const anchor = () => {
    const root=document.querySelector('.conversation-transcript')!;
    const top=root.getBoundingClientRect().top;
    const item=[...document.querySelectorAll<HTMLElement>('[data-conversation-row]')].find(e=>e.getBoundingClientRect().bottom>top);
    return item?{id:item.dataset.conversationRow!,offset:item.getBoundingClientRect().top-top}:null;
  };
  const measureLater=(saved:ReturnType<typeof anchor>)=>setTimeout(()=>{
    const element=[...document.querySelectorAll<HTMLElement>('[data-conversation-row]')].find(e=>e.dataset.conversationRow===saved?.id);
    const top=document.querySelector('.conversation-transcript')!.getBoundingClientRect().top;
    setMeasurement(m=>({...m,anchor:saved?.id,anchorError:element&&saved?Math.abs(element.getBoundingClientRect().top-top-saved.offset):null,mounted:document.querySelectorAll('[data-conversation-row]').length}));
  },200);
  const toggle=useCallback((id:string)=>setExpanded(m=>new Map(m).set(id,!m.get(id))),[]);
  const setVisible=useCallback((ids:string[])=>{visible.current=ids},[]);
  const load=async (direction:"older"|"newer")=>{
    const saved=anchor();
    await new Promise(r=>setTimeout(r,30));
    setData(current=> {
      const start=Number(current.messages_page.oldest_cursor!.slice(1)), end=Number(current.messages_page.newest_cursor!.slice(1))+1;
      return boundConversationWindow(direction==="older"?prependConversationWindow(current,page(Math.max(0,start-10),start)):appendConversationWindow(current,page(end,Math.min(1000,end+10))),visible.current,direction);
    });
    measureLater(saved);
  };
  const history=phase===2?[...data.items,user("handoff","Handoff bubble",{display_group_id:"g1000",turn_id:undefined,created_at:1001000})]:data.items;
  const rows=conversationRows(detail(history),[],phase===1?[{pendingId:"handoff",sessionId:"fixture",text:"Handoff bubble",createdAt:1001000,attachments:[]}]:[]);
  return <div style={{height:"100vh",display:"flex",flexDirection:"column"}}>
    <QueryProbe/>
    <div style={{display:"flex",gap:8,padding:8,flexWrap:"wrap"}}>
      <button onClick={()=>setPhase(1)}>Pending bubble</button><button onClick={()=>setPhase(2)}>Persist bubble</button>
      <button onClick={()=>setData(current=>({...current,items:current.items.map((m,i)=>i===current.items.length-1 && "text" in m ?{...m,text:m.text+"\n\nStreaming addition ".repeat(20)}:m)}))}>Stream text</button>
      <button onClick={()=>setData(current=>({...current,items:current.items.map((m,i)=>i===Math.max(0,current.items.length-3) && "text" in m ?{...m,text:m.text+"\n\nHeight changed ".repeat(80)}:m)}))}>Grow earlier row</button>
      <button onClick={()=>{
        const saved=anchor();
        const visibleGroup=visible.current[0]; const index=data.items.findIndex(m=>m.display_group_id===visibleGroup);
        setImageGroup(data.items[Math.max(0,index-1)]?.display_group_id??""); setImageHeight(30);
        setTimeout(()=>{setImageHeight(240);measureLater(saved)},60);
      }}>Load image above anchor</button>
      <span id="acceptance">{JSON.stringify(measurement)}</span><span id="metrics">{JSON.stringify({groups:data.messages_page.group_cursors?.length,bytes:new TextEncoder().encode(JSON.stringify(data.items)).length,rows:rows.length})}</span>
    </div>
    <ConversationWindow rows={rows} renderRow={row=><><UnifiedConversationRow row={row} expanded={expanded.get(row.id)??false} onToggle={toggle} onOpenFile={noop} onRevealFile={noop} onOpenAttachment={noop}/>{row.groupId===imageGroup?<img alt="fixture dynamic image" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='320' height='240'%3E%3Crect width='320' height='240' fill='%23ccddee'/%3E%3C/svg%3E" style={{height:imageHeight,width:320}}/>:null}</>}
      hasOlder={data.messages_page.has_previous} hasNewer={!!data.messages_page.has_next} loadOlder={()=>load("older")} loadNewer={()=>load("newer")}
      jumpToLatest={()=>setData(page(990,1000))} onVisibleGroups={setVisible} pageError=""/>
  </div>;
}
function CompactionFixture() {
  const [seq, setSeq] = useState(1);
  const [saved, setSaved] = useState(new URLSearchParams(location.search).has("saved"));
  const [long, setLong] = useState(false);
  const [older, setOlder] = useState(false);
  const turn = compactionLive(seq);
  const answer = `内容 B：压缩后继续生成，已完成 ${seq} 项检查。${long ? "\n\n后续内容继续出现在压缩提示下方。".repeat(50) : ""}`;
  const part = turn.stream!.items[1]!;
  if (part.kind === "text") part.text = answer;
  const history = [...(older ? [{ ...contentMessage("older", "更早的内容。".repeat(30), 0.5), turn_id: "older" }] : []), ...compactionHistory(), ...(saved ? [contentMessage("b", answer, 3)] : [])];
  const rows = conversationRows(detail(history), saved ? [] : [turn], []);
  const setVisible = useCallback(() => {}, []);
  return <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, padding: 8 }}>
      <button onClick={() => setSeq(value => value + 1)}>Append after compaction</button>
      <button onClick={() => setSaved(true)}>Save compaction history</button>
      <button onClick={() => setLong(true)}>Long answer</button>
      <button onClick={() => setOlder(true)}>Prepend compaction history</button>
    </div>
    <ConversationWindow rows={rows} renderRow={row => <UnifiedConversationRow row={row} expanded={false} onToggle={() => {}} onOpenFile={noop} onRevealFile={noop} onOpenAttachment={noop} />}
      hasOlder={false} hasNewer={false} loadOlder={noop} loadNewer={noop} jumpToLatest={() => {}} onVisibleGroups={setVisible} pageError="" />
  </div>;
}
function RunHistoryFixture() {
  const [controller] = useState(() => { const value = new ConversationDisplayController(); value.select("fixture"); return value; });
  const display = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const [loads, setLoads] = useState({ older: 0, newer: 0, staleAccepted: false });
  const runPage = (start: number, end: number) => ({ ...page(start, end), items: all.slice(start, end).map((item,i) =>
    user(item.id, `Run ${start+i}`, {turn_id:`turn-${start+i}`,display_group_id:item.display_group_id,created_at:item.created_at})),
    turns: all.slice(start,end).map((_,i) => meta(`turn-${start+i}`)) });
  const open = (long: boolean) => {
    const stale = controller.beginHistory();
    const ticket = controller.beginTargetHistory();
    controller.openHistory(runPage(100, long ? 120 : 103), long ? "turn-105" : "turn-100", ticket);
    setTimeout(() => setLoads(value => ({ ...value, staleAccepted: controller.completeHistory(stale, runPage(990, 1000), "latest") })), 30);
  };
  const load = async (direction: "older" | "newer") => {
    setLoads(value => ({ ...value, [direction]: value[direction] + 1 }));
    const data = controller.getSnapshot().detail!;
    const start = Number(data.messages_page.oldest_cursor!.slice(1)), end = Number(data.messages_page.newest_cursor!.slice(1)) + 1;
    controller.receiveHistory(direction === "older" ? runPage(Math.max(0, start - 10), start) : runPage(end, Math.min(1000, end + 10)), direction);
  };
  return <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
    <div><button onClick={() => open(false)}>Open short run</button><button onClick={() => open(true)}>Open long run</button>
      <button onClick={() => controller.receiveHistory(runPage(990, 1000), "latest")}>Refresh latest</button>
      <span id="run-state">{JSON.stringify({ ...loads, following: display.following, connection: display.connection })}</span></div>
    <ConversationWindow rows={display.rows} renderRow={row => <div style={{ height: display.historyTarget?.turnId === "turn-100" ? 36 : 160 }}>{row.turnId}</div>}
      connection={display.connection} followingIntent={display.following} historyTarget={display.historyTarget} jumpVersion={display.jump}
      onFollowingChange={controller.setFollowing} onVisibleGroups={controller.setVisibleGroups}
      hasOlder={!!display.detail?.messages_page.has_previous} hasNewer={!!display.detail?.messages_page.has_next}
      loadOlder={() => load("older")} loadNewer={() => load("newer")} pageError="" jumpToLatest={controller.jumpToLatest} />
  </div>;
}
// Tall rows keep the overscan range unchanged across a paging boundary.
function PaginationFixture() {
  const direction = new URLSearchParams(location.search).get("pagination");
  const makeMessage = (index: number) => answer(`page-${index}:0:0`,
    `History ${index}\n\n${"A long paragraph keeps this message taller than the viewport.\n\n".repeat(40)}`,
    {display_group_id:`page-${index}`,turn_id:undefined,created_at:(index+1)*1000});
  const [messages, setMessages] = useState(() => [makeMessage(2), makeMessage(3)]);
  const [requests, setRequests] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [ready, setReady] = useState(false);
  const loadPage = useCallback(async () => {
    setRequests(count => count + 1);
    await new Promise(resolve => setTimeout(resolve, 80));
    setMessages(current => direction === "older" ? [makeMessage(1), ...current] : [...current, makeMessage(4)]);
    setLoaded(true);
  }, [direction]);
  const setVisible = useCallback(() => {}, []);
  return <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
    <button onClick={() => setReady(true)}>Enable paging</button>
    <span id="pagination-metrics">{JSON.stringify({ requests, loaded })}</span>
    <ConversationWindow rows={conversationRows(detail(messages), [], [])}
      renderRow={row => <UnifiedConversationRow row={row} expanded={false} onToggle={() => {}} onOpenFile={noop} onRevealFile={noop} onOpenAttachment={noop} />}
      hasOlder={ready && direction === "older" && !loaded} hasNewer={ready && direction === "newer" && !loaded}
      loadOlder={loadPage} loadNewer={loadPage} onVisibleGroups={setVisible} jumpToLatest={() => {}}
      connection={direction === "newer" ? "detached" : "attached"} pageError="" />
  </div>;
}
const fixtureRoot=createRoot(document.getElementById("root")!);
const fixtureParams = new URLSearchParams(location.search);
fixtureRoot.render(<QueryClientProvider client={queryClient}>{fixtureParams.has("steering") ? <SteeringFixture /> : fixtureParams.has("run-history") ? <RunHistoryFixture /> : fixtureParams.has("pagination") ? <PaginationFixture /> : fixtureParams.has("compaction") ? <CompactionFixture /> : <Fixture wheel={fixtureParams.has("wheel")} />}</QueryClientProvider>);
if (import.meta.hot) import.meta.hot.dispose(()=>fixtureRoot.unmount());

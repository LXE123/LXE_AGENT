// Browser acceptance uses the production Query hook, controller, send helper and full view.
import React, { useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { callDashboard, setDashboardTransportForTests } from "../../../src/api/client";
import { useSessionConversationQuery, useConversationActivityQuery } from "../../../src/api/queries";
import { dashboardQueryKeys } from "../../../src/api/query-keys";
import { ConversationDisplayController, sendConversationMessage } from "../../../src/features/sessions/display-controller";
import { useConversationEntry } from "../../../src/features/sessions/use-conversation-entry";
import { acknowledgeConversationSend } from "../../../src/features/sessions/presentation";
import { SessionDetailView } from "../../../src/features/sessions/view";
import type { SessionDetailPayload, SessionMessage, SessionPayload, DesktopConversationTurnPayload } from "../../../src/api/payloads";
import type { DesktopConversationActivityPayload, DesktopInputAttachmentPayload } from "@lxe/desktop-protocol";
import "../../../src/styles.css";
const delay = (ms = 60) => new Promise<void>(resolve => setTimeout(resolve, ms));
const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
const client = new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
const records = new Map<string, SessionMessage[]>();
const activities = new Map<string, DesktopConversationActivityPayload>();
const attachment: DesktopInputAttachmentPayload = {attachment_id:"fixture-image",name:"fixture.png",size_bytes:100,media_type:"image/png"};
function runningOutput(key:string,seq:number,text:string):DesktopConversationTurnPayload{
  return {turn_id:`${key}-turn`,message_id:`${key}-user`,text:"Continue the running task",created_at:Date.now(),started_at:Date.now(),user_persisted_at:0,settled_at:0,state:"running",
    stream:{seq,state:"delta",content:text,thinking:"",redacted_thinking_count:0,thinking_elapsed_ms:0,tool_pending:false,tool_elapsed_ms:0,tool_steps:[],
      process_parts:[{type:"text",part_id:`${key}-text`,sequence:1,text,status:"streaming",presentation:"final"}],
      display_metrics:{status:"running",phase:"generating_answer",elapsed_ms:0,model:"fixture",input_tokens:0,output_tokens:0,cache_read_input_tokens:0,cache_creation_input_tokens:0,context_tokens:0,context_window_tokens:1000}}};
}
let serial=0, sendState: "completed"|"error"|"cancelled"|"transport-error"="completed", failNextPage=false, pageDelay=15, activityDelay=0;
const session=(id:string):SessionPayload=>({session_id:id,permission_mode:"workspace-write",title:"展示控制器 fixture",source:{},source_summary:{platform:"desktop",chat_type:"dm"},workspace:{directory:"/fixture",worktree:"/fixture"},model:"fixture",reasoning_effort:"",model_config:{},pinned_at:0,created_at:1,last_active_at:1,message_count:0,tool_call_count:0,input_tokens:0,output_tokens:0,api_call_count:0});
function page(id:string,before?:string,after?:string):SessionDetailPayload{
  const messages=records.get(id)??[];
  const groups=[...new Set(messages.map(message=>message.display_group_id))];
  const boundary=before?groups.indexOf(before):after?groups.indexOf(after)+1:groups.length;
  const start=after?boundary:Math.max(0,boundary-10),end=after?Math.min(groups.length,boundary+10):boundary;
  const ids=groups.slice(start,end);
  return {session:session(id),messages:messages.filter(message=>ids.includes(message.display_group_id)),messages_page:{fetched_at:Date.now(),total:groups.length,raw_message_total:messages.length,limit:10,group_cursors:ids,
    oldest_cursor:ids[0]??null,newest_cursor:ids.at(-1)??null,previous_cursor:start?ids[0]??null:null,has_previous:start>0,next_cursor:end<groups.length?ids.at(-1)??null:null,has_next:end<groups.length}};
}
const push=(id:string,turn:DesktopConversationTurnPayload)=>{
  const value={session_id:id,active:turn.state==="running"?turn:null,latest:turn.state==="running"?null:turn,queued:[]};
  activities.set(id,value);client.setQueryData(dashboardQueryKeys.sessions.activity(id),value);
};
setDashboardTransportForTests({call:async(call)=>{
  if(call.operation==="skills.list")return {items:[],total:0} as never;
  if(call.operation==="sessions.attachment.preview")return {data_url:"data:image/svg+xml,"+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#d4c4ac"/><text x="20" y="55">Fixture image</text></svg>')} as never;
  if(call.operation==="sessions.detail"){
    const input=call.input as {session_id:string;message_before?:string;message_after?:string};
    const captured=page(input.session_id,input.message_before,input.message_after);
    await delay(pageDelay);
    if(failNextPage){failNextPage=false;throw new Error("Fixture history unavailable");}
    return captured as never;
  }
  if(call.operation==="sessions.activity"){
    const captured=activities.get((call.input as {session_id:string}).session_id)??{session_id:(call.input as {session_id:string}).session_id,active:null,queued:[],latest:null};
    await delay(activityDelay);return captured as never;
  }
  if(call.operation!=="sessions.send")throw new Error(`Unexpected fixture operation ${call.operation}`);
  const input=call.input as {session_id?:string;client_message_id:string;text:string;attachment_ids?:string[]};
  const id=input.session_id||`created-${++serial}`,turnId=`turn-${++serial}`,messageId=`message-${serial}`,outcome=sendState;
  await delay();
  if(outcome==="transport-error")throw new Error("Fixture actual send error");
  const turn:DesktopConversationTurnPayload={turn_id:turnId,message_id:messageId,client_message_id:input.client_message_id,text:input.text,attachments:input.attachment_ids?.length?[attachment]:[],created_at:Date.now(),started_at:Date.now(),user_persisted_at:Date.now(),settled_at:0,state:"running"};
  push(id,turn);await delay();
  const user:SessionMessage={display_group_id:turnId,display_id:messageId,role:"user",message_id:messageId,client_message_id:input.client_message_id,content:input.text,created_at:Date.now()/1000,turn:{turn_id:turnId,status:null,elapsed_ms:0}};
  records.set(id,[...records.get(id)??[],user]);
  await client.invalidateQueries({queryKey:dashboardQueryKeys.sessions.detailSession(id)});await delay();
  const body=outcome==="completed"?"**最终回答**：图片已收到。":"Fixture actual model failure";
  const final={...turn,state:outcome,settled_at:Date.now(),stream:{seq:1,process_parts:[
    {type:"thinking",part_id:`${messageId}:0`,sequence:1,text:"检查输入\n\n准备回答",status:"completed",redacted_count:0},
    {type:"text",part_id:`${messageId}:1`,sequence:2,text:body,status:outcome==="completed"?"completed":"error",presentation:"final"}],display_metrics:{phase:"generating_answer"}}} as DesktopConversationTurnPayload;
  push(id,final);
  records.set(id,[...(records.get(id)??[]).filter(message=>message.message_id!==messageId),{...user,attachments:turn.attachments,turn:{...user.turn!,status:outcome}},
    {display_group_id:turnId,display_id:`${messageId}:assistant`,id:messageId,role:"assistant",content:[{type:"thinking",thinking:"检查输入\n\n准备回答"},{type:"text",text:body}],created_at:Date.now()/1000,turn:{turn_id:turnId,status:outcome,elapsed_ms:300}}]);
  await client.invalidateQueries({queryKey:dashboardQueryKeys.sessions.detailSession(id)});await delay();
  return {session_id:id,turn_id:turnId,message_id:messageId,state:"running",created:!input.session_id} as never;
}});
function anchor(){const root=document.querySelector<HTMLElement>(".conversation-transcript")!;const top=root.getBoundingClientRect().top;
  const row=[...root.querySelectorAll<HTMLElement>("[data-conversation-row]")].find(element=>element.getBoundingClientRect().bottom>top);
  return row?{id:row.dataset.conversationRow!,offset:row.getBoundingClientRect().top-top}:null;
}
function anchorError(saved:ReturnType<typeof anchor>){const root=document.querySelector<HTMLElement>(".conversation-transcript")!;
  const row=[...root.querySelectorAll<HTMLElement>("[data-conversation-row]")].find(element=>element.dataset.conversationRow===saved?.id);
  return row&&saved?Math.abs(row.getBoundingClientRect().top-root.getBoundingClientRect().top-saved.offset):Infinity;
}
const noop=async()=>{};
function readAt(root:HTMLElement,offset:number){
  root.dispatchEvent(new WheelEvent("wheel",{deltaY:-120,bubbles:true}));
  root.scrollTop=offset;root.dispatchEvent(new Event("scroll"));
}
function Fixture(){
  const [controller]=useState(()=>new ConversationDisplayController());
  const [id,setId]=useState("empty");const [reports,setReports]=useState<string[]>([]);const [busy,setBusy]=useState(false);
  const [visible,setVisible]=useState(true);
  useConversationEntry(controller,id,visible);
  const query=useSessionConversationQuery(id,visible,controller);useConversationActivityQuery(id,visible);
  const current=useRef(query);current.current=query;
  const select=(value:string)=>{controller.select(value);setId(value);};
  const report=(value:string)=>setReports(values=>[...values,value]);
  const send=async(text:string,files:DesktopInputAttachmentPayload[]=[])=>{
    const {result,ticket,selected}=await sendConversationMessage(controller,text,files,input=>callDashboard({operation:"sessions.send",input}));
    client.setQueryData<DesktopConversationActivityPayload>(dashboardQueryKeys.sessions.activity(result.session_id),value=>acknowledgeConversationSend(value,result,ticket.message));
    if(selected){select(result.session_id);}
    await client.invalidateQueries({queryKey:dashboardQueryKeys.sessions.detailSession(result.session_id)});
  };
  const run=async(task:()=>Promise<void>)=>{setBusy(true);try{await task();report("PASS");}catch(error){report(`FAIL ${String(error)}`);}finally{setBusy(false);}};
  const followRun = useRef({ key: "", sequence: 1 });
  const followSetup = async () => {
    const key = `follow-${++serial}`;
    followRun.current = { key, sequence: 1 };
    records.set(key,[{display_group_id:`${key}-old`,display_id:`${key}-old`,role:"assistant",created_at:1,
      content:Array.from({length:40},(_,i)=>`Previous paragraph ${i}. ${"Long prior answer. ".repeat(12)}`).join("\n\n"),
      turn:{turn_id:`${key}-old`,status:"completed",elapsed_ms:1000}}]);
    activities.set(key,{session_id:key,active:runningOutput(key,1,"Streaming output\n\n".repeat(10)+"LIVE END"),latest:null,queued:[]});
    select(key); await delay(500);
  };
  const followGrow = async () => {
    const { key } = followRun.current;
    const seq = ++followRun.current.sequence;
    push(key,runningOutput(key,seq,"Streaming output\n\n".repeat(seq*10)+"LIVE END"));
    await delay(400);
  };
  const followState = () => {
    const el = document.querySelector<HTMLElement>(".conversation-transcript")!;
    return {following:controller.getSnapshot().following,connection:controller.getSnapshot().connection,
      distance:el.scrollHeight-el.scrollTop-el.clientHeight,top:el.scrollTop,height:el.scrollHeight,viewport:el.clientHeight};
  };
  Object.assign(window,{scrollFollowFixture:{setup:followSetup,grow:followGrow,state:followState}});
  const manualFollowCases = async () => {
    await followSetup();
    const el = document.querySelector<HTMLElement>(".conversation-transcript")!;
    const wheel = (deltaY:number,target:HTMLElement=el) => target.dispatchEvent(new WheelEvent("wheel",{deltaY,bubbles:true}));
    const bottom = () => { el.scrollTop=el.scrollHeight;el.dispatchEvent(new Event("scroll")); };
    readAt(el,el.scrollTop-300);await delay(100);bottom();await delay(100);
    assert(!followState().following,"programmatic bottom resumed following");
    wheel(10);await followGrow();
    assert(followState().following&&followState().distance<=2,"downward input at clamped bottom did not resume");
    readAt(el,el.scrollTop-300);await delay(100);wheel(200);bottom();await followGrow();
    assert(followState().following&&followState().distance<=2,"manual return to bottom did not resume");
    // Instant programmatic moves each finish with a native scrollend. An old
    // wheel must not authorize later, unrelated scrolls after that gesture ends.
    readAt(el,el.scrollTop-200);await delay(100);wheel(30);
    for(let i=0;i<4;i++){await delay(180);el.scrollTop+=20;el.dispatchEvent(new Event("scroll"));}
    bottom();await delay(100);
    assert(!followState().following,"ended gesture authorized a later programmatic scroll");
    wheel(10);await followGrow();
    assert(followState().following&&followState().distance<=2,"new downward input did not restore following");
    // Restoring an old anchor must not win after a new follow decision.
    readAt(el,el.scrollTop-300);await delay(100);wheel(200);bottom();wheel(-100);await followGrow();
    assert(!followState().following&&followState().distance>100,"new output defeated an immediate upward gesture");
    bottom();wheel(10);await delay(250);
    const body=[...el.querySelectorAll<HTMLElement>(".message-markdown")].at(-1)!;
    const nested=document.createElement("div");nested.style.cssText="height:40px;overflow:auto";
    nested.innerHTML='<div style="height:500px">Nested code scroller</div>';body.append(nested);await delay(150);
    nested.scrollTop=150;
    wheel(-100,nested);assert(followState().following,"scrolling within nested content cancelled following");
    nested.scrollTop=0;nested.style.overscrollBehaviorY="contain";
    wheel(-100,nested);assert(followState().following,"contained overscroll cancelled following");
    nested.style.overscrollBehaviorY="auto";
    wheel(-100,nested);assert(!followState().following,"scrolling up past nested content kept following");
    nested.remove();await delay(100);wheel(-10);
    const button=document.createElement("button");button.textContent="Nested action";body.append(button);await delay(150);bottom();
    button.dispatchEvent(new KeyboardEvent("keydown",{key:" ",bubbles:true}));
    assert(!followState().following,"button activation resumed conversation following");button.remove();
    // Late layout shrink at the bottom must not reuse a stale gesture.
    const spacer=document.createElement("div");spacer.style.height="400px";body.append(spacer);await delay(150);
    readAt(el,el.scrollHeight-el.clientHeight-250);wheel(10);spacer.remove();await delay(250);
    assert(!followState().following,"layout shrink resumed following");
    bottom();wheel(10);await delay(250);
    const image=document.createElement("img");image.alt="late image";image.style.cssText="display:block;height:20px;width:300px";
    image.src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='20'%3E%3C/svg%3E";
    body.append(image);await delay(100);image.style.height="450px";await delay(450);
    assert(followState().following&&followState().distance<=2,"late image stopped resumed following");image.remove();
    report("manual bottom: programmatic guard, upward cancellation, nested controls, layout shrink and late image passed");
  };
  const reentryCases=async()=>{
    const scroller=()=>document.querySelector<HTMLElement>(".conversation-transcript")!;
    const distance=()=>scroller().scrollHeight-scroller().scrollTop-scroller().clientHeight;
    const atLatest=async(label:string)=>{
      await delay(450);
      assert(distance()<=2,`${label}: latest distance ${distance()}px`);
      assert(controller.getSnapshot().following,`${label}: lost following intent`);
      const live=[...scroller().querySelectorAll<HTMLElement>("[data-conversation-row]")].find(el=>el.textContent?.includes("LIVE END"));
      assert(live&&live.getBoundingClientRect().bottom>scroller().getBoundingClientRect().top&&live.getBoundingClientRect().top<scroller().getBoundingClientRect().bottom,`${label}: running output not visible`);
    };
    try{
      for(const historyFirst of [true,false]){
        const key=`reentry-${++serial}`;
        const longText=Array.from({length:80},(_,i)=>`Paragraph ${i}: ${"Long prior answer. ".repeat(12)}`).join("\n\n");
        records.set(key,[{display_group_id:`${key}-old`,display_id:`${key}-old`,role:"assistant",created_at:1,content:longText,turn:{turn_id:`${key}-old`,status:"completed",elapsed_ms:1000}}]);
        const running=(seq:number)=>runningOutput(key,seq,`${"Streaming output\n\n".repeat(seq*10)}LIVE END`);
        activities.set(key,{session_id:key,active:running(1),latest:null,queued:[]});
        pageDelay=historyFirst?20:260;activityDelay=historyFirst?260:20;
        select(key);await atLatest(`${historyFirst?"history":"activity"} first cold entry`);
        readAt(scroller(),Math.max(0,scroller().scrollTop-350));await delay(100);
        const position=scroller().scrollTop;
        select(key);await delay(100);
        assert(!controller.getSnapshot().following&&Math.abs(scroller().scrollTop-position)<=2,"repeated click reset reading");
        select(`away-${serial}`);await delay(100);select(key);
        await atLatest("switch back with cached activity");
        // Home/other sections retain the selected ID and Query/controller state.
        readAt(scroller(),Math.max(0,scroller().scrollTop-350));await delay(100);
        setVisible(false);await delay(100);setVisible(true);await atLatest("home return with cached history");
        push(key,running(4));await atLatest("stream grew after reentry");
        const body=[...scroller().querySelectorAll<HTMLElement>(".message-markdown")].at(-1)!;
        const img=document.createElement("img");img.alt="Late loaded screenshot";img.style.cssText="display:block;width:300px;height:30px";
        img.src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='30'%3E%3Crect width='300' height='30' fill='%23ccc'/%3E%3C/svg%3E";
        body.append(img);await delay(100);img.style.height="420px";await atLatest("image grew after reentry");
        img.remove();await delay(100);
        // Cancel while a tail correction and a latest request are pending.
        pageDelay=260;
        const request=client.invalidateQueries({queryKey:dashboardQueryKeys.sessions.detailSession(key)});
        push(key,running(5));readAt(scroller(),Math.max(0,scroller().scrollTop-350));await delay(100);
        const saved=anchor();await request;push(key,running(6));await delay(400);
        assert(!controller.getSnapshot().following&&distance()>100,"late content pulled reading back to bottom");
        assert(anchorError(saved)<=2,`reading anchor drift ${anchorError(saved)}px`);
        document.querySelector<HTMLButtonElement>(".conversation-jump-latest")!.click();await atLatest("jump restores following");
        for(const input of [new KeyboardEvent("keydown",{key:"PageUp",bubbles:true}),new PointerEvent("pointerdown",{bubbles:true})]){
          scroller().dispatchEvent(input);assert(!controller.getSnapshot().following,"reading input did not synchronously cancel following");
          await delay(30);document.querySelector<HTMLButtonElement>(".conversation-jump-latest")!.click();await atLatest("reading input then jump");
        }
        // Re-enter without cached activity, then read before the slower response.
        select(`loading-away-${serial}`);await delay(100);
        client.removeQueries({queryKey:dashboardQueryKeys.sessions.activity(key)});
        pageDelay=historyFirst?20:300;activityDelay=historyFirst?300:20;
        select(key);await delay(100);
        readAt(scroller(),Math.max(0,scroller().scrollTop-220));await delay(80);
        const loadingAnchor=anchor();await delay(500);
        assert(!controller.getSnapshot().following,"initial late response resumed following");
        assert(anchorError(loadingAnchor)<=2,`initial loading reading drift ${anchorError(loadingAnchor)}px`);
        document.querySelector<HTMLButtonElement>(".conversation-jump-latest")!.click();await atLatest("jump after interrupted initial loading");
        report(`${historyFirst?"history":"activity"} first: cold/cache/home reentry, live/image growth ≤2px; manual reading preserved; jump restored`);
      }
      pageDelay=15;activityDelay=0;
      const key=`detached-${++serial}`;
      records.set(key,Array.from({length:80},(_,i)=>({display_group_id:`detached-${i}`,display_id:`detached-${i}`,role:"assistant",created_at:i+1,content:`Historical answer ${i}\n\n${"Previous answer. ".repeat(40)}`,turn:{turn_id:`detached-${i}`,status:"completed",elapsed_ms:1000}})));
      activities.set(key,{session_id:key,latest:null,queued:[],active:runningOutput(key,1,"LIVE END")});
      select(key);await atLatest("detached case initial");
      for(let i=0;i<7;i++){readAt(scroller(),140);await delay(50);await current.current.fetchPreviousPage();await delay(160);}
      assert(controller.getSnapshot().connection==="detached","fixture did not leave the latest window");
      scroller().dispatchEvent(new WheelEvent("wheel",{deltaY:2000,bubbles:true}));
      scroller().scrollTop=scroller().scrollHeight;scroller().dispatchEvent(new Event("scroll"));
      assert(!controller.getSnapshot().following,"historical page bottom resumed following before connecting latest");
      setVisible(false);await delay(100);setVisible(true);await atLatest("home return from detached history");
      assert(controller.getSnapshot().connection==="attached","home return did not restore latest window");
      report("detached historical window: home return reconnects and shows running output");
    }finally{pageDelay=15;activityDelay=0;setVisible(true);}
  };
  const sendCases=async()=>{
    for(const [label,body,files,outcome] of [["text","hello",[],"completed"],["image","图片",[attachment],"error"],["attachment-only","",[attachment],"cancelled"],["draft","新会话",[attachment],"completed"],["send-error","失败",[],"transport-error"]] as const){
      select(label==="draft"?"":`case-${++serial}`);await delay(100);sendState=outcome;
      assert(controller.getSnapshot().rows.length===0,`${label}: initial history not empty`);
      const request=send(body,[...files]);request.catch(()=>{});await delay(25);
      const bubble=document.querySelector('[data-conversation-row^="user:"]');assert(bubble,`${label}: missing optimistic bubble`);
      await request.catch(error=>{if(outcome!=="transport-error")throw error;});await delay(160);
      assert(bubble===document.querySelector('[data-conversation-row^="user:"]'),`${label}: bubble remounted`);
      assert(!document.querySelector('.conversation-feed')!.textContent!.includes("暂无对话记录"),`${label}: empty state appeared`);
      if(files.length)assert(controller.getSnapshot().rows.find(row=>row.message?.role==="user")?.message?.attachments?.length===1,`${label}: attachment disappeared`);
      if(outcome!=="transport-error")assert(controller.getSnapshot().rows.find(row=>row.kind==="status")?.status===outcome,`${label}: terminal state missing`);
      report(`${label}: same bubble node, immediate ${outcome}`);
    }
    select(`late-${++serial}`);await delay(100);sendState="completed";const request=send("late reply");await delay(25);select("other");await request;await delay(100);
    assert(controller.getSnapshot().sessionId==="other","late response stole selection");report("late response: selection preserved");
  };
  const longHistory=async()=>{
    const messages:SessionMessage[]=Array.from({length:1000},(_,i)=>({display_group_id:`g${i}`,display_id:`g${i}`,id:`g${i}`,role:"assistant",created_at:i+1,
      content:[{type:"thinking",thinking:`Thought ${i}\n\n${"detail ".repeat(50)}`},{type:"tool_call",id:`tool-${i}`,name:"read",arguments:{path:`fixture-${i}.md`}},{type:"tool_result",tool_call_id:`tool-${i}`,content:"Tool output\n".repeat(100)},
        {type:"text",text:`Message ${i}\n\n**Markdown**. ${"paragraph ".repeat(20)}`}],turn:{turn_id:`turn-${i}`,status:"completed",elapsed_ms:1500}}));
    records.set("long",messages.flatMap(message=>[
      {...message,content:(message.content as unknown[]).slice(0,3)},
      {...message,id:`${message.id}-final`,display_id:`${message.display_id}-final`,content:(message.content as unknown[]).slice(3)},
    ]));select("long");await delay(200);
    let maxMounted=0,maxGroups=0,maxError=0;
    for(let i=0;i<99;i++){
      const root=document.querySelector<HTMLElement>(".conversation-transcript")!;readAt(root,Math.min(140,root.scrollHeight-root.clientHeight));await delay(25);
      const saved=anchor();await current.current.fetchPreviousPage();await delay(140);const drift=anchorError(saved);if(drift>2)report(`anchor page ${i}: ${saved?.id} drift ${drift.toFixed(2)}`);maxError=Math.max(maxError,drift);
      const snapshot=controller.getSnapshot();const groups=new Set([...snapshot.detail!.messages,...snapshot.latest!.messages].map(message=>message.display_group_id));
      maxGroups=Math.max(maxGroups,groups.size);maxMounted=Math.max(maxMounted,document.querySelectorAll("[data-conversation-row]").length);
    }
    assert(controller.getSnapshot().detail!.messages[0]!.display_group_id==="g0","did not reload oldest group");
    // At the top of the reading window, background latest refresh must not move the anchor.
    const saved=anchor();await client.invalidateQueries({queryKey:dashboardQueryKeys.sessions.detailSession("long")});await delay(100);
    assert(anchorError(saved)<=2,"background latest changed reading position");
    const before=controller.getSnapshot().detail;failNextPage=true;await current.current.fetchNextPage().catch(()=>{});await delay();
    assert(controller.getSnapshot().detail===before,"failed pagination discarded window");
    while(current.current.hasNextPage){
      const root=document.querySelector<HTMLElement>(".conversation-transcript")!;
      readAt(root,Math.max(0,root.scrollHeight-root.clientHeight-160));await delay(25);
      await current.current.fetchNextPage();await delay(140);
    }
    assert(controller.getSnapshot().detail!.messages.at(-1)!.display_group_id==="g999","did not reload newest group");
    assert(maxGroups<=60,"combined window exceeds group budget");assert(maxMounted<50,"virtual mounted items not bounded");
    report(`1000 groups: max cached ${maxGroups}, max mounted ${maxMounted}, prepend anchor drift ${maxError.toFixed(3)}px`);
    assert(maxError<=2,"prepend/crop anchor drift exceeds 2px");
  };
  const heightsAndRaces=async()=>{
    if(id!=="long")throw new Error("Run long history first");
    const root=document.querySelector<HTMLElement>(".conversation-transcript")!;
    readAt(root,500);await delay(180);
    // Insert a local image into an already mounted Markdown block, as if its intrinsic
    // height became available after loading. ResizeObserver follows the production path.
    const saved=anchor();
    const earlier=[...root.querySelectorAll<HTMLElement>(".message-markdown")].find(element=>element.getBoundingClientRect().bottom<root.getBoundingClientRect().top);
    assert(earlier,"fixture needs an overscanned Markdown row before the visible anchor");
    const img=document.createElement("img");img.alt="Local fixture image";img.style.cssText="display:block;width:300px;height:30px";
    img.src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='30'%3E%3Crect width='300' height='30' fill='%23ccc'/%3E%3C/svg%3E";
    earlier!.append(img);await delay(160);const afterInsert=anchor();img.style.height="260px";await delay(200);
    const imageError=anchorError(afterInsert);assert(imageError<=2,`image resize anchor error ${imageError}`);img.remove();await delay(160);
    const header=[...root.querySelectorAll<HTMLButtonElement>(".conversation-process-toggle")].find(element=>element.getBoundingClientRect().top>=root.getBoundingClientRect().top);
    assert(header,"missing process header");const headerRow=header!.closest<HTMLElement>("[data-conversation-row]")!;
    const headerAnchor={id:headerRow.dataset.conversationRow!,offset:headerRow.getBoundingClientRect().top-root.getBoundingClientRect().top};
    header!.click();await delay(180);const foldError=anchorError(headerAnchor);assert(foldError<=2,`process expansion drift ${foldError}`);
    const tool=root.querySelector<HTMLButtonElement>(".tool-op-summary");
    assert(tool,"missing real tool summary");
    const toolId=tool!.closest<HTMLElement>("[data-conversation-row]")!.dataset.conversationRow!;
    tool!.click();await delay(160);header!.click();await delay(160);header!.click();await delay(160);
    assert(root.querySelector(`[data-conversation-row="${toolId}"] button`)?.getAttribute("aria-expanded")==="true","tool state reset by process fold");
    const scrollPosition=root.scrollTop;root.scrollTop+=root.clientHeight*10;root.dispatchEvent(new Event("scroll"));await delay(160);
    root.scrollTop=scrollPosition;root.dispatchEvent(new Event("scroll"));await delay(200);
    assert(root.querySelector(`[data-conversation-row="${toolId}"] button`)?.getAttribute("aria-expanded")==="true","tool state lost after virtual remount");
    assert(header!.getAttribute("aria-expanded")==="true","process reopening lost state");
    report(`image growth anchor ${imageError.toFixed(3)}px; process expansion anchor ${foldError.toFixed(3)}px`);
    // A stale page resolves after selection has moved. It must not overwrite the next view.
    pageDelay=180;const obsolete=current.current.fetchPreviousPage();select("race-other");await obsolete;await delay(240);pageDelay=15;
    assert(controller.getSnapshot().sessionId==="race-other"&&controller.getSnapshot().rows.length===0,"old page polluted selection");
    report("late pagination ignored after selection change; tool state survives folds and virtual remount");
    records.set("oversize",[
      {display_group_id:"large",display_id:"large-tool",role:"assistant",content:[{type:"tool_call",id:"huge-tool",name:"read",arguments:{}},{type:"tool_result",tool_call_id:"huge-tool",content:"x".repeat(17*1024*1024)}],turn:{turn_id:"large-turn",status:"completed",elapsed_ms:1}},
      {display_group_id:"large",display_id:"large-final",role:"assistant",content:"Single oversized group retained",turn:{turn_id:"large-turn",status:"completed",elapsed_ms:1}},
    ]);select("oversize");await delay(400);
    const bytes=new TextEncoder().encode(JSON.stringify(controller.getSnapshot().detail!.messages)).byteLength;
    assert(bytes>16*1024*1024&&controller.getSnapshot().detail!.messages_page.group_cursors!.length===1,"oversized single group was truncated");
    report(`oversized group exception: ${bytes} bytes retained, ${document.querySelectorAll("[data-conversation-row]").length} mounted rows`);
  };
  const cacheBudget=async()=>{
    const largeGroup=(group:string,size:number):SessionMessage[]=>[
      {display_group_id:group,display_id:`${group}-tool`,role:"assistant",content:[{type:"tool_call",id:`${group}-call`,name:"read",arguments:{}},{type:"tool_result",tool_call_id:`${group}-call`,content:"x".repeat(size)}],turn:{turn_id:group,status:"completed",elapsed_ms:1}},
      {display_group_id:group,display_id:`${group}-answer`,role:"assistant",content:`Final ${group}`,turn:{turn_id:group,status:"completed",elapsed_ms:1}},
    ];
    records.set("budget",Array.from({length:10},(_,i)=>largeGroup(`budget-${i}`,2*1024*1024)).flat());select("budget");await delay(700);
    const cached=client.getQueryData<SessionDetailPayload>(dashboardQueryKeys.sessions.detail("budget","latest"))!;
    const bytes=new TextEncoder().encode(JSON.stringify(cached.messages)).byteLength;
    assert(bytes<=16*1024*1024,"Query retained uncropped large page");
    report(`Query payload budget: ${bytes} bytes; ${cached.messages_page.group_cursors!.length} groups`);
    records.set("single-large",largeGroup("single",17*1024*1024));select("single-large");await delay(700);
    const large=controller.getSnapshot().detail!;const largeBytes=new TextEncoder().encode(JSON.stringify(large.messages)).byteLength;
    assert(large.messages_page.group_cursors!.length===1&&largeBytes>16*1024*1024,"single large group lost");
    assert(!client.getQueryData(dashboardQueryKeys.sessions.detail("budget","latest")),"old session Query payload remains");
    report(`single oversized group: ${largeBytes} bytes; previous session cache released`);
  };
  const toolLifecycle=async()=>{
    const sessionId="tool-lifecycle",turnId="tool-turn";
    select(sessionId);await delay(160);
    const base={display_group_id:"tool-group",created_at:1,turn:{turn_id:turnId,status:null,elapsed_ms:0}};
    const user={...base,display_id:"tool-user",message_id:"tool-user",role:"user",content:"执行 fixture"};
    const call={...base,id:"tool-answer",display_id:"tool-answer",role:"assistant",
      content:[{type:"tool_call",id:"fixture-call",name:"exec",arguments:{cmd:"fixture download"}}]};
    records.set(sessionId,[user,call] as SessionMessage[]);
    const started=Date.now();
    const initial={turn_id:turnId,message_id:"tool-user",text:"执行 fixture",created_at:started,started_at:started,settled_at:0,state:"running"} as DesktopConversationTurnPayload;
    push(sessionId,initial);
    await client.invalidateQueries({queryKey:dashboardQueryKeys.sessions.detailSession(sessionId)});await delay(180);
    const icon=()=>document.querySelector<HTMLElement>('[data-conversation-row="tool:tool-turn:fixture-call"] [data-tool-status]')!;
    assert(icon()?.dataset.toolStatus==="pending","call without start was not pending");
    const step=(status:string)=>({id:"fixture-call",name:"exec",detail:"fixture download",status,duration_ms:1000,
      ...(status==="success"?{result_block:{language:"text",content:"download complete"}}:{}),
      ...(status==="error"?{error_block:{language:"text",content:"fixture actual error"}}:{})});
    const update=(seq:number,status:string,state="running")=>({...initial,state,settled_at:state==="running"?0:started+2000,
      stream:{seq,tool_steps:[step(status)],process_parts:[{type:"tool",part_id:"tool:fixture-call",sequence:1,tool_step:step(status)}],
        display_metrics:{phase:"running_tool"}}}) as DesktopConversationTurnPayload;
    push(sessionId,update(1,"running"));await delay(180);
    const row=document.querySelector<HTMLElement>('[data-conversation-row="tool:tool-turn:fixture-call"]')!;
    const summary=row.querySelector<HTMLButtonElement>(".tool-op-summary")!;
    const height=summary.getBoundingClientRect().height;
    assert(!summary.querySelector(".tool-op-chevron"),"tool still has an expand arrow");
    assert(summary.getBoundingClientRect().right-icon().getBoundingClientRect().right<16,"status is not aligned at the right edge");
    const argument=summary.querySelector<HTMLElement>(".tool-op-argument")!;
    const originalArgument=argument.textContent;
    argument.textContent="long-command-argument ".repeat(100);await delay(60);
    assert(argument.scrollWidth>argument.clientWidth,"long argument is not truncated");
    assert(icon().getBoundingClientRect().width===13&&summary.scrollWidth<=summary.clientWidth,"long argument squeezed status or overflowed summary");
    argument.textContent=originalArgument;
    assert(summary.getAttribute("aria-expanded")==="false","tool details not collapsed by default");
    assert(icon().getAttribute("aria-label")==="运行中"&&icon().textContent==="","status should be icon-only with accessible name");
    const spinner=icon().querySelector<HTMLElement>(".ui-spinner")!;
    const animation=getComputedStyle(spinner);
    assert(animation.animationIterationCount==="infinite","spinner does not keep animating");
    const startedAt=Number(spinner.getAnimations()[0]?.currentTime??0);
    for(let i=0;i<4;i++){
      await client.invalidateQueries({queryKey:dashboardQueryKeys.sessions.detailSession(sessionId)});await delay(300);
      assert(icon().dataset.toolStatus==="running","history refresh stopped running tool");
      assert(row===document.querySelector('[data-conversation-row="tool:tool-turn:fixture-call"]'),"tool row remounted");
    }
    assert(Number(spinner.getAnimations()[0]?.currentTime??0)>startedAt+900,"spinner stopped after one cycle");
    summary.click();await delay(120);
    assert(summary.getAttribute("aria-expanded")==="true"&&row.querySelector(".tool-op-body"),"click did not expand tool details");
    summary.click();await delay(120);
    assert(summary.getAttribute("aria-expanded")==="false"&&!row.querySelector(".tool-op-body"),"click did not collapse tool details");
    assert(icon().dataset.toolStatus==="running","folding changed tool status");
    // The tool invocation yielded, and the turn settled, while its process still runs.
    records.set(sessionId,[...records.get(sessionId)!,{...base,display_id:"tool-result",role:"tool",
      content:[{type:"tool_result",tool_call_id:"fixture-call",display_status:"running",content:"yielded"}]}] as SessionMessage[]);
    push(sessionId,update(2,"running","completed"));await delay(180);
    const process=document.querySelector<HTMLButtonElement>(".conversation-process-toggle")!;
    assert(process.querySelector("svg"),"whole-turn process lost its expand arrow");
    if(process.getAttribute("aria-expanded")==="false"){process.click();await delay(180);}
    await client.invalidateQueries({queryKey:dashboardQueryKeys.sessions.detailSession(sessionId)});await delay(180);
    assert(icon().dataset.toolStatus==="running","yielded tool was treated as completed");
    push(sessionId,update(2,"success","completed"));await delay(180);
    assert(icon().dataset.toolStatus==="success"&&icon().getAttribute("aria-label")==="已完成","same-seq completion missing");
    assert(Math.abs(icon().closest(".tool-op-summary")!.getBoundingClientRect().height-height)<1,"status icon changed summary height");
    push(sessionId,update(3,"running","completed"));await delay(180);
    assert(icon().dataset.toolStatus==="success","late start regressed completed tool");
    // New selection clears lifecycle evidence; cancelled call-only history remains unknown.
    select("tool-unknown");await delay(120);
    records.set("tool-unknown",[{...call,turn:{turn_id:turnId,status:"cancelled",elapsed_ms:0}}] as SessionMessage[]);
    await client.invalidateQueries({queryKey:dashboardQueryKeys.sessions.detailSession("tool-unknown")});await delay(180);
    assert(icon().dataset.toolStatus==="unconfirmed"&&icon().getAttribute("aria-label")==="结果未确认","cancelled call was treated as success");
    push("tool-unknown",update(1,"error","cancelled"));await delay(180);
    assert(icon().dataset.toolStatus==="error"&&icon().getAttribute("aria-label")==="执行失败","error icon missing");
    report("Tool lifecycle: five icon-only states; >1s continuous animation through four history refreshes; stable row/height; folds preserve state; same-seq background completion; late start ignored");
  };
  const answerFooter=async()=>{
    select("footer");await delay(150);
    const hint=document.querySelector<HTMLElement>(".conversation-feed .ui-empty-state")!;
    assert(hint&&!hint.querySelector("svg"),"empty chat hint missing or still has icon");
    assert(getComputedStyle(hint).backgroundColor==="rgba(0, 0, 0, 0)"&&["auto","0px"].includes(getComputedStyle(hint).minHeight),"empty hint still looks like a card");
    const turn={turn_id:"footer-turn",status:"completed" as const,elapsed_ms:99000};
    records.set("footer",[
      {display_group_id:"footer-group",display_id:"footer-user",role:"user",content:"测试文件",created_at:1,turn},
      {display_group_id:"footer-group",id:"footer-process",display_id:"footer-process",role:"assistant",content:[{type:"thinking",thinking:"过程内容，不应复制"}],created_at:2,turn},
      {display_group_id:"footer-group",id:"footer-answer",display_id:"footer-answer",role:"assistant",content:[{type:"text",text:"测试完成 ✅"},{type:"text",text:"最终正文第二段"}],created_at:3,turn},
    ]);
    await client.invalidateQueries({queryKey:dashboardQueryKeys.sessions.detailSession("footer")});await delay(180);
    const body=document.querySelector('[data-conversation-row="footer-answer:0"]');
    const footer=document.querySelector('[data-conversation-row="answer-meta:turn:footer-turn"]');
    assert(body&&footer,"missing answer or footer");
    records.get("footer")![1]!.artifacts=[{artifact_id:"footer-file",turn_id:"footer-turn",tool_call_id:"fixture",name:"report.csv"}];
    await client.invalidateQueries({queryKey:dashboardQueryKeys.sessions.detailSession("footer")});await delay(180);
    assert(body===document.querySelector('[data-conversation-row="footer-answer:0"]'),"late file remounted body");
    assert(footer===document.querySelector('[data-conversation-row="answer-meta:turn:footer-turn"]'),"late file remounted footer");
    const file=document.querySelector('[data-conversation-row="artifacts:turn:footer-turn"]')!;
    assert(file.getBoundingClientRect().bottom<=footer!.getBoundingClientRect().top,"footer appears above files");
    file.dispatchEvent(new MouseEvent("mouseover",{bubbles:true}));await delay(180);
    const textBounds=(element:Element)=>{
      const range=document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect();
    };
    const status=textBounds(document.querySelector(".conversation-process-toggle .live-progress-label")!);
    const firstLine=textBounds(body!.querySelector(".message-markdown > :first-child")!);
    const lastLine=textBounds(document.querySelector('[data-conversation-row="footer-answer:1"] .message-markdown > :last-child')!);
    const card=file.querySelector(".turn-file-item")!.getBoundingClientRect();
    const copyIcon=footer!.querySelector(".message-meta-copy svg")!.getBoundingClientRect();
    const gaps=[firstLine.top-status.bottom,card.top-lastLine.bottom,copyIcon.top-card.bottom];
    assert(Math.min(...gaps)>=12&&Math.max(...gaps)-Math.min(...gaps)<=3,`uneven answer section gaps: ${gaps.join(", ")}px`);
    assert(document.querySelectorAll('.answer-footer .message-meta-copy').length===1,"duplicate final copy buttons");
    assert(document.querySelectorAll('.response-final-answer + .message-meta').length===0,"metadata still nested with final body");
    const toggle=document.querySelector<HTMLButtonElement>('.conversation-process-toggle')!;toggle.click();await delay(180);
    assert(file.getBoundingClientRect().bottom<=footer!.getBoundingClientRect().top,"process expansion moved footer before files");
    let copied="";
    const clipboardDescriptor=Object.getOwnPropertyDescriptor(navigator,"clipboard");
    Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async(text:string)=>{copied=text;}}});
    try {
      document.querySelector<HTMLButtonElement>('.answer-footer .message-meta-copy')!.click();await delay(50);
      assert(copied==="测试完成 ✅\n\n最终正文第二段","copy did not include exactly the final text blocks");
    } finally {
      if(clipboardDescriptor)Object.defineProperty(navigator,"clipboard",clipboardDescriptor);
      else Reflect.deleteProperty(navigator,"clipboard");
    }
    const meta=footer!.querySelector<HTMLElement>(".message-meta")!;
    const user=document.querySelector('[data-conversation-row="user:footer-user"]')!;
    user.dispatchEvent(new MouseEvent("mouseover",{bubbles:true}));await delay(180);
    assert(getComputedStyle(meta).opacity==="0","footer is always visible");
    for(const target of [body!,file,footer!]){
      target.dispatchEvent(new MouseEvent("mouseover",{bubbles:true}));await delay(180);
      assert(getComputedStyle(meta).opacity==="1","hovering answer text/files/footer did not reveal actions");
    }
    user.dispatchEvent(new MouseEvent("mouseover",{bubbles:true}));await delay(180);
    assert(getComputedStyle(meta).opacity==="0","hovering user message reveals assistant actions");
    meta.querySelector<HTMLButtonElement>("button")!.focus();await delay(180);
    assert(getComputedStyle(meta).opacity==="1","keyboard focus did not reveal actions");
    meta.querySelector<HTMLButtonElement>("button")!.blur();await delay(180);
    assert(getComputedStyle(meta).opacity==="0","actions stayed visible after focus left");
    report(`Empty hint: plain text; late files: same body/footer nodes; order: final text → files → copy/time; copied final text only; gaps ${gaps.join(", ")}px; hover/focus reveal passed`);
  };
  return <div style={{height:"100vh",display:"flex",flexDirection:"column"}}>
    <div style={{padding:8,display:"flex",gap:12}}><button disabled={busy} onClick={()=>void run(sendCases)}>Run send scenarios</button><button disabled={busy} onClick={()=>void run(longHistory)}>Run 1000 group history</button>
      <button disabled={busy} onClick={()=>void run(answerFooter)}>Run answer footer</button>
      <button disabled={busy} onClick={()=>void run(toolLifecycle)}>Run tool lifecycle</button>
      <button disabled={busy} onClick={()=>void run(cacheBudget)}>Run cache budget</button>
      <button disabled={busy} onClick={()=>void run(heightsAndRaces)}>Run height and races</button>
      <button disabled={busy} onClick={()=>void run(reentryCases)}>Run session reentry</button>
      <button disabled={busy} onClick={()=>void run(manualFollowCases)}>Run manual follow</button>
      <button disabled={busy} onClick={()=>void run(async()=>{sendState="completed";await send("主动发送回到最新",[]);})}>Send now</button></div>
    <pre id="fixture-report" style={{fontSize:12,maxHeight:145,overflow:"auto",margin:0}}>{reports.join("\n")}</pre>
    <output id="fixture-state">{JSON.stringify({session:id,load:query.display.loadState,connection:query.display.connection,following:query.display.following,groups:query.data?.messages_page.group_cursors?.length,rows:query.display.rows.length,bytes:new TextEncoder().encode(JSON.stringify(query.data?.messages??[])).byteLength})}</output>
    {visible&&<SessionDetailView fallbackSession={session(id)} detail={query.data??null} activity={query.display.activity??null} display={query.display} pendingMessages={query.display.pending}
      currentModel={null} models={[]} modelLoading={false} modelSaving={false} thinkingSaving={false} newConversation={!id} runtimeReady={true} runtimeUnavailableMessage=""
      loading={query.isPending} error={query.display.error} hasOlder={query.hasPreviousPage} hasNewer={query.hasNextPage} loadingOlder={query.isFetchingPreviousPage}
      loadOlderError={query.isFetchPreviousPageError?String(query.error):""} onLoadOlder={query.fetchPreviousPage} onLoadNewer={query.fetchNextPage} onJumpToLatest={query.jumpToLatest}
      onVisibleGroups={query.setVisibleGroups} onFollowingChange={query.setFollowing} onModelChange={()=>{}} onThinkingLevelChange={()=>{}} onSend={send} onStop={noop} onOpenFile={noop} onRevealFile={noop} onOpenAttachment={noop}/>}
  </div>;
}
const root=createRoot(document.getElementById("root")!);root.render(<QueryClientProvider client={client}><Fixture/></QueryClientProvider>);
if(import.meta.hot)import.meta.hot.dispose(()=>root.unmount());

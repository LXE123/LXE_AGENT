import { observeActivity } from "../shared/motion";
import { Tooltip } from "../shared/ui/tooltip";
import { Button } from "../shared/ui/button";
import {useEffect,useRef,useState} from "react";
import {Download,AlertCircle,RefreshCw,Check} from "lucide-react";
import type {DesktopUpdateState} from "@lxe/desktop-protocol";
import { ICON } from "../shared/icon-size";
import { Dialog } from "../shared/ui/dialog";
import {useUiText} from "../shared/i18n";

export function UpdateControl({manual=false,checkRequest=0}:{manual?:boolean;checkRequest?:number}){
 const t=useUiText().updates;
 const [state,setState]=useState<DesktopUpdateState>({phase:"unsupported"});
 const [open,setOpen]=useState(false);
 const [busy,setBusy]=useState(false);
 const [installPending,setInstallPending]=useState(false);
 const actionPending=useRef(false);
 const revision=useRef(0);
 const installLocked=installPending||["preparing","installing"].includes(state.phase);
 const focusSettings=()=>requestAnimationFrame(()=>document.querySelector<HTMLElement>(
  manual?".desktop-settings-modal .desktop-close-button":".sidebar-settings-button",
 )?.focus());
 const close=()=>{
  if(installLocked)return;
  setOpen(false);
  if(!manual&&["idle","paused"].includes(state.phase))focusSettings();
 };
 useEffect(()=>{
  const api=window.lxe?.desktop;
  if(!api?.getUpdateState)return;
  let stopped=false,pending=false;
  const poll=async()=>{if(pending)return;pending=true;const started=revision.current;try{const s=await api.getUpdateState!();if(!stopped&&started===revision.current)setState(s);}finally{pending=false;}};
  void poll().catch(()=>{});
  const timer=setInterval(()=>{void poll().catch(()=>{});},1000);
  return ()=>{stopped=true;clearInterval(timer);};
 },[]);
 const working=["checking","downloading","verifying","preparing","installing"].includes(state.phase);
 const ready=state.phase==="ready";
 const available=state.phase==="available";
 const label=state.phase==="downloading"?t.downloading+(state.percent===undefined?"":" · "+Math.floor(state.percent)+"%")
  :state.phase==="verifying"?t.verifying:["preparing","installing"].includes(state.phase)?t.installing:state.phase==="checking"?t.checking:state.phase==="error"?t.failed:t.update;
 const action=async(operation:"check"|"download"|"install"="check")=>{
  const api=window.lxe?.desktop;
  if(!api||actionPending.current||working)return;
  const target=state.release;
  if(operation!=="check"&&!target)return;
  actionPending.current=true;revision.current++;setBusy(true);setInstallPending(operation==="install");
  setState(previous=>({...previous,phase:operation==="install"?"preparing":operation==="download"?"downloading":"checking",message:undefined}));
  try{
   const next=operation==="install"?await api.installUpdate?.(target!):operation==="download"?await api.downloadUpdate?.(target!):await api.checkForUpdate?.();
   if(next)setState(next);
  }catch(error){setState(previous=>({...previous,phase:"error",failedOperation:operation,message:String(error)}));}
  finally{revision.current++;actionPending.current=false;setBusy(false);setInstallPending(false);}
 };
 const handledCheck=useRef(0);
 useEffect(()=>{
  if(!manual||!checkRequest||handledCheck.current===checkRequest)return;
  handledCheck.current=checkRequest;
  void action();
 },[checkRequest,manual]);
 if(state.phase==="unsupported")return null;
 const ring=working;
 const percent=state.phase==="downloading"&&Number.isFinite(state.percent)?Math.min(100,Math.max(0,state.percent!)):undefined;
 const noUpdate=state.phase==="idle"&&Boolean(state.message);
 const manualLabel=working?label:ready?t.restart:available?t.download:state.phase==="error"?t.details:state.phase==="paused"?t.paused:noUpdate?t.noUpdate:t.check;
 return <>
  {manual?<span className="lxe-update-manual" aria-live="polite">
   <Tooltip content={state.phase==="error"?t.details:ready?t.restart:t.check}>
     <button type="button" className="lxe-update-manual-button" disabled={busy||working}
      aria-label={noUpdate?`${manualLabel} · ${t.check}`:manualLabel}
      onClick={()=>{if(ready||available||state.phase==="error")setOpen(true);else void action();}}>
      {working?<svg ref={percent===undefined?observeActivity:undefined} aria-hidden="true" viewBox="0 0 32 32" className={"lxe-update-ring"+(percent===undefined?" is-spinning":"")}>
       <circle cx="16" cy="16" r="13" className="ring-track"/>
       <circle cx="16" cy="16" r="13" className="ring-progress" pathLength="100" strokeDasharray="100" strokeDashoffset={percent===undefined?72:100-percent}/>
      </svg>:state.phase==="error"?<AlertCircle size={ICON.sm}/>:noUpdate?<Check size={ICON.sm}/>:<RefreshCw size={ICON.sm}/>}
      <span>{manualLabel}</span>
     </button>
   </Tooltip>
  </span>:!["idle","paused"].includes(state.phase)?
   <span className="lxe-update-slot">
    <Tooltip content={label}>
      <button type="button" className={"lxe-update-button"+(ready?" is-ready":"")+(ring?" is-working":"")} aria-label={label} onClick={()=>setOpen(true)}>
       {ring?<svg ref={percent===undefined?observeActivity:undefined} aria-hidden="true" viewBox="0 0 32 32" className={"lxe-update-ring"+(percent===undefined?" is-spinning":"")}>
        <circle cx="16" cy="16" r="13" className="ring-track"/>
        <circle cx="16" cy="16" r="13" className="ring-progress" pathLength="100" strokeDasharray="100"
         strokeDashoffset={percent===undefined?72:100-percent}/>
       </svg>:null}
       {state.phase==="error"?<AlertCircle size={ICON.md}/>:<Download size={ICON.md}/>}
       {ready?<span className="lxe-update-label">{t.update}</span>:null}
      </button>
    </Tooltip>
   </span>:null}
  {open && <Dialog size="sm" className="lxe-update-dialog desktop-settings-theme" closeButton={false}
    title={t.title + (state.release ? " · " + state.release.version : "")} aria-label={t.title}
    busy={installLocked} onClose={close} footer={<div className="lxe-update-actions">
     <Button size="lg" onClick={close} disabled={installLocked}>{ready?t.later:t.close}</Button>
     {state.phase==="error"&&state.failedOperation!=="check"?<Button size="lg" disabled={busy||working} onClick={()=>void action("check")}>{t.check}</Button>:null}
     {ready||available||state.phase==="error"?<Button variant="primary" size="lg" className="lxe-update-primary" disabled={busy||working||installLocked} onClick={()=>void action(ready?"install":available?"download":state.failedOperation??"check")}>
       {ready?t.restart:available?t.download:t.retry}
     </Button>:null}
    </div>}>
    {state.release?<p className="lxe-update-notes">{state.release.notes}</p>:null}
    {working?<p role="status">{label}</p>:null}
    {state.lastAttempt?<p role="status">{state.lastAttempt}</p>:null}
    {state.message?<p role={state.phase==="error"?"alert":"status"}>{state.message}</p>:null}
    {ready?<p>{t.confirm}</p>:null}
  </Dialog>}
 </>;
}

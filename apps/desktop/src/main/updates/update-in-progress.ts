import {spawn,spawnSync,type SpawnOptions} from "node:child_process";
import {createHash} from "node:crypto";
import {join,win32} from "node:path";

/** appId in apps/desktop/electron-builder.yml. */
export const DESKTOP_APP_ID="com.lxe.agent";
/** An attempt older than this no longer triggers the installer probe at startup. */
export const UPDATE_INSTALL_PROBE_MS=60*60*1000;
const ELECTRON_BUILDER_NS_UUID="50e065bc-3134-11e6-9bab-38c9862bdaf3";

/**
 * electron-builder's NSIS installer holds a mutex named APP_GUID, the UUIDv5 of
 * the appId in electron-builder's namespace, for as long as it runs.
 */
export function installerMutexName(appId=DESKTOP_APP_ID):string{
 const hash=createHash("sha1").update(Buffer.from(ELECTRON_BUILDER_NS_UUID.replaceAll("-",""),"hex")).update(appId,"utf8").digest();
 hash[6]=(hash[6]!&0x0f)|0x50;hash[8]=(hash[8]!&0x3f)|0x80;
 const hex=hash.subarray(0,16).toString("hex");
 return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
}

/** Whether the installer mutex exists. Throws with the actual output when PowerShell cannot answer. */
export function installerRunning(name=installerMutexName(),run:typeof spawnSync=spawnSync):boolean{
 const literal="'"+name.replaceAll("'","''")+"'";
 // An installer started elevated may deny a non-elevated open: that also proves it exists.
 const script=`$ErrorActionPreference='Stop'
$m=$null
try { if ([System.Threading.Mutex]::TryOpenExisting(${literal},[ref]$m)) { $m.Dispose(); 'LXE_INSTALLER=running' } else { 'LXE_INSTALLER=absent' } }
catch [System.UnauthorizedAccessException] { 'LXE_INSTALLER=running' }`;
 const result=run(join(process.env.SystemRoot||"C:\\Windows","System32","WindowsPowerShell","v1.0","powershell.exe"),
  ["-NoLogo","-NoProfile","-NonInteractive","-EncodedCommand",Buffer.from(script,"utf16le").toString("base64")],
  {encoding:"utf8",windowsHide:true,timeout:15_000});
 const stdout=String(result.stdout??"");
 if(result.status===0&&/LXE_INSTALLER=running/.test(stdout))return true;
 if(result.status===0&&/LXE_INSTALLER=absent/.test(stdout))return false;
 const detail=(String(result.stderr??"")||stdout).slice(-2000);
 throw new Error(`Installer probe failed (exit=${result.status}, signal=${result.signal}${result.error?`, error=${result.error.message}`:""}): ${detail}`);
}

type SpawnNotice = (file:string,args:string[],options:SpawnOptions)=>{unref():void};

export function showInstallingNotice(version:string,spawnFn:SpawnNotice=spawn):void{
 const windowsDirectory=process.env.SystemRoot||"C:\\Windows";
 const powershell=win32.join(windowsDirectory,"System32","WindowsPowerShell","v1.0","powershell.exe");
 // PowerShell accepts both straight and curly single quotes as string delimiters.
 const escapedVersion=version.replace(/['\u2018-\u201b]/g,quote=>quote+quote);
 // WScript.Shell.Popup is a plain Win32 message box. Windows Forms refuses to show
 // one outside an interactive session, and DefaultDesktopOnly returns at once there.
 // 0x50040 = MB_ICONINFORMATION | MB_SETFOREGROUND | MB_TOPMOST, no timeout.
 const script=`[void](New-Object -ComObject WScript.Shell).Popup(
 '正在安装 ${escapedVersion}，完成后会自动打开新版本。\r\n\r\n请等待安装窗口完成，无需重新打开应用。',
 0,
 'LXE Agent 正在更新',
 0x50040)`;
 spawnFn(powershell,["-NoLogo","-NoProfile","-NonInteractive","-WindowStyle","Hidden","-EncodedCommand",
  Buffer.from(script,"utf16le").toString("base64")],{detached:true,stdio:"ignore",cwd:windowsDirectory}).unref();
}

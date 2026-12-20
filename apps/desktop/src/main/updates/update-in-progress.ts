import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {join} from "node:path";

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

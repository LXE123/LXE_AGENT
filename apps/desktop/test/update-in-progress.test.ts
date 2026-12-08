import {test,expect} from "bun:test";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import type {spawnSync} from "node:child_process";
import {DESKTOP_APP_ID,installerMutexName,installerRunning} from "../src/main/updates/update-in-progress";

test("installer mutex name matches electron-builder's APP_GUID for the configured appId",()=>{
 const appId=/^appId:\s*(\S+)\s*$/m.exec(readFileSync(resolve("apps/desktop/electron-builder.yml"),"utf8"))?.[1];
 expect(appId).toBe(DESKTOP_APP_ID);
 const desktop=createRequire(resolve("apps/desktop/package.json"));
 const runtime=createRequire(desktop.resolve("electron-updater/package.json"))("builder-util-runtime");
 // Same derivation as app-builder-lib NsisTarget: UUID.v5(appId, ELECTRON_BUILDER_NS_UUID).
 const expected=runtime.UUID.v5(DESKTOP_APP_ID,runtime.UUID.parse("50e065bc-3134-11e6-9bab-38c9862bdaf3"));
 expect(installerMutexName()).toBe(String(expected));
});

function probe(result:{status:number|null;stdout?:string;stderr?:string;error?:Error}){
 const calls:string[][]=[];
 const run=((_file:string,args:string[])=>{calls.push(args);return {signal:null,stdout:"",stderr:"",...result};}) as unknown as typeof spawnSync;
 return {run,calls};
}
test("probe reads the installer state and keeps actual failures",()=>{
 expect(installerRunning("guid",probe({status:0,stdout:"LXE_INSTALLER=running\r\n"}).run)).toBe(true);
 expect(installerRunning("guid",probe({status:0,stdout:"LXE_INSTALLER=absent\r\n"}).run)).toBe(false);
 const {run,calls}=probe({status:1,stderr:"Unable to find type [System.Threading.Mutex]"});
 expect(()=>installerRunning("it's",run)).toThrow("Unable to find type");
 expect(Buffer.from(calls[0]!.at(-1)!,"base64").toString("utf16le")).toContain("'it''s'");
});

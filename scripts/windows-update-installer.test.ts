import {expect,test} from "bun:test";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
const require=createRequire(import.meta.url),desktop=createRequire(resolve("apps/desktop/package.json")),builder=createRequire(desktop.resolve("electron-builder/package.json"));
const templates=join(dirname(builder.resolve("app-builder-lib/package.json")),"templates/nsis");
const adapter=require("./windows-update-installer.cjs");
const section=readFileSync(join(templates,"installSection.nsh"),"utf8"),helper=readFileSync(join(templates,"include/installer.nsh"),"utf8");
test("pinned installer stages before shutdown and promotes before registration",()=>{
 const result=adapter.installSection(section,"installer-helper.nsh");
 const stage=result.indexOf("!insertmacro LxeStageApplication");
 expect(stage).toBeGreaterThanOrEqual(0);
 expect(stage).toBeLessThan(result.indexOf("!insertmacro CHECK_APP_RUNNING"));
 expect(result).toContain('  ${ifNot} ${UAC_IsInnerInstance}\n  ${andIfNot} ${isUpdated}\n    !insertmacro CHECK_APP_RUNNING');
 const promote=result.indexOf("Call LxePromoteApplication");
 expect(promote).toBeGreaterThanOrEqual(0);
 expect(promote).toBeLessThan(result.indexOf("!insertmacro registryAddInstallInfo"));
 expect(result).not.toContain('Call uninstallOldVersion');
 expect(adapter.installerHelper(helper)).not.toContain('!insertmacro copyFile "$EXEPATH"');
 expect(()=>adapter.installSection(section.replace("!insertmacro installApplicationFiles","new template"),"x")).toThrow("template changed");
 expect(()=>adapter.installerHelper(helper+helper)).toThrow("template changed");
 const util=readFileSync(join(templates,"include/installUtil.nsh"),"utf8");
 expect(adapter.installUtil(util)).not.toContain('Function uninstallOldVersion');
 expect(adapter.installUtil(util)).not.toContain('ExecWait');
 expect(()=>adapter.installUtil(util.replace('Function GetInQuotes','Function changed'))).toThrow('template changed');
});
test("the shared installer removes only the staged VC++ setup after Office prerequisites pass",()=>{
 const prerequisites=readFileSync("apps/desktop/resources/office-prerequisites.nsh","utf8");
 expect(prerequisites).toContain('!define LXE_VC_REDIST_FILE "resources\\runtime\\office\\vc_redist.x64.exe"');
 const source=readFileSync("apps/desktop/resources/update-installer.nsh","utf8");
 const stage=source.match(/!macro LxeStageApplication\b([\s\S]*?)!macroend/)![1];
 const extracted=stage.indexOf("!insertmacro installApplicationFiles");
 const checked=stage.indexOf("Call LxeOfficePrerequisites");
 const cleanup=stage.indexOf('DeleteFileW(w "$LxeStage\\${LXE_VC_REDIST_FILE}")');
 expect(extracted).toBeGreaterThan(0);
 expect(checked).toBeGreaterThan(extracted);
 expect(cleanup).toBeGreaterThan(checked);
 expect(cleanup).toBeLessThan(stage.indexOf("StrCpy $INSTDIR $LxeFinal"));
 expect(stage.slice(cleanup)).not.toMatch(/\b(?:Abort|Quit|SetRebootFlag)\b/);
});

test("manual installations retain the directory page and update skips it without replacing /D",()=>{
 const result=adapter.assisted(readFileSync(join(templates,"assistedInstaller.nsh"),"utf8"));
 expect(result).toContain("Function LxeDirectoryPagePre");
 expect(result).toContain("!define MUI_PAGE_CUSTOMFUNCTION_LEAVE LxeDirectoryPageLeave\n    !insertmacro MUI_PAGE_DIRECTORY");
 expect(result).toContain('${If} ${isUpdated}');
 const init=result.indexOf('!macro initMultiUser');
 expect(init).toBeGreaterThan(0);
 expect(result.slice(0,init)).not.toContain('StrCpy $INSTDIR');
});

test("initMultiUser selects the update scope from the target's INI or a unique registered folder",()=>{
 const source=readFileSync(join(templates,"assistedInstaller.nsh"),"utf8");
 const result=adapter.assisted(source);
 const init=result.slice(result.indexOf("!macro initMultiUser"));
 const options=init.indexOf('${GetOptions} $R0 "/currentuser" $R1');
 const selection=init.indexOf('${if} $hasPerUserInstallation == "1"');
 expect(options).toBeGreaterThan(0);
 expect(selection).toBeGreaterThan(options);
 expect(init.slice(options,selection).split("\n").map(line=>line.trim()).filter(line=>line&&!line.startsWith("#"))).toEqual([
  '${GetOptions} $R0 "/currentuser" $R1','${IfNot} ${Errors}',
  'StrCpy $hasPerMachineInstallation "0"','StrCpy $hasPerUserInstallation "1"','${EndIf}',
  '!ifndef BUILD_UNINSTALLER','${If} ${isUpdated}','${StdUtils.GetParameter} $INSTDIR "D" "$INSTDIR"','${If} $INSTDIR != ""',
  'ReadINIStr $R2 "$INSTDIR\\lxe-legacy-data.ini" "LXE" "scope"','ClearErrors',
  '${If} $R2 == "all"','StrCpy $hasPerMachineInstallation "1"','StrCpy $hasPerUserInstallation "0"',
  '${ElseIf} $R2 == "CurrentUser"','StrCpy $hasPerMachineInstallation "0"','StrCpy $hasPerUserInstallation "1"',
  '${Else}','StrCpy $R2 "0"','StrCpy $R3 "0"',
  '${If} $INSTDIR == $perMachineInstallationFolder','${OrIf} "$INSTDIR\\" == $perMachineInstallationFolder',
  '${OrIf} $INSTDIR == "$perMachineInstallationFolder\\"','StrCpy $R2 "1"','${EndIf}',
  '${If} $INSTDIR == $perUserInstallationFolder','${OrIf} "$INSTDIR\\" == $perUserInstallationFolder',
  '${OrIf} $INSTDIR == "$perUserInstallationFolder\\"','StrCpy $R3 "1"','${EndIf}',
  '${If} $R2 != $R3','StrCpy $hasPerMachineInstallation $R2','StrCpy $hasPerUserInstallation $R3','${EndIf}',
  '${EndIf}','${EndIf}','${EndIf}','!endif',
 ]);
 expect(()=>adapter.assisted(source.replace('/currentuser','/changed'))).toThrow("template changed");
});

test("retained uninstaller uses its own root and guards shared registration",()=>{
 const source=readFileSync(join(templates,"uninstaller.nsh"),"utf8");
 const result=adapter.uninstaller(source);
 expect(result).toContain('StrCpy $LxeUninstallRoot $INSTDIR');
 expect(result).toContain('StrCpy $INSTDIR $LxeUninstallRoot');
 expect(result).toContain('${If} $LxeOwnsRegistration == "1"');
 expect(result).not.toContain('RMDir /r "$APPDATA');
 expect(()=>adapter.uninstaller(source.replace('  !insertmacro initMultiUser','changed'))).toThrow('template changed');
});

test("visible update skips setup questions and the finish page, then starts the app from the section",()=>{
 const ui=adapter.assisted(readFileSync(join(templates,"assistedInstaller.nsh"),"utf8"),"C:\\out\\multiUserUi.nsh");
 expect(ui).toContain('!ifndef BUILD_UNINSTALLER\n    !include "C:\\out\\multiUserUi.nsh"\n  !endif');
 const finish=ui.slice(ui.indexOf("!define MUI_PAGE_CUSTOMFUNCTION_PRE LxeFinishPagePre"));
 expect(finish.indexOf("!insertmacro MUI_PAGE_FINISH")).toBeGreaterThan(0);
 expect(finish.slice(finish.indexOf("Function LxeFinishPagePre"),finish.indexOf("FunctionEnd"))).toContain("${If} ${isUpdated}\n        Abort");
 const result=adapter.installSection(section,"installer-helper.nsh");
 const start=result.slice(result.lastIndexOf("${if} ${isForceRun}"));
 expect(start).toContain("${orIf} ${isUpdated}");
 expect(start.indexOf("${orIf} ${isUpdated}")).toBeLessThan(start.indexOf("!insertmacro doStartApp"));
});

test("visible per-machine update elevates from the installer page only when needed",()=>{
 const instructions=(source:string)=>source.split(/\r?\n/).map(line=>line.trim()).filter(line=>line&&!line.startsWith("#")).join("\n");
 const installer=instructions(readFileSync(join(templates,"installer.nsi"),"utf8"));
 // Match the pinned silent branch, including its switch for success, cancellation and errors.
 const elevation=installer.match(/^ShowWindow \$HWNDPARENT \$\{SW_HIDE\}\n!insertmacro UAC_RunElevated\n[\s\S]*?^Quit$/m);
 expect(elevation).not.toBeNull();
 const mode=instructions(adapter.multiUserUi(readFileSync(join(templates,"multiUserUi.nsh"),"utf8")));
 expect(mode).toContain([
  'Function "${UNINSTALLER_FUNCPREFIX}${PRE}"',
  '${if} ${UAC_IsInnerInstance}','${andIf} ${UAC_IsAdmin}','!insertmacro setInstallModePerAllUsers','Abort','${endIf}',
  '!ifndef BUILD_UNINSTALLER','${If} ${isUpdated}','${If} $installMode == "all"','${AndIfNot} ${UAC_IsAdmin}',
  elevation![0],'${EndIf}','Abort','${EndIf}','!endif','StrCpy $isForceMachineInstall "0"',
 ].join("\n"));
 expect(()=>adapter.multiUserUi("changed")).toThrow("template changed");
});

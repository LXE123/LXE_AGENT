/** Exercise the real NSIS failure/cleanup boundary without packaging the full app. */
import {createRequire} from "node:module";
import {existsSync,mkdtempSync,readFileSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {execFileSync} from "node:child_process";

if(process.platform!=="win32")throw new Error("NSIS extraction qualification requires Windows");
const compiler=process.argv[2];
if(!compiler||!existsSync(compiler))throw new Error("Pass the cached makensis.exe path");
const require=createRequire(resolve("apps/desktop/package.json"));
const builder=createRequire(require.resolve("electron-builder/package.json"));
const lib=createRequire(builder.resolve("app-builder-lib/package.json"));
const sevenZip=lib("7zip-bin").path7za;
const root=mkdtempSync(join(tmpdir(),"lxe-extraction "));
const nsis=(path:string)=>path.replaceAll("$",()=>"$$");
const install=join(root,"安装 %TEMP% & LXE"),stage=install+".new-fixture",backup=install+".old-fixture";
const diagnostic=join(root,"解压.log"),executable=join(root,"extraction.exe");
writeFileSync(join(root,"corrupt.7z"),"deliberately invalid archive");
const content="valid archive fixture";
writeFileSync(join(root,"内容.txt"),content);
execFileSync(sevenZip,["a","-t7z","valid.7z","内容.txt"],{cwd:root,stdio:"pipe"});
const source=join(root,"extraction.nsi");
writeFileSync(source,`Unicode true
RequestExecutionLevel user
SilentInstall silent
OutFile "${nsis(executable)}"
LoadLanguageFile "\${NSISDIR}\\Contrib\\Language files\\English.nlf"
LoadLanguageFile "\${NSISDIR}\\Contrib\\Language files\\SimpChinese.nlf"
!include "FileFunc.nsh"
Var installMode
# This standalone extraction fixture runs without electron-builder's --updated flag.
!define isUpdated '0 = 1'
!define PRODUCT_NAME "LXE extraction fixture"
!define APP_EXECUTABLE_FILENAME "fixture.exe"
!define APP_INSTALLER_STORE_FILE "lxe-extraction-fixture\\installer.exe"
!include "${nsis(resolve("apps/desktop/resources/update-installer.nsh"))}"
Section
 InitPluginsDir
 SetOutPath $PLUGINSDIR
 File /oname=lxe-7za.exe "${nsis(sevenZip)}"
 File /oname=lxe-extract.ps1 "${nsis(resolve("apps/desktop/resources/extract-update.ps1"))}"
 File /oname=lxe-update-files.ps1 "${nsis(resolve("apps/desktop/resources/update-files.ps1"))}"
 File /oname=corrupt.7z "${nsis(join(root,"corrupt.7z"))}"
 File /oname=valid.7z "${nsis(join(root,"valid.7z"))}"
 StrCpy $LxeFinal "${nsis(install)}"
 StrCpy $LxeStage "${nsis(stage)}"
 StrCpy $LxeBackup "${nsis(backup)}"
 StrCpy $LxeResult "${nsis(diagnostic)}"
 StrCpy $LxeReason "${nsis(join(root,"extraction.reason.txt"))}"
 StrCpy $INSTDIR $LxeStage
 CreateDirectory $INSTDIR
 \${GetParameters} $R0
 \${GetOptions} $R0 "/VALID" $R1
 \${IfNot} \${Errors}
   !insertmacro LxeExtractPayload "$PLUGINSDIR\\valid.7z"
   SetErrorLevel 0
   Quit
 \${EndIf}
 !insertmacro LxeExtractPayload "$PLUGINSDIR\\corrupt.7z"
 SetErrorLevel 99
SectionEnd
`);
execFileSync(compiler,["/V2","/NOCD","/INPUTCHARSET","UTF8",source],{stdio:"inherit"});
const child=Bun.spawn([executable,"/S"],{stdin:"ignore",stdout:"ignore",stderr:"ignore"});
const timeout=setTimeout(()=>{try{execFileSync("taskkill",["/PID",String(child.pid),"/T","/F"],{stdio:"ignore"});}catch{}},180_000);
let code:number;
try{code=await child.exited;}finally{clearTimeout(timeout);}
const detail=existsSync(diagnostic)?readFileSync(diagnostic,"utf8"):"No extraction diagnostic";
const [transaction,dialog=""]=detail.split("\r\nFailure dialog: ");
const archive=transaction.match(/^ERROR: (.+corrupt\.7z)\r?$/m)?.[1];
const cause="Cannot open the file as [7z] archive";
if(code!==2||!transaction.includes("7za exit: 2")||!transaction.includes("Commit succeeded")||existsSync(stage)||existsSync(backup)
 ||!archive||!transaction.includes("Open ERROR: "+cause)||!dialog.includes(cause+" ("+archive+")")
 ||!dialog.includes("Update failed (2)")||!dialog.includes(diagnostic)){
 throw new Error(`Extraction qualification failed (exit ${code}): ${detail}; artifacts: ${root}`);
}
execFileSync(executable,["/S","/VALID"],{stdio:"ignore",timeout:180_000});
if(readFileSync(join(stage,"内容.txt"),"utf8")!==content)throw new Error("Valid archive did not extract into the selected folder: "+stage);
writeFileSync(join(root,"results.json"),JSON.stringify({exit_code:code,original_error_preserved:true,stage_removed:true}));
console.log("PASS corrupt archive reports its cause and path after cleanup; valid archive extracts into the selected folder: "+root);

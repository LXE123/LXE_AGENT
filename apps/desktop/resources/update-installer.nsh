!include "LogicLib.nsh"
Var LxeFinal
Var LxeStage
Var LxeBackup
Var LxeCommitted
Var LxeRollbackFailed
Var LxeResult
Var LxeReason
Var LxeReasonText
Var LxeResultCode
Var LxePrevious
Var LxePreviousUser
Var LxePreviousMachine
Var LxePriorSource

# The installer languages are limited to these two in electron-builder.yml; NSIS
# picks one from the Windows display language.
LangString LxeStatusPreparing ${LANG_ENGLISH} "Preparing the update..."
LangString LxeStatusPreparing ${LANG_SIMPCHINESE} "正在准备更新…"
LangString LxeStatusExtracting ${LANG_ENGLISH} "Extracting the new version. This can take a few minutes..."
LangString LxeStatusExtracting ${LANG_SIMPCHINESE} "正在解压新版本，可能需要几分钟…"
LangString LxeStatusPrerequisites ${LANG_ENGLISH} "Checking required system components..."
LangString LxeStatusPrerequisites ${LANG_SIMPCHINESE} "正在检查所需的系统组件…"
LangString LxeStatusReplacing ${LANG_ENGLISH} "Replacing program files..."
LangString LxeStatusReplacing ${LANG_SIMPCHINESE} "正在替换程序文件…"
LangString LxeStatusFinishing ${LANG_ENGLISH} "Finishing. LXE Agent will start automatically..."
LangString LxeStatusFinishing ${LANG_SIMPCHINESE} "即将完成，LXE Agent 会自动启动…"
LangString LxeStatusFinishingInstall ${LANG_ENGLISH} "Finishing installation..."
LangString LxeStatusFinishingInstall ${LANG_SIMPCHINESE} "正在完成安装…"
LangString LxeUpdateFailedText ${LANG_ENGLISH} "Update failed. The previous version has been kept where possible."
LangString LxeUpdateFailedText ${LANG_SIMPCHINESE} "更新失败，已尽量保留原版本。"
LangString LxeFailureReasonLabel ${LANG_ENGLISH} "Reason: "
LangString LxeFailureReasonLabel ${LANG_SIMPCHINESE} "原因："
LangString LxeCleanupFailedText ${LANG_ENGLISH} "The previous version was kept. These temporary folders could not be removed automatically. You can delete them manually:"
LangString LxeCleanupFailedText ${LANG_SIMPCHINESE} "已保留原版本。以下临时文件夹未能自动清理，可以手动删除："
LangString LxeDirectoryNotEmptyText ${LANG_ENGLISH} "This folder already contains other files and is not an LXE Agent installation. To avoid overwriting them, choose an empty folder or the folder where LXE Agent is already installed. You can also add \LXE Agent to the end of the path to create a new folder."
LangString LxeDirectoryNotEmptyText ${LANG_SIMPCHINESE} "这个文件夹里已经有其他文件，而且不是 LXE Agent 的安装目录。为了不覆盖这些文件，请选择一个空文件夹，或原来安装 LXE Agent 的文件夹。也可以在路径末尾加上 \LXE Agent，让安装器新建一个文件夹。"
LangString LxeOtherSessionText ${LANG_ENGLISH} "LXE Agent is still open for another Windows user on this computer. Ask them to close it or sign out, then click Retry. Cancel keeps the current version."
LangString LxeOtherSessionText ${LANG_SIMPCHINESE} "这台电脑上的其他 Windows 用户还开着 LXE Agent。请他们关闭程序或注销，然后点击“重试”。点击“取消”会保留当前版本。"

# The template hides details for interactive installs; show only the status line.
!macro LxeStatus TEXT
  ${IfNot} ${Silent}
    SetDetailsPrint textonly
    DetailPrint "${TEXT}"
    SetDetailsPrint none
  ${EndIf}
!macroend

# Extraction and file replacement are single long commands that never move the
# progress bar. A marquee shows the installer is still working. Push 1 or 0.
Function LxeProgressMarquee
  Exch $R9
  Push $R7
  Push $R8
  ${IfNot} ${Silent}
    FindWindow $R7 "#32770" "" $HWNDPARENT
    GetDlgItem $R7 $R7 1004
    ${If} $R7 != 0
      System::Call 'user32::GetWindowLong(p r17, i -16) i .r18'
      ${If} $R9 == 1
        IntOp $R8 $R8 | 0x08
      ${Else}
        IntOp $R8 $R8 & -9
      ${EndIf}
      System::Call 'user32::SetWindowLong(p r17, i -16, i r18)'
      SendMessage $R7 0x40A $R9 30
    ${EndIf}
  ${EndIf}
  Pop $R8
  Pop $R7
  Pop $R9
FunctionEnd

!macro LxeRunTransaction ACTION
  nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\lxe-update-files.ps1" -Action ${ACTION} -InstallRoot "$LxeFinal" -StageRoot "$LxeStage" -BackupRoot "$LxeBackup" -ResultPath "$LxeResult" -ReasonPath "$LxeReason" -ProductName "${PRODUCT_NAME}" -ExecutableName "${APP_EXECUTABLE_FILENAME}"'
  Pop $LxeResultCode
  Pop $R1
  DetailPrint $R1
!macroend

# The helper writes the actual error as one UTF-16 line; the log keeps the full
# details. Read it before cleanup, whose own Rollback/Commit may rewrite the file.
Function LxeReadFailureReason
  StrCpy $LxeReasonText ""
  ClearErrors
  FileOpen $R4 "$LxeReason" r
  ${IfNot} ${Errors}
    FileReadUTF16LE $R4 $LxeReasonText
    FileClose $R4
  ${EndIf}
FunctionEnd

# Write $R1 to the open log handle $R2. FileWrite uses the system ANSI code
# page, while the transaction helper appends UTF-8. System is already bundled.
Function LxeWriteLogUTF8
  StrLen $R3 $R1
  ${If} $R3 > 0
    # Each UTF-16 code unit needs at most three UTF-8 bytes. Exclude the NUL.
    IntOp $R4 $R3 * 3
    System::Alloc $R4
    Pop $R5
    ${If} $R5 != 0
      System::Call 'kernel32::WideCharToMultiByte(i 65001, i 0, w r11, i r13, p r15, i r14, p 0, p 0) i .r13'
      ${If} $R3 > 0
        System::Call 'kernel32::WriteFile(p r12, p r15, i r13, *i .r14, p 0) i'
      ${EndIf}
      System::Free $R5
    ${EndIf}
  ${EndIf}
FunctionEnd

Function LxeInstallFailure
  Push 0
  Call LxeProgressMarquee
  StrCpy $LxeCommitted "failed"
  StrCpy $R6 ""
  ${If} $LxeRollbackFailed == 1
    ${If} ${FileExists} "$LxeBackup\*.*"
      StrCpy $R6 "$\r$\nBackup: $LxeBackup"
    ${EndIf}
    ${If} ${FileExists} "$LxeStage\*.*"
      StrCpy $R6 "$R6$\r$\nStage: $LxeStage"
    ${EndIf}
  ${Else}
    ${If} ${FileExists} "$LxeStage\*.*"
      StrCpy $R6 "$\r$\n$LxeStage"
    ${EndIf}
    ${If} ${FileExists} "$LxeBackup\*.*"
      StrCpy $R6 "$R6$\r$\n$LxeBackup"
    ${EndIf}
    ${If} $R6 != ""
      StrCpy $R6 "$\r$\n$\r$\n$(LxeCleanupFailedText)$R6"
    ${EndIf}
  ${EndIf}
  StrCpy $R1 "$(LxeUpdateFailedText)$\r$\n$\r$\n"
  StrCpy $R6 "Update failed ($LxeResultCode). Diagnostic: $LxeResult$R6"
  ${If} $LxeReasonText != ""
    # Reserve space for the exit code, log and surviving paths before adding the reason.
    StrLen $R3 "$R1$R6$(LxeFailureReasonLabel)$\r$\n$\r$\n"
    IntOp $R3 ${NSIS_MAX_STRLEN} - $R3
    IntOp $R3 $R3 - 1
    ${If} $R3 > 3
      StrLen $R4 $LxeReasonText
      ${If} $R4 > $R3
        IntOp $R3 $R3 - 3
        StrCpy $R4 $LxeReasonText $R3
        StrCpy $R4 "$R4..."
      ${Else}
        StrCpy $R4 $LxeReasonText
      ${EndIf}
      StrCpy $R1 "$R1$(LxeFailureReasonLabel)$R4$\r$\n$\r$\n"
    ${EndIf}
  ${EndIf}
  StrCpy $R1 "$R1$R6"
  DetailPrint $R1
  FileOpen $R2 "$LxeResult" a
  ${If} $R2 != ""
    FileSeek $R2 0 END
    FileWrite $R2 "$\r$\nFailure dialog: "
    Call LxeWriteLogUTF8
    FileClose $R2
  ${EndIf}
  MessageBox MB_OK|MB_ICONSTOP "$R1" /SD IDOK
  SetErrorLevel 2
  Quit
FunctionEnd

# $R1 is the combined 7za output captured by nsExec. Keep the first ERROR:
# even when it occurs in the middle of a line (e.g. "Open ERROR: ...").
Function LxeReadExtractionReason
  StrCpy $LxeReasonText "7-Zip exit code $LxeResultCode"
  StrCpy $R2 0
  ${Do}
    StrCpy $R3 $R1 6 $R2
    ${If} $R3 == ""
      Return
    ${EndIf}
    ${If} $R3 S== "ERROR:"
      ${Break}
    ${EndIf}
    IntOp $R2 $R2 + 1
  ${Loop}
  StrCpy $R4 $R2
  StrCpy $R5 0
  ${Do}
    StrCpy $R3 $R1 1 $R2
    ${If} $R3 == ""
    ${OrIf} $R3 == "$\r"
    ${OrIf} $R3 == "$\n"
      ${Break}
    ${EndIf}
    IntOp $R2 $R2 + 1
    ${If} $R3 != " "
    ${AndIf} $R3 != "$\t"
      IntOp $R5 $R2 - $R4
    ${EndIf}
  ${Loop}
  StrCpy $LxeReasonText $R1 $R5 $R4
  ${If} $R5 > 600
    StrCpy $LxeReasonText $LxeReasonText 600
    StrCpy $LxeReasonText "$LxeReasonText..."
  ${EndIf}
FunctionEnd

!macro LxeExtractPayload FILE
  nsExec::ExecToStack '"$PLUGINSDIR\lxe-7za.exe" x -y -bd -bb0 "-o$INSTDIR" "${FILE}"'
  Pop $LxeResultCode
  Pop $R1
  ${If} $LxeResultCode != 0
    FileOpen $R2 "$LxeResult" w
    ${If} $R2 != ""
      FileWrite $R2 "7za exit: $LxeResultCode$\r$\n"
      Call LxeWriteLogUTF8
      FileClose $R2
    ${EndIf}
    Call LxeReadExtractionReason
    Push $LxeResultCode
    Call LxeCleanupApplication
    Pop $LxeResultCode
    Call LxeInstallFailure
  ${EndIf}
!macroend

!macro LxeStageApplication
  !insertmacro LxeStatus "$(LxeStatusPreparing)"
  Push 1
  Call LxeProgressMarquee
  # Older desktops inject their default var into every child process. It is not
  # a user override; carrying it across an update would suppress first-run migration.
  ${If} ${isUpdated}
    ReadEnvStr $R0 "LXE_DATA_ROOT"
    ${If} $R0 == "$INSTDIR\var"
      System::Call 'kernel32::SetEnvironmentVariable(t "LXE_DATA_ROOT", p 0)i.r0'
    ${EndIf}
  ${EndIf}
  ReadRegStr $LxePrevious SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
  ReadRegStr $LxePreviousUser HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ReadRegStr $LxePreviousMachine HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
  ReadINIStr $LxePriorSource "$LxePrevious\lxe-legacy-data.ini" "LXE" "priorSource"
  ${If} $LxePriorSource == ""
    ReadINIStr $LxePriorSource "$LxePrevious\lxe-legacy-data.ini" "LXE" "previous"
  ${EndIf}
  StrCpy $LxeFinal $INSTDIR
  System::Call 'ole32::CoCreateGuid(g .r0)i.r1'
  ${If} $1 != 0
    Abort "Could not create installer transaction ID: $1"
  ${EndIf}
  StrCpy $LxeStage "$INSTDIR.new-$0"
  StrCpy $LxeBackup "$INSTDIR.old-$0"
  StrCpy $LxeResult "$TEMP\lxe-update-$0.log"
  StrCpy $LxeReason "$TEMP\lxe-update-$0.reason.txt"
  StrCpy $LxeCommitted ""
  StrCpy $LxeRollbackFailed ""
  ClearErrors
  CreateDirectory "$LxeStage"
  ${If} ${Errors}
    Abort "Could not create staging directory: $LxeStage"
  ${EndIf}
  File /oname=$PLUGINSDIR\lxe-7za.exe "${LXE_SEVENZIP_PATH}"
  File /oname=$PLUGINSDIR\lxe-update-files.ps1 "${PROJECT_DIR}\resources\update-files.ps1"
  StrCpy $INSTDIR $LxeStage
  SetOutPath $INSTDIR
  !insertmacro LxeStatus "$(LxeStatusExtracting)"
  !insertmacro installApplicationFiles
  # A UTF-16 BOM makes WriteINIStr preserve Chinese paths on every system locale.
  ClearErrors
  FileOpen $R3 "$INSTDIR\lxe-legacy-data.ini" w
  FileWriteByte $R3 255
  FileWriteByte $R3 254
  FileClose $R3
  WriteINIStr "$INSTDIR\lxe-legacy-data.ini" "LXE" "appId" "${APP_ID}"
  WriteINIStr "$INSTDIR\lxe-legacy-data.ini" "LXE" "scope" "$installMode"
  WriteINIStr "$INSTDIR\lxe-legacy-data.ini" "LXE" "previous" "$LxePrevious"
  WriteINIStr "$INSTDIR\lxe-legacy-data.ini" "LXE" "perUser" "$LxePreviousUser"
  WriteINIStr "$INSTDIR\lxe-legacy-data.ini" "LXE" "perMachine" "$LxePreviousMachine"
  WriteINIStr "$INSTDIR\lxe-legacy-data.ini" "LXE" "priorSource" "$LxePriorSource"
  ${If} ${Errors}
    System::Call 'kernel32::GetLastError() i.r0'
    Abort "Could not record legacy data locations (Win32=$0): $INSTDIR\lxe-legacy-data.ini"
  ${EndIf}
  File /oname=7zip-installer-LICENSE.txt "${PROJECT_DIR}\resources\7zip-LICENSE.txt"
  File /oname=7zip-installer-COPYING.txt "${PROJECT_DIR}\resources\7zip-COPYING.txt"
  !ifdef UNINSTALLER_ICON
    File /oname=uninstallerIcon.ico "${UNINSTALLER_ICON}"
  !endif
  IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" +2 0
    Abort "Staged executable is missing: $INSTDIR\${APP_EXECUTABLE_FILENAME}"
  IfFileExists "$INSTDIR\resources\app.asar" +2 0
    Abort "Staged application is missing: $INSTDIR\resources\app.asar"
  # Any prerequisite failure occurs before touching the installed program.
  !insertmacro LxeStatus "$(LxeStatusPrerequisites)"
  Call LxeOfficePrerequisites
  StrCpy $INSTDIR $LxeFinal
  SetOutPath $PLUGINSDIR
!macroend

# Runs when leaving the directory page of a manual installation. Matches the
# helper's Promote check, so the user can pick another folder before extraction.
Function LxeDirectoryPageLeave
  ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${AndIf} ${FileExists} "$INSTDIR\resources\app.asar"
    Return
  ${EndIf}
  Push $R0
  Push $R1
  Push $R2
  StrCpy $R2 ""
  ClearErrors
  FindFirst $R0 $R1 "$INSTDIR\*.*"
  ${DoWhile} $R1 != ""
    ${If} $R1 != "."
    ${AndIf} $R1 != ".."
    ${AndIf} $R1 != "var"
      StrCpy $R2 $R1
      ${Break}
    ${EndIf}
    FindNext $R0 $R1
  ${Loop}
  FindClose $R0
  ${If} $R2 != ""
    Pop $R2
    Pop $R1
    Pop $R0
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(LxeDirectoryNotEmptyText)$\r$\n$\r$\n$INSTDIR"
    Abort
  ${EndIf}
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

Function LxePromoteApplication
  !insertmacro LxeStatus "$(LxeStatusReplacing)"
  SetOutPath $PLUGINSDIR
  retry_promote:
  !insertmacro LxeRunTransaction Promote
  ${If} $LxeResultCode == 3
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(LxeOtherSessionText)" /SD IDCANCEL IDRETRY retry_promote
  ${EndIf}
  ${If} $LxeResultCode != 0
    # Cleanup repeats the rollback while the journal exists and records whether
    # it failed; only then may the dialog point at a backup that must be kept.
    Call LxeReadFailureReason
    Push $LxeResultCode
    Call LxeCleanupApplication
    Pop $LxeResultCode
    # Cancel at the other-session prompt only needs a second dialog if cleanup left folders.
    ${If} $LxeResultCode == 3
    ${AndIfNot} ${FileExists} "$LxeStage\*.*"
    ${AndIfNot} ${FileExists} "$LxeBackup\*.*"
      SetErrorLevel 2
      Quit
    ${EndIf}
    Call LxeInstallFailure
  ${EndIf}
  StrCpy $INSTDIR $LxeFinal
  SetOutPath $INSTDIR
FunctionEnd

Function LxeCleanupApplication
  ${If} $LxeFinal == ""
  ${OrIf} $LxeCommitted != ""
    Return
  ${EndIf}
  SetOutPath $PLUGINSDIR
  ${If} ${FileExists} "$LxeBackup\transaction.json"
    !insertmacro LxeRunTransaction Rollback
    ${If} $LxeResultCode != 0
      StrCpy $LxeRollbackFailed 1
    ${Else}
      StrCpy $LxeRollbackFailed ""
    ${EndIf}
  ${EndIf}
  ${If} $LxeRollbackFailed == 1
    StrCpy $LxeCommitted "failed"
    Return
  ${EndIf}
  # Only directories owned by this installer are discarded.
  !insertmacro LxeRunTransaction Commit
  StrCpy $INSTDIR $LxeFinal
FunctionEnd

Function .onGUIEnd
  Call LxeCleanupApplication
FunctionEnd

Function LxeCommitApplication
  # Never roll back after deleting any part of the old program.
  StrCpy $LxeCommitted "1"
  ${If} ${isUpdated}
    !insertmacro LxeStatus "$(LxeStatusFinishing)"
  ${Else}
    !insertmacro LxeStatus "$(LxeStatusFinishingInstall)"
  ${EndIf}
  !insertmacro LxeRunTransaction Commit
  ${If} $LxeResultCode != 0
    DetailPrint "Installed successfully; backup cleanup failed. See $LxeResult"
  ${EndIf}
  ${If} $installMode == "all"
    SetShellVarContext current
  ${EndIf}
  ${GetParent} "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}" $R0
  CreateDirectory "$R0"
  # CopyFiles uses the Shell and can wait for an overwrite dialog even in /S.
  # CopyFile replaces our temporary cache file without involving Shell UI.
  System::Call 'kernel32::CopyFile(t "$EXEPATH",t "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}.new",i 0)i.r1 ?e'
  Pop $R2
  ${If} $1 != 0
    System::Call 'kernel32::MoveFileEx(t "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}.new",t "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}",i 9)i.r1 ?e'
    Pop $R2
  ${EndIf}
  ${If} $1 == 0
    FileOpen $R3 "$LxeResult" a
    FileSeek $R3 0 END
    FileWrite $R3 "$\r$\nInstalled successfully; installer cache replacement failed (Win32=$R2). Next update may download the complete installer."
    FileClose $R3
    Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}.new"
  ${EndIf}
  ${If} $installMode == "all"
    SetShellVarContext all
  ${EndIf}
FunctionEnd

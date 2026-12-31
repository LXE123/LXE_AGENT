!ifndef BUILD_UNINSTALLER
!macro customHeader
!include "${PROJECT_DIR}\resources\office-prerequisites.nsh"
!include "${PROJECT_DIR}\resources\update-installer.nsh"
!macroend

!macro LxeNotifyIconChange path
  ${If} ${FileExists} "${path}"
    # SHCNE_UPDATEITEM, SHCNF_PATHW | SHCNF_FLUSHNOWAIT
    System::Call 'shell32::SHChangeNotify(i 0x2000, i 0x2005, w "${path}", p 0)'
  ${EndIf}
!macroend

!macro customInstall
  Call LxeCommitApplication

  # Our shortcuts use icon 0 of $appExe. Refresh its system image list entry
  # in place, even when the upgrade kept the same path and shortcut files.
  System::Store S
  !define /math LXE_SHFILEINFO_SIZE ${NSIS_PTR_SIZE} + 688
  System::Alloc ${LXE_SHFILEINFO_SIZE}
  Pop $0
  ${If} $0 != 0
    # SHGFI_SYSICONINDEX returns a borrowed image list and fills SHFILEINFOW.iIcon.
    System::Call 'shell32::SHGetFileInfoW(w "$appExe", i 0, p r0, i ${LXE_SHFILEINFO_SIZE}, i 0x4000) p.r1'
    ${If} $1 != 0
      System::Call '*$0(p, i.r1)'
      System::Call 'shell32::SHUpdateImageW(w "$appExe", i 0, i 0, i r1)'
    ${EndIf}
    System::Free $0
  ${EndIf}
  System::Store L
  !insertmacro LxeNotifyIconChange "$appExe"
  !insertmacro LxeNotifyIconChange "$newDesktopLink"
  !insertmacro LxeNotifyIconChange "$newStartMenuLink"
!macroend
!endif

!ifdef BUILD_UNINSTALLER
!include "FileFunc.nsh"
!include "LogicLib.nsh"

Function un.LxeRemoveProgramFilesPreservingVar
  CreateDirectory "$PLUGINSDIR\old-install"
  FindFirst $R0 $R1 "$INSTDIR\*.*"

  lxe_remove_loop:
    StrCmp $R1 "" lxe_remove_complete
    StrCmp $R1 "." lxe_remove_next
    StrCmp $R1 ".." lxe_remove_next
    StrCmp $R1 "var" lxe_remove_next

    IfFileExists "$INSTDIR\$R1\*.*" lxe_remove_directory lxe_remove_file

    lxe_remove_directory:
      CreateDirectory "$PLUGINSDIR\old-install\$R1"
      Push "\$R1"
      Call un.atomicRMDir
      Pop $R2
      ${If} $R2 != 0
        Goto lxe_remove_failed
      ${EndIf}
      Goto lxe_remove_next

    lxe_remove_file:
      ClearErrors
      Rename "$INSTDIR\$R1" "$PLUGINSDIR\old-install\$R1"
      ${If} ${Errors}
        StrCpy $R2 "$INSTDIR\$R1"
        Goto lxe_remove_failed
      ${EndIf}

    lxe_remove_next:
      FindNext $R0 $R1
      Goto lxe_remove_loop

  lxe_remove_failed:
    FindClose $R0
    Push ""
    Call un.restoreFiles
    Pop $R3
    Abort "无法更新或卸载 LXE Agent，因为文件正在使用：$R2"

  lxe_remove_complete:
    FindClose $R0
    RMDir /r "$PLUGINSDIR\old-install"

    # atomicRMDir leaves the now-empty directory structure in place. Remove only
    # those program directories; var remains untouched in its original location.
    FindFirst $R0 $R1 "$INSTDIR\*.*"

  lxe_cleanup_loop:
    StrCmp $R1 "" lxe_cleanup_complete
    StrCmp $R1 "." lxe_cleanup_next
    StrCmp $R1 ".." lxe_cleanup_next
    StrCmp $R1 "var" lxe_cleanup_next
    RMDir /r "$INSTDIR\$R1"
    Delete "$INSTDIR\$R1"

  lxe_cleanup_next:
    FindNext $R0 $R1
    Goto lxe_cleanup_loop

  lxe_cleanup_complete:
    FindClose $R0
FunctionEnd

!macro customUnInit
  ${GetParameters} "$0"
  ClearErrors
  ${GetOptions} "$0" "/DELETE_LXE_DATA=" $1
  ${IfNot} ${Errors}
    DetailPrint "DELETE_LXE_DATA is ignored. User data and WireGuard configuration are always retained."
  ${EndIf}
!macroend

!macro customRemoveFiles
  Call un.LxeRemoveProgramFilesPreservingVar
  RMDir "$INSTDIR"
!macroend
!endif

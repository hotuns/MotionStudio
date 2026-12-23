; Only an interactive, standalone uninstaller may opt into driver maintenance.
; Tauri chains uninstalls via _?=$INSTDIR (no temp copy), even for manual
; reinstalls without /UPDATE. Never infer consent from registry state.
!include nsDialogs.nsh
!include FileFunc.nsh
!include LogicLib.nsh
Var MSUsb
Var MSHid
Var MSHide
Var MSSelected
Var MSReady
Var MSRestart

!macro MSText target zh en
  ${If} $LANGUAGE == 2052
    StrCpy ${target} "${zh}"
  ${Else}
    StrCpy ${target} "${en}"
  ${EndIf}
!macroend

UninstPage custom un.MSOptions un.MSLeave

Function un.MSOptions
  StrCpy $MSReady 0
  StrCpy $MSSelected 0
  IfSilent skip
  StrCmp $EXEDIR $INSTDIR skip
  ${GetParameters} $0
  StrCmp $0 "" 0 skip
  IfFileExists "$INSTDIR\motion-studio.exe" 0 skip
  inspect:
  ClearErrors
  ExecWait '"$INSTDIR\motion-studio.exe" --uninstall-component inspect' $0
  IfErrors skip
  ${If} $0 == 2
    !insertmacro MSText $1 "请先从托盘退出所有版本的 Motion Studio。取消将跳过驱动清理。" "Quit all editions of Motion Studio from the tray. Cancel skips driver cleanup."
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$1" IDRETRY inspect
    Goto skip
  ${EndIf}
  IntCmp $0 65 show skip show
  show:
  IntCmp $0 71 valid valid skip
  valid:
  StrCpy $R8 $0
  nsDialogs::Create 1018
  Pop $0
  StrCmp $0 error skip
  !insertmacro MSText $1 "卸载 Motion Studio" "Uninstall Motion Studio"
  !insertmacro MSText $2 "选择要一并卸载的驱动" "Choose which drivers to remove"
  SendMessage $HWNDPARENT ${WM_SETTEXT} 0 "STR:$1"
  ${NSD_CreateLabel} 0 0 100% 14u "$2"
  Pop $0
  !insertmacro MSText $1 "驱动由 Windows 共享。若便携版或其他软件仍在使用，请取消勾选。来源不明或由其他程序管理的输出驱动会保留。" "Drivers are shared across Windows. Clear any needed by the portable edition or other apps. Output drivers of unknown or external origin are kept."
  ${NSD_CreateLabel} 0 16u 100% 35u "$1"
  Pop $0
  StrCpy $MSUsb 0
  StrCpy $MSHid 0
  StrCpy $MSHide 0
  IntOp $0 $R8 & 1
  ${If} $0 != 0
    !insertmacro MSText $1 "usbip-win2 · 虚拟 USB 主控制器和音频驱动" "usbip-win2 · Virtual USB host controller and audio driver"
    ${NSD_CreateCheckbox} 0 55u 100% 14u "$1"
    Pop $MSUsb
    ${NSD_Check} $MSUsb
  ${EndIf}
  IntOp $0 $R8 & 2
  ${If} $0 != 0
    !insertmacro MSText $1 "HIDMaestro · 虚拟键鼠和手柄" "HIDMaestro · Virtual keyboard, mouse and gamepads"
    ${NSD_CreateCheckbox} 0 75u 100% 14u "$1"
    Pop $MSHid
    ${NSD_Check} $MSHid
  ${EndIf}
  IntOp $0 $R8 & 4
  ${If} $0 != 0
    !insertmacro MSText $1 "HidHide · 手柄隐藏（其他软件可能依赖此组件）" "HidHide · Controller hiding (other apps may need it)"
    ${NSD_CreateCheckbox} 0 95u 100% 14u "$1"
    Pop $MSHide
  ${EndIf}
  !insertmacro MSText $1 "下一步确认卸载。驱动卸载可能需要管理员授权和重启。" "Confirm on the next page. Driver removal may require administrator approval and a restart."
  ${NSD_CreateLabel} 0 117u 100% 27u "$1"
  Pop $0
  nsDialogs::Show
  Return
  skip:
  Abort
FunctionEnd

!macro MSRead control bit
  ${If} ${control} != 0
    ${NSD_GetState} ${control} $0
    ${If} $0 == 1
      IntOp $MSSelected $MSSelected | ${bit}
    ${EndIf}
  ${EndIf}
!macroend

Function un.MSLeave
  StrCpy $MSSelected 0
  !insertmacro MSRead $MSUsb 1
  !insertmacro MSRead $MSHid 2
  !insertmacro MSRead $MSHide 4
  StrCpy $MSReady 1
FunctionEnd

!macro MSRemove bit key label
  IntOp $0 $MSSelected & ${bit}
  ${If} $0 != 0
    retry_${key}:
    StrCpy $0 1
    ClearErrors
    ExecWait '"$INSTDIR\motion-studio.exe" --uninstall-component ${key}' $0
    ${If} ${Errors}
      StrCpy $0 1
    ${EndIf}
    ${If} $0 == 3010
      StrCpy $MSRestart 1
    ${ElseIf} $0 != 0
      !insertmacro MSText $1 "${label} 未完成卸载。请关闭占用驱动的软件并检查授权。重试将再次尝试，取消将跳过此项并继续卸载程序。" "${label} removal did not complete. Close apps using the driver and check permissions. Retry to try again, or Cancel to skip this component and continue uninstalling."
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$1" IDRETRY retry_${key}
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $MSReady == 1
  ${AndIf} $UpdateMode != 1
  ${AndIf} $PassiveMode != 1
  ${AndIf} $EXEDIR != $INSTDIR
  ${AndIfNot} ${Silent}
    !insertmacro MSRemove 1 usbip usbip-win2
    !insertmacro MSRemove 2 hidmaestro HIDMaestro
    !insertmacro MSRemove 4 hidhide HidHide
    ${If} $MSRestart == 1
      !insertmacro MSText $1 "请在卸载结束后重启 Windows，以完成驱动清理。" "Restart Windows after uninstalling to finish removing drivers."
      MessageBox MB_OK|MB_ICONINFORMATION "$1"
    ${EndIf}
  ${EndIf}
  ClearErrors
!macroend

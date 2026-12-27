!ifndef REARVY_INSTALLER_THEME_INCLUDED
!define REARVY_INSTALLER_THEME_INCLUDED
!include "LogicLib.nsh"
!include "WinMessages.nsh"
SetFont "Segoe UI" 9

!define MUI_BGCOLOR "0b0c10"
!define MUI_TEXTCOLOR "f2f2f5"
!define MUI_LICENSEPAGE_BGCOLOR "191b24"
!define MUI_DIRECTORYPAGE_BGCOLOR "191b24"
!define MUI_INSTFILESPAGE_COLORS "b6b7f2 191b24"
!define MUI_CUSTOMFUNCTION_GUIINIT RearvyThemeInit
!define MUI_CUSTOMFUNCTION_UNGUIINIT un.RearvyThemeInit

; Wrap MUI's hook dispatcher so every built-in page is themed in its SHOW
; callback, after native controls have been initialized. Preserve the caller's
; PRE/SHOW/LEAVE/DESTROYED hooks and the installer's directory validation.
!include "MUI2.nsh"
!macroundef MUI_PAGE_FUNCTION_CUSTOM
!macro MUI_PAGE_FUNCTION_CUSTOM TYPE
  !ifdef MUI_PAGE_CUSTOMFUNCTION_${TYPE}
    Call "${MUI_PAGE_CUSTOMFUNCTION_${TYPE}}"
    !undef MUI_PAGE_CUSTOMFUNCTION_${TYPE}
  !endif
  !if "${TYPE}" == "SHOW"
    ; electron-builder's PAGE_INSTALL_MODE invokes MUI_PAGE_INIT even while
    ; compiling the uninstaller, which clears MUI_PAGE_UNINSTALLER_FUNCPREFIX.
    ; BUILD_UNINSTALLER is the reliable namespace signal for this callback.
    !ifdef BUILD_UNINSTALLER
      Call un.RearvyThemeShow
    !else
      Call RearvyThemeShow
    !endif
  !endif
!macroend

!macro RearvyThemeFunctions PREFIX
Function ${PREFIX}RearvyThemeShow
  Push $0
  Push $1
  Push $2
  StrCpy $0 $HWNDPARENT
  Call ${PREFIX}RearvyThemeChildren
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function ${PREFIX}RearvyThemeInit
  Push $0
  SetCtlColors $HWNDPARENT f2f2f5 0b0c10
  ; Supported Windows title-bar attributes; older versions simply ignore them.
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 35, *i 0x100c0b, i 4)'
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 36, *i 0xf5f2f2, i 4)'
  Call ${PREFIX}RearvyThemeShow
  Pop $0
FunctionEnd

Function ${PREFIX}RearvyThemeChildren
  Push $0
  System::Call 'user32::GetWindow(p r0, i 5) p.r0'
  ${DoWhile} $0 != 0
      System::Call 'user32::GetClassNameW(p r0, w .r2, i ${NSIS_MAX_STRLEN})'
      SetCtlColors $0 f2f2f5 0b0c10
      ${If} $2 == "Edit"
      ${OrIf} $2 == "RichEdit20W"
      ${OrIf} $2 == "RichEdit20A"
      ${OrIf} $2 == "RICHEDIT50W"
        SetCtlColors $0 f2f2f5 191b24
        SendMessage $0 0x443 0 0x241b19 ; EM_SETBKGNDCOLOR
        ${If} $2 != "Edit"
          System::Alloc 92 ; CHARFORMATW; only CFM_COLOR is enabled.
          Pop $1
          ${If} $1 != 0
            System::Call '*$1(i 92, i 0x40000000, i 0, i 0, i 0, i 0xf5f2f2)'
            SendMessage $0 0x444 4 $1 ; EM_SETCHARFORMAT, SCF_ALL
            System::Free $1
          ${EndIf}
        ${EndIf}
      ${ElseIf} $2 == "SysTreeView32"
        SendMessage $0 0x111d 0 0x100c0b ; TVM_SETBKCOLOR
        SendMessage $0 0x111e 0 0xf5f2f2 ; TVM_SETTEXTCOLOR
      ${ElseIf} $2 == "msctls_progress32"
        System::Call 'uxtheme::SetWindowTheme(p r0, w "", w "")'
        SendMessage $0 0x2001 0 0x241b19 ; PBM_SETBKCOLOR
        SendMessage $0 0x409 0 0xf2b7b6 ; PBM_SETBARCOLOR
      ${ElseIf} $2 == "Button"
        ; Keep native keyboard, focus and disabled states. Windows draws the
        ; button border; the surrounding canvas follows Rearvy's dark palette.
        ; Keep system-themed push buttons legible; checkbox/radio text uses
        ; Rearvy's palette while their checked state remains native.
        SetCtlColors $0 f2f2f5 0b0c10
        System::Call 'user32::GetWindowLongW(p r0, i -16) i.r1'
        IntOp $1 $1 & 0x0f
        ${If} $1 == 3
        ${OrIf} $1 == 9
          System::Call 'uxtheme::SetWindowTheme(p r0, w "", w "")'
        ${EndIf}
      ${EndIf}
      System::Call 'user32::GetDlgCtrlID(p r0) i.r1'
      ${If} $1 == 1028
        ShowWindow $0 ${SW_HIDE}
      ${ElseIf} $1 == 1256
        SetCtlColors $0 a9adbd 0b0c10
      ${EndIf}
      System::Call 'user32::InvalidateRect(p r0, p 0, i 1)'
    Call ${PREFIX}RearvyThemeChildren
    System::Call 'user32::GetWindow(p r0, i 2) p.r0'
  ${Loop}
  Pop $0
FunctionEnd

!macroend

!endif

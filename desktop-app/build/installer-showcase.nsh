!ifndef REARVY_INSTALLER_SHOWCASE_INCLUDED
!define REARVY_INSTALLER_SHOWCASE_INCLUDED
!include "WinMessages.nsh"
!include "StdUtils.nsh"

!ifndef BUILD_UNINSTALLER
Var RearvyShowcaseControl
Var RearvyShowcaseBitmap
Var RearvyShowcaseTimer
Var RearvyShowcaseSlides
Var RearvyShowcaseIndex
Var RearvyShowcasePath
Var RearvyShowcaseActive
!ifndef REARVY_SLIDE_INTERVAL
!define REARVY_SLIDE_INTERVAL 7000
!endif

; Called only by the interactive install-files page. Silent updates and the
; uninstaller never extract or display this asset.
Function RearvyShowcaseShow
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  Push $7
  Push $8

  FindWindow $0 "#32770" "" $HWNDPARENT
  GetDlgItem $1 $0 1016 ; Native installation details rectangle (DPI-scaled).
  ${If} $0 != 0
  ${AndIf} $1 != 0
    System::Call '*(i 0, i 0, i 0, i 0) p.r2'
    ${If} $2 != 0
      System::Call 'user32::GetWindowRect(p r1, p r2)'
      System::Call 'user32::MapWindowPoints(p 0, p r0, p r2, i 2)'
      System::Call '*$2(i .r3, i .r4, i .r5, i .r6)'
      System::Free $2
      IntOp $5 $5 - $3
      IntOp $6 $6 - $4
      ; Fit the 5:2 artwork without stretching or covering native controls.
      IntOp $7 $5 * 2
      IntOp $7 $7 / 5
      ${If} $7 > $6
        IntOp $8 $6 * 5
        IntOp $8 $8 / 2
        IntOp $7 $5 - $8
        IntOp $7 $7 / 2
        IntOp $3 $3 + $7
        StrCpy $5 $8
      ${Else}
        IntOp $8 $6 - $7
        IntOp $8 $8 / 2
        IntOp $4 $4 + $8
        StrCpy $6 $7
      ${EndIf}
      ${If} $5 > 0
      ${AndIf} $6 > 0
        InitPluginsDir
        SetDetailsPrint none
        File /oname=$PLUGINSDIR\rearvy-showcase.bmp "${BUILD_RESOURCES_DIR}\installer-showcase.bmp"
        File /oname=$PLUGINSDIR\rearvy-showcase-1.bmp "${BUILD_RESOURCES_DIR}\installer-showcase-1.bmp"
        File /oname=$PLUGINSDIR\rearvy-showcase-2.bmp "${BUILD_RESOURCES_DIR}\installer-showcase-2.bmp"
        File /oname=$PLUGINSDIR\rearvy-showcase-3.bmp "${BUILD_RESOURCES_DIR}\installer-showcase-3.bmp"
        SetDetailsPrint lastused
        System::Alloc 16
        Pop $RearvyShowcaseSlides
        ${If} $RearvyShowcaseSlides == 0
          Goto showcaseDone
        ${EndIf}
        StrCpy $RearvyShowcaseIndex 0
        ${DoWhile} $RearvyShowcaseIndex < 4
          ${If} $RearvyShowcaseIndex == 0
            StrCpy $RearvyShowcasePath "$PLUGINSDIR\rearvy-showcase.bmp"
          ${Else}
            StrCpy $RearvyShowcasePath "$PLUGINSDIR\rearvy-showcase-$RearvyShowcaseIndex.bmp"
          ${EndIf}
          Call RearvyShowcaseLoadBitmap
          IntOp $8 $RearvyShowcaseIndex * 4
          IntOp $8 $8 + $RearvyShowcaseSlides
          System::Call '*$8(p $RearvyShowcaseBitmap)'
          IntOp $RearvyShowcaseIndex $RearvyShowcaseIndex + 1
        ${Loop}
        StrCpy $RearvyShowcaseIndex 0
        System::Call '*$RearvyShowcaseSlides(p .s)'
        Pop $RearvyShowcaseBitmap
        ${If} $RearvyShowcaseBitmap != 0
          ; WS_CHILD | WS_VISIBLE | SS_BITMAP | SS_CENTERIMAGE. Text provides
          ; an accessible description; there are no fake interactive controls.
          System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "Rearvy: research topics, summarize documents, and draft replies. Example: turn notes into a brief and an email draft for review.", i 0x5000020E, i r3, i r4, i r5, i r6, p r0, p 0, p 0, p 0) p.s'
          Pop $RearvyShowcaseControl
          ${If} $RearvyShowcaseControl != 0
            SendMessage $RearvyShowcaseControl ${STM_SETIMAGE} 0 $RearvyShowcaseBitmap
            ; Keep the native log above the artwork if details are ever shown.
            System::Call 'user32::SetWindowPos(p $RearvyShowcaseControl, p 1, i 0, i 0, i 0, i 0, i 0x13)'
            StrCpy $RearvyShowcaseActive 1
            ; Respect Windows' animation preference. The timer runs only on
            ; this page, never delays installation, and uses preloaded images.
            System::Call 'user32::SystemParametersInfoW(i 0x1042, i 0, *i .r8, i 0)'
            ${If} $8 != 0
              ${StdUtils.TimerCreate} $RearvyShowcaseTimer RearvyShowcaseNext ${REARVY_SLIDE_INTERVAL}
            ${EndIf}
          ${Else}
            Call RearvyShowcaseDispose
          ${EndIf}
        ${EndIf}
        ${If} $RearvyShowcaseControl == 0
          Call RearvyShowcaseDispose
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}

showcaseDone:
  Pop $8
  Pop $7
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function RearvyShowcaseNext
  Push $0
  Push $1
  ${If} $RearvyShowcaseActive == 1
    IntOp $RearvyShowcaseIndex $RearvyShowcaseIndex + 1
    IntOp $RearvyShowcaseIndex $RearvyShowcaseIndex % 4
    IntOp $0 $RearvyShowcaseIndex * 4
    IntOp $0 $0 + $RearvyShowcaseSlides
    System::Call '*$0(p .r1)'
    ${If} $1 != 0
      StrCpy $RearvyShowcaseBitmap $1
      SendMessage $RearvyShowcaseControl ${STM_SETIMAGE} 0 $RearvyShowcaseBitmap
      SendMessage $RearvyShowcaseControl ${WM_SETTEXT} 0 'STR:Rearvy showcase slide $RearvyShowcaseIndex: documents, research, connected apps, and voice input.'
    ${EndIf}
  ${EndIf}
  Pop $1
  Pop $0
FunctionEnd

; LoadImage's built-in resize aliases small text. Render the source DIB with
; GDI HALFTONE into an exact-size bitmap for the current dialog's DPI instead.
; Input: $5/$6 = target width/height. Output: $RearvyShowcaseBitmap.
Function RearvyShowcaseLoadBitmap
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $7
  Push $8
  Push $9
  StrCpy $RearvyShowcaseBitmap 0
  System::Call 'user32::LoadImageW(p 0, w "$RearvyShowcasePath", i 0, i 0, i 0, i 0x2010) p.r0'
  ${If} $0 != 0
    System::Call 'user32::GetDC(p 0) p.r1'
    ${If} $1 != 0
      System::Call 'gdi32::CreateCompatibleDC(p r1) p.r2'
      System::Call 'gdi32::CreateCompatibleDC(p r1) p.r3'
      System::Call 'gdi32::CreateCompatibleBitmap(p r1, i r5, i r6) p.r4'
      ${If} $2 != 0
      ${AndIf} $3 != 0
      ${AndIf} $4 != 0
        System::Call 'gdi32::SelectObject(p r2, p r0) p.r7'
        System::Call 'gdi32::SelectObject(p r3, p r4) p.r8'
        System::Call 'gdi32::SetStretchBltMode(p r3, i 4)'
        System::Call 'gdi32::SetBrushOrgEx(p r3, i 0, i 0, p 0)'
        System::Call 'gdi32::StretchBlt(p r3, i 0, i 0, i r5, i r6, p r2, i 0, i 0, i 1800, i 720, i 0x00CC0020) i.r9'
        System::Call 'gdi32::SelectObject(p r2, p r7)'
        System::Call 'gdi32::SelectObject(p r3, p r8)'
        ${If} $9 != 0
          StrCpy $RearvyShowcaseBitmap $4
          StrCpy $4 0
        ${EndIf}
      ${EndIf}
      ${If} $4 != 0
        System::Call 'gdi32::DeleteObject(p r4)'
      ${EndIf}
      ${If} $2 != 0
        System::Call 'gdi32::DeleteDC(p r2)'
      ${EndIf}
      ${If} $3 != 0
        System::Call 'gdi32::DeleteDC(p r3)'
      ${EndIf}
      System::Call 'user32::ReleaseDC(p 0, p r1)'
    ${EndIf}
    System::Call 'gdi32::DeleteObject(p r0)'
  ${EndIf}
  Pop $9
  Pop $8
  Pop $7
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function RearvyShowcaseDispose
  Push $0
  Push $1
  Push $2
  StrCpy $RearvyShowcaseActive 0
  ${If} $RearvyShowcaseTimer != ""
  ${AndIf} $RearvyShowcaseTimer != "error"
    ${StdUtils.TimerDestroy} $0 $RearvyShowcaseTimer
    StrCpy $RearvyShowcaseTimer ""
  ${EndIf}
  ${If} $RearvyShowcaseControl != 0
    SendMessage $RearvyShowcaseControl ${STM_SETIMAGE} 0 0
    System::Call 'user32::DestroyWindow(p $RearvyShowcaseControl)'
    StrCpy $RearvyShowcaseControl 0
  ${EndIf}
  ${If} $RearvyShowcaseSlides != 0
  ${AndIf} $RearvyShowcaseSlides != ""
    StrCpy $0 0
    ${DoWhile} $0 < 4
      IntOp $1 $0 * 4
      IntOp $1 $1 + $RearvyShowcaseSlides
      System::Call '*$1(p .r2)'
      ${If} $2 != 0
        System::Call 'gdi32::DeleteObject(p r2)'
      ${EndIf}
      IntOp $0 $0 + 1
    ${Loop}
    System::Free $RearvyShowcaseSlides
    StrCpy $RearvyShowcaseSlides 0
  ${EndIf}
  StrCpy $RearvyShowcaseBitmap 0
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function .onGUIEnd
  Call RearvyShowcaseDispose
FunctionEnd
!endif
!endif

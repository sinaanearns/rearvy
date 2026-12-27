; Harmless native preview / lifecycle check. No Rearvy files or registry keys
; are installed. Compile with /DBUILD_RESOURCES_DIR=... /DOUTPUT_DIR=...
Unicode true
RequestExecutionLevel user
Name "Rearvy installer showcase preview"
OutFile "${OUTPUT_DIR}\installer-showcase-preview.exe"
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "${BUILD_RESOURCES_DIR}\installer-theme.nsh"
!define REARVY_SLIDE_INTERVAL 1200
!include "${BUILD_RESOURCES_DIR}\installer-showcase.nsh"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "${BUILD_RESOURCES_DIR}\nsis-header.bmp"
BrandingText "Rearvy installer preview"
ShowInstDetails nevershow
AutoCloseWindow true
!define MUI_PAGE_CUSTOMFUNCTION_SHOW RearvyShowcaseShow
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE ShowcaseCheckCleanup
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
Var SmokeControl
Var SmokeBitmap

Function ShowcaseCheckCleanup
  ; Exercise the actual LEAVE callback, as in the production installer.
  StrCpy $SmokeControl $RearvyShowcaseControl
  StrCpy $SmokeBitmap $RearvyShowcaseBitmap
  Call RearvyShowcaseDispose
  ${If} $RearvyShowcaseBitmap != 0
  ${OrIf} $RearvyShowcaseControl != 0
  ${OrIf} $RearvyShowcaseSlides != 0
  ${OrIf} $RearvyShowcaseTimer != ""
    SetErrorLevel 3
    Quit
  ${EndIf}
  System::Call 'user32::IsWindow(p $SmokeControl) i.r2'
  ; A null output buffer only asks for the structure size, even for a deleted
  ; handle. Request the actual BITMAP structure to verify resource disposal.
  System::Alloc 24
  Pop $7
  System::Call 'gdi32::GetObjectW(p $SmokeBitmap, i 24, p r7) i.r3'
  System::Free $7
  ${If} $2 != 0
  ${OrIf} $3 != 0
    FileOpen $4 "$EXEDIR\lifecycle-failure.txt" w
    FileWrite $4 "control=$SmokeControl bitmap=$SmokeBitmap windowExists=$2 bitmapBytes=$3"
    FileClose $4
    SetErrorLevel 5
    Quit
  ${EndIf}
  ; A missing runtime asset must leave setup usable, with no bitmap handle.
  Delete "$PLUGINSDIR\rearvy-showcase.bmp"
  StrCpy $RearvyShowcasePath "$PLUGINSDIR\rearvy-showcase.bmp"
  StrCpy $5 450
  StrCpy $6 180
  Call RearvyShowcaseLoadBitmap
  ${If} $RearvyShowcaseBitmap != 0
    SetErrorLevel 6
    Quit
  ${EndIf}
  FileOpen $4 "$EXEDIR\lifecycle-pass.txt" w
  FileWrite $4 "Native window and bitmap released; missing image handled."
  FileClose $4
  SetErrorLevel 0
FunctionEnd

Section
  IfSilent silent
  ${If} $RearvyShowcaseBitmap == 0
  ${OrIf} $RearvyShowcaseControl == 0
    SetErrorLevel 2
    Quit
  ${EndIf}
  ; The preview pauses only in this test fixture, never in the real installer.
  Sleep 10500
  Goto done
silent:
  ${If} $RearvyShowcaseBitmap != ""
  ${OrIf} $RearvyShowcaseControl != ""
    SetErrorLevel 4
    Quit
  ${EndIf}
  SetErrorLevel 0
  Quit
done:
SectionEnd

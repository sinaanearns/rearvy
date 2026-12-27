!include "LogicLib.nsh"

; electron-builder defines isUpdated before including installer.nsh in production.
; Provide a fallback so standalone and test builds compile cleanly.
!ifndef isUpdated
!macro _isUpdated _a _b _t _f
  StrCmp "0" "1" `${_t}` `${_f}`
!macroend
!define isUpdated `"" isUpdated ""`
!endif

!include "${BUILD_RESOURCES_DIR}\installer-theme.nsh"

!define MUI_COMPONENTSPAGE_TEXT_TOP "Select the additional tasks you would like Setup to perform while installing Rearvy, then click Next."
!define MUI_COMPONENTSPAGE_NODESC
!define MUI_STARTMENUPAGE_DEFAULTFOLDER "Rearvy"
!define MUI_STARTMENUPAGE_REGISTRY_ROOT "HKCU"
!define MUI_STARTMENUPAGE_REGISTRY_KEY "Software\Rearvy"
!define MUI_STARTMENUPAGE_REGISTRY_VALUENAME "StartMenuFolder"

Var StartMenuFolder

!macro customHeader
  ; MUI_HEADERIMAGE is passed by electron-builder via command line; no duplicate define needed.
  ; Electron Builder adds the NSIS plug-in directory after this file is included.
  ; Defer theme and showcase functions until customHeader is expanded, after that registration.
  !insertmacro RearvyThemeFunctions ""
  !insertmacro RearvyThemeFunctions "un."
  !include "${BUILD_RESOURCES_DIR}\installer-showcase.nsh"
!macroend

!macro customWelcomePage
  ; Cursor-style assisted installer pages after the license page.
  !insertmacro MUI_PAGE_DIRECTORY
  !insertmacro MUI_PAGE_STARTMENU Application $StartMenuFolder
  !insertmacro MUI_PAGE_COMPONENTS
!macroend

!macro customInit
  ; Per-user install with a friendly default location, but only for a first
  ; install. An update must reuse the folder Rearvy already lives in, or it
  ; would install a second copy elsewhere.
  ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $0 == ""
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Rearvy"
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  ; Bind only to the install-files page, after electron-builder's directory
  ; callback. Preserve its existing PRE callback and all wizard navigation.
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW RearvyShowcaseShow
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE RearvyShowcaseDispose
!macroend

Section /o "Create a desktop icon" SecDesktopIcon
  CreateShortCut "$DESKTOP\Rearvy.lnk" "$INSTDIR\Rearvy.exe"
SectionEnd

Section /o 'Add "Open with Rearvy" action to Windows Explorer file context menu' SecFileContext
  WriteRegStr HKCU "Software\Classes\*\shell\Open with Rearvy" "" "Open with Rearvy"
  WriteRegStr HKCU "Software\Classes\*\shell\Open with Rearvy" "Icon" "$INSTDIR\Rearvy.exe"
  WriteRegStr HKCU "Software\Classes\*\shell\Open with Rearvy\command" "" '"$INSTDIR\Rearvy.exe" "%1"'
SectionEnd

Section /o 'Add "Open with Rearvy" action to Windows Explorer directory context menu' SecDirectoryContext
  WriteRegStr HKCU "Software\Classes\Directory\shell\Open with Rearvy" "" "Open with Rearvy"
  WriteRegStr HKCU "Software\Classes\Directory\shell\Open with Rearvy" "Icon" "$INSTDIR\Rearvy.exe"
  WriteRegStr HKCU "Software\Classes\Directory\shell\Open with Rearvy\command" "" '"$INSTDIR\Rearvy.exe" "%V"'
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\Open with Rearvy" "" "Open with Rearvy"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\Open with Rearvy" "Icon" "$INSTDIR\Rearvy.exe"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\Open with Rearvy\command" "" '"$INSTDIR\Rearvy.exe" "%V"'
SectionEnd

Section "Register Rearvy as an editor for supported file types" SecAssoc
  WriteRegStr HKCU "Software\Classes\.rvy" "" "RearvyFile"
  WriteRegStr HKCU "Software\Classes\.rearvy" "" "RearvyFile"
  WriteRegStr HKCU "Software\Classes\RearvyFile" "" "Rearvy file"
  WriteRegStr HKCU "Software\Classes\RearvyFile\DefaultIcon" "" "$INSTDIR\Rearvy.exe,0"
  WriteRegStr HKCU "Software\Classes\RearvyFile\Shell\Open\Command" "" '"$INSTDIR\Rearvy.exe" "%1"'
SectionEnd

Section "Add to PATH (requires shell restart)" SecAddPath
  Call AddRearvyToPath
SectionEnd

Function WriteRearvyCommandShim
  FileOpen $0 "$INSTDIR\rearvy.cmd" w
  FileWrite $0 "@echo off$\r$\n"
  FileWrite $0 "start $\"$\" $\"%~dp0Rearvy.exe$\" %*$\r$\n"
  FileClose $0
FunctionEnd

Function AddRearvyToPath
  Call WriteRearvyCommandShim
FunctionEnd

!macro customInstall
  Call WriteRearvyCommandShim
  CreateDirectory "$INSTDIR\licenses"
  SetOutPath "$INSTDIR\licenses"
  File /oname=StdUtils-LGPL-2.1.txt "${BUILD_RESOURCES_DIR}\..\..\third_party\nsis-stdutils\LICENSE"
  SetOutPath "$INSTDIR"
  ; A silent update skips the Start menu page, so keep the folder chosen before.
  ${If} $StartMenuFolder == ""
    ReadRegStr $StartMenuFolder HKCU "Software\Rearvy" "StartMenuFolder"
  ${EndIf}
  ${If} $StartMenuFolder == ""
    StrCpy $StartMenuFolder "Rearvy"
  ${EndIf}
  !insertmacro MUI_STARTMENU_WRITE_BEGIN Application
    CreateDirectory "$SMPROGRAMS\$StartMenuFolder"
    CreateShortCut "$SMPROGRAMS\$StartMenuFolder\Rearvy.lnk" "$INSTDIR\Rearvy.exe"
  !insertmacro MUI_STARTMENU_WRITE_END
  WriteRegStr HKCU "Software\Rearvy" "StartMenuFolder" "$StartMenuFolder"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
!macroend

!macro customUnInstall
  ; An update runs the old uninstaller first. Keep the user's shortcuts,
  ; context-menu entries and file associations; remove them only on a real
  ; uninstall.
  ${IfNot} ${isUpdated}
  Delete "$DESKTOP\Rearvy.lnk"
  Delete "$INSTDIR\rearvy.cmd"
  Delete "$INSTDIR\licenses\StdUtils-LGPL-2.1.txt"
  RMDir "$INSTDIR\licenses"

  ReadRegStr $StartMenuFolder HKCU "Software\Rearvy" "StartMenuFolder"
  StrCmp $StartMenuFolder "" 0 +2
  StrCpy $StartMenuFolder "Rearvy"
  Delete "$SMPROGRAMS\$StartMenuFolder\Rearvy.lnk"
  RMDir "$SMPROGRAMS\$StartMenuFolder"

  DeleteRegKey HKCU "Software\Classes\*\shell\Open with Rearvy"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\Open with Rearvy"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Open with Rearvy"
  DeleteRegKey HKCU "Software\Classes\.rvy"
  DeleteRegKey HKCU "Software\Classes\.rearvy"
  DeleteRegKey HKCU "Software\Classes\RearvyFile"
  ${EndIf}
!macroend

; Compile-only check of the production include and electron-builder hooks.
; Abort immediately if someone launches this fixture by accident.
Unicode true
RequestExecutionLevel user
Name "Rearvy installer integration check"
OutFile "${OUTPUT_DIR}\installer-integration-check.exe"
!include "MUI2.nsh"
!include "${BUILD_RESOURCES_DIR}\installer.nsh"
!ifdef TEST_NSIS_PLUGIN_DIR
  ; Match Electron Builder: register plug-ins after its custom installer include.
  !addplugindir /x86-unicode "${TEST_NSIS_PLUGIN_DIR}"
!endif
!ifndef BUILD_UNINSTALLER
  !insertmacro customWelcomePage
  !define MUI_PAGE_CUSTOMFUNCTION_PRE IntegrationPre
  !insertmacro customPageAfterChangeDir
  !insertmacro MUI_PAGE_INSTFILES
  !insertmacro MUI_PAGE_FINISH
  Function IntegrationPre
  FunctionEnd
!else
  ; electron-builder's uninstall PAGE_INSTALL_MODE path calls MUI_PAGE_INIT,
  ; which clears MUI_PAGE_UNINSTALLER_FUNCPREFIX before the shared SHOW hook.
  ; Compile that callback context to catch namespace regressions.
  !insertmacro MUI_PAGE_INIT
  Function un.RearvyUninstallerPageProbe
    !insertmacro MUI_PAGE_FUNCTION_CUSTOM SHOW
  FunctionEnd
  !insertmacro MUI_UNPAGE_INSTFILES
!endif
!insertmacro MUI_LANGUAGE "English"
!insertmacro customHeader
Function .onInit
  Abort
FunctionEnd
Section
  !ifndef BUILD_UNINSTALLER
    !insertmacro customInstall
  !endif
SectionEnd

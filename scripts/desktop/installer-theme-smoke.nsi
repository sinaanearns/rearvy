; Preview the wizard surfaces without installing files or changing settings.
Unicode true
RequestExecutionLevel user
Name "Rearvy installer showcase preview"
OutFile "${OUTPUT_DIR}\installer-theme-preview.exe"
!include "MUI2.nsh"
!include "${BUILD_RESOURCES_DIR}\installer-theme.nsh"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "${BUILD_RESOURCES_DIR}\nsis-header.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${BUILD_RESOURCES_DIR}\nsis-sidebar.bmp"
InstallDir "$LOCALAPPDATA\Programs\Rearvy"
BrandingText "Rearvy installer preview"
Var PreviewStartMenu
!insertmacro MUI_PAGE_LICENSE "${BUILD_RESOURCES_DIR}\license.txt"
!insertmacro MUI_PAGE_DIRECTORY
!define MUI_COMPONENTSPAGE_NODESC
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_STARTMENU Application $PreviewStartMenu
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "English"
Section "Rearvy (preview only)"
SectionEnd
Section /o "Create a desktop shortcut (preview only)"
SectionEnd

; UPLINKO Retail OS — the Windows installer (built on Linux with makensis by desktop/build.sh).
; Everything runs on this PC: the server, its own PostgreSQL, the backups. The shop's data lives in
; %ProgramData%\UPLINKO\RetailOS and is never removed by an uninstall.
Unicode true
ManifestDPIAware true
!include "MUI2.nsh"
!include "x64.nsh"

!ifndef VERSION
  !define VERSION "0.0.0"
!endif
Name "UPLINKO Retail OS"
OutFile "${OUTFILE}"
InstallDir "$PROGRAMFILES64\UPLINKO\Retail OS"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
SetCompressorDictSize 64
BrandingText "UPLINKO Retail OS ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "UPLINKO Retail OS"
VIAddVersionKey "CompanyName" "UPLINKO"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "UPLINKO Retail OS Setup"
VIAddVersionKey "LegalCopyright" "UPLINKO"

!define MUI_ICON "${STAGE}/payload/setup/uplinko.ico"
!define MUI_UNICON "${STAGE}/payload/setup/uplinko.ico"
!define MUI_ABORTWARNING
; the program's own window (desktop/shell) when this build carries it; otherwise Edge in app mode through the old launcher
!ifdef HAVE_SHELL
  !define MUI_FINISHPAGE_RUN "$INSTDIR\launcher\UPLINKO.exe"
!else
  !define MUI_FINISHPAGE_RUN "$SYSDIR\wscript.exe"
  !define MUI_FINISHPAGE_RUN_PARAMETERS '$\"$INSTDIR\launcher\open.vbs$\"'
!endif
!define MUI_FINISHPAGE_RUN_TEXT "افتح UPLINKO Retail OS"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Arabic"
!insertmacro MUI_LANGUAGE "English"

!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\UPLINKO Retail OS"
!define PS '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File'

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "البرنامج محتاج ويندوز 10 أو 11 نسخة 64 بت."
    Abort
  ${EndIf}
  SetRegView 64
FunctionEnd

Section "UPLINKO Retail OS"
  SectionIn RO
  SetShellVarContext all
  SetRegView 64
  ; an update: stop the running services before their files are replaced
  IfFileExists "$INSTDIR\setup\stop.ps1" 0 +2
    nsExec::ExecToLog '${PS} "$INSTDIR\setup\stop.ps1"'
  SetOutPath "$INSTDIR"
  File /r "${STAGE}/payload/*"
  ; PostgreSQL's Windows build needs Microsoft's VC++ runtime: silent, and it skips itself when a newer one is there
  IfFileExists "$INSTDIR\setup\vc_redist.x64.exe" 0 +3
    DetailPrint "بيتأكد من مكتبات ويندوز المطلوبة…"
    ExecWait '"$INSTDIR\setup\vc_redist.x64.exe" /install /quiet /norestart' $1
  DetailPrint "بيجهّز قاعدة البيانات والخدمات… (المرة الأولى بتاخد دقيقة أو اتنين)"
  nsExec::ExecToLog '${PS} "$INSTDIR\setup\install.ps1" -InstallDir "$INSTDIR"'
  Pop $0
  ${If} $0 != "0"
    MessageBox MB_ICONSTOP "التسطيب ماكملش. التفاصيل في:$\r$\n%ProgramData%\UPLINKO\RetailOS\logs\install.log"
    Abort
  ${EndIf}
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateDirectory "$SMPROGRAMS\UPLINKO"
!ifdef HAVE_SHELL
  CreateShortcut "$SMPROGRAMS\UPLINKO\UPLINKO Retail OS.lnk" "$INSTDIR\launcher\UPLINKO.exe" "" "$INSTDIR\setup\uplinko.ico"
  CreateShortcut "$DESKTOP\UPLINKO Retail OS.lnk" "$INSTDIR\launcher\UPLINKO.exe" "" "$INSTDIR\setup\uplinko.ico"
!else
  CreateShortcut "$SMPROGRAMS\UPLINKO\UPLINKO Retail OS.lnk" "$SYSDIR\wscript.exe" '"$INSTDIR\launcher\open.vbs"' "$INSTDIR\setup\uplinko.ico"
  CreateShortcut "$DESKTOP\UPLINKO Retail OS.lnk" "$SYSDIR\wscript.exe" '"$INSTDIR\launcher\open.vbs"' "$INSTDIR\setup\uplinko.ico"
!endif
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayName" "UPLINKO Retail OS"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINST_KEY}" "Publisher" "UPLINKO"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\setup\uplinko.ico"
  WriteRegStr HKLM "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${UNINST_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoRepair" 1
SectionEnd

; a shop's PC is switched on in the morning: the program is in front of the cashier by itself. Unticked on the components page = not created.
Section "افتح البرنامج مع تشغيل الويندوز" SecAuto
  SetShellVarContext all
!ifdef HAVE_SHELL
  CreateShortcut "$SMSTARTUP\UPLINKO Retail OS.lnk" "$INSTDIR\launcher\UPLINKO.exe" "" "$INSTDIR\setup\uplinko.ico"
!else
  CreateShortcut "$SMSTARTUP\UPLINKO Retail OS.lnk" "$SYSDIR\wscript.exe" '"$INSTDIR\launcher\open.vbs"' "$INSTDIR\setup\uplinko.ico"
!endif
SectionEnd

Section "Uninstall"
  SetShellVarContext all
  SetRegView 64
  nsExec::ExecToLog '${PS} "$INSTDIR\setup\uninstall.ps1" -InstallDir "$INSTDIR"'
  Delete "$DESKTOP\UPLINKO Retail OS.lnk"
  Delete "$SMSTARTUP\UPLINKO Retail OS.lnk"
  RMDir /r "$SMPROGRAMS\UPLINKO"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKLM "${UNINST_KEY}"
  MessageBox MB_ICONINFORMATION "البرنامج اتشال. بيانات المحل والنسخ الاحتياطية لسه موجودة في:$\r$\n%ProgramData%\UPLINKO\RetailOS$\r$\nلو هتسطّبه تاني هيكمّل عليها."
SectionEnd

; UPLINKO Retail OS — the Windows installer (built on Linux with makensis by desktop/build.sh).
; Everything runs on this PC: the server, its own PostgreSQL, the backups. The owner picks ONE place, a folder (D:\UPLINKO when
; the PC has a second hard drive): the program goes in "<place>\Retail OS" and the shop's data in "<place>\Retail OS Data".
; The data is never removed by an uninstall, and installing again on the same place after Windows was reinstalled carries on
; with it: sales, products, photos, backups, and the activation (it belongs to the database, not to Windows).
; The first versions kept the program in Program Files and the data in ProgramData: an install over one of them moves both to
; the place picked here. The data is copied and checked before it is used, and the old folder is kept under another name.
Unicode true
ManifestDPIAware true
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "WordFunc.nsh"

!ifndef VERSION
  !define VERSION "0.0.0"
!endif
Name "UPLINKO Retail OS"
; the window's title and buttons in the shop's own words (NSIS's Arabic says «تنصيب» and «الرجاء الانتظار»)
Caption "تسطيب UPLINKO Retail OS"
InstallButtonText "سطّب"
DetailsButtonText "التفاصيل"
SpaceTexts "المساحة اللي محتاجها: " "المساحة الفاضية: "
OutFile "${OUTFILE}"
; the place; .onInit puts the best one for this PC here
InstallDir "C:\UPLINKO"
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

!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\UPLINKO Retail OS"
; where the place and the data are, kept after an uninstall so installing again finds the shop's data
!define APP_KEY "Software\UPLINKO\Retail OS"
!define PROG_NAME "Retail OS"
!define DATA_NAME "Retail OS Data"
; a place every part of the program reads the same way (PostgreSQL, the services, PowerShell): plain letters, digits, a few marks
!define PLACE_CHARS "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 _-.\"
!define PS '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File'
; Microsoft's WebView2 runtime, the engine of the program's own window

Var OldProg   ; the program folder of the installation already on this PC, or ""
Var OldData   ; the data that installation (or a first version) runs on, or ""
Var Note      ; what the place page says about this PC
Var ProgDir   ; <place>\Retail OS
Var DataDir   ; <place>\Retail OS Data

!define MUI_ICON "${STAGE}/payload/setup/uplinko.ico"
!define MUI_UNICON "${STAGE}/payload/setup/uplinko.ico"
!define MUI_ABORTWARNING
!define MUI_ABORTWARNING_TEXT "متأكد إنك عايز توقّف التسطيب؟"
; the first and last pages in the shop's own words, with UPLINKO's mark beside them (NSIS's own Arabic there is formal)
!define MUI_WELCOMEFINISHPAGE_BITMAP "${STAGE}/wizard.bmp"
!define MUI_WELCOMEPAGE_TITLE "تسطيب UPLINKO Retail OS"
!define MUI_WELCOMEPAGE_TEXT "هنسطّب البرنامج على الجهاز ده. بيشتغل من غير نت، وبيانات المحل بتفضل على الجهاز.$\r$\n$\r$\nلو فيه برامج مفتوحة اقفلها الأول.$\r$\n$\r$\nدوس «التالي» عشان تكمّل."
!define MUI_FINISHPAGE_TITLE "البرنامج اتسطّب"
!define MUI_FINISHPAGE_TEXT "UPLINKO Retail OS جاهز، وأيقونته على سطح المكتب.$\r$\n$\r$\nسيب العلامة اللي تحت، ودوس «إنهاء» والبرنامج يفتح."
; «افتح UPLINKO Retail OS» on the last page opens the program as the person signed in, not as the administrator the installer runs
; as (OpenAsUser below): a window opened as administrator could not be brought back by the desktop icon until a restart
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION OpenAsUser
!define MUI_FINISHPAGE_RUN_TEXT "افتح UPLINKO Retail OS"
!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_HEADER_TEXT "مكان البرنامج وبيانات المحل"
!define MUI_PAGE_HEADER_SUBTEXT "الأحسن بارتشن غير C، عشان البيانات تفضل سليمة لو الويندوز اتسطّب من جديد"
!define MUI_DIRECTORYPAGE_TEXT_TOP "$Note"
!define MUI_DIRECTORYPAGE_TEXT_DESTINATION "المكان (فيه فولدر للبرنامج وفولدر لبيانات المحل)"
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE PlaceLeave
!insertmacro MUI_PAGE_DIRECTORY
!define MUI_PAGE_HEADER_TEXT "اختيارات"
!define MUI_PAGE_HEADER_SUBTEXT "البرنامج يفتح لوحده لما الجهاز يشتغل، ولا تفتحه إنت"
!define MUI_COMPONENTSPAGE_TEXT_TOP "علّم على اللي عايزه، وبعدين دوس «سطّب»."
!define MUI_COMPONENTSPAGE_TEXT_COMPLIST "الاختيارات:"
!define MUI_COMPONENTSPAGE_TEXT_DESCRIPTION_TITLE "الشرح"
!define MUI_COMPONENTSPAGE_TEXT_DESCRIPTION_INFO "وقّف الماوس على أي اختيار تشوف شرحه"
; the list takes the page's width and the explanation goes under it: a long Arabic line was cut at the side
!define MUI_COMPONENTSPAGE_SMALLDESC
!insertmacro MUI_PAGE_COMPONENTS
!define MUI_PAGE_HEADER_TEXT "بيتسطّب"
!define MUI_PAGE_HEADER_SUBTEXT "استنى شوية لحد ما UPLINKO Retail OS يتسطّب."
!define MUI_INSTFILESPAGE_FINISHHEADER_TEXT "خلص التسطيب"
!define MUI_INSTFILESPAGE_FINISHHEADER_SUBTEXT "البرنامج اتسطّب، دوس «التالي»."
!define MUI_INSTFILESPAGE_ABORTHEADER_TEXT "التسطيب اتوقف"
!define MUI_INSTFILESPAGE_ABORTHEADER_SUBTEXT "البرنامج ماتسطّبش."
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
; Arabic only, on every Windows: with English beside it, an English Windows got English pages and the Arabic lines in them backwards
; (the pages are laid out right to left only in Arabic)
!insertmacro MUI_LANGUAGE "Arabic"

!define NOTE_NEW "هنا فولدر للبرنامج وفولدر لبيانات المحل. لو الويندوز اتسطّب من جديد، سطّب في نفس المكان والبرنامج هيكمّل على بياناته."
!define NOTE_FOUND "لقينا هنا بيانات محل من قبل كده. البرنامج هيتسطّب هنا ويكمّل عليها زي ما هي، بالتفعيل."

Function .onInit
  ; one installer at a time: Windows takes about a minute to check a file this size before it asks for permission, and a second
  ; double-click meanwhile started a second installer
  System::Call 'kernel32::CreateMutex(p 0, i 0, t "UPLINKO-RetailOS-Setup") p .r0 ?e'
  Pop $1
  ${If} $1 == 183
    MessageBox MB_ICONINFORMATION "التسطيب شغال بالفعل في شباك تاني."
    Abort
  ${EndIf}
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "البرنامج محتاج ويندوز 10 أو 11 نسخة 64 بت."
    Abort
  ${EndIf}
  SetRegView 64
  StrCpy $OldProg ""
  StrCpy $OldData ""
  ; where the first versions kept the shop's data
  ReadEnvStr $R0 "ProgramData"
  StrCpy $R0 "$R0\UPLINKO\RetailOS"
  ReadRegStr $R1 HKLM "${UNINST_KEY}" "InstallLocation"
  ReadRegStr $R2 HKLM "${APP_KEY}" "Place"
  ReadRegStr $R3 HKLM "${APP_KEY}" "DataDir"

  ; 1. the program is installed: an update where it is, or a move to another place
  ${If} $R1 != ""
  ${AndIf} ${FileExists} "$R1\setup\install.ps1"
    StrCpy $OldProg $R1
    ${If} $R2 != ""
    ${AndIf} $R3 != ""
      StrCpy $OldData $R3
      StrCpy $INSTDIR $R2
      StrCpy $Note "البرنامج متسطّب هنا. سيبه في نفس المكان عشان يتحدّث، أو اختار مكان تاني وهننقل البرنامج وبيانات المحل كلها ليه."
      Return
    ${EndIf}
    ; a first version: both move to the place picked here
    StrCpy $OldData $R0
    Call SuggestPlace
    StrCpy $Note "البرنامج دلوقتي على C وبياناته في C:\ProgramData. هننقلهم للمكان ده، والنسخة القديمة من البيانات هتفضل محفوظة على C زي ما هي."
    Return
  ${EndIf}

  ; 2. no program, but the shop's data is here: the program was removed, or Windows was installed again
  ${If} $R2 != ""
  ${AndIf} ${FileExists} "$R2\${DATA_NAME}\config.env"
    StrCpy $INSTDIR $R2
    StrCpy $Note "${NOTE_FOUND}"
    Return
  ${EndIf}
  Call FindData
  ${If} $R9 != ""
    StrCpy $INSTDIR $R9
    StrCpy $Note "${NOTE_FOUND}"
    Return
  ${EndIf}
  ${If} ${FileExists} "$R0\config.env"
    StrCpy $OldData $R0
    Call SuggestPlace
    StrCpy $Note "لقينا بيانات محل من نسخة قديمة على C. هننقلها للمكان ده والبرنامج هيكمّل عليها، والنسخة القديمة هتفضل محفوظة زي ما هي."
    Return
  ${EndIf}

  ; 3. a new PC
  Call SuggestPlace
  StrCpy $Note "${NOTE_NEW}"
FunctionEnd

; the shop's data at <drive>:\UPLINKO on any hard drive of this PC: $R9 = that place, or ""
Function FindData
  StrCpy $R9 ""
  StrCpy $R5 0
  ${Do}
    StrCpy $R6 "CDEFGHIJKLMNOPQRSTUVWXYZ" 1 $R5
    ${If} $R6 == ""
      ${ExitDo}
    ${EndIf}
    System::Call 'kernel32::GetDriveTypeW(w "$R6:\") i .R7'
    ${If} $R7 == 3
    ${AndIf} ${FileExists} "$R6:\UPLINKO\${DATA_NAME}\config.env"
      StrCpy $R9 "$R6:\UPLINKO"
      ${ExitDo}
    ${EndIf}
    IntOp $R5 $R5 + 1
  ${Loop}
FunctionEnd

; the first hard drive that is not Windows' own, NTFS, with room to grow (5 GB free); else the drive Windows is on
Function SuggestPlace
  StrCpy $R8 $WINDIR 1
  StrCpy $R5 0
  ${Do}
    StrCpy $R6 "DEFGHIJKLMNOPQRSTUVWXYZ" 1 $R5
    ${If} $R6 == ""
      ${ExitDo}
    ${EndIf}
    ${If} $R6 != $R8
      Push "$R6:\"
      Call DriveProblem
      ${If} $0 == ""
        ${DriveSpace} "$R6:\" "/D=F /S=M" $R7
        ${If} $R7 >= 5120
          StrCpy $INSTDIR "$R6:\UPLINKO"
          Return
        ${EndIf}
      ${EndIf}
    ${EndIf}
    IntOp $R5 $R5 + 1
  ${Loop}
  StrCpy $INSTDIR "$R8:\UPLINKO"
FunctionEnd

; is the drive on the stack a home for the shop's data: a hard drive inside the PC (not a flash drive, a CD or the network),
; formatted NTFS (the only one that can lock the data to the system)? $0 = "" when it is, else why not, in the owner's words
Function DriveProblem
  Exch $1
  StrCpy $0 ""
  System::Call 'kernel32::GetDriveTypeW(w r1) i .r2'
  ${If} $2 != 3
    StrCpy $0 "البارتشن ده مش من الهارد اللي جوه الجهاز (فلاشة أو CD أو شبكة). اختار بارتشن من الهارد، زي C أو D."
  ${Else}
    System::Call 'kernel32::GetVolumeInformationW(w r1, i 0, i 0, i 0, i 0, i 0, w .r3, i ${NSIS_MAX_STRLEN}) i .r2'
    ${If} $3 == ""
      StrCpy $0 "البارتشن ده مقفول أو مش جاهز دلوقتي. اختار بارتشن تاني، زي C أو D."
    ${ElseIf} $3 != "NTFS"
    ${AndIf} $3 != "ReFS"
      StrCpy $0 "البارتشن ده متفرمت $3 ومش بيقدر يقفل بيانات المحل على الجهاز. اختار بارتشن NTFS، زي C أو D."
    ${EndIf}
  ${EndIf}
  Pop $1
FunctionEnd

; $0 = "" when the place is written in characters every part of the program reads the same way, else the one that is not
Function PlaceChars
  StrCpy $0 ""
  StrCpy $4 ""
  StrCpy $1 2
  ${Do}
    StrCpy $2 $INSTDIR 1 $1
    ${If} $2 == ""
      ; a name ending in a dot or a space is not the name Windows keeps
      ${If} $4 == "."
      ${OrIf} $4 == " "
        StrCpy $0 $4
      ${EndIf}
      ${ExitDo}
    ${EndIf}
    StrCpy $3 0
    ${Do}
      StrCpy $5 "${PLACE_CHARS}" 1 $3
      ${If} $5 == ""
        StrCpy $0 $2
        Return
      ${EndIf}
      ${If} $5 S== $2
        ${ExitDo}
      ${EndIf}
      IntOp $3 $3 + 1
    ${Loop}
    ${If} $2 == "."
    ${AndIf} $4 == "."
      StrCpy $0 ".."
      Return
    ${EndIf}
    ${If} $2 == "\"
      ${If} $4 == "."
      ${OrIf} $4 == " "
      ${OrIf} $4 == "\"
        StrCpy $0 $4
        Return
      ${EndIf}
    ${EndIf}
    StrCpy $4 $2
    IntOp $1 $1 + 1
  ${Loop}
FunctionEnd

; the place is the program's alone (it is locked to the system): $0 = the first thing in it that is not ours, or ""
Function PlaceForeign
  StrCpy $0 ""
  FindFirst $1 $2 "$INSTDIR\*"
  ${Do}
    ${If} $2 == ""
      ${ExitDo}
    ${EndIf}
    ${If} $2 != "."
    ${AndIf} $2 != ".."
    ${AndIf} $2 != "${PROG_NAME}"
    ${AndIf} $2 != "${DATA_NAME}"
    ${AndIf} $2 != "desktop.ini"
    ${AndIf} $2 != "Thumbs.db"
      StrCpy $0 $2
      ${ExitDo}
    ${EndIf}
    FindNext $1 $2
  ${Loop}
  FindClose $1
FunctionEnd

; the first line of the file on the stack, without its line ending: $0 ("" when there is no such file)
Function FirstLine
  Exch $1
  StrCpy $0 ""
  ClearErrors
  FileOpen $2 $1 r
  ${IfNot} ${Errors}
    FileRead $2 $0
    FileClose $2
    ${Do}
      StrCpy $3 $0 1 -1
      ${If} $3 == "$\r"
      ${OrIf} $3 == "$\n"
      ${OrIf} $3 == " "
        StrCpy $0 $0 -1
      ${Else}
        ${ExitDo}
      ${EndIf}
    ${Loop}
  ${EndIf}
  Pop $1
FunctionEnd

; is $INSTDIR the folder on the stack, or inside it? $0 = 1 or 0
Function PlaceInside
  Exch $1
  StrCpy $0 0
  StrLen $2 $1
  StrCpy $3 $INSTDIR $2
  ${If} $3 == $1
    StrCpy $3 $INSTDIR 1 $2
    ${If} $3 == ""
    ${OrIf} $3 == "\"
      StrCpy $0 1
    ${EndIf}
  ${EndIf}
  Pop $1
FunctionEnd

Function PlaceLeave
  StrCpy $R0 $INSTDIR 1 -1
  ${If} $R0 == "\"
    StrCpy $INSTDIR $INSTDIR -1
  ${EndIf}
  StrCpy $R0 $INSTDIR 1 1
  StrCpy $R1 $INSTDIR 1 2
  StrLen $R2 $INSTDIR
  ${If} $R0 != ":"
  ${OrIf} $R1 != "\"
  ${OrIf} $R2 < 4
    MessageBox MB_ICONEXCLAMATION "اختار فولدر جوه بارتشن، زي D:\UPLINKO."
    Abort
  ${EndIf}
  ${If} $R2 > 80
    MessageBox MB_ICONEXCLAMATION "اسم المكان طويل أوي. اختار مكان أقصر، زي D:\UPLINKO."
    Abort
  ${EndIf}
  Call PlaceChars
  ${If} $0 != ""
    MessageBox MB_ICONEXCLAMATION "اسم المكان لازم يبقى بحروف إنجليزي وأرقام بس، زي D:\UPLINKO.$\r$\nالجزء «$0» مينفعش."
    Abort
  ${EndIf}
  StrCpy $R3 $INSTDIR 3
  StrCpy $R9 $INSTDIR 2
  Push $R3
  Call DriveProblem
  ${If} $0 != ""
    MessageBox MB_ICONEXCLAMATION "$0"
    Abort
  ${EndIf}
  Push $WINDIR
  Call PlaceInside
  ${If} $0 == 1
    MessageBox MB_ICONEXCLAMATION "مينفعش جوه فولدر الويندوز. اختار مكان زي $R9\UPLINKO."
    Abort
  ${EndIf}
  ${DriveSpace} $R3 "/D=F /S=M" $R4
  ${If} $R4 < 2048
    MessageBox MB_ICONEXCLAMATION "المساحة الفاضية على $R3 هي $R4 ميجا بس، والبرنامج وبيانات المحل محتاجين 2 جيجا على الأقل. اختار بارتشن تاني أو فضّي مساحة."
    Abort
  ${EndIf}
  Call PlaceForeign
  ${If} $0 != ""
    MessageBox MB_ICONEXCLAMATION "الفولدر ده فيه حاجات تانية، زي «$0». البرنامج بيقفل المكان بتاعه على الجهاز، فاختار فولدر جديد أو فاضي، زي $R9\UPLINKO."
    Abort
  ${EndIf}
  ${If} $OldProg != ""
    Push $OldProg
    Call PlaceInside
    ${If} $0 == 1
      MessageBox MB_ICONEXCLAMATION "اختار مكان برّه فولدر البرنامج الحالي، زي $R9\UPLINKO."
      Abort
    ${EndIf}
  ${EndIf}
  ${If} $OldData != ""
    Push $OldData
    Call PlaceInside
    ${If} $0 == 1
      MessageBox MB_ICONEXCLAMATION "اختار مكان برّه فولدر البيانات الحالي، زي $R9\UPLINKO."
      Abort
    ${EndIf}
  ${EndIf}

  ; the data this install will run on: the one at the place, or the one that moves there
  StrCpy $R5 ""
  ${If} ${FileExists} "$INSTDIR\${DATA_NAME}\config.env"
    StrCpy $R5 "$INSTDIR\${DATA_NAME}"
    ${If} $OldProg != ""
    ${AndIf} $R5 != $OldData
      ; the program runs on other data right now: switching to that would put old sales in front of the cashier. The one exception
      ; is a copy of this very data that an install cut short already made (it says where it came from)
      Push "$R5\moved-from.txt"
      Call FirstLine
      ${If} $0 != $OldData
        MessageBox MB_ICONEXCLAMATION "في المكان ده بيانات محل تانية غير اللي البرنامج شغال عليها دلوقتي. اختار مكان تاني."
        Abort
      ${EndIf}
    ${EndIf}
    ${If} $OldProg == ""
    ${AndIf} $OldData != ""
      ${If} ${Cmd} `MessageBox MB_YESNO|MB_ICONQUESTION "في المكان ده بيانات محل متسطّبة قبل كده، والبرنامج هيكمّل عليها. البيانات القديمة اللي على C هتفضل مكانها زي ما هي.$\r$\nتكمّل؟" IDNO`
        Abort
      ${EndIf}
    ${EndIf}
  ${ElseIf} $OldData != ""
  ${AndIf} ${FileExists} "$OldData\config.env"
    StrCpy $R5 $OldData
  ${EndIf}
  ; data that a newer version already ran on is never handed to an older one
  ${If} $R5 != ""
    Push "$R5\version.txt"
    Call FirstLine
    ${If} $0 != ""
      ${VersionCompare} $0 "${VERSION}" $R8
      ${If} $R8 == 1
        MessageBox MB_ICONSTOP "بيانات المحل دي اتشغّلت قبل كده على نسخة أحدث من البرنامج ($0)، والنسخة اللي بتسطّبها ${VERSION}. نزّل آخر نسخة وسطّبها."
        Abort
      ${EndIf}
    ${EndIf}
  ${EndIf}
FunctionEnd

Section "UPLINKO Retail OS" SecMain
  SectionIn RO
  SetShellVarContext all
  SetRegView 64
  StrCpy $ProgDir "$INSTDIR\${PROG_NAME}"
  StrCpy $DataDir "$INSTDIR\${DATA_NAME}"
  ; what runs stops before its files are replaced (an update) or before it moves
  ${If} $OldProg != ""
  ${AndIf} ${FileExists} "$OldProg\setup\stop.ps1"
    nsExec::ExecToLog '${PS} "$OldProg\setup\stop.ps1"'
  ${EndIf}
  ; made again below when its box is ticked
  Delete "$SMSTARTUP\UPLINKO Retail OS.lnk"
  SetOutPath "$ProgDir"
  File /r "${STAGE}/payload/*"
  ; PostgreSQL's Windows build needs Microsoft's VC++ runtime: silent, and it skips itself when a newer one is there
  ${If} ${FileExists} "$ProgDir\setup\vc_redist.x64.exe"
    DetailPrint "بيتأكد من مكتبات ويندوز المطلوبة…"
    ExecWait '"$ProgDir\setup\vc_redist.x64.exe" /install /quiet /norestart' $1
  ${EndIf}
  ; the program's own window carries its WebView2 engine (<program>\webview2): nothing to download, it opens with no internet and no
  ; Edge. (Up to 0.40 a small installer downloaded the engine here, so a PC with no internet ended up in Edge instead of the window.)
  ${If} ${FileExists} "$ProgDir\webview2\msedgewebview2.exe"
    DetailPrint "محرك شباك البرنامج جاهز جوه البرنامج نفسه، من غير نت"
  ${EndIf}
  StrCpy $1 ""
  ${If} $OldData != ""
  ${AndIf} $OldData != $DataDir
  ${AndIfNot} ${FileExists} "$DataDir\config.env"
  ${AndIf} ${FileExists} "$OldData\config.env"
    StrCpy $1 '-MoveFrom "$OldData"'
    DetailPrint "بينقل بيانات المحل للمكان الجديد… (لو فيها نسخ احتياطية كتير ممكن ياخد كام دقيقة)"
  ${EndIf}
  DetailPrint "بيجهّز قاعدة البيانات والخدمات… (المرة الأولى بتاخد دقيقة أو اتنين)"
  nsExec::ExecToLog '${PS} "$ProgDir\setup\install.ps1" -InstallDir "$ProgDir" -DataDir "$DataDir" $1'
  Pop $0
  ${If} $0 != "0"
    MessageBox MB_ICONSTOP "التسطيب ماكملش. التفاصيل في:$\r$\n$DataDir\logs\install.log"
    Abort
  ${EndIf}
  ; the program moved: its old folder goes (the data never lives inside it)
  ${If} $OldProg != ""
  ${AndIf} $OldProg != $ProgDir
    RMDir /r "$OldProg"
    ${GetParent} "$OldProg" $2
    RMDir "$2"
  ${EndIf}
  WriteUninstaller "$ProgDir\uninstall.exe"
  CreateDirectory "$SMPROGRAMS\UPLINKO"
!ifdef HAVE_SHELL
  CreateShortcut "$SMPROGRAMS\UPLINKO\UPLINKO Retail OS.lnk" "$ProgDir\launcher\UPLINKO.exe" "" "$ProgDir\setup\uplinko.ico"
  CreateShortcut "$DESKTOP\UPLINKO Retail OS.lnk" "$ProgDir\launcher\UPLINKO.exe" "" "$ProgDir\setup\uplinko.ico"
!else
  CreateShortcut "$SMPROGRAMS\UPLINKO\UPLINKO Retail OS.lnk" "$SYSDIR\wscript.exe" '"$ProgDir\launcher\open.vbs"' "$ProgDir\setup\uplinko.ico"
  CreateShortcut "$DESKTOP\UPLINKO Retail OS.lnk" "$SYSDIR\wscript.exe" '"$ProgDir\launcher\open.vbs"' "$ProgDir\setup\uplinko.ico"
!endif
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayName" "UPLINKO Retail OS"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINST_KEY}" "Publisher" "UPLINKO"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayIcon" "$ProgDir\setup\uplinko.ico"
  WriteRegStr HKLM "${UNINST_KEY}" "InstallLocation" "$ProgDir"
  WriteRegStr HKLM "${UNINST_KEY}" "UninstallString" '"$ProgDir\uninstall.exe"'
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoRepair" 1
  WriteRegStr HKLM "${APP_KEY}" "Place" "$INSTDIR"
  WriteRegStr HKLM "${APP_KEY}" "ProgramDir" "$ProgDir"
  WriteRegStr HKLM "${APP_KEY}" "DataDir" "$DataDir"
  WriteRegStr HKLM "${APP_KEY}" "Version" "${VERSION}"
SectionEnd

; a shop's PC is switched on in the morning: the program is in front of the cashier by itself. Unticked on the components page = not created.
Section "افتحه مع تشغيل الجهاز" SecAuto
  SetShellVarContext all
!ifdef HAVE_SHELL
  CreateShortcut "$SMSTARTUP\UPLINKO Retail OS.lnk" "$ProgDir\launcher\UPLINKO.exe" "" "$ProgDir\setup\uplinko.ico"
!else
  CreateShortcut "$SMSTARTUP\UPLINKO Retail OS.lnk" "$SYSDIR\wscript.exe" '"$ProgDir\launcher\open.vbs"' "$ProgDir\setup\uplinko.ico"
!endif
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecMain} "البرنامج نفسه، وقاعدة البيانات، والنسخ الاحتياطية. لازم."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecAuto} "كل ما الجهاز يشتغل الصبح، البرنامج يفتح لوحده قدام الكاشير."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

; the installer runs as administrator, so a program it starts would too. Explorer (already running as the person signed in) opens it
; instead, the way the desktop icon does. A program run as administrator could not be brought back by a click on its icon.
Function OpenAsUser
  ; the installer is in front now: it lets the program it opens come to the front too (ASFW_ANY), or Windows keeps the new window
  ; behind the folder the installer was started from, with a taskbar button that does not even flash
  System::Call 'user32::AllowSetForegroundWindow(i -1)'
!ifdef HAVE_SHELL
  Exec '"$WINDIR\explorer.exe" "$ProgDir\launcher\UPLINKO.exe"'
!else
  Exec '"$WINDIR\explorer.exe" "$ProgDir\launcher\open.vbs"'
!endif
FunctionEnd

Section "Uninstall"
  SetShellVarContext all
  SetRegView 64
  ReadRegStr $1 HKLM "${APP_KEY}" "DataDir"
  ${If} $1 == ""
    ReadEnvStr $1 "ProgramData"
    StrCpy $1 "$1\UPLINKO\RetailOS"
  ${EndIf}
  nsExec::ExecToLog '${PS} "$INSTDIR\setup\uninstall.ps1" -InstallDir "$INSTDIR"'
  Delete "$DESKTOP\UPLINKO Retail OS.lnk"
  Delete "$SMSTARTUP\UPLINKO Retail OS.lnk"
  RMDir /r "$SMPROGRAMS\UPLINKO"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKLM "${UNINST_KEY}"
  ; ${APP_KEY} stays: installing again offers the same place and carries on with the data
  MessageBox MB_ICONINFORMATION "البرنامج اتشال. بيانات المحل والنسخ الاحتياطية لسه موجودة في:$\r$\n$1$\r$\nلو هتسطّبه تاني اختار نفس المكان وهيكمّل عليها."
SectionEnd

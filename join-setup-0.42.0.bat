@echo off
rem UPLINKO Retail OS 0.42.0: joins the 4 parts of the installer into one file and checks it (GitHub takes no file over 100 MB)
cd /d "%~dp0"
set OUT=UPLINKO-Retail-OS-Setup-0.42.0.exe
for %%P in (1 2 3 4) do if not exist "%OUT%.part%%P" (
  echo Missing: %OUT%.part%%P
  echo Download all 4 parts into this same folder, then run this file again.
  pause
  exit /b 1
)
echo Joining the 4 parts...
copy /b "%OUT%.part1"+"%OUT%.part2"+"%OUT%.part3"+"%OUT%.part4" "%OUT%" >nul
echo Checking the file...
certutil -hashfile "%OUT%" SHA256 | findstr /i /c:"348ae9a3b5c10f237a75280bea02bbdf68fd6a7f2c11b3de77abd0fedb72895b" >nul
if errorlevel 1 (
  del "%OUT%" 2>nul
  echo The joined file is NOT right. Download the 4 parts again.
  pause
  exit /b 1
)
echo.
echo Done. %OUT% is ready and checked. You can delete the 4 parts now.
echo.
echo When you start it, Windows checks a file this big for about a minute before it asks
echo for permission. Only the mouse pointer turns meanwhile: start it ONCE and wait.
echo.
choice /c YN /m "Start the installer now"
if errorlevel 2 exit /b 0
start "" "%OUT%"

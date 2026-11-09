@echo off
rem UPLINKO Retail OS 0.44.1: joins the 4 parts of the installer into one file and checks it (GitHub takes no file over 100 MB)
cd /d "%~dp0"
set OUT=UPLINKO-Retail-OS-Setup-0.44.1.exe
for %%P in (1 2 3 4) do if not exist "%OUT%.part%%P" (
  echo Missing: %OUT%.part%%P
  echo Download all 4 parts into this same folder, then run this file again.
  pause
  exit /b 1
)
echo Joining the 4 parts...
copy /b "%OUT%.part1"+"%OUT%.part2"+"%OUT%.part3"+"%OUT%.part4" "%OUT%" >nul
echo Checking the file...
certutil -hashfile "%OUT%" SHA256 | findstr /i /c:"cf0b00f9ec8019af330f7aeb77a29ecd098aba412c4d1c4a60bc2dd5c01382f7" >nul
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

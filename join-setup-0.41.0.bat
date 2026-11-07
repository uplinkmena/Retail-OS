@echo off
rem UPLINKO Retail OS 0.41.0: joins the 4 parts of the installer into one file and checks it (GitHub takes no file over 100 MB)
cd /d "%~dp0"
set OUT=UPLINKO-Retail-OS-Setup-0.41.0.exe
for %%P in (1 2 3 4) do if not exist "%OUT%.part%%P" (
  echo Missing: %OUT%.part%%P
  echo Download all 4 parts into this same folder, then run this file again.
  pause
  exit /b 1
)
echo Joining the 4 parts...
copy /b "%OUT%.part1"+"%OUT%.part2"+"%OUT%.part3"+"%OUT%.part4" "%OUT%" >nul
echo Checking the file...
certutil -hashfile "%OUT%" SHA256 | findstr /i /c:"ded7450ce0dbccfa7deaad633a0a7af5a0010237d0619e47c17c9ea2c3c080b7" >nul
if errorlevel 1 (
  del "%OUT%" 2>nul
  echo The joined file is NOT right. Download the 4 parts again.
  pause
  exit /b 1
)
echo.
echo Done. %OUT% is ready and checked.
echo You can delete the 4 parts now.
pause

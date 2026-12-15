@echo off
setlocal
set "EXE_PATH=%~dp0dist\Manzouma-Word-Helper.exe"

if not exist "%EXE_PATH%" (
  echo [ERROR] File not found: "%EXE_PATH%"
  echo Run "npm run build:word-helper" first.
  pause
  exit /b 1
)

echo Registering manzouma:// protocol to native Win7+ Helper:
echo "%EXE_PATH%"

reg add "HKCU\Software\Classes\manzouma" /ve /d "URL:Manzouma RIS Word Helper Protocol" /f >nul
reg add "HKCU\Software\Classes\manzouma" /v "URL Protocol" /d "" /f >nul
reg add "HKCU\Software\Classes\manzouma\DefaultIcon" /ve /d "\"%EXE_PATH%\",0" /f >nul
reg add "HKCU\Software\Classes\manzouma\shell\open\command" /ve /d "\"%EXE_PATH%\" \"%%1\"" /f >nul

reg add "HKLM\Software\Classes\manzouma" /ve /d "URL:Manzouma RIS Word Helper Protocol" /f >nul 2>&1
reg add "HKLM\Software\Classes\manzouma" /v "URL Protocol" /d "" /f >nul 2>&1
reg add "HKLM\Software\Classes\manzouma\DefaultIcon" /ve /d "\"%EXE_PATH%\",0" /f >nul 2>&1
reg add "HKLM\Software\Classes\manzouma\shell\open\command" /ve /d "\"%EXE_PATH%\" \"%%1\"" /f >nul 2>&1

echo.
echo [OK] Done! Next time you click "Open in Word", the fast native helper will launch.
pause

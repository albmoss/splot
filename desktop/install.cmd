@echo off
setlocal
set "ROOT=%~dp0"
set "DEST=%LOCALAPPDATA%\notatki-desk"
call "%ROOT%build.cmd" || exit /b 1

if not exist "%DEST%" mkdir "%DEST%"
taskkill /im notatki-desk.exe /f >nul 2>&1
copy /y "%ROOT%bin\*" "%DEST%\" >nul || exit /b 1

reg add "HKCU\Software\Classes\notatki-desk" /ve /t REG_SZ /d "URL:Notatki" /f >nul || exit /b 1
reg add "HKCU\Software\Classes\notatki-desk" /v "URL Protocol" /t REG_SZ /d "" /f >nul || exit /b 1
reg add "HKCU\Software\Classes\notatki-desk\DefaultIcon" /ve /t REG_SZ /d "\"%DEST%\app.ico\"" /f >nul || exit /b 1
reg add "HKCU\Software\Classes\notatki-desk\shell\open\command" /ve /t REG_SZ /d "\"%DEST%\notatki-desk.exe\" \"%%1\"" /f >nul || exit /b 1

reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v notatki-desk /t REG_SZ /d "\"%DEST%\notatki-desk.exe\"" /f >nul || exit /b 1
start "" "%DEST%\notatki-desk.exe"
echo Installed to %DEST%, registered protocol notatki-desk:// and autostart.

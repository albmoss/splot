@echo off
setlocal
taskkill /im notatki-desk.exe /f >nul 2>&1
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v notatki-desk /f >nul 2>&1
reg delete "HKCU\Software\Classes\notatki-desk" /f >nul 2>&1
if exist "%LOCALAPPDATA%\notatki-desk" rmdir /s /q "%LOCALAPPDATA%\notatki-desk"
echo Removed.

@echo off
setlocal
set "ROOT=%~dp0"
set "VER=1.0.4314.35"
set "PKG=%ROOT%packages\Microsoft.Web.WebView2.%VER%"
set "BIN=%ROOT%bin"
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" (
    echo 64-bit .NET Framework 4.x csc.exe not found under %WINDIR%\Microsoft.NET.
    exit /b 1
)

if not exist "%PKG%\lib\net462\Microsoft.Web.WebView2.WinForms.dll" (
    if not exist "%PKG%" mkdir "%PKG%"
    curl.exe -fsSL -o "%PKG%\wv2.nupkg" "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/%VER%/microsoft.web.webview2.%VER%.nupkg" || exit /b 1
    "%SystemRoot%\System32\tar.exe" -C "%PKG%" -xf "%PKG%\wv2.nupkg" lib/net462/Microsoft.Web.WebView2.Core.dll lib/net462/Microsoft.Web.WebView2.WinForms.dll runtimes/win-x64/native/WebView2Loader.dll || exit /b 1
)

if not exist "%BIN%" mkdir "%BIN%"
copy /y "%PKG%\lib\net462\Microsoft.Web.WebView2.Core.dll" "%BIN%\" >nul || exit /b 1
copy /y "%PKG%\lib\net462\Microsoft.Web.WebView2.WinForms.dll" "%BIN%\" >nul || exit /b 1
copy /y "%PKG%\runtimes\win-x64\native\WebView2Loader.dll" "%BIN%\" >nul || exit /b 1
copy /y "%ROOT%app.config" "%BIN%\notatki-desk.exe.config" >nul || exit /b 1
copy /y "%ROOT%app.ico" "%BIN%\app.ico" >nul || exit /b 1

"%CSC%" /nologo /platform:x64 /target:winexe /optimize+ /win32icon:"%ROOT%app.ico" /win32manifest:"%ROOT%app.manifest" /out:"%BIN%\notatki-desk.exe" ^
    /r:System.Core.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Web.Extensions.dll ^
    /r:"%BIN%\Microsoft.Web.WebView2.Core.dll" /r:"%BIN%\Microsoft.Web.WebView2.WinForms.dll" ^
    "%ROOT%NotatkiDesk.cs" || exit /b 1
echo Built %BIN%\notatki-desk.exe

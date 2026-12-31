@echo off
rem Installs or updates TCG Price Checker from the latest GitHub release.
rem It only writes to the folder below, and never needs administrator rights.
setlocal
set "URL=https://github.com/robostrike/Chrome_Extension_TCG_Check/releases/latest/download/tcg-price-checker.zip"
set "DEST=%LOCALAPPDATA%\TCG Price Checker"
set "WORK=%TEMP%\tcg-price-checker-%RANDOM%%RANDOM%"
set "NEW=%WORK%\tcg-price-checker"
set "SYS=%SystemRoot%\System32"
set "UPDATE="
if exist "%DEST%\manifest.json" set "UPDATE=1"

echo.
echo   TCG Price Checker
echo   -----------------
echo   Downloading the latest version...
mkdir "%WORK%" || goto failed
"%SYS%\curl.exe" -fsSL --retry 2 -o "%WORK%\app.zip" "%URL%" || goto failed
"%SYS%\tar.exe" -xf "%WORK%\app.zip" -C "%WORK%" || goto failed
if not exist "%NEW%\manifest.json" goto failed

rem Makes the folder match the new version, removing files it no longer uses.
"%SYS%\robocopy.exe" "%NEW%" "%DEST%" /MIR /R:2 /W:1 /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto failed
rmdir /s /q "%WORK%"

if defined UPDATE goto updated
<nul set /p "=%DEST%" | "%SYS%\clip.exe"
echo   Downloaded to: %DEST%
echo   (That folder is copied, ready to paste.)
echo.
echo   Finish in Chrome. You only do this once:
echo     1. Type chrome://extensions in the address bar and press Enter.
echo     2. Turn on "Developer mode" at the top right.
echo     3. Click "Load unpacked".
echo     4. Paste the folder into the "Folder" box, then click "Select Folder".
echo.
echo   Keep the folder: Chrome runs the extension from it.
goto done

:updated
echo   Updated. Your stores and settings are kept.
echo.
echo   Last step: type chrome://extensions in Chrome's address bar,
echo   then press the round Reload arrow on TCG Price Checker.
goto done

:failed
echo.
echo   Something went wrong, so the installation did not finish.
echo   Check your internet connection and run this again.
if exist "%WORK%" rmdir /s /q "%WORK%"
echo.
pause
exit /b 1

:done
echo.
pause
exit /b 0

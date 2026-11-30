@echo off
REM Downloads the newest web version of the Nexus app into gipsy_hub\web.
REM The hub then hands it to Safari on your iPhone/iPad (Add to Home Screen).
REM Run it again any time to update. Restart the hub afterwards.
REM (Older builds were called Gipsy-Web.zip; that name is tried if Nexus-Web.zip isn't there yet.)
cd /d "%~dp0"
set BASE=https://github.com/jnguyen-tech/gipsy/releases/download/web-app
echo Downloading the Nexus web app ...
powershell -NoProfile -Command "$ErrorActionPreference='Stop'; try { Invoke-WebRequest -UseBasicParsing '%BASE%/Nexus-Web.zip' -OutFile Nexus-Web.zip } catch { Invoke-WebRequest -UseBasicParsing '%BASE%/Gipsy-Web.zip' -OutFile Nexus-Web.zip }" || goto :fail
if exist web rmdir /s /q web
powershell -NoProfile -Command "$ErrorActionPreference='Stop'; Expand-Archive Nexus-Web.zip -DestinationPath web" || goto :fail
del Nexus-Web.zip
echo.
echo Done. Restart the hub (close its window, then run start_hub.bat).
echo Then follow "Use Gipsy on iPhone and iPad" in docs\WEB-APP.md.
pause
exit /b 0
:fail
echo Download failed. Check the "Nexus web app" run on the repo's Actions tab
echo finished, or download Nexus-Web.zip by hand and unzip it into gipsy_hub\web.
pause
exit /b 1

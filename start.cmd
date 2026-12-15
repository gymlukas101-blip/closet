@echo off
rem Closet: double-click to start. The first time it installs what it needs (a few minutes).
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is needed: install the LTS version from https://nodejs.org, then double-click this again. & pause & exit /b 1)
if not exist node_modules (
  echo Installing, one time only...
  call npm install || (pause & exit /b 1)
  call npx playwright install chromium
)
rem the page opens once the server has had a few seconds to start
start "" /b cmd /c "timeout /t 3 /nobreak >nul & start http://localhost:5190"
node server\main.js
pause

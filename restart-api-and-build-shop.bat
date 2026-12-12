@echo off
REM Restarts ONLY the API process and rebuilds the shop app.
REM
REM demo.mjs start runs `npx tsx server.ts` with no --watch, so the API does not pick up
REM source changes on its own. Killing just the listener on port 3000 leaves cloudflared
REM alone, so the public tunnel URL stays exactly the same.
cd /d "%~dp0"
if exist restart-status.txt del restart-status.txt

echo ==========================================
echo  Stopping the API listening on port 3000
echo ==========================================
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":3000" ^| findstr "LISTENING"') do (
  echo   killing PID %%a
  taskkill /PID %%a /F
)

echo ==========================================
echo  Rebuilding SHOP app
echo ==========================================
call npm run build:shop
if errorlevel 1 goto failed

echo ==========================================
echo  Starting the API again
echo ==========================================
start "Mobler API" cmd /c "node scripts\demo.mjs start"

echo OK> restart-status.txt
echo.
echo  DONE - API restarting, shop app rebuilt.
goto end

:failed
echo FAILED> restart-status.txt
echo.
echo  BUILD FAILED - the API was stopped and NOT restarted.
echo  Read the errors above, then run this file again.

:end
pause

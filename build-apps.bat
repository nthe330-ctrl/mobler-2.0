@echo off
REM Rebuilds the two frontends only. The API runs from source under tsx watch,
REM so it does not need building for local testing.
REM %~dp0 is this file's own folder, so the repo path never has to be typed.
cd /d "%~dp0"
if exist build-status.txt del build-status.txt

echo ==========================================
echo  Building CUSTOMER app...
echo ==========================================
call npm run build:customer
if errorlevel 1 goto failed

echo ==========================================
echo  Building SHOP app...
echo ==========================================
call npm run build:shop
if errorlevel 1 goto failed

echo OK> build-status.txt
echo.
echo ==========================================
echo  BUILD OK - both apps rebuilt.
echo ==========================================
goto end

:failed
echo FAILED> build-status.txt
echo.
echo ==========================================
echo  BUILD FAILED - read the errors above.
echo ==========================================

:end
pause

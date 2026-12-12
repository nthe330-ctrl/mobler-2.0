@echo off
REM ---------------------------------------------------------------
REM  Chay Mobler tu MA NGUON (khong dung ban build cu trong dist).
REM    API      : http://localhost:3000   (tsx, doc thang tu backend/server.ts)
REM    Khach    : http://localhost:5173
REM    Shop     : http://localhost:5174
REM  Dong cua so nay la tat ca cung tat.
REM ---------------------------------------------------------------
cd /d "%~dp0"

echo.
echo === Mobler ===
echo  API   : http://localhost:3000
echo  Khach : http://localhost:5173
echo  Shop  : http://localhost:5174
echo.
echo Dang khoi dong... (Ctrl+C de dung)
echo.

call npm run dev

echo.
echo === Da dung. Xem thong bao loi o tren neu co. ===
pause

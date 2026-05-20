@echo off
title Shailesh Selfbot Runner

echo ====================================
echo Starting Local Lavalink Server (v4)
echo ====================================
start "Lavalink Server" cmd /c "run_lavalink.bat"

echo.
echo ====================================
echo Starting Local AI Captcha Solver (Python)
echo ====================================
start "AI Captcha Solver" cmd /c "run_hcap.bat"

echo.
echo ====================================
echo Starting Node.js Selfbot Dashboard
echo ====================================
node index.js
pause

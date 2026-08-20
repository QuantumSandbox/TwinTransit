@echo off
echo Starting TwinTransit frontend on port 3015...
cd /d "%~dp0frontend"
npm run dev
pause

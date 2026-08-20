@echo off
echo Starting TwinTransit backend on port 8015...
cd /d "%~dp0backend"
python -m uvicorn app:app --host 0.0.0.0 --port 8015
pause

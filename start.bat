@echo off
setlocal
echo === Starting MediCore Services ===

start "MediCore Backend (4000)" cmd /k "cd /d "%~dp0backend" && npm run start"
start "MediCore Analytics (8000)" cmd /k "cd /d "%~dp0python-service" && .venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000"
start "MediCore Frontend (3000)" cmd /k "cd /d "%~dp0frontend" && npm run start"

echo Services launching in separate windows:
echo   Frontend: http://localhost:3000
echo   Backend API Docs: http://localhost:4000/api/docs
echo   Python Analytics Docs: http://localhost:8000/docs
endlocal

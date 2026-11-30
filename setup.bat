@echo off
setlocal
echo === MediCore Setup ===

echo [1/4] Installing backend dependencies & building...
cd /d "%~dp0backend"
call npm install || exit /b 1
call npm run build || exit /b 1
call npm run migrate || exit /b 1
call npm run seed || exit /b 1

echo [2/4] Setting up Python analytics venv...
cd /d "%~dp0python-service"
if not exist ".venv" python -m venv .venv || exit /b 1
call .venv\Scripts\python.exe -m pip install -r requirements.txt || exit /b 1

echo [3/4] Installing frontend dependencies & building...
cd /d "%~dp0frontend"
call npm install || exit /b 1
call npm run build || exit /b 1

echo [4/4] Setup complete! Run start.bat to launch MediCore or test.bat to run all tests.
endlocal

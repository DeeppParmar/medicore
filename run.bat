@echo off
setlocal enabledelayedexpansion
echo === MediCore One-Click Runner ===

where docker >nul 2>&1
if %ERRORLEVEL%==0 (
  docker info >nul 2>&1
  if !ERRORLEVEL!==0 (
    echo [Mode] Docker detected and running. Starting via Docker Compose...
    if not exist "%~dp0.env" (
      copy "%~dp0.env.example" "%~dp0.env" >nul
      echo Created .env from .env.example - update secrets for non-local use.
    )
    docker compose -f "%~dp0docker-compose.yml" up --build
    exit /b !ERRORLEVEL!
  )
)

echo [Mode] Docker not available. Running locally without Docker (PGlite + Uvicorn + Node)...

if not exist "%~dp0backend\dist\index.js" (
  echo [Setup] Building backend...
  pushd "%~dp0backend"
  call npm install || exit /b 1
  call npm run build || exit /b 1
  popd
)

if not exist "%~dp0python-service\.venv\Scripts\python.exe" (
  echo [Setup] Creating Python venv for Uvicorn...
  pushd "%~dp0python-service"
  python -m venv .venv || exit /b 1
  call .venv\Scripts\python.exe -m pip install -r requirements.txt || exit /b 1
  popd
)

if not exist "%~dp0frontend\.next\BUILD_ID" (
  echo [Setup] Building frontend...
  pushd "%~dp0frontend"
  call npm install || exit /b 1
  call npm run build || exit /b 1
  popd
)

echo [DB] Applying migrations and synthetic seed...
pushd "%~dp0backend"
call npm run migrate || exit /b 1
call npm run seed || exit /b 1
popd

echo [Start] Launching Backend (:4000), Python Uvicorn (:8000), and Frontend (:3000)...
start "MediCore Backend (4000)" /D "%~dp0backend" cmd /k "npm run start"
start "MediCore Analytics (8000)" /D "%~dp0python-service" cmd /k ".venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000"
start "MediCore Frontend (3000)" /D "%~dp0frontend" cmd /k "npm run start"

echo Waiting for services to become healthy...
powershell -NoProfile -Command "for ($i=0; $i -lt 15; $i++) { try { $b = Invoke-RestMethod -Uri 'http://localhost:4000/health' -TimeoutSec 2; $p = Invoke-RestMethod -Uri 'http://localhost:8000/health' -TimeoutSec 2; if ($b.status -eq 'ok' -and $p.status -eq 'ok') { Write-Host 'Backend & Python Uvicorn are HEALTHY.'; exit 0 } } catch {}; Start-Sleep -Seconds 1 }; Write-Host 'Services launched; check terminal windows if still starting.'"

echo.
echo   Frontend UI:          http://localhost:3000
echo   Backend Swagger Docs: http://localhost:4000/api/docs
echo   Python Uvicorn Docs:  http://localhost:8000/docs
echo   Stop all services:    stop.bat
endlocal

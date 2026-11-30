@echo off
setlocal
echo === Running MediCore Automated Test Suite ===

echo [1/3] Backend typecheck, build, and Vitest + Supertest...
cd /d "%~dp0backend"
call npm run typecheck || exit /b 1
call npm run build || exit /b 1
call npm test || exit /b 1

echo [2/3] Python FastAPI pytest and benchmark...
cd /d "%~dp0python-service"
call .venv\Scripts\python.exe -m pytest -v || exit /b 1
call .venv\Scripts\python.exe benchmark.py || exit /b 1

echo [3/3] Frontend typecheck and React Testing Library...
cd /d "%~dp0frontend"
call npm run typecheck || exit /b 1
call npm test || exit /b 1

echo === ALL TESTS PASSED ===
endlocal

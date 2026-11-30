@echo off
echo Stopping MediCore service windows...
taskkill /FI "WINDOWTITLE eq MediCore Backend (4000)*" /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq MediCore Analytics (8000)*" /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq MediCore Frontend (3000)*" /F >nul 2>&1
echo Done.

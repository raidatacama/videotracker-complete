@echo off
echo ========================================
echo    VideoTracker - Servidor Local
echo ========================================
echo.

echo Iniciando servidor local...
echo RaceControl: http://localhost:3001
echo Dashboard: http://localhost:3001/dashboard.html
echo Acceso externo: http://[TU_IP_LOCAL]:3001
echo.

node server.js

pause 
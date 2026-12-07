@echo off
rem Inicia el servidor de Masiv Motors y abre el panel admin en el navegador.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo No se encontro Node.js. Instalalo desde https://nodejs.org y volve a abrir este archivo.
  pause
  exit /b 1
)
start "" "http://localhost:8787/admin"
node server.js
pause

@echo off
title Ednid Anime - construction du .exe
cd /d "%~dp0"
where npm >nul 2>nul || (echo Node.js est introuvable. Telecharge-le sur https://nodejs.org puis relance ce fichier. & pause & exit /b 1)
echo Installation des dependances...
call npm install || (pause & exit /b 1)
echo Construction du .exe...
call npx electron-builder --win nsis portable --publish never || (pause & exit /b 1)
echo.
echo Termine ! Les .exe sont dans le dossier dist
start "" "%~dp0dist"
pause

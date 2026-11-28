@echo off
title Ednid Anime
cd /d "%~dp0"
where npm >nul 2>nul || (echo Node.js est introuvable. Telecharge-le sur https://nodejs.org puis relance ce fichier. & pause & exit /b 1)
if not exist node_modules call npm install
call npm start

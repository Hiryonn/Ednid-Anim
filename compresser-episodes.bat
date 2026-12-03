@echo off
chcp 65001 >nul
cd /d "%~dp0"
rem Compresse les episodes d'un dossier en H.265 (les originaux ne sont pas touches).
rem Glisse le dossier d'un anime sur ce fichier, ou lance-le et colle le chemin.
set "DOSSIER=%~1"
if "%DOSSIER%"=="" set /p "DOSSIER=Dossier de l'anime a compresser : "
set "DOSSIER=%DOSSIER:"=%"
echo.
echo 1 = qualite maximale (processeur, environ 15 min par episode)
echo 2 = rapide (carte graphique, environ 3 min par episode, fichiers un peu plus gros)
set /p "MODE=Choix (1 ou 2) : "
if "%MODE%"=="2" (node tools\compresser.js "%DOSSIER%" --rapide) else (node tools\compresser.js "%DOSSIER%")
echo.
pause

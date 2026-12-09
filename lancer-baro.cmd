@echo off
rem Lance Baro sur ce PC (double-clique sur ce fichier)
cd /d "%~dp0"
title Baro
if not exist node_modules (
  echo Installation des modules, une seule fois...
  call npm.cmd install
)
call npm.cmd start
echo.
echo Baro s'est arrete. Appuie sur une touche pour fermer.
pause >nul

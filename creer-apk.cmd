@echo off
rem Fabrique l'application Android de Baro.
rem   creer-apk.cmd baro.mon-domaine.fr      version pour le Play Store
rem   creer-apk.cmd --test                     version de test sur ton Wi-Fi
setlocal
chcp 65001 >nul
cd /d "%~dp0"
if "%~1"=="" (
  echo Utilisation : creer-apk.cmd ^<adresse de Baro en ligne^>   ou   creer-apk.cmd --test
  exit /b 1
)
node outils\creer-apk.js %*
exit /b %errorlevel%

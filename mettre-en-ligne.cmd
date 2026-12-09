@echo off
rem Envoie Baro sur ton serveur Linux et l'installe (ou le met a jour).
rem Utilisation : mettre-en-ligne.cmd root@203.0.113.5
setlocal
chcp 65001 >nul
cd /d "%~dp0"

set "SERVEUR=%~1"
if "%SERVEUR%"=="" set /p "SERVEUR=Adresse du serveur (exemple : root@203.0.113.5) : "
if "%SERVEUR%"=="" (
  echo Aucune adresse donnée.
  exit /b 1
)

set "ARCHIVE=%TEMP%\papote-envoi.tgz"
echo.
echo ==^> Préparation des fichiers (sans node_modules ni tes données locales)...
tar -czf "%ARCHIVE%" --exclude=./node_modules --exclude=./data --exclude=./android --exclude=./deploy/.env --exclude=./deploy/turnserver.conf --exclude=*.log .
if errorlevel 1 goto :erreur

echo ==^> Envoi vers %SERVEUR% (le mot de passe du serveur peut être demandé)...
scp "%ARCHIVE%" "%SERVEUR%:/tmp/papote-envoi.tgz"
if errorlevel 1 goto :erreur

echo ==^> Installation sur le serveur...
ssh -t "%SERVEUR%" "mkdir -p /opt/papote && tar -xzf /tmp/papote-envoi.tgz -C /opt/papote && rm -f /tmp/papote-envoi.tgz && bash /opt/papote/deploy/installer.sh"
if errorlevel 1 goto :erreur

del "%ARCHIVE%" >nul 2>&1
echo.
echo Terminé.
exit /b 0

:erreur
del "%ARCHIVE%" >nul 2>&1
echo.
echo La mise en ligne a échoué : lis le message ci-dessus.
exit /b 1

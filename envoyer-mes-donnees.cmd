@echo off
rem Envoie tes donnees locales (comptes, messages, photos) sur Baro en ligne.
rem Utilisation : envoyer-mes-donnees.cmd root@203.0.113.5
setlocal
chcp 65001 >nul
cd /d "%~dp0"

set "SERVEUR=%~1"
if "%SERVEUR%"=="" set /p "SERVEUR=Adresse du serveur (exemple : root@203.0.113.5) : "
if "%SERVEUR%"=="" (
  echo Aucune adresse donnée.
  exit /b 1
)
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js est introuvable sur ce PC.
  exit /b 1
)

set "TRAVAIL=%TEMP%\papote-donnees"
set "ARCHIVE=%TEMP%\papote-donnees.tgz"
if exist "%TRAVAIL%" rmdir /s /q "%TRAVAIL%"
if exist "%ARCHIVE%" del "%ARCHIVE%"

echo.
echo ==^> Préparation de tes données locales...
node outils\exporter-donnees.js "%TRAVAIL%"
if errorlevel 1 goto :erreur

echo.
echo Ces données vont REMPLACER celles de Baro en ligne (une sauvegarde est faite avant).
set "OK="
set /p "OK=Continuer ? (O/N) : "
if /i not "%OK%"=="O" goto :annule

tar -czf "%ARCHIVE%" -C "%TRAVAIL%" .
if errorlevel 1 goto :erreur

echo ==^> Envoi vers %SERVEUR% (le mot de passe du serveur peut être demandé)...
scp "%ARCHIVE%" "deploy\importer.sh" "%SERVEUR%:/tmp/"
if errorlevel 1 goto :erreur

echo ==^> Installation des données sur le serveur...
ssh -t "%SERVEUR%" "if [ ! -d /opt/papote/deploy ]; then echo 'Baro n est pas encore en ligne : lance d abord mettre-en-ligne.cmd.'; rc=1; else cp /tmp/importer.sh /opt/papote/deploy/importer.sh && bash /opt/papote/deploy/importer.sh /tmp/papote-donnees.tgz; rc=$?; fi; rm -f /tmp/papote-donnees.tgz /tmp/importer.sh; exit $rc"
if errorlevel 1 goto :erreur

call :nettoyer
echo.
echo Terminé.
exit /b 0

:annule
call :nettoyer
echo Annulé : rien n'a été envoyé.
exit /b 1

:erreur
call :nettoyer
echo.
echo L'envoi a échoué : lis le message ci-dessus. Tes données locales n'ont pas été modifiées.
exit /b 1

:nettoyer
rem La copie temporaire contient tes messages : on l'efface toujours
if exist "%TRAVAIL%" rmdir /s /q "%TRAVAIL%"
if exist "%ARCHIVE%" del "%ARCHIVE%"
exit /b 0

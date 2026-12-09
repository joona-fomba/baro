@echo off
rem Vérifie que Baro peut utiliser ton projet Supabase (la clé n'est enregistrée nulle part).
chcp 65001 >nul
cd /d "%~dp0"
node outils\verifier-supabase.js
pause

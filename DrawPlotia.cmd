@echo off
cd /d "%~dp0"
node scripts/serve-local.mjs
if errorlevel 1 pause

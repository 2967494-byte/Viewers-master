@echo off
cd /d "%~dp0"
node experiments/web-bricked-mpr/launch-integration.cjs
if errorlevel 1 pause

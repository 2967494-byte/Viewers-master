@echo off
cd /d "%~dp0"
node experiments/web-bricked-mpr/launch.cjs
if errorlevel 1 pause

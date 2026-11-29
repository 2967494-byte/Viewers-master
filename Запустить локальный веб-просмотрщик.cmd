@echo off
setlocal
start /wait "" "%~dp0tmp\windows10-fast-unpack-20261120\app\node_modules\electron\dist\electron.exe" "%~dp0.scripts\start-local-web-test.cjs" --open

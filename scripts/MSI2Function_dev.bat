@echo off
rem Double-click to start the Windows development build with the local R backend.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0dev_windows.ps1" -Mode run

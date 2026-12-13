@echo off
rem Starts the loading screen cover in the background (look for its icon in the system tray).
start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0LoadingScreenCover.ps1" %*

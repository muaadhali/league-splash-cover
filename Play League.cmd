@echo off
rem Starts League of Legends together with the loading screen cover.
rem The cover closes itself about a minute after League is closed.
start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0LoadingScreenCover.ps1" -LaunchLeague -ExitWithLeague

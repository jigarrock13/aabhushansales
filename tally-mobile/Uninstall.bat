@echo off
title Remove Tally Mobile
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0windows\uninstall.ps1"
echo.
pause

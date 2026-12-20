@echo off
title ABGate
rem Arguments pass through to serve.ps1; double-clicking passes none.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" %*
if errorlevel 1 pause

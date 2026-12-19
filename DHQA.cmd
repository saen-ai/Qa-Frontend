@echo off
rem Opens DHQA on Windows.
cd /d "%~dp0"
call npm.cmd start
if errorlevel 1 pause

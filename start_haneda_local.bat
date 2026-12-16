@echo off
rem Haneda flight board: local relay (this PC only). Keep this window open while viewing the board.
chcp 65001 > nul
set PYTHONIOENCODING=utf-8
cd /d "%~dp0"
python haneda_local.py
pause

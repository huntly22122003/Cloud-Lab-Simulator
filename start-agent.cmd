@echo off
rem Chay agent dong bo trong cua so thu nho.
cd /d "%~dp0"
if not exist .tmp mkdir .tmp
set "TEMP=%~dp0.tmp"
set "TMP=%~dp0.tmp"
if exist agent\data\stop del agent\data\stop
start "cloudlab-agent" /min node agent\agent.mjs

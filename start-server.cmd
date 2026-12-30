@echo off
rem Bat may ao, doi trang cloud san sang, chay dong bo Windows, mo trinh duyet. Chay lai nhieu lan khong sao.
setlocal
cd /d "%~dp0"
if not exist .tmp mkdir .tmp
set "TEMP=%~dp0.tmp"
set "TMP=%~dp0.tmp"
set "VM_IP="
set "VMX="
if exist config.env for /f "usebackq eol=# tokens=1,* delims==" %%a in ("config.env") do set "%%a=%%b"
if not defined VM_IP goto noconfig
set "URL=http://%VM_IP%/cloud/"

curl -s -f -m 4 -o nul %URL%login && goto ready
tasklist /fi "imagename eq vmware-vmx.exe" | "%SystemRoot%\System32\find.exe" /i "vmware-vmx.exe" >nul && goto wait
echo Dang bat may ao...
set "VMDIR="
for /f "tokens=2,*" %%a in ('reg query "HKLM\SOFTWARE\WOW6432Node\VMware, Inc.\VMware Workstation" /v InstallPath 2^>nul ^| "%SystemRoot%\System32\find.exe" "InstallPath"') do set "VMDIR=%%b"
if not defined VMDIR goto novm
if not exist "%VMX%" goto novm
"%VMDIR%vmrun.exe" -T ws start "%VMX%" gui
if errorlevel 1 goto novm

:wait
echo Dang doi trang cloud, thuong mat 1 den 3 phut...
set /a N=0
:loop
curl -s -f -m 4 -o nul %URL%login && goto ready
set /a N+=1
if %N% geq 60 goto slow
ping -n 4 127.0.0.1 >nul
goto loop

:ready
echo Trang cloud da san sang: %URL%
set "PID="
if exist agent\data\agent.pid set /p PID=<agent\data\agent.pid
if defined PID tasklist /fi "PID eq %PID%" /fi "imagename eq node.exe" | "%SystemRoot%\System32\find.exe" /i "node.exe" >nul && goto open
echo Dang chay dong bo Windows...
call "%~dp0start-agent.cmd"
:open
if /i not "%~1"=="nobrowser" start "" %URL%
exit /b 0

:noconfig
echo Chua co config.env hoac thieu VM_IP. Chep config.example.env thanh config.env roi sua theo may cua ban.
if /i not "%~1"=="nobrowser" pause
exit /b 1
:novm
echo KHONG bat duoc may ao. Hay mo VMware va bat bang tay: "%VMX%"
if /i not "%~1"=="nobrowser" pause
exit /b 1
:slow
echo Qua lau chua thay trang cloud. Hay xem may ao trong VMware co dang chay khong.
if /i not "%~1"=="nobrowser" pause
exit /b 1

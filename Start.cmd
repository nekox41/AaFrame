@echo off
cd /d "%~dp0"
set "PATH=%USERPROFILE%\.cargo\bin;C:\Strawberry\c\bin;%PATH%"
if exist target\model\aa-warframe.exe (
 start "" target\model\aa-warframe.exe
) else (
 powershell -NoProfile -File scripts\build.ps1 && start "" target\model\aa-warframe.exe || pause
)

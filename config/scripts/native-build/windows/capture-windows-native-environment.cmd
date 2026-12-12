@echo off
chcp 65001 >nul
call "%NEPHDEV_WINDOWS_VSDEVCMD%" -no_logo -arch=%NEPHDEV_WINDOWS_NATIVE_ARCH% -host_arch=%NEPHDEV_WINDOWS_NATIVE_ARCH%
if errorlevel 1 exit /b 1
echo NEPHDEV_WINDOWS_NATIVE_ENVIRONMENT
set

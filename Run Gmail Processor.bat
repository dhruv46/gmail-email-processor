@echo off
setlocal
pushd "%~dp0" || exit /b 1

where node >nul 2>&1
if errorlevel 1 (
    echo Node.js is required. Install Node.js, then open this launcher again.
    goto failed
)

node index.js
if errorlevel 1 goto failed

choice /c YN /n /m "Apply the configured action? [Y/N] "
if not "%errorlevel%"=="1" goto done

node index.js --apply
if errorlevel 1 goto failed
pause

:done
popd
exit /b 0

:failed
pause
popd
exit /b 1

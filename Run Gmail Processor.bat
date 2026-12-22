@echo off
setlocal
pushd "%~dp0" || exit /b 1

where node >nul 2>&1
if errorlevel 1 (
    echo Node.js is required. Install Node.js, then open this launcher again.
    goto failed
)

node index.js --apply
if errorlevel 1 goto failed

popd
exit /b 0

:failed
popd
exit /b 1

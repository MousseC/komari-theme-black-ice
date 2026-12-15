@echo off
chcp 65001 >nul
echo =====================================
echo Komari Theme BlackIce Build Script
echo =====================================
echo.

echo [1/2] Generating config panel...
python scripts\build-manifest.py
if errorlevel 1 (
    echo ERROR: Config panel generation failed
    pause
    exit /b 1
)
echo.

echo [2/2] Building frontend and packaging...
call bun run build
if errorlevel 1 (
    echo ERROR: Frontend build failed
    pause
    exit /b 1
)
echo.

echo =====================================
echo Build completed!
echo Output: komari-theme-blackice-build-unknown.zip
echo =====================================
pause

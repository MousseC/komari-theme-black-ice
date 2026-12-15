#!/bin/bash

echo "====================================="
echo "Komari Theme BlackIce Build Script"
echo "====================================="
echo ""

echo "[1/2] Generating config panel..."
python3 scripts/build-manifest.py
if [ $? -ne 0 ]; then
    echo "ERROR: Config panel generation failed"
    exit 1
fi
echo ""

echo "[2/2] Building frontend and packaging..."
bun run build
if [ $? -ne 0 ]; then
    echo "ERROR: Frontend build failed"
    exit 1
fi
echo ""

echo "====================================="
echo "Build completed!"
echo "Output: komari-theme-blackice-build-unknown.zip"
echo "====================================="

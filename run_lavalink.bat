@echo off
title Local Lavalink v4 Server
echo ====================================
echo Starting Local Lavalink Server (v4)
echo ====================================

set JAVA_DIR=%~dp0Lavalink\jre
set JAVA_EXE=%JAVA_DIR%\jdk-17.0.10+7-jre\bin\java.exe

cd Lavalink

if exist "%JAVA_EXE%" goto RUN_LAVALINK

echo [SYSTEM] Java 17 Portable not found. Downloading Eclipse Temurin JRE 17...
powershell -Command "Invoke-WebRequest -Uri 'https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.10%%2B7/OpenJDK17U-jre_x64_windows_hotspot_17.0.10_7.zip' -OutFile 'jre17.zip'"

echo [SYSTEM] Extracting JRE 17...
powershell -Command "Expand-Archive -Path 'jre17.zip' -DestinationPath 'jre' -Force"

echo [SYSTEM] Cleaning up zip file...
del jre17.zip

:RUN_LAVALINK
echo ====================================
echo Starting Lavalink.jar using Java 17...
echo ====================================
"%JAVA_EXE%" -jar Lavalink.jar
pause

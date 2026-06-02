@echo off
chcp 65001 >nul
echo ========================================
echo   AI Translator — 系统启动
echo ========================================
echo.

REM ── 1. PWA Flask 后端 (端口 5000) ──
echo [1/3] 启动 PWA Flask 后端...
start "AI-Translator-Flask" /MIN cmd /c "cd /d C:\Users\Administrator\ai-translator && python app.py"
timeout /t 4 /nobreak >nul

REM ── 2. serveo 隧道 ──
echo [2/3] 启动 serveo 隧道...
start "AI-Translator-Tunnel" /MIN cmd /c "ssh -o StrictHostKeyChecking=no -o ServerAliveInterval=60 -R ron-translator:80:localhost:5000 serveo.net"
timeout /t 2 /nobreak >nul

REM ── 3. Electron 桌面翻译 (Ctrl+Shift+A 框选翻译) ──
echo [3/3] 启动桌面翻译（Ctrl+Shift+A 框选屏幕区域）...
start "AI-Translator-Desktop" /MIN cmd /c "cd /d C:\Users\Administrator\ai-translator-desktop && npx electron ."

echo.
echo ========================================
echo   系统就绪！
echo.
echo   桌面翻译:  Ctrl+Shift+A 框选屏幕任意区域
echo              识别文字 → 自动翻译 → 悬浮窗显示
echo.
echo   PWA 手机:  打开 https://ron-translator.serveousercontent.com
echo              添加到主屏幕 → 打开即拍照翻译
echo.
echo   本地 PWA:  http://127.0.0.1:5000
echo   ========================================
timeout /t 10 >nul

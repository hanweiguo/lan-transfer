@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo   局域网互传 Demo - 电脑端
echo   ----------------------------------
echo   启动后会自动打开电脑端页面。
echo   手机请连同一个 Wi-Fi，访问页面上显示的手机地址。
echo   关闭此窗口即可停止服务。
echo.
node server.js
pause

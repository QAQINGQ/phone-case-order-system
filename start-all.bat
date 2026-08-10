@echo off
chcp 65001 >nul
REM ===== 订单采集全栈 一键启动 =====
REM 如果你的 npm 不在下面这个路径，改成你自己的 npm.cmd 路径即可
set NODE_NPM="D:\QAQ\Environment\Node.js\npm.cmd"
set ROOT=D:\daima\phone case

echo ============================================
echo   订单采集全栈 一键启动
echo   server(:4000)  admin(:5173)  extension
echo ============================================

REM 1) 后端先起（它要先连上 MongoDB，再开其它两个）
start "server-dev" /d "%ROOT%\server" cmd /k %NODE_NPM% run dev
timeout /t 10 /nobreak >nul

REM 2) 管理后台（Vite，会自动代理 /api 到 4000）
start "admin-dev" /d "%ROOT%\admin" cmd /k %NODE_NPM% run dev

REM 3) 浏览器插件（wxt 会弹出一个带插件的 Chrome 测试窗口）
start "extension-dev" /d "%ROOT%\extension" cmd /k %NODE_NPM% run dev

echo.
echo 三个独立窗口已打开：
echo   - server-dev    后端 API    :4000
echo   - admin-dev     管理后台     :5173   （浏览器打开 http://localhost:5173）
echo   - extension-dev 插件开发    （自动开 Chrome 测试窗口）
echo.
echo 关闭时直接关掉对应窗口即可。
pause

'use strict';

const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const path = require('path');
const net = require('net');
const fs = require('fs');

// 桌面版自己管理服务，禁止 server.js 再拉起浏览器
process.env.NO_OPEN = '1';

const RESOURCES = app.isPackaged
  ? process.resourcesPath
  : path.resolve(__dirname, '..');

process.env.LAN_TRANSFER_ROOT = RESOURCES;
process.env.LAN_TRANSFER_PUBLIC = path.join(RESOURCES, 'public');
process.env.LAN_TRANSFER_SHARED = path.join(app.getPath('userData'), 'shared');

function findFreePort(start) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(findFreePort(start + 1)));
    probe.listen(start, '127.0.0.1', () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

let mainWindow = null;

async function start() {
  const port = await findFreePort(8765);
  process.env.PORT = String(port);

  // 直接在主进程内运行 HTTP 服务（与网页版同一份代码）
  require(path.join(RESOURCES, 'server.js'));

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 940,
    minHeight: 620,
    title: '局域网互传 · 电脑端 v1.0.3',
    backgroundColor: '#f6f8fb',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  Menu.setApplicationMenu(null);
  mainWindow.loadURL(`http://127.0.0.1:${port}/pc`);

  // 外部链接用系统浏览器打开
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(start).catch((err) => {
  dialog.showErrorBox('启动失败', String(err && err.message ? err.message : err));
  app.quit();
});

app.on('window-all-closed', () => app.quit());

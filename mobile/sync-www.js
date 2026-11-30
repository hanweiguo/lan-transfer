'use strict';

// 把 web 版手机页面同步成 Capacitor 的 www 目录（index.html = mobile.html）
const fs = require('fs');
const path = require('path');

const src = path.resolve(__dirname, '..', 'public');
const dest = path.resolve(__dirname, 'www');
fs.mkdirSync(dest, { recursive: true });

for (const name of fs.readdirSync(src)) {
  const from = path.join(src, name);
  if (!fs.statSync(from).isFile()) continue;
  fs.copyFileSync(from, path.join(dest, name));
}
fs.copyFileSync(path.join(src, 'mobile.html'), path.join(dest, 'index.html'));
console.log('已同步 www 目录:', dest);

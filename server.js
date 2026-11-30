'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dgram = require('dgram');
const { randomUUID } = require('crypto');

const APP_ID = 'lan-transfer';
const APP_VERSION = '1.0.3';
const UDP_PORT = 58765;
const SELF_ID = randomUUID();
const BROADCAST_INTERVAL = 3000;

const PORT = Number(process.env.PORT) || 8765;
const ROOT = process.env.LAN_TRANSFER_ROOT || __dirname;
const PUBLIC_DIR = process.env.LAN_TRANSFER_PUBLIC || path.join(ROOT, 'public');
const SHARED_DIR = process.env.LAN_TRANSFER_SHARED || path.join(ROOT, 'shared');
const META_FILE = path.join(SHARED_DIR, '.meta.json');
const MAX_FILE_SIZE = 200 * 1024 * 1024; // demo 限制 200MB

fs.mkdirSync(SHARED_DIR, { recursive: true });

let meta = {};
try {
  meta = JSON.parse(fs.readFileSync(META_FILE, 'utf8'));
} catch (_) {
  meta = {};
}

function saveMeta() {
  try {
    fs.writeFileSync(META_FILE, JSON.stringify(meta, null, 2), 'utf8');
  } catch (err) {
    console.error('[meta] 保存失败:', err.message);
  }
}

// id -> { id, name, type, lastSeen }
const devices = new Map();
const DEVICE_TTL = 25000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon'
};

function sendJson(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function safeName(input) {
  if (typeof input !== 'string') return null;
  let name = input.replace(/\\/g, '/');
  name = path.basename(name);
  // 只保留常见安全字符，避免路径穿越和奇怪控制字符
  name = name.replace(/[^\w\u4e00-\u9fa5\u3040-\u30ff.()（）\-—_ ]/g, '_').trim();
  if (!name || name === '.' || name === '..' || name.startsWith('.')) return null;
  return name.slice(0, 120);
}

function decodeHeader(value) {
  if (!value) return '';
  try {
    return decodeURIComponent(Array.isArray(value) ? value[0] : value);
  } catch (_) {
    return '';
  }
}

function uniqueName(name) {
  if (!fs.existsSync(path.join(SHARED_DIR, name))) return name;
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  let i = 1;
  let candidate;
  do {
    candidate = `${base} (${i})${ext}`;
    i += 1;
  } while (fs.existsSync(path.join(SHARED_DIR, candidate)));
  return candidate;
}

function lanAddresses() {
  const results = [];
  const seen = new Set();
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    for (const item of entries || []) {
      if (item.family === 'IPv4' && !item.internal && !seen.has(item.address)) {
        seen.add(item.address);
        results.push(item.address);
      }
    }
  }
  return results;
}

function cleanDevices() {
  const now = Date.now();
  for (const [id, device] of devices) {
    if (now - device.lastSeen > DEVICE_TTL) devices.delete(id);
  }
}
setInterval(cleanDevices, 10000).unref();

/* ---------- 自动发现：只有带同一应用标识的设备才会被识别 ---------- */

function helloPacket() {
  return Buffer.from(JSON.stringify({
    app: APP_ID,
    version: APP_VERSION,
    id: SELF_ID,
    name: process.env.LAN_TRANSFER_DEVICE_NAME || '电脑',
    kind: 'pc',
    port: PORT
  }), 'utf8');
}

let udpSocket = null;

function broadcastHello() {
  if (!udpSocket) return;
  try {
    udpSocket.send(helloPacket(), UDP_PORT, '255.255.255.255');
  } catch (_) {}
}

function startDiscovery() {
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  socket.on('error', (err) => {
    console.warn('[discovery] UDP 不可用，自动发现降级为 HTTP:', err.message);
    try { socket.close(); } catch (_) {}
    udpSocket = null;
  });
  socket.on('message', (msg, rinfo) => {
    let info;
    try {
      info = JSON.parse(msg.toString('utf8'));
    } catch (_) {
      return;
    }
    // 身份校验：不是本应用、或是自己，一律忽略
    if (info.app !== APP_ID || !info.id || info.id === SELF_ID) return;
    if (info.kind !== 'mobile' && info.kind !== 'pc') return;

    const current = devices.get(info.id) || {};
    devices.set(info.id, {
      id: info.id,
      name: String(info.name || '未命名设备').slice(0, 40),
      type: info.kind,
      version: String(info.version || '').slice(0, 20),
      lastSeen: Date.now(),
      viaDiscovery: true,
      address: rinfo.address,
      httpPort: Number(info.port) || 0
    });

    // 回一个单播，帮助对方更快定位本机
    try {
      socket.send(helloPacket(), rinfo.port, rinfo.address);
    } catch (_) {}
  });
  socket.bind(UDP_PORT, '0.0.0.0', () => {
    try { socket.setBroadcast(true); } catch (_) {}
    udpSocket = socket;
    broadcastHello();
    const timer = setInterval(broadcastHello, BROADCAST_INTERVAL);
    timer.unref();
  });
}

function handleStatic(req, res, pathname) {
  let rel = pathname;
  if (pathname === '/' || pathname === '/pc') rel = '/pc.html';
  if (pathname === '/m') rel = '/mobile.html';
  const filePath = path.resolve(PUBLIC_DIR, '.' + rel);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return sendJson(res, 403, { error: '禁止访问' });
  }
  fs.readFile(filePath, (err, data) => {
    if (err) return sendJson(res, 404, { error: '页面不存在' });
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300'
    });
    res.end(data);
  });
}

function handleUpload(req, res) {
  const rawName = decodeHeader(req.headers['x-file-name']);
  const name = safeName(rawName);
  if (!name) return sendJson(res, 400, { error: '文件名无效' });

  const declared = Number(req.headers['content-length'] || 0);
  if (declared > MAX_FILE_SIZE) {
    req.resume();
    return sendJson(res, 413, { error: '文件超过 200MB 限制' });
  }

  const finalName = uniqueName(name);
  const tmpPath = path.join(SHARED_DIR, '.' + randomUUID() + '.part');
  const finalPath = path.join(SHARED_DIR, finalName);
  const writer = fs.createWriteStream(tmpPath);
  let received = 0;
  let failed = false;

  req.on('data', (chunk) => {
    received += chunk.length;
    if (received > MAX_FILE_SIZE) {
      failed = true;
      writer.destroy();
      sendJson(res, 413, { error: '文件超过 200MB 限制' });
      req.destroy();
    }
  });
  req.on('aborted', () => {
    failed = true;
    writer.destroy();
    fs.promises.unlink(tmpPath).catch(() => {});
  });

  req.pipe(writer);
  writer.on('finish', () => {
    if (failed) return;
    fs.rename(tmpPath, finalPath, (err) => {
      if (err) return sendJson(res, 500, { error: '保存失败: ' + err.message });
      const info = {
        name: finalName,
        uploader: decodeHeader(req.headers['x-uploader']) || '未知设备',
        target: decodeHeader(req.headers['x-target']),
        size: received,
        uploadedAt: Date.now()
      };
      meta[finalName] = info;
      saveMeta();
      sendJson(res, 200, { ok: true, file: info });
    });
  });
  writer.on('error', () => {
    if (!failed) sendJson(res, 500, { error: '写入失败' });
  });
}

function handleFiles(res) {
  cleanDevices();
  const list = fs.readdirSync(SHARED_DIR)
    .filter((name) => !name.startsWith('.') && fs.statSync(path.join(SHARED_DIR, name)).isFile())
    .map((name) => {
      const stat = fs.statSync(path.join(SHARED_DIR, name));
      const extra = meta[name] || {};
      return {
        name,
        size: stat.size,
        mtime: stat.mtimeMs,
        uploader: extra.uploader || '未知设备',
        target: extra.target || '',
        uploadedAt: extra.uploadedAt || stat.mtimeMs
      };
    })
    .sort((a, b) => b.mtime - a.mtime);
  sendJson(res, 200, { files: list });
}

function handleDownload(req, res, url) {
  const name = safeName(url.searchParams.get('name'));
  if (!name) return sendJson(res, 400, { error: '文件名无效' });
  const filePath = path.join(SHARED_DIR, name);
  if (!fs.existsSync(filePath)) return sendJson(res, 404, { error: '文件不存在' });
  const stat = fs.statSync(filePath);
  res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': stat.size,
    'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name),
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;

  // 手机 APK 的 WebView 从不同 origin 访问，放开跨域（仅本地局域网 demo）
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  try {
    if (req.method === 'GET' && pathname === '/api/info') {
      return sendJson(res, 200, {
        app: APP_ID,
        version: APP_VERSION,
        selfId: SELF_ID,
        port: PORT,
        addresses: lanAddresses(),
        maxFileSize: MAX_FILE_SIZE,
        serverTime: Date.now()
      });
    }

    if (req.method === 'POST' && pathname === '/api/hello') {
      const body = await readJson(req);
      const id = String(body.id || '').slice(0, 80) || randomUUID();
      devices.set(id, {
        id,
        name: String(body.name || '未命名设备').slice(0, 40),
        type: body.type === 'mobile' ? 'mobile' : 'pc',
        version: String(body.version || '').slice(0, 20),
        lastSeen: Date.now()
      });
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && pathname === '/api/devices') {
      cleanDevices();
      return sendJson(res, 200, {
        devices: Array.from(devices.values()).map((d) => ({ ...d, online: true }))
      });
    }

    if (req.method === 'POST' && pathname === '/api/refresh') {
      broadcastHello();
      cleanDevices();
      return sendJson(res, 200, {
        ok: true,
        version: APP_VERSION,
        devices: Array.from(devices.values())
      });
    }

    if (req.method === 'GET' && pathname === '/api/files') {
      return handleFiles(res);
    }

    if (req.method === 'POST' && pathname === '/api/upload') {
      return handleUpload(req, res);
    }

    if (req.method === 'GET' && pathname === '/api/download') {
      return handleDownload(req, res, url);
    }

    if (req.method === 'POST' && pathname === '/api/delete') {
      const body = await readJson(req);
      const name = safeName(body.name);
      if (!name) return sendJson(res, 400, { error: '文件名无效' });
      const filePath = path.join(SHARED_DIR, name);
      if (!fs.existsSync(filePath)) return sendJson(res, 404, { error: '文件不存在' });
      fs.unlinkSync(filePath);
      delete meta[name];
      saveMeta();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      return handleStatic(req, res, pathname);
    }

    return sendJson(res, 404, { error: '接口不存在' });
  } catch (err) {
    console.error('[server]', err);
    if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  startDiscovery();
  const addresses = lanAddresses();
  console.log('\n  局域网互传 Demo 已启动');
  console.log('  ──────────────────────────────────────');
  console.log(`  本机打开:   http://localhost:${PORT}/pc`);
  for (const ip of addresses) {
    console.log(`  手机打开:   http://${ip}:${PORT}/m`);
  }
  console.log(`  文件目录:   ${SHARED_DIR}`);
  console.log('  ──────────────────────────────────────\n');

  if (process.platform === 'win32' && !process.env.NO_OPEN) {
    const { spawn } = require('child_process');
    spawn('cmd', ['/c', 'start', '', `http://localhost:${PORT}/pc`], { detached: true, stdio: 'ignore' })
      .unref();
  }
});

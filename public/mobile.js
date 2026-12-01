'use strict';

const device = loadDevice('mobile');
device.version = '1.0.6';
saveDevice(device);

const $ = (id) => document.getElementById(id);
const HOST_KEY = 'lan-transfer-host-mode';
const SERVER_PORT = 8765;
let refreshing = false;
let lastSuccess = Date.now();
let deferredPrompt = null;
let hostMode = false;
try { hostMode = localStorage.getItem(HOST_KEY) === '1'; } catch (_) {}

$('deviceName').textContent = device.name;
if (hostMode) {
  $('hostBtn').textContent = '关闭';
  $('hostHint').textContent = '已开启 · 其他手机可发现我';
}

async function loadInfo() {
  const base = getApiBase();
  if (!base && isNativeApp()) {
    $('connInfo').textContent = 'v1.0.6 · 正在搜索设备…';
    return;
  }
  try {
    const info = await API.get('/api/info');
    const ip = base ? new URL(base).hostname : (info.addresses[0] || location.hostname);
    const role = hostMode ? '主机' : '已连接';
    $('connInfo').textContent = `v${info.version || '1.0.6'} · ${role} ${ip}:${info.port}`;
  } catch (_) {
    $('connInfo').textContent = 'v1.0.6 · 尚未连接设备';
  }
}

function acceptDiscovery(info) {
  if (!info || !info.ip || !info.port || hostMode) return;
  const base = `http://${info.ip}:${info.port}`;
  const changed = getApiBase() !== base;
  setApiBase(base);
  const label = info.host ? '手机主机' : '设备';
  $('discoveryStatus').textContent = `已发现 ${info.name || label}${info.version ? ' v' + info.version : ''}`;
  if (changed) toast(`已自动连接 ${info.name || label}`);
  loadInfo();
  refresh();
}

// UDP 被路由器隔离时的兜底：扫描本地网段和常见热点网关，只接受带本应用标识的服务
async function scanFallback() {
  const ip = await UdpDiscovery.getLocalIp();
  const hosts = [];
  if (ip && ip.indexOf('.') > 0) {
    const prefix = ip.substring(0, ip.lastIndexOf('.') + 1);
    for (let i = 1; i <= 254; i++) hosts.push(prefix + i);
  }
  // 一台手机开热点、另一台连接时，热点网关通常是这些地址之一
  ['192.168.43.1', '192.168.137.1', '192.168.42.1', '192.168.0.1'].forEach((gateway) => {
    if (hosts.indexOf(gateway) < 0) hosts.push(gateway);
  });

  let found = null;
  for (let start = 0; start < hosts.length && !found; start += 20) {
    const batch = hosts.slice(start, start + 20).map(async (host) => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 700);
        const res = await fetch(`http://${host}:8765/api/info`, { signal: controller.signal });
        clearTimeout(timer);
        const data = await res.json();
        if (data && data.app === 'lan-transfer') {
          return {
            ip: host,
            port: data.port || 8765,
            name: data.host ? '手机主机' : '电脑',
            version: data.version,
            host: !!data.host
          };
        }
      } catch (_) {}
      return null;
    });
    const results = await Promise.all(batch);
    found = results.find(Boolean) || null;
  }
  if (found) acceptDiscovery(found);
  return !!found;
}

async function initDiscovery() {
  if (!UdpDiscovery.supported()) {
    $('discoveryStatus').textContent = '浏览器模式 · 使用当前页面地址';
    loadInfo();
    return;
  }
  UdpDiscovery.onDiscovered(acceptDiscovery);

  if (hostMode) {
    try { await MobileServer.start(device); } catch (_) {}
    setApiBase(`http://127.0.0.1:${SERVER_PORT}`);
    $('discoveryStatus').textContent = '主机模式 · 等待其他手机连接';
    try { await UdpDiscovery.start(device, { port: SERVER_PORT, host: true }); } catch (_) {}
    return;
  }

  if (getApiBase()) {
    loadInfo();
    refresh();
  }
  try {
    await UdpDiscovery.start(device, { port: 0, host: false });
  } catch (_) {}
  setTimeout(async () => {
    if (getApiBase() || hostMode) return;
    $('discoveryStatus').textContent = '正在搜索设备…';
    const ok = await scanFallback();
    if (!ok) $('discoveryStatus').textContent = '未发现设备 · 可在一台手机开启主机模式后点刷新';
  }, 6000);
}

$('refreshBtn').addEventListener('click', async () => {
  $('discoveryStatus').textContent = '正在重新搜索…';
  if (UdpDiscovery.supported()) {
    try { await UdpDiscovery.refresh(); } catch (_) {}
  }
  if (!hostMode) await scanFallback();
  if (!getApiBase() && !hostMode) {
    $('discoveryStatus').textContent = '仍未发现设备 · 请确认两端同 Wi-Fi 或一台开热点并开启主机模式';
  }
  loadInfo();
  refresh();
});

$('hostBtn').addEventListener('click', async () => {
  if (!MobileServer.supported()) {
    toast('当前版本不支持主机模式', true);
    return;
  }
  try {
    if (hostMode) {
      await MobileServer.stop();
      hostMode = false;
      localStorage.removeItem(HOST_KEY);
      setApiBase('');
      $('hostBtn').textContent = '开启';
      $('hostHint').textContent = '关闭 · 可连接其他设备';
      $('discoveryStatus').textContent = '已关闭主机模式，正在搜索设备…';
      try { await UdpDiscovery.start(device, { port: 0, host: false }); } catch (_) {}
      await scanFallback();
    } else {
      await MobileServer.start(device);
      hostMode = true;
      localStorage.setItem(HOST_KEY, '1');
      setApiBase(`http://127.0.0.1:${SERVER_PORT}`);
      $('hostBtn').textContent = '关闭';
      $('hostHint').textContent = '已开启 · 其他手机可发现我';
      $('discoveryStatus').textContent = '主机模式已开启 · 等待其他手机连接';
      try { await UdpDiscovery.start(device, { port: SERVER_PORT, host: true }); } catch (_) {}
      toast('主机模式已开启');
    }
    loadInfo();
    refresh();
  } catch (err) {
    toast(err.message || '切换失败', true);
  }
});

async function sendFiles(files) {
  const target = $('target').value;
  for (const file of files) {
    toast(`正在发送 ${file.name}…`);
    try {
      await uploadFile(file, target, device, null);
      toast(`已发送：${file.name}`);
      refresh();
    } catch (err) {
      toast(err.message, true);
    }
  }
}

function renderFiles(files) {
  $('fileCount').textContent = files.length + ' 个文件';
  const box = $('fileList');
  if (!files.length) {
    box.innerHTML = '<div class="empty"><span class="empty-icon">📂</span>还没有文件，点下面的按钮发送一个</div>';
    return;
  }
  box.innerHTML = files.map((f) => {
    const targetTag = f.target
      ? `<span class="tag tag-target">→ ${escapeHtml(f.target)}</span>`
      : '<span class="tag">所有人</span>';
    const mineTag = f.uploader === device.name ? '<span class="tag tag-mine">我发的</span>' : '';
    return `<div class="mobile-file">
      <div class="file-icon">📄</div>
      <div class="file-main">
        <a class="file-name" href="${downloadUrl(f.name)}" download="${escapeHtml(f.name)}" style="text-decoration:none;color:inherit">${escapeHtml(f.name)}</a>
        <div class="file-meta"><span>${fmtSize(f.size)}</span><span>${escapeHtml(f.uploader)}</span><span>${fmtTime(f.uploadedAt)}</span>${targetTag}${mineTag}</div>
      </div>
      <button class="icon-btn danger" data-del="${escapeHtml(f.name)}">🗑</button>
    </div>`;
  }).join('');

  box.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      const name = btn.getAttribute('data-del');
      if (!confirm('删除「' + name + '」？')) return;
      try {
        await API.post('/api/delete', { name });
        toast('已删除');
        refresh();
      } catch (err) {
        toast(err.message, true);
      }
    });
  });
}

function renderDevices(devices) {
  const box = $('deviceList');
  box.innerHTML = devices.length
    ? devices.map((d) => `<div class="device-card">
        <div class="avatar ${d.type === 'mobile' ? 'mobile' : ''}">${d.type === 'mobile' ? '📱' : '💻'}</div>
        <div><div class="device-name">${escapeHtml(d.name)}${d.id === device.id ? '（我）' : ''}</div>
        <div class="device-desc">${d.type === 'mobile' ? '手机端' : '电脑端'}${d.version ? ' v' + escapeHtml(d.version) : ''} · 在线</div></div>
        <div class="online-dot"></div>
      </div>`).join('')
    : '<div class="empty">暂无设备</div>';

  const select = $('target');
  const previous = select.value;
  const others = devices.filter((d) => d.id !== device.id);
  select.innerHTML = '<option value="">所有人</option>' + others
    .map((d) => `<option value="${escapeHtml(d.name)}">${escapeHtml(d.name)}（${d.type === 'mobile' ? '手机' : '电脑'}）</option>`)
    .join('');
  if (others.some((d) => d.name === previous)) select.value = previous;
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const [fileData, deviceData] = await Promise.all([
      API.get('/api/files'),
      API.get('/api/devices')
    ]);
    renderFiles(fileData.files);
    renderDevices(deviceData.devices);
    lastSuccess = Date.now();
    $('status').classList.remove('offline');
    $('status').textContent = '已连接';
  } catch (_) {
    if (Date.now() - lastSuccess > 8000) {
      $('status').classList.add('offline');
      $('status').textContent = '已断开';
    }
  } finally {
    refreshing = false;
  }
}

$('pickBtn').addEventListener('click', () => $('filePicker').click());
$('cameraBtn').addEventListener('click', () => $('cameraPicker').click());
$('filePicker').addEventListener('change', (e) => {
  if (e.target.files.length) sendFiles(Array.from(e.target.files));
  e.target.value = '';
});
$('cameraPicker').addEventListener('change', (e) => {
  if (e.target.files.length) sendFiles(Array.from(e.target.files));
  e.target.value = '';
});

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  $('installBtn').hidden = false;
});
$('installBtn').addEventListener('click', async () => {
  if (!deferredPrompt) {
    toast('请用浏览器菜单中的“添加到主屏幕”安装');
    return;
  }
  deferredPrompt.prompt();
  await deferredPrompt.userChoice;
  deferredPrompt = null;
  $('installBtn').hidden = true;
});

if ('serviceWorker' in navigator && !isNativeApp()) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

startHeartbeat(device);
initDiscovery();
if (hostMode || getApiBase() || !isNativeApp()) refresh();
setInterval(() => {
  if (hostMode || getApiBase() || !isNativeApp()) refresh();
}, 2500);

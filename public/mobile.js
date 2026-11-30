'use strict';

const device = loadDevice('mobile');
device.version = '1.0.3';
saveDevice(device);

const $ = (id) => document.getElementById(id);
let refreshing = false;
let lastSuccess = Date.now();
let deferredPrompt = null;

$('deviceName').textContent = device.name;

async function loadInfo() {
  const base = getApiBase();
  if (!base && isNativeApp()) {
    $('connInfo').textContent = 'v1.0.3 · 正在搜索电脑…';
    return;
  }
  try {
    const info = await API.get('/api/info');
    const ip = base ? new URL(base).hostname : (info.addresses[0] || location.hostname);
    $('connInfo').textContent = `v${info.version || '1.0.3'} · 已连接 ${ip}:${info.port}`;
  } catch (_) {
    $('connInfo').textContent = 'v1.0.3 · 尚未连接电脑';
  }
}

function acceptDiscovery(info) {
  if (!info || !info.ip || !info.port) return;
  const base = `http://${info.ip}:${info.port}`;
  const changed = getApiBase() !== base;
  setApiBase(base);
  $('discoveryStatus').textContent = `已发现 ${info.name}${info.version ? ' v' + info.version : ''}`;
  if (changed) toast(`已自动连接 ${info.name}`);
  loadInfo();
  refresh();
}

// UDP 被路由器隔离时的兜底：扫描本地网段，只接受带本应用标识的服务
async function scanFallback() {
  const ip = await UdpDiscovery.getLocalIp();
  if (!ip || ip.indexOf('.') < 0) return false;
  const prefix = ip.substring(0, ip.lastIndexOf('.') + 1);
  const hosts = [];
  for (let i = 1; i <= 254; i++) hosts.push(prefix + i);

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
          return { ip: host, port: data.port || 8765, name: '电脑', version: data.version };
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
  if (getApiBase()) {
    loadInfo();
    refresh();
  }
  try {
    await UdpDiscovery.start(device);
  } catch (_) {}
  setTimeout(async () => {
    if (getApiBase()) return;
    $('discoveryStatus').textContent = '正在搜索电脑…';
    const ok = await scanFallback();
    if (!ok) $('discoveryStatus').textContent = '未发现电脑，请确认两端同 Wi-Fi 后点刷新';
  }, 6000);
}

$('refreshBtn').addEventListener('click', async () => {
  $('discoveryStatus').textContent = '正在重新搜索…';
  if (UdpDiscovery.supported()) {
    try { await UdpDiscovery.refresh(); } catch (_) {}
  }
  await scanFallback();
  if (!getApiBase()) $('discoveryStatus').textContent = '仍未发现电脑，请确认两端同 Wi-Fi 后再点刷新';
  loadInfo();
  refresh();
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
if (getApiBase() || !isNativeApp()) refresh();
setInterval(() => {
  if (getApiBase() || !isNativeApp()) refresh();
}, 2500);

'use strict';

/* 两端共用的小工具 */

// 手机 APK 里 WebView 的本地 origin 不是电脑服务，需要显式指定服务器地址
const BASE_KEY = 'lan-transfer-api-base';

function getApiBase() {
  try {
    return (localStorage.getItem(BASE_KEY) || '').trim().replace(/\/+$/, '');
  } catch (_) {
    return '';
  }
}

function setApiBase(value) {
  const base = String(value || '').trim().replace(/\/+$/, '');
  try {
    if (base) localStorage.setItem(BASE_KEY, base);
    else localStorage.removeItem(BASE_KEY);
  } catch (_) {}
  return base;
}

function apiUrl(path) {
  return getApiBase() + path;
}

function isNativeApp() {
  return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function'
    && window.Capacitor.isNativePlatform());
}

const API = {
  async get(url) {
    const res = await fetch(apiUrl(url), { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '请求失败');
    return data;
  },
  async post(url, body) {
    const res = await fetch(apiUrl(url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '请求失败');
    return data;
  }
};

function makeId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }
  return 'd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function loadDevice(type) {
  const key = 'lan-transfer-device';
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(key) || 'null');
  } catch (_) {
    saved = null;
  }
  if (!saved || !saved.id) {
    const suffix = Math.floor(Math.random() * 900 + 100);
    saved = {
      id: makeId(),
      name: (type === 'mobile' ? '手机-' : '电脑-') + suffix,
      type
    };
    localStorage.setItem(key, JSON.stringify(saved));
  }
  saved.type = type;
  return saved;
}

function saveDevice(device) {
  localStorage.setItem('lan-transfer-device', JSON.stringify(device));
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

function fmtTime(ts) {
  const d = new Date(ts || Date.now());
  const pad = (x) => String(x).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toast(message, isError) {
  let box = document.getElementById('toast');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toast';
    box.className = 'toast';
    document.body.appendChild(box);
  }
  box.textContent = message;
  box.classList.toggle('toast-error', !!isError);
  box.classList.add('show');
  clearTimeout(box._timer);
  box._timer = setTimeout(() => box.classList.remove('show'), 2600);
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (_) {
    return false;
  }
}

function uploadFile(file, target, device, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', apiUrl('/api/upload'));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.setRequestHeader('X-Uploader', encodeURIComponent(device.name));
    if (target) xhr.setRequestHeader('X-Target', encodeURIComponent(target));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch (_) {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(data.file);
      else reject(new Error(data.error || `上传失败 (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('网络连接失败'));
    xhr.send(file);
  });
}

function startHeartbeat(device) {
  const ping = () => API.post('/api/hello', {
    id: device.id,
    name: device.name,
    type: device.type
  }).catch(() => {});
  ping();
  setInterval(ping, 5000);
}

function downloadUrl(name) {
  return apiUrl('/api/download?name=' + encodeURIComponent(name));
}

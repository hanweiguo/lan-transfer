'use strict';

const device = loadDevice('pc');
device.version = '1.0.4';
saveDevice(device);

const $ = (id) => document.getElementById(id);
let refreshing = false;
let lastSuccess = Date.now();

$('deviceName').value = device.name;
$('deviceName').addEventListener('change', (e) => {
  device.name = e.target.value.trim().slice(0, 20) || '电脑';
  e.target.value = device.name;
  saveDevice(device);
  API.post('/api/hello', device).catch(() => {});
  refresh();
});

function addUploadRow(name) {
  const row = document.createElement('div');
  row.className = 'upload-item';
  row.innerHTML = `<span class="name">${escapeHtml(name)}</span><span class="pct">0%</span><div class="progress"><div class="progress-bar"></div></div>`;
  $('queue').prepend(row);
  return {
    update(p) {
      row.querySelector('.pct').textContent = Math.round(p * 100) + '%';
      row.querySelector('.progress-bar').style.width = Math.round(p * 100) + '%';
    },
    done(error) {
      row.querySelector('.pct').textContent = error ? '失败' : '完成';
      row.querySelector('.progress-bar').style.width = '100%';
      row.querySelector('.progress-bar').style.background = error ? 'var(--danger)' : 'var(--success)';
      setTimeout(() => row.remove(), 4000);
    }
  };
}

async function sendFiles(files) {
  const target = $('target').value;
  for (const file of files) {
    const row = addUploadRow(file.name);
    try {
      await uploadFile(file, target, device, row.update);
      row.done(null);
      toast(`已发送：${file.name}`);
      refresh();
    } catch (err) {
      row.done(err.message);
      toast(err.message, true);
    }
  }
}

function renderFiles(files) {
  $('fileCount').textContent = files.length + ' 个文件';
  const box = $('fileList');
  if (!files.length) {
    box.innerHTML = '<div class="empty"><span class="empty-icon">📂</span>传输站还是空的，先发一个文件试试</div>';
    return;
  }
  box.innerHTML = files.map((f) => {
    const mine = f.uploader === device.name;
    const targetTag = f.target
      ? `<span class="tag tag-target">→ ${escapeHtml(f.target)}</span>`
      : '<span class="tag">所有人</span>';
    const mineTag = mine ? '<span class="tag tag-mine">我发的</span>' : '';
    return `<div class="file-item">
      <div class="file-icon">📄</div>
      <div class="file-main">
        <div class="file-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</div>
        <div class="file-meta"><span>${fmtSize(f.size)}</span><span>${escapeHtml(f.uploader)}</span><span>${fmtTime(f.uploadedAt)}</span>${targetTag}${mineTag}</div>
      </div>
      <div class="file-actions">
        <a class="icon-btn" href="${downloadUrl(f.name)}" download="${escapeHtml(f.name)}" title="下载">⬇</a>
        <button class="icon-btn danger" data-del="${escapeHtml(f.name)}" title="删除">🗑</button>
      </div>
    </div>`;
  }).join('');

  box.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.getAttribute('data-del');
      if (!confirm('确定删除传输站里的「' + name + '」吗？')) return;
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
  $('deviceCount').textContent = devices.length;
  const box = $('deviceList');
  if (!devices.length) {
    box.innerHTML = '<div class="empty">暂无设备</div>';
  } else {
    box.innerHTML = devices.map((d) => `<div class="device-card">
      <div class="avatar ${d.type === 'mobile' ? 'mobile' : ''}">${d.type === 'mobile' ? '📱' : '💻'}</div>
      <div><div class="device-name">${escapeHtml(d.name)}${d.id === device.id ? '（我）' : ''}</div>
      <div class="device-desc">${d.type === 'mobile' ? '手机端' : '电脑端'}${d.version ? ' v' + escapeHtml(d.version) : ''} · 刚刚活跃</div></div>
      <div class="online-dot"></div>
    </div>`).join('');
  }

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
    $('status').textContent = '服务运行中';
  } catch (_) {
    if (Date.now() - lastSuccess > 8000) {
      $('status').classList.add('offline');
      $('status').textContent = '连接已断开';
    }
  } finally {
    refreshing = false;
  }
}

const dropzone = $('dropzone');
dropzone.addEventListener('click', () => $('fileInput').click());
dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('dragging');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragging'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragging');
  if (e.dataTransfer.files.length) sendFiles(Array.from(e.dataTransfer.files));
});
$('fileInput').addEventListener('change', (e) => {
  if (e.target.files.length) sendFiles(Array.from(e.target.files));
  e.target.value = '';
});
$('refreshBtn').addEventListener('click', async () => {
  const btn = $('refreshBtn');
  btn.disabled = true;
  btn.textContent = '搜索中…';
  try {
    await API.post('/api/refresh', {});
    toast('已重新搜索局域网');
  } catch (_) {
    toast('搜索失败，请检查服务', true);
  } finally {
    btn.disabled = false;
    btn.textContent = '重新搜索';
  }
  refresh();
});

startHeartbeat(device);
refresh();
setInterval(refresh, 2000);

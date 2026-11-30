'use strict';

/* 手机 APK 的原生 UDP 自动发现封装；浏览器里自动降级为不可用 */

const UdpDiscovery = (() => {
  let cached = null;

  function plugin() {
    if (cached) return cached;
    const C = window.Capacitor;
    if (!C) return null;
    if (C.Plugins && C.Plugins.UdpDiscovery) cached = C.Plugins.UdpDiscovery;
    else if (typeof C.registerPlugin === 'function') cached = C.registerPlugin('UdpDiscovery');
    return cached;
  }

  return {
    supported() {
      return !!plugin();
    },
    async start(device) {
      const p = plugin();
      if (!p) return null;
      return p.start({ id: device.id, name: device.name });
    },
    async refresh() {
      const p = plugin();
      if (!p) return null;
      return p.refresh();
    },
    async getLocalIp() {
      const p = plugin();
      if (!p) return '';
      try {
        const result = await p.getLocalIp();
        return (result && result.ip) || '';
      } catch (_) {
        return '';
      }
    },
    onDiscovered(callback) {
      const p = plugin();
      if (!p || typeof p.addListener !== 'function') return;
      p.addListener('discovered', callback);
    }
  };
})();

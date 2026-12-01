'use strict';

/* 手机 APK 原生插件封装：UDP 发现 + 手机主机服务；浏览器里自动降级。
 *
 * Capacitor 8 的 window.Capacitor 只暴露底层 bridge（nativePromise / addListener），
 * 不再自动填充 window.Capacitor.Plugins，也没有 window.Capacitor.registerPlugin()。
 * 那些是 @capacitor/core 这个 ES module 才提供的；本项目页面是纯静态脚本、没有打包 core，
 * 所以这里直接走 bridge 的底层 API 调原生插件。 */

function capBridge() {
  const C = window.Capacitor;
  if (!C || typeof C.nativePromise !== 'function') return null;
  return C;
}

function callPlugin(plugin, method, options) {
  const C = capBridge();
  if (!C) return Promise.reject(new Error('当前环境不支持原生插件'));
  return C.nativePromise(plugin, method, options || {});
}

const UdpDiscovery = (() => {
  return {
    supported() {
      return !!capBridge();
    },
    start(device, options) {
      const o = options || {};
      return callPlugin('UdpDiscovery', 'start', {
        id: device.id,
        name: device.name,
        port: o.port || 0,
        host: !!o.host
      });
    },
    refresh() {
      return callPlugin('UdpDiscovery', 'refresh', {});
    },
    async getLocalIp() {
      try {
        const result = await callPlugin('UdpDiscovery', 'getLocalIp', {});
        return (result && result.ip) || '';
      } catch (_) {
        return '';
      }
    },
    onDiscovered(callback) {
      const C = capBridge();
      if (!C || typeof C.addListener !== 'function') return;
      C.addListener('UdpDiscovery', 'discovered', callback);
    }
  };
})();

const MobileServer = (() => {
  return {
    supported() {
      return !!capBridge();
    },
    start(device) {
      return callPlugin('MobileServer', 'start', {
        id: device.id,
        name: device.name,
        version: device.version || '1.0.5'
      });
    },
    stop() {
      return callPlugin('MobileServer', 'stop', {});
    },
    async isRunning() {
      try {
        const result = await callPlugin('MobileServer', 'isRunning', {});
        return !!(result && result.running);
      } catch (_) {
        return false;
      }
    }
  };
})();

# 局域网互传（LAN Transfer）

同一 Wi-Fi 下，电脑端与手机端安装后**自动发现彼此、互传文件**，无需填写任何地址。

- 电脑端：Electron 桌面应用（Windows）
- 手机端：Android APK
- 也支持纯网页方式：浏览器打开 `/pc` 与 `/m` 即可使用

## 功能

- **免配置自动发现**：两端通过 UDP 58765 广播应用标识、版本、设备 ID、角色和端口；只有标识为 `lan-transfer` 的设备才会进入在线列表，没装本应用的电脑不会被识别
- **发现失败可重试**：电脑端「重新搜索」、手机端「刷新」立即重发广播；手机端 6 秒未发现时自动扫描本地网段，并校验对端身份
- **双向传文件**：选目标设备上传，多文件、中文文件名、单文件上限 200 MB，支持下载与删除
- **扁平化 UI**：蓝白配色、无渐变重阴影的扁平设计（v1.0.3 起）

## 快速开始（源码运行）

需要 Node.js 18+。

```bash
npm install          # 如有顶层依赖
node server.js       # 或双击 启动电脑端.bat
```

- 电脑端：<http://localhost:8765/pc>
- 手机端：同一 Wi-Fi 下访问 `http://<电脑局域网IP>:8765/m`

首次运行 Windows 防火墙弹窗请选择「专用网络」，否则手机连不上。

## 构建安装包

### Windows 桌面应用

```bash
cd desktop
npm install
npm run dev     # 开发模式
npm run dist    # 生成安装版与便携版 exe，输出到 desktop/dist/
```

### Android APK

需要 JDK 21 和 Android SDK（platform 35/36、build-tools 35/36）。

```bash
cd mobile
npm install
node sync-www.js        # 把 public/ 的页面同步为 www/
npx cap sync android
cd android
./gradlew assembleDebug # Windows 用 gradlew.bat
```

APK 输出在 `mobile/android/app/build/outputs/apk/debug/app-debug.apk`。

> 注意：本项目的 Android 工程与 Electron 打包脚本引用上一级目录的 `public/` 与 `server.js`。如果构建时提示找不到资源，请保持仓库原有目录结构。

## 目录结构

```
.
├── server.js              # 零依赖 HTTP 服务 + UDP 自动发现
├── public/                # 两端网页（电脑端与手机端共用样式）
│   ├── pc.html / pc.js
│   ├── mobile.html / mobile.js
│   ├── common.js          # API 封装（含自定义 API base）
│   ├── udp-discovery.js   # 浏览器侧发现（PWA 用）
│   └── app.css
├── desktop/               # Electron 主进程与打包配置
├── mobile/                # Capacitor 工程与 Android 原生 UDP 插件
├── releases/              # 历史版本安装包（不纳入 git）
└── 启动电脑端.bat
```

## 安全说明

这是一个**局域网 demo**，HTTP 明文传输，没有身份认证和传输加密：

- 只应在可信的局域网内使用，不要暴露到公网
- 安装包与 APK 未做正式签名，首次安装会有系统提示
- 传输站里的文件保存在电脑本地（安装版在 `%APPDATA%\LAN Transfer\shared`），请注意及时清理敏感文件

## 许可证

MIT，见 [LICENSE](LICENSE)。

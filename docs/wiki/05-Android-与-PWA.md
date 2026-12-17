# 05 · Android 与 PWA

## APK

| 项 | 值 |
| --- | --- |
| applicationId | `dev.codebuddy.pocket`（为覆盖升级与旧配对数据保持兼容） |
| 显示名 | AgentDock |
| 版本 | 由根 `package.json` 推导（当前 1.0.0 / versionCode 1000000） |
| minSdk / targetSdk | 26（Android 8.0）/ 34 |
| 方向 | 仅竖屏，`adjustResize` 键盘避让 |
| 权限 | `INTERNET`、`ACCESS_NETWORK_STATE`、`VIBRATE` |

构建：

```powershell
npm.cmd run build:apk        # 构建 Web → 同步资源 → Gradle assembleRelease
npm.cmd run build:apk:debug  # debug 变体（applicationId 带 .debug）
npm.cmd run sync:android    # 只同步 dist/ → android/app/src/main/assets/www/
```

工具链：JDK 17、Android SDK（Platform 34 + Build-Tools 34.0.0）、Gradle 8.7（AGP 8.5.2）。脚本优先读取 `JAVA_HOME` / `ANDROID_HOME` / `GRADLE_BIN`，其次找本机工具链，最后试 `PATH`。

## 原生壳做了什么

纯 Java WebView，无 AndroidX / Kotlin：

- **离线资源**：加载 `http://appassets.androidplatform.net/`（用 http 是为了不被 WebView 当作混合内容拦截 `ws://`），`shouldInterceptRequest` 从 `assets/www/` 读取并按扩展名返回 MIME；非法路径 404。
- **App 全屏**：UA 追加 `AgentDockApp/0.2`，前端据此给 `<html>` 加 `is-app`，隐藏展台与假状态栏。
- **系统返回键**：前端注册 `window.__cbBack()`，依次关闭语音 / 配对 / Diff / 审批 / 项目详情 / 历史弹层；回到首页后移到后台保留现场。
- **配对深链**：`agentdock://pair` 由 `singleTask` Activity 接收，经 `__agentdockPair` 桥预填地址与配对码。
- **自动更新桥**：`__agentdockUpdater` 下载节点上的新 APK 到缓存目录，校验 SHA-256 后经 `ApkProvider`（`content://`）交给系统安装器；包名与签名由 App 安装前校验。
- **外观**：深色状态栏 / 导航栏、Android 12+ 启动页、自适应图标（含 monochrome）、`configChanges` 防止旋转重建。
- **安全**：外链交给系统浏览器；`allowFileAccess(false)`、`usesCleartextTraffic(true)`（M1 局域网 ws）、`allowBackup(false)`；release 包关闭 WebView 调试。

## 签名

`android/keystore/codebuddy-pocket.jks`（PKCS12，别名 `codebuddy-pocket`，口令见 `android/keystore.properties`）是原型侧载演示密钥，口令随仓库公开。上架或正式分发前请替换为自己的密钥，并不要把正式密钥提交到仓库。

## PWA

- `public/manifest.webmanifest` + 192 / 512 / maskable 512 图标已就绪。
- 部署到 HTTPS 后可「添加到主屏幕」，独立窗口同样启用全屏布局。
- 未注册 Service Worker：安装 PWA 不等同于离线缓存，离线请用 APK。

## 调试

- debug 包保留 `WebView.setWebContentsDebuggingEnabled(true)`，桌面 Chrome 打开 `chrome://inspect` 调试。
- APK 默认仍是演示模式；配对节点后进入真实模式。

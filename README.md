# AgentDock · 手机上的编码 Agent 指挥舱

> 把编码 Agent，装进口袋。不在电脑前，也能查看项目、指挥 CodeBuddy / Codex / OpenCode、批准关键操作。

**中文** · [English](README.en.md)

相关链接：[OpenCode](https://opencode.ai/)（开源 AI 编码 Agent） · [深度文档](docs/) · [项目 Wiki](docs/wiki/Home.md) · [变更台账](变更.md)

AgentDock 是一个**可交互的高保真 Web 原型**：手机端 App 界面 + 桌面端「展台」画框，并附带可直接安装的 **Android APK**（原生 WebView 壳，静态资源内置）与 PWA manifest。它有两种形态：

- **演示模式**：未配对时的完整可玩界面，内置模拟数据（项目、Diff、审批、回执、会话），适合看设计与交互。
- **真实模式（M1）**：在手机或浏览器里配对电脑上的**桌面节点**后，读取本机真实的 CodeBuddy / Codex / OpenCode 项目，把指令通过局域网 WebSocket 送到电脑，由选定的 Agent CLI 在真实工作区执行，并流式回传文本与工具调用。

名字里的 Dock 既指手机停靠到电脑节点，也指把桌面上的编码 Agent 收进同一个口袋指挥台。

![桌面端展台](docs/screenshots/desktop-home.png)

| 手机 · 指挥台 | 手机 · 移动审批 | 手机 · 对话 | 手机 · 语音指令 |
| --- | --- | --- | --- |
| ![手机指挥台](docs/screenshots/mobile-home.png) | ![移动审批](docs/screenshots/mobile-approval.png) | ![手机对话](docs/screenshots/mobile-chat.png) | ![语音指令](docs/screenshots/mobile-voice.png) |

| Android APK · 指挥台 | Android APK · 移动审批 | Android APK · 对话 |
| --- | --- | --- |
| ![Android 指挥台](docs/screenshots/android-home.png) | ![Android 移动审批](docs/screenshots/android-approval.png) | ![Android 对话](docs/screenshots/android-chat.png) |

> Android 截图为 Android 14 模拟器（LDPlayer，910 × 1600）中的 APK 实机画面：状态栏由原生壳着色，返回键逐级关闭浮层，审批、部署、对话闭环都在 WebView 内真实跑通。

---

## 功能亮点

- **手机端五页**：指挥台 / 项目 / 对话 / 收件箱 / 我的，深色任务控制台风格，桌面端带暖米色展台画框。
- **真实连接**：同一 Wi-Fi（或 Tailscale）直连电脑节点，代码始终留在电脑上；配对码换 token，节点只保存 token 的 SHA-256。
- **三套 Agent 驱动**：CodeBuddy（ACP）、OpenAI Codex CLI（app-server）、OpenCode CLI（`opencode acp`），可在「我的 → 执行 Agent」切换，各自的工作空间、模型、历史与技能互不串线。
- **真实流式对话**：文本增量、工具卡、工具输出与失败标记；连续 Read / Grep / Glob 聚合为一张可展开卡。
- **操作确认窗口**：Agent 请求运行命令或修改文件时，手机弹窗展示真实命令 / 文件路径，选择「允许一次 / 拒绝」。
- **三档操作权限**：每次询问（默认）/ 自动接受编辑 / 完全访问（红色二次确认），当前轮次中途也可切换。
- **会话与模型**：按会话选择模型、读取本地历史会话并续聊、`session/load` 恢复、每轮结束记录会话 id。
- **断线重连**：自动退避重连，恢复运行中的轮次、流式内容与未决确认；节点重启后未完成的消息明确标记为已中断。
- **项目能力**：空间分组与备注、收藏置顶、真实 `git diff` 查看、项目信息面板、Diff 审查。
- **项目详情**：项目卡片信息按钮打开全屏详情（概览 / 文件 / 会话），可收藏、备注、看 Diff，点历史会话直达对话。
- **对话三模式**：计划 / 执行 / 问答，默认执行；计划只分析不改文件，问答只读回答，模式随消息下发并持久化。
- **执行中引导**：本轮运行时可在「排队 / 引导」之间选择；引导会打断当前轮次，立即在同一会话里发送你的消息继续对话。
- **历史会话分页**：历史会话先读最近 5 条，上滑到顶部再每次加载 10 条更早消息，阅读位置不跳。
- **技能快捷使用**：合并各 Agent 的全局技能与当前项目技能，插入草稿后再发送。
- **离线可用**：演示模式不请求任何外部接口；字体随构建打包；APK 内置全部静态资源。

---

## 快速开始

环境要求：Node.js 20+（开发时使用 Node 24 / npm 11）。

```powershell
# 在仓库根目录
npm.cmd install --registry=https://registry.npmmirror.com
npm.cmd run dev
```

打开终端提示的地址（默认 <http://localhost:5173>）。

- **桌面浏览器（宽 ≥ 881px）**：显示暖色纸感展台——左侧产品宣言、中间 432px 手机机身、右侧交互指南与配色板。窗口宽度小于 1160px 时右侧指南自动收起。
- **手机或窄窗口（宽 ≤ 880px）**：隐藏展台，App 全屏铺满视口，适配刘海安全区；也可以用浏览器 DevTools 切到 390 × 844 查看。
- **Windows PowerShell** 可能拦截 `npm.ps1`，因此统一使用 `npm.cmd`。

---

## 真实模式（M1）：同一 Wi-Fi 直连

一句话：电脑跑节点，手机连节点，代码始终留在电脑上。完整说明见 [`docs/LIVE.md`](docs/LIVE.md)。

### 1. 电脑端启动节点

```powershell
npm.cmd run node
# 可选：固定配对码（不设置则每次启动随机）
# $env:CB_PAIR_CODE='168987'; npm.cmd run node
# 或：node node/server.mjs --pair-code=168987
```

首次运行会生成 `~/.codebuddy-pocket/node.json`（token 哈希、模型、按会话的模型偏好、空间备注/收藏、当前 Agent 驱动），终端会打印：

- **6 位配对码**（默认每次启动随机，重启即更换；可用 `CB_PAIR_CODE` 或 `--pair-code` 固定）
- **手机访问地址**（例如 `http://192.168.10.139:8787`）
- **识别到的真实空间数量**与当前 Agent / 模型

Windows 防火墙首次监听 8787 可能弹窗；如果手机连不上且没有弹窗：

```powershell
netsh advfirewall firewall add rule name="AgentDock 8787" dir=in action=allow protocol=TCP localport=8787
```

### 2. 手机端配对

- **浏览器**：手机和电脑在同一 Wi-Fi，直接打开终端打印的 `http://<电脑IP>:8787`，填写 6 位配对码。
- **APK**：安装 `release/AgentDock-v<版本>.apk`（当前版本见 `package.json`）→「我的」→「连接真实节点」→ 填地址和配对码。也可以点开节点终端里的配对链接或扫二维码（`agentdock://pair?host=…&code=…`），地址与配对码会自动填好；配对成功的地址会进入「最近节点」。
- 使用 Tailscale 时地址填 `100.x.y.z:8787` 或 MagicDNS 名称即可跨网络访问；同一 Tailscale 账户的设备可留空配对码直接连接（节点校验来源设备 UserID，共享设备除外；`CB_TRUST_TAILNET=0` 可关闭）。

配对成功后手机保存明文 token（localStorage），节点只保存其 SHA-256；之后 WebSocket 每次握手都用 token 认证。

### 3. 连接之后能做什么

- **执行 Agent 切换**：CodeBuddy / Codex / OpenCode 三选一，切换后按新驱动重建工作空间与项目列表并刷新模型；运行中不可切换，不同驱动的实时线程互不串线，同一路径项目的收藏与备注跨驱动保留。
- **空间与备注**：按项目/客户分组列出真实空间，可搜索、筛选、收藏、添加备注（节点侧持久化）。
- **真实流式对话**：指令经 WS 到节点，按当前驱动启动 CLI，文本增量与工具卡实时出现，工具失败标红。
- **操作确认与权限**：默认「每次询问」；确认窗显示项目、真实命令或文件路径与预览；「完全访问」必须红色二次确认。
- **会话恢复**：每轮记录会话 id（CodeBuddy / OpenCode `sessionId`、Codex `threadId`），下一轮自动恢复；历史会话可载入并继续。
- **工作区改动**：对话页「改动」按钮或工具卡「查看 Diff」向节点请求真实 `git diff HEAD`（含暂存与未跟踪文件）。
- **应用自动更新**：连接节点后对比版本，有新 APK 时从节点下载（校验 SHA-256、包名与签名）并拉起系统安装器。
- **断线重连**：手机 WS 自动退避重连；重连后按节点快照恢复运行中的轮次与未决确认，不会被上次浏览的历史会话覆盖；节点重启后重启前未完成的消息标记为「已中断」而不是永远转圈。

### 4. 冒烟验收

```powershell
npm.cmd run smoke
```

会启动一个独立节点（8799 端口 + 临时状态目录），自动验证配对、认证、空间与技能扫描、模型列表、历史会话、真实 ACP 流式回复与续聊等。需要本机 CLI 已登录；若付费额度耗尽，可用 `$env:SMOKE_MODEL='hy4flash-free'; npm.cmd run smoke`。权限与重连流程用 `npm.cmd run smoke:approval`（假 CLI，不消耗额度）。

### 5. M1 边界

公网中继、推送通知、扫码配对、账号体系、TLS / 端到端加密不在 M1 内。局域网内是明文 `ws://`，请只在可信 Wi-Fi 下使用。

---

## 打包 Android APK

仓库自带纯 Java 的 Android 原生壳（`android/`），不依赖 AndroidX / Kotlin：WebView 通过 `http://appassets.androidplatform.net/` 虚拟域名读取内置资源，静态页面无需网络；配对后通过局域网 WebSocket 连接桌面节点。

```powershell
npm.cmd run build:apk        # 构建 Web → 同步资源 → 签名打包 release/AgentDock-v1.0.8.apk
npm.cmd run build:apk:debug  # debug 变体（applicationId 带 .debug 后缀）
npm.cmd run sync:android    # 只把现有 dist/ 同步到 android/app/src/main/assets/www/
```

换机器时需要自备 **JDK 17**、**Android SDK**（Platform 34 + Build-Tools 34.0.0）与 **Gradle 8.7**（AGP 8.5.2）；`scripts/build-apk.mjs` 会优先读取 `JAVA_HOME` / `ANDROID_HOME` / `GRADLE_BIN`，其次查找本机工具链，最后尝试 `PATH`。

安装：`adb install -r "release\AgentDock-v<版本>.apk"`，或把 APK 发到手机后允许「安装未知来源应用」。

**签名说明**：仓库内的 `android/keystore/codebuddy-pocket.jks` 是原型侧载用的演示密钥，口令公开；正式分发前请替换为自己的密钥，且不要把正式密钥提交到仓库。

PWA：`public/manifest.webmanifest` 与图标已就绪，部署到 HTTPS 后可「添加到主屏幕」；未注册 Service Worker，离线使用请安装 APK。

---

## 项目结构

```text
AgentDock/
├─ index.html
├─ src/                        # 前端（React + TypeScript）
│  ├─ App.tsx                  # 模式路由：已配对 → LiveApp，否则 DemoApp
│  ├─ DemoApp.tsx / screens/    # 演示模式外壳与五个页面
│  ├─ components/              # 通用 UI、消息卡、Markdown、Diff、审批、配对等
│  ├─ hooks/useBuddy.ts        # 演示模式状态与模拟流式回复
│  ├─ live/                    # 真实模式：useLive、LiveApp、五个实时页面、纯函数模块
│  ├─ styles/                  # 手写 CSS（设计令牌、页面、浮层、真实模式、展台）
│  └─ data.ts / types.ts        # 演示数据与领域类型
├─ node/                       # 桌面节点（Node.js，无框架）
│  ├─ server.mjs               # HTTP 静态托管 + WebSocket + 配对 + 轮次/审批/线程
│  └─ lib/                     # 驱动（CodeBuddy/Codex/OpenCode）、空间扫描、Diff、会话、状态存储
├─ shared/pairLink.mjs         # agentdock://pair 深链构建/解析
├─ scripts/                    # APK 构建、资源同步、真实链路冒烟
├─ tests/                      # node:test 单测 + 假 CLI 夹具
├─ android/                    # 原生 WebView 壳（纯 Java，无 androidx）
├─ docs/                       # LIVE / ARCHITECTURE / DESIGN / wiki / 截图
├─ public/                     # favicon、PWA manifest 与图标
└─ release/                    # 签名 APK 产物（不入库）
```

技术栈：React 19、Vite 8、TypeScript 7（strict）、lucide-react 图标、手写 CSS（无 UI 框架、无 Tailwind）、Node.js（`ws`、`qrcode-terminal`）。

---

## 测试

```powershell
npm.cmd run test:unit       # 单测：解析器、模型、权限、Markdown、空间、技能、驱动、节点协议、重连状态
npm.cmd run smoke:approval  # 假 ACP CLI：允许 / 拒绝 / 重连补发 / 停止 / 备注 / 重连状态恢复
npm.cmd run smoke           # 真实链路：配对 → 空间/技能/历史 → ACP 两轮续聊（需 CLI 已登录）
npm.cmd run build           # tsc --noEmit 严格类型检查 + vite build
```

测试覆盖的详细说明见 [`docs/wiki/06-测试与验收.md`](docs/wiki/06-测试与验收.md)。

---

## 设计系统速览

- **气质**：Field Dark / 任务控制台。深墨绿黑底 + 暖米白「纸张」+ 信号青柠色主操作 + 警示橙审批色；不使用常见的 AI 紫色渐变。
- **字体**：标题 Noto Serif SC（编辑部质感），正文 Noto Sans SC，标签 / 代码 / 数据 JetBrains Mono。
- **桌面展台**：暖米色纸面、细网格、编辑部式排版；左侧宣言、右侧「上手试一试」与四色色板；手机画框 432px，带灵动岛、状态栏与侧键。
- **动效**：内容块按序上浮、审批 / 推送 / 完成状态平滑过渡、流式光标、声波条、Toast 回弹；支持 `prefers-reduced-motion`。
- **可访问性**：语义化按钮与 `aria-*` 标签、弹层 `role="dialog"`、`Esc` 关闭、清晰焦点环、深色界面下的对比度。

更完整的设计说明见 [`docs/DESIGN.md`](docs/DESIGN.md)。

---

## 文档与 Wiki

| 文档 | 内容 |
| --- | --- |
| [`docs/wiki/Home.md`](docs/wiki/Home.md) | 项目 Wiki 入口（快速开始、架构、协议、驱动、Android、测试、排障、重连） |
| [`docs/LIVE.md`](docs/LIVE.md) | 真实连接：启动、配对、协议、权限、空间扫描、安全边界、验收 |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 原型现状与真实产品架构、协议与路线图 |
| [`docs/DESIGN.md`](docs/DESIGN.md) | 信息架构、视觉系统与交互设计 |
| [`变更.md`](变更.md) | 逐次改动的级别、范围、验收与结论台账 |

---

## 已知限制

- 演示模式的业务数据只在内存里，刷新即恢复初始场景（设置除外）；语音是模拟转写，不会请求麦克风。
- 真实模式只支持同一 Wi-Fi（或 Tailscale / 隧道）直连，没有公网中继、推送通知、扫码配对、账号体系或 TLS；局域网内为明文 `ws://`。
- 操作确认只在 App 前台连接时可见，没有系统级推送唤醒；10 分钟无响应自动拒绝。
- 「完全访问」会跳过全部权限确认，命令 / 文件修改 / 删除直接执行，开启前请确认工作区可恢复且只连接可信设备。
- 节点重启会中断正在执行的轮次（CLI 进程无法恢复），界面会明确标记为已中断；不会自动续跑。
- Codex 驱动依赖本机已安装并登录的 `codex`（app-server 协议为实验性）；OpenCode 驱动依赖本机 OpenCode CLI（当前验证 2.5.1）。
- Android APK 使用公开口令的原型自签名密钥，仅适合侧载体验；未接入系统推送、生物识别、文件选择等原生能力。
- PWA 未注册 Service Worker，安装后不等同于离线缓存。

---

## License

[MIT](LICENSE) © 2026 yc168

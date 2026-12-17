# 产品与技术架构 · AgentDock

> 本文分两部分：**A. 原型现状**（这个仓库里实际运行的东西）与 **B. 真实产品架构**（如果要把「在手机上指挥 CodeBuddy」做成真产品，需要哪些组件、协议与安全边界）。两部分刻意分开，避免把原型的模拟逻辑误当成真实实现。
>
> **M1 更新**：仓库现在已经包含一条真实链路（桌面节点 + 局域网 WebSocket + 真实 CodeBuddy CLI）。它的实现细节、协议与安全边界见 [`LIVE.md`](LIVE.md)；本文 A 部分描述的是仍保留的演示模式，B 部分是完整产品蓝图。

---

## A. 原型现状

### A1. 运行时结构

```text
index.html
└─ src/main.tsx           字体包（Noto Serif SC / Noto Sans SC / JetBrains Mono）+ styles.css + 原生壳 / PWA 独立窗口标记（html.is-app）+ createRoot
   └─ App.tsx             useBuddy() 持有全部业务状态；展台布局 + 手机画框 + 浮层编排
      ├─ FakeStatusBar    仅桌面画框内可见的状态栏（时间、灵动岛、信号）
      ├─ .app-body        根据 tab 渲染五个 Screen 之一
      │  ├─ HomeScreen     指挥台
      │  ├─ ProjectsScreen 项目
      │  ├─ ChatScreen     对话
      │  ├─ InboxScreen    收件箱
      │  └─ MeScreen       我的
      ├─ BottomNav        五栏底部导航（角标来自 pendingApprovals / unreadNotices / 当前会话 busy）
      └─ 浮层（均在 .app 内绝对定位）
         ├─ ProjectDetail  z-index 40（全屏层）
         ├─ DiffSheet      z-index 70（底部全高弹层）
         ├─ ApprovalSheet  z-index 70（底部弹层，决策后 1.1s 自动收起）
         ├─ PairSheet      z-index 70
         ├─ VoiceOverlay   z-index 80（全屏层）
         └─ Toast          z-index 90
```

`BottomNav` 在所有页面常驻、位于 z-index 30。首页 / 项目 / 收件箱 / 我的四个页面为 `.screen` 滚动容器，底部预留 `--nav-h + safe-area` 的内边距；对话页是 `.chat-screen` 弹性列，只有 `.chat-scroll` 滚动，输入区（`.composer-dock`）贴底并抬到导航上方。

### A2. 状态模型（`src/hooks/useBuddy.ts`）

全部业务状态集中在这一个 Hook 里，`App` 只负责导航与浮层的 UI 状态（当前 tab、当前会话项目、打开的是哪个详情 / 审批 / Diff / 语音 / 配对）。这样切换 Tab、打开详情或语音层都不会打断正在进行的流式回复。

| 状态 | 类型 | 说明 | 刷新后 |
| --- | --- | --- | --- |
| `projects` | `Project[]` | 5 个项目；`favorite` 可切换 | 重置 |
| `approvals` | `Approval[]` | 初始只有 `apr-push`（等待授权）；对话触发 `部署` 会追加部署审批 | 重置 |
| `notices` | `Notice[]` | 任务回执；`read` 可单条 / 全部已读 | 重置 |
| `threads` | `Record<projectId, Thread>` | 5 条线程的消息流（文本 / 工具卡 / 测试卡 / 审批卡） | 重置 |
| `pushPhase` | 派生 | `waiting → pushing → done` 或 `rejected`，由 `apr-push` 状态与 `pushDone` 推导 | 重置 |
| `busyByProject` / `typingByProject` | `Record<id, boolean>` | 按项目隔离的「回复中 / 思考中」 | 重置 |
| `settings` | `Settings` | 四个偏好开关 | 写入 `localStorage['cb-pocket-settings']` |
| `toast` | `ToastItem \| null` | 全局轻提示，2.8s 自动消失 | — |

**并发与同步细节**

- 每个项目独立的 `busy` 标记：`checkout-api` 在回复时仍可切到 `docs-site` 发送指令。
- 所有定时器通过 `later()` 登记到一个 `useRef<number[]>`，卸载时统一清理；流式输出用 `setInterval` 逐字推进（速度按文本长度自适应：2 / 3 / 5 字每 24ms）。
- 审批决策 `resolveApproval(id, 'approve' | 'reject')` 是唯一入口：先原子更新审批状态（并用 `approvalsRef` 防止双击重复触发），再按 `kind`（`push` / `deploy` / `shell`）在延时后向对应线程追加工具卡与回复、写入回执、弹 Toast 与触感反馈。
- `pushPhase` 不是独立状态，而是 `apr-push.state` 与 `pushDone` 的派生值，因此首页 Hero、主任务卡、项目详情、收件箱与导航角标天然保持一致。

### A3. 模拟 Agent 的回复规划

`buildReply(projectId, text, approvals, projects, hasHistory)` 是一个纯函数式的关键词路由器，按顺序匹配：

| 触发词 | 行为 |
| --- | --- |
| `部署 / 发布到 / 上线 / deploy` | 若已有待处理的部署审批 → 文字提醒；否则返回文字 + 新建 `deploy` 审批（带 `extra` 审批卡消息与 `newApproval`） |
| `PR / 合并请求 / pull request` | 在推送完成后可创建 PR 的引导回复 |
| `提交 / 推送 / push` | 根据 `pushPhase` 说明当前状态，或引导发起部署 |
| `测试` | 返回测试摘要文字（`checkout-api` 附带测试卡 / 失败用例信息等） |
| `解释 / 风险 / 审查` | 解释当前改动与风险点 |
| `Diff / 改动` | 附工具卡，可通过 `onOpenDiff` 打开 Diff 面板 |
| `并发 / 边界 / 重试 / 竞态` | 针对并发幂等路径的说明 |
| 其他 | 有历史时复述指令并请求确认；空会话时给出针对项目状态的默认回复 |

所有文本都在 `useBuddy.ts` 内，不请求网络。

### A4. 真实产品替换点

| 原型模块 | 替换为 |
| --- | --- |
| `src/data.ts` | 桌面节点同步下来的项目快照（无常驻业务数据在手机端） |
| `buildReply` 流式模拟 | 通过 WebSocket / SSE 转发到桌面节点的 CodeBuddy 会话事件 |
| `resolveApproval` 定时器 | 把签名后的决策回传节点，由节点侧执行命令并上报真实输出 |
| `VoiceOverlay` 模拟转写 | 系统 ASR / 端侧识别，识别文本仍由用户确认后发送 |
| 「测试连接」随机延迟 | 真实 `ping/pong` 往返测量与节点在线状态 |
| 静态配对二维码 | 节点生成的一次性配对令牌 + 扫码后 X25519 密钥协商 |

### A5. Android 原生壳与 PWA 封装

为了让原型能作为独立 App 装进口袋，而不只是浏览器里的页面，仓库在 `android/` 下提供了一个**零第三方依赖的纯 Java WebView 壳**（只使用 `android.*` 框架 API，不引入 AndroidX / Kotlin / Capacitor），同时补齐了 PWA manifest。

```text
android/app/src/main/
├─ AndroidManifest.xml      单 Activity（MainActivity）· 仅竖屏 · adjustResize
├─ java/dev/codebuddy/pocket/MainActivity.java
├─ res/                     Theme.Material.NoActionBar + 自适应图标（含 monochrome）
└─ assets/www/              由 scripts/sync-android.mjs 从 dist/ 同步（不提交）
```

**资源加载：虚拟 HTTPS 域名而非 `file://`**

- `MainActivity` 启动后加载 `https://appassets.androidplatform.net/index.html`，并通过 `shouldInterceptRequest` 从 `AssetManager` 读取 `assets/www/` 下的文件，按扩展名返回 MIME（html / js / css / woff2 / png / svg / webmanifest 等）。
- 好处：拥有正常的安全上下文（ES Module、`localStorage`、Clipboard API 可用），不需要 `file://` 的宽松设置；同时 `allowFileAccess(false)`、`allowContentAccess(false)`、`usesCleartextTraffic(false)`。
- 缓存策略：`/assets/*` 返回 `public, max-age=31536000, immutable`，其余 `no-cache`；路径含 `..` 或反斜杠直接 404；响应带 `X-Content-Type-Options: nosniff`。
- 外部链接：非虚拟域名的 http(s) 链接交给系统浏览器，其它 scheme 忽略。

**App 模式与返回键桥**

- 原生侧在默认 UA 后追加 ` AgentDockApp/0.1`。`src/main.tsx` 检测 UA 标记，或检测 PWA 独立窗口（`display-mode: standalone` / iOS `navigator.standalone`），给 `<html>` 加 `is-app`。
- `showcase.css` 末尾的 `html.is-app` 规则隐藏展台、装饰、手机机身外壳与假状态栏，让 `.app` 全屏铺满并抵消桌面画框的顶部偏移；`detail-overlay` / `voice-layer` 的 `top` 归零。因此平板横屏或桌面 PWA 窗口也不会露出桌面展台。
- 返回键：`MainActivity.onBackPressed()` 调用 `webView.evaluateJavascript("window.__cbBack()")`。`App.tsx` 注册的 `__cbBack` 按 **语音 → 配对 → Diff → 审批 → 项目详情 → 聊天历史 → 回到指挥台 Tab** 的顺序逐级关闭；聊天历史弹层由 `ChatScreen` 监听可取消的 `cb-back` CustomEvent 处理。全部处理完仍返回 `false` 时，原生侧调用 `moveTaskToBack(true)` 把任务退到后台而不销毁，保留现场。
- Activity 声明 `configChanges` 覆盖方向 / 屏幕尺寸 / 密度 / uiMode，避免软键盘或深浅色变化触发重建；`onSaveInstanceState` / `restoreState` 兜底进程回收；`onDestroy` 释放 WebView。
- 外观：`Theme.Material.NoActionBar`，状态栏 / 导航栏 `#0B0D0B`；Android 12+（`values-v31`）启动页背景同色 + 自适应图标；图标为深色底 + 青柠圆角方块 + 深色 `>_` 符号，并提供 Android 13+ `monochrome` 单色图层。
- 权限：`INTERNET`（为接入真实节点预留，原型不发起真实请求）、`VIBRATE`（WebView 中 `navigator.vibrate` 需要）。关闭 `allowBackup`。原型阶段开启 `WebView.setWebContentsDebuggingEnabled(true)` 以便 `chrome://inspect`，正式发布前应关闭。

**构建与签名**

```text
npm.cmd run build:apk
  ├─ npm run build（tsc --noEmit && vite build）→ dist/
  ├─ 同步 dist/ → android/app/src/main/assets/www/
  ├─ gradle assembleRelease（先 --offline，失败再联网）
  │    AGP 8.5.2 · Gradle 8.7 · JDK 17 · compileSdk / targetSdk 34 · minSdk 26
  └─ 复制 app-release.apk → release/AgentDock-v0.1.0.apk + 打印体积 / SHA-256
```

- 签名：`android/keystore.properties` 指向原型自签名密钥 `android/keystore/codebuddy-pocket.jks`（PKCS12，别名 `codebuddy-pocket`，口令 `codebuddy2026`，随仓库公开）。APK 采用 v2 签名方案，`versionCode 1` / `versionName 0.1.0`。仅用于侧载；正式分发需替换密钥并改用安全的口令注入方式。
- PWA：`public/manifest.webmanifest` + `public/icons/`，`display: standalone`、`orientation: portrait`、`theme_color #0b0d0b`，未注册 Service Worker（离线依赖原生壳内置资源）。

---

## B. 真实产品架构

### B1. 角色与拓扑

```text
┌──────────────────────┐        HTTPS / WSS (TLS 1.3)        ┌─────────────────────────┐
│  AgentDock    │ ───────────────────────────────────▶ │  Relay 中继（无状态）    │
│  手机 PWA / 原生壳    │ ◀─────────────────────────────────── │  · 设备注册 / 推送触发   │
│  · 只读展示与决策 UI  │                                      │  · 密文路由，不解正文    │
│  · 持有会话密钥       │                                      └───────────┬─────────────┘
└──────────────────────┘                                                  │ WSS 长连（节点主动外连）
                                                                           ▼
                                                              ┌─────────────────────────┐
                                                              │  Desktop Node（你的电脑）│
                                                              │  codebuddy remote node  │
                                                              │  · CodeBuddy CLI/SDK    │
                                                              │  · Git 工作区与工具执行  │
                                                              │  · 审批策略与命令白名单  │
                                                              │  · 持有同一会话密钥      │
                                                              └─────────────────────────┘
```

**关键原则：代码与命令执行永远留在桌面节点，手机只是「带授权的遥控器」。** 中继只看到密文信封和路由元数据，不知道你在改哪个仓库、输入了什么指令。

### B2. 配对与信任建立

1. 桌面端执行 `codebuddy remote pair`（或点 CodeBuddy 桌面端「连接手机」），本地生成：
   - 一对临时 X25519 密钥；
   - 一个高熵一次性配对令牌（编码成短码，便于手输）；
   - 展示二维码（`cbpair://` + 节点 ID + 令牌 + 中继地址）。
2. 手机扫码或输入短码后，向中继提交配对请求；桌面端长连接收到后弹出确认（展示手机型号 / IP 归属地），用户点确认。
3. 双方通过中继转发完成 X25519 ECDH + HKDF-SHA256，导出 `sessionKey`；后续所有帧用 AEAD（如 XChaCha20-Poly1305 或 AES-256-GCM）加密，单调递增的 `seq` 防止重放。
4. 配对完成后令牌立即作废；桌面端可随时在「已配对设备」列表吊销某台手机，吊销通过下一次密钥轮换生效。

首版可只做「单用户 + 最多 N 台离线节点」，不做多租户团队协作。

### B3. 加密信道与消息帧

链路层：手机 ⇄ 中继 ⇄ 桌面节点，两段均为 WSS；中继按 `nodeId` 路由，离线时缓冲有限条数并触发推送。

信封（明文字段仅用于路由）：

```json
{
  "v": 1,
  "nodeId": "node_studio_mac",
  "deviceId": "dev_phone_01",
  "seq": 128,
  "nonce": "base64…",
  "ciphertext": "base64…"
}
```

解密后的业务消息（归一化事件流）：

```ts
type ClientToNode =
  | { type: 'hello'; sinceSeq?: number }
  | { type: 'subscribe'; projectIds: string[] }
  | { type: 'prompt'; projectId: string; threadId: string; text: string; voice?: boolean }
  | { type: 'decision'; approvalId: string; decision: 'approve' | 'reject'; nonce: string }
  | { type: 'interrupt'; projectId: string; threadId: string }
  | { type: 'markRead'; noticeIds: string[] }
  | { type: 'ping'; t: number }

type NodeToClient =
  | { type: 'snapshot'; projects: Project[]; approvals: Approval[] }
  | { type: 'event'; projectId: string; threadId: string; event: AgentEvent }
  | { type: 'approval.request'; approval: Approval }
  | { type: 'approval.resolved'; approvalId: string; state: ApprovalState; by: 'phone' | 'desktop' }
  | { type: 'notice'; notice: Notice }
  | { type: 'presence'; online: boolean; agentVersion: string }
  | { type: 'pong'; t: number; tServer: number }

type AgentEvent =
  | { kind: 'message.delta'; messageId: string; delta: string }
  | { kind: 'message.done'; messageId: string }
  | { kind: 'tool.start'; tool: ToolSummary }
  | { kind: 'tool.finish'; tool: ToolSummary; detail: string }
  | { kind: 'tests'; summary: TestSummary }
  | { kind: 'file.changed'; path: string; additions: number; deletions: number }
  | { kind: 'diff.updated'; diffId: string }
  | { kind: 'run.step'; step: RunStep }
  | { kind: 'error'; message: string; retryable: boolean }
```

设计取舍：

- **事件式而非全量同步**：手机端只维护每个线程的消息列表与项目的轻量摘要；完整 Diff 按需拉取（`diff.request`），避免在蜂窝网络上传输大量补丁。
- **断线重连**：客户端带 `sinceSeq` 重连，节点保留最近一段事件环形缓冲；超出窗口则下发新的快照并提示「会话已刷新」。
- **幂等**：`prompt` 与 `decision` 都带客户端生成的 `requestId` 与审批 `nonce`；节点对同一 `nonce` 的第二次决策返回 `already_resolved`，防止重复执行。

### B4. 桌面节点：CodeBuddy 适配层

```text
codebuddy remote node
├─ AgentAdapter       包裹 CodeBuddy CLI / SDK：启动会话、发送 prompt、消费事件流
├─ WorkspaceWatcher   监听 Git 状态、分支、diff、测试输出
├─ PolicyEngine       决定哪些工具调用必须审批、风险等级、自动放行白名单
├─ ApprovalBroker     生成 Approval、等待决策、超时降级为拒绝
├─ Crypto             X25519 / HKDF / AEAD、seq 防重放、密钥轮换
└─ Transport          出站长连中继、心跳、退避重连
```

**审批策略（PolicyEngine）**：不是所有操作都弹审批，否则手机会被淹没。

| 操作类别 | 默认策略 | 手机端表现 |
| --- | --- | --- |
| 读文件、搜索、只读 `git status/diff/log` | 自动执行 | 工具卡折叠展示 |
| 写工作区文件 | 自动执行（可在桌面端改为逐次确认） | 文件变更卡 + Diff 可查 |
| 运行测试 / lint / 构建 | 自动执行 | 测试卡 / 工具卡 |
| `git commit` | 可配置：自动或确认 | 低风险审批 |
| `git push`、创建 PR、部署、发布 | **必须审批** | 橙色高优先级审批 + 推送通知 |
| 任意外部 shell 命令、删除、改远程、装依赖 | **必须审批**，风险按规则分级 | 审批单展示原始命令、工作目录、影响范围 |
| 超出工作区路径、写入凭据 / `.env` | 硬拒绝或需二次确认 | 禁止从手机端「全部允许」 |

审批超时（默认 10 分钟）→ 自动拒绝并通知节点继续其它工作；审批始终有 `nonce` 绑定到 **确切的命令文本 + 工作区哈希**，节点执行前再次比对，避免「批准的是 A、执行的是 B」。

### B5. 推送通知与离线

- 审批请求、任务完成、失败三类事件触发推送（Web Push / APNs / 厂商通道）。
- 推送载荷只包含不含敏感信息的提示（「checkout-api 有一个操作等待你的批准」），不包含命令、文件名或代码；点开 App 后经加密通道取详情。
- 审批的最终裁决以服务端 / 节点侧状态为准；推送里的「快捷批准」按钮应只做「打开 App 并定位到该审批」，**不在通知层直接执行不可逆操作**（避免误触与锁屏泄露）。

### B6. 手机端（PWA 路径）

- **可安装 PWA / Android 原生壳**：原型已内置 `manifest.webmanifest`（`display: standalone`）与完全离线的 Android WebView 壳（见 A5），并预留 `env(safe-area-inset-*)` 安全区适配；真实产品阶段再为 PWA 增加 Service Worker 应用外壳缓存与最近一次项目快照的只读缓存，并为原生壳接入 FCM / 厂商推送与 Keystore。
- **后台与实时**：前台用 WSS；进入后台由系统推送唤醒。保持一个全局连接管理器，断线指数退避，恢复时按 `sinceSeq` 续传。
- **凭据存储**：会话私钥放入 iOS Keychain / Android Keystore（原生壳）或 WebCrypto 非可导出密钥（PWA 受限场景下退化为每次解锁重新配对）。
- **生物识别门禁**：打开 App 或进入审批单时可选 Face ID / 指纹二次确认；原型目前只有「设置开关」的展示位。

### B7. 建议的数据存储

| 端 | 存什么 | 不存什么 |
| --- | --- | --- |
| 手机 | 会话密钥（安全区）、最近快照的只读缓存、设置 | 完整仓库文件、长期保存的明文令牌 |
| 中继 | 设备公钥、路由元数据、离线帧缓冲（密文，TTL） | 任何明文业务数据、代码、命令 |
| 桌面节点 | CodeBuddy 会话、审批审计日志、密钥 | 手机端隐私数据 |

审批审计日志（谁、何时、对哪条命令做了什么决定）默认保存在桌面节点本地，便于事后追溯。

### B8. 分阶段路线图

| 阶段 | 范围 | 验收 |
| --- | --- | --- |
| **M0 · 原型（本仓库）** | 高保真 UI + 模拟状态机，验证信息架构与核心动线 | 5 个页面可交互；审批 / 部署 / Diff / 语音演示闭环 |
| **M1 · 只读遥控器** | 桌面节点 + 中继 + 手机 PWA；真实项目列表、任务状态、对话事件流；只读 | 手机上能看到真实 CodeBuddy 会话流式输出；断线可续传 |
| **M2 · 移动审批** | 审批单绑定真实命令 + nonce；批准后推送 / 部署；推送通知 | 在手机上批准一次真实 `git push` / 部署；桌面端与手机端状态一致 |
| **M3 · 完整指挥** | 多项目并发、语音输入（系统 ASR）、PR 创建、测试重跑、后台唤醒与生物识别门禁 | 日常使用一周不出现重复执行或越权执行 |
| **M4 · 团队（可选）** | 多开发者、按仓库的权限、审批转交、审计导出 | 权限模型通过安全评审 |

### B9. 原型中已为真实接入预留的位置

- `Project` / `Approval` / `ToolSummary` / `TestSummary` / `AgentEvent` 对应字段（`src/types.ts`）可以直接作为节点 → 手机事件映射的 DTO 雏形。
- 审批卡的 `command / reason / detail / note / risk / branch` 已经是真实审批单需要展示的最小信息集。
- `pendingApprovals`、`unreadNotices`、`pushPhase` 等派生状态可直接由解密后的事件流驱动，不需要改 UI 组件。
- 设置中的「自动放行只读操作」「触感反馈」与 PolicyEngine 的白名单 / 客户端反馈对应。

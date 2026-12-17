# AgentDock · 手机上的编码 Agent 指挥舱

相关链接：[OpenCode](https://opencode.ai/)（开源 AI 编码 Agent）

> 把编码 Agent，装进口袋。不在电脑前，也能查看项目、指挥 CodeBuddy / Codex / OpenCode、批准关键操作。

AgentDock 是一个**可交互的高保真 Web 原型**：手机端 App 界面 + 桌面端「展台」画框，并附带可直接安装的 **Android APK**（原生 WebView 壳，静态资源内置，可连接局域网桌面节点）与 PWA manifest。它有两种形态：未配对时是完整可玩的**演示模式**（Studio Mac 上 CodeBuddy 改完支付回调幂等校验，等你批准推送）；配对后是**真实模式**——手机读取电脑上的真实项目，把指令送到选定的编码 Agent CLI（CodeBuddy / Codex / OpenCode），看着文本与工具调用流式回来。名字里的 Dock 既指手机停靠到电脑节点，也指把桌面上的编码 Agent 收进同一个口袋指挥台。

> **两种模式**：未配对时进入**演示模式**（内置模拟数据，适合看设计与交互）；在手机或浏览器里配对电脑上的桌面节点后进入**真实模式（M1）**——读取真实的 CodeBuddy / Codex 项目，把指令通过局域网 WebSocket 送到电脑，由选定的 Agent CLI 在真实工作区执行并流式回传。默认使用 CodeBuddy CLI（ACP）；也可以在「我的 → 执行 Agent」切到 OpenAI Codex CLI（app-server）或 OpenCode CLI（`opencode acp`）。真实模式的安装、配对与安全边界见 [`docs/LIVE.md`](docs/LIVE.md)；完整产品架构见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

![桌面端展台](docs/screenshots/desktop-home.png)

| 手机 · 指挥台 | 手机 · 移动审批 | 手机 · 对话 | 手机 · 语音指令 |
| --- | --- | --- | --- |
| ![手机指挥台](docs/screenshots/mobile-home.png) | ![移动审批](docs/screenshots/mobile-approval.png) | ![手机对话](docs/screenshots/mobile-chat.png) | ![语音指令](docs/screenshots/mobile-voice.png) |

| 手机 · 项目 | 手机 · Diff 审查 | 手机 · 我的 |
| --- | --- | --- |
| ![项目列表](docs/screenshots/mobile-projects.png) | ![Diff 审查](docs/screenshots/mobile-diff.png) | ![我的](docs/screenshots/mobile-me.png) |

| Android APK · 指挥台 | Android APK · 移动审批 | Android APK · 对话 |
| --- | --- | --- |
| ![Android 指挥台](docs/screenshots/android-home.png) | ![Android 移动审批](docs/screenshots/android-approval.png) | ![Android 对话](docs/screenshots/android-chat.png) |

> 以上三张为 Android 14 模拟器（LDPlayer，910 × 1600）中运行 APK 的实机截图（早期版本）：状态栏由原生壳着色，返回键逐级关闭浮层，审批、部署、对话闭环都在 WebView 内真实跑通。

| 真实模式 · 指挥台 | 真实模式 · 项目 | 真实模式 · 对话 |
| --- | --- | --- |
| ![真实指挥台](docs/screenshots/android-live-home.png) | ![真实项目](docs/screenshots/android-live-projects.png) | ![真实对话](docs/screenshots/android-live-chat.png) |

> 上面三张是 APK 在 LDPlayer 中连接真实桌面节点的截图：项目列表来自本机 CodeBuddy 会话历史，对话由真实 CLI 流式返回（工具卡片、失败标记、停止按钮都是真实状态）。

| 真实模式 · CodeBuddy 空间 | 真实模式 · 操作确认窗口 |
| --- | --- |
| ![真实空间与备注](docs/screenshots/android-live-spaces.png) | ![操作确认窗口](docs/screenshots/android-live-approval.png) |

> 左图：项目页升级为「CodeBuddy 空间」，按项目/客户分组列出全部真实空间，可追加备注（图中「APK 端备注」为实测时添加后已清空）。右图：CodeBuddy 请求执行命令时的真实确认窗口，显示项目、真实命令与「允许一次 / 拒绝」。

---

## 快速开始

环境要求：Node.js 20+（开发时使用 Node 24 / npm 11）。依赖只有 React、Vite、TypeScript、lucide-react 和三套可变字体。

```powershell
# 在 D:\CodebuddyApp 下
npm.cmd install --registry=https://registry.npmmirror.com
npm.cmd run dev
```

打开终端提示的地址（默认 <http://localhost:5173>）。

- **桌面浏览器（宽 ≥ 881px）**：显示暖色纸感展台——左侧产品宣言、中间 432px 手机机身、右侧交互指南与配色板。窗口宽度小于 1160px 时右侧指南自动收起。
- **手机或窄窗口（宽 ≤ 880px）**：隐藏展台，App 全屏铺满视口，适配刘海安全区；也可以用浏览器 DevTools 切到 390 × 844 查看。
- **Windows PowerShell** 可能拦截 `npm.ps1`，因此统一使用 `npm.cmd`。

其他脚本：

```powershell
npm.cmd run build            # tsc --noEmit 严格类型检查 + vite build，产物在 dist/
npm.cmd run preview          # 本地预览生产构建
npm.cmd run node             # 启动桌面节点：静态资源 + WebSocket + 真实 CodeBuddy CLI（端口 8787）
npm.cmd run test:unit         # 单测：解析器/模型/权限/空间与节点协议（含假 CLI）
npm.cmd run smoke:approval    # 假 ACP CLI 权限流：允许 / 拒绝 / 重连补发 / 停止
npm.cmd run smoke            # 真实链路冒烟：配对 → 空间/技能/历史 → ACP 两轮对话
npm.cmd run build:apk        # 构建 Web → 同步资源 → 签名打包 release/AgentDock-v1.0.0.apk
npm.cmd run build:apk:debug  # debug 变体（applicationId 带 .debug 后缀）
npm.cmd run sync:android     # 只把现有 dist/ 同步到 android/app/src/main/assets/www/
```

---

## 真实模式（M1）：同一 Wi-Fi 直连

一句话：电脑跑节点，手机连节点，代码始终留在电脑上。

### 1. 电脑端启动节点

```powershell
cd D:\CodebuddyApp
npm.cmd run node
```

首次运行会生成 `~/.codebuddy-pocket/node.json`（token 哈希、模型、按会话的模型偏好、空间备注/收藏、当前 Agent 驱动），终端会打印：

- **6 位配对码**（每次启动随机，重启节点即更换）
- **手机访问地址**（例如 `http://192.168.10.139:8787`）
- 扫描到的**真实空间数量**

空间列表由两部分合并：CodeBuddy 桌面客户端 `~/.codebuddy/codebuddy.db` 的 `conversations`（按 workspace 聚合，带会话数与最近活动时间，含已删除目录的空间）和 `~/.codebuddy/projects` 下的 CLI 会话索引（补齐本地项目、git 分支与未提交变更数）。跳过临时目录与用户主目录；至少有一条带标题会话的客户端 workspace 才会成为一个空间。前提是本机已安装并登录 CodeBuddy CLI；模型列表从 CLI 的 `--help` 动态读取，可在对话区按会话选择可用模型。

Windows 防火墙首次监听 8787 可能弹窗；如果手机连不上且没有弹窗：

```powershell
netsh advfirewall firewall add rule name="AgentDock 8787" dir=in action=allow protocol=TCP localport=8787
```

### 2. 手机端配对

- **浏览器**：手机和电脑同一 Wi-Fi，直接打开终端打印的 `http://<电脑IP>:8787`。
- **APK**：安装 `release/AgentDock-v1.0.0.apk` →「我的」→「连接真实节点」→ 填 `http://<电脑IP>:8787` 和 6 位配对码。APK 的页面来自内置 assets，所以首次需要显式填写电脑地址；也可以直接点开节点终端里的配对链接或扫二维码（`agentdock://pair?host=…&code=…`，二维码下方同时显示配对码），地址和配对码会自动填好，配对成功的地址会进入「最近节点」一键选择。用 Tailscale 时地址填 `100.x.y.z:8787` 或 MagicDNS 名称即可跨网络访问；**同一 Tailscale 账户**的设备可以留空配对码直接连接（节点用 `tailscale status --json` 校验来源设备的 UserID 与电脑一致，共享设备除外；`CB_TRUST_TAILNET=0` 可关闭）。浏览器直接打开节点页面时只填配对码即可。

配对成功后，手机保存明文 token（localStorage），节点只保存 token 的 SHA-256。之后 WebSocket 每次握手都用 token 认证。

### 3. 连接之后能做什么

- **执行 Agent 切换**：节点内置 CodeBuddy（ACP）、OpenAI Codex CLI（app-server）与 OpenCode CLI（`opencode acp`）三套驱动，默认 `codebuddy`。在「我的 → 执行 Agent」可切换到已安装的 Codex / OpenCode（未检测到 CLI 时提示；运行中不可切换）；切换写入 `node.json.agent`，随后按新驱动重建工作空间/项目列表（`projects` 广播）并刷新模型，最后广播 `node` 让所有已连接手机同步；模型列表、历史会话、技能与后续对话立即切换到新驱动，不同驱动的实时对话线程互不串线。同一路径项目 id 保持一致，收藏与备注跨驱动保留。Codex 首次使用需在电脑上完成 `codex` 登录并信任工作区；OpenCode 使用本机已登录的 OpenCode 凭证（桌面版内置 CLI 可自动发现，或设 `CB_OPENCODE_CLI`）。
- **CodeBuddy 空间**：「项目」页按当前 Agent 驱动展示空间与分组，显示路径、分支/变更（有 git 时）、会话数与最近时间；支持搜索、全部/运行中/收藏/有变更/有备注筛选、折叠分组；星标收藏的空间置顶到「收藏」组并保存在桌面节点 `node.json`；目录已不存在的空间会标灰为「目录不存在」。空间来源随驱动切换：CodeBuddy 来自客户端 `codebuddy.db` 与 `~/.codebuddy/projects` JSONL；Codex 来自 `~/.codex/sessions` rollout 里的工作区；OpenCode 来自 `~/.local/share/opencode/opencode.db` 的 `project` 表（过滤临时目录、主目录、盘符根与 OpenCode 配置/数据目录）。
- **空间备注**：每个空间卡片右侧铅笔可添加最多 80 字备注，追加显示为 `名称 · 备注`（同时出现在首页最近空间、项目切换与对话空态）；备注与收藏都保存在桌面节点 `node.json`，重新配对或换手机同步可见。
- **真实流式对话**：指令经 WS 到节点，按当前驱动启动对应 CLI——CodeBuddy 走 `codebuddy --acp`（`session/new` 或 `session/load` → `session/set_model` → `session/set_mode` → `session/prompt`），Codex 走 `codex app-server`，OpenCode 走 `opencode acp`（`session/new|load` → `session/set_config_option(model)` → `session/prompt`）；文本增量与工具卡片实时出现，工具失败会标红。
- **技能快捷使用**：对话区可搜索全局技能与当前项目技能；全局目录会合并 `~/.agents/skills`、`~/.codebuddy/skills`（含 marketplace）、`~/.codex/skills`、`~/.config/opencode/skills`、`~/.opencode/skills`、`~/.claude/skills`、`~/.workbuddy/skills`、`~/.workbuddy-ai/skills`、`~/.joycode/skills`、`~/.qoder/skills`、`~/.qoder-cn/skills`、`~/.trae/skills`、`~/.trae-cn/skills`、`~/.zcode/skills`、`~/.cursor/skills`、`~/.copilot/skills`、`~/.gemini/skills`（支持 `CODEX_HOME` / `CLAUDE_CONFIG_DIR` / `XDG_CONFIG_HOME` 覆盖，可用 `CB_SKILL_ROOTS` 追加），不再只读 CodeBuddy；选择后将调用提示插入草稿，编辑后再发送。
- **一条命令直达**：首页命令条可直接输入指令，打开对话时草稿已经填好；点右侧目标空间名弹出可搜索的目标选择器（收藏置顶），选好后带着指令打开对应空间，返回首页默认沿用最近进入的空间。
- **项目历史会话**：历史入口读取当前驱动保存的本机会话记录（CodeBuddy 的 `~/.codebuddy/projects` JSONL、Codex 的 `~/.codex/sessions` rollout JSONL，或 OpenCode 的 `opencode session list/export`），可查看最近消息并用原 `sessionId` 继续；原始记录不会被 Pocket 改写。
- **同账户免配对码**：手机与电脑在同一 Tailscale 账户时，配对面板可留空 6 位码直接连接；节点按 `tailscale status --json` 校验来源 IP 的 UserID，不同用户或被共享的设备仍需配对码。
- **工作区改动查看**：对话页「改动」按钮、工具卡的「查看 Diff」或项目信息里的「查看改动」会向节点请求真实 `git diff HEAD`（含暂存与未跟踪文件），在手机上逐行查看增删；非 git 项目会给出明确提示。
- **项目信息**：对话页「项目」按钮打开只读信息面板（路径、分支、仓库、分组、改动数、最近活动、备注、收藏、目录状态），可一键复制路径。
- **快捷指令与日期线**：有对话且没有「最近指令」时，输入框上方显示解释改动 / 跑测试 / 总结未提交改动等快捷 chip；消息流日期线显示月日、项目名与分支。
- **会话模型**：对话区模型 chip 展示当前驱动可用模型（CodeBuddy 从 `--help` 读取，Codex 通过 app-server `model/list` 读取，OpenCode 通过 `opencode models` 读取并在会话里用 `session/set_config_option` 切换）；选择会绑定当前会话，后续每轮显式传给 CLI，不影响其它会话。
- **文件工具聚合**：连续的 Read / Grep / Glob 折叠为一张卡，可展开查看每项路径与输出；最终助手回复和其它工具卡保持独立。
- **长按消息操作**：长按任意用户消息或 CodeBuddy 文字气泡弹出操作菜单——「快捷引用」把内容以 `> 引用块` 插到输入框（保留现有草稿）、「复制」写入剪贴板、「二次编辑」把内容放回输入框修改后再发、「再次执行」把这条内容立即作为新指令再发一次；手指滑动会取消长按。桌面端右键同样打开菜单；每条回复头部（CodeBuddy / 耗时行）可长按，或点右侧复制按钮一次复制整条回复（多段文字合并）；空对话页有手势提示。
- **对话阅读与排队**：流式输出时只在底部附近自动跟随，上翻历史不再被拉回底部；离开底部后出现「回到底部 / 有新内容 · 回到底部」悬浮按钮。本轮运行中按回车或右侧排队按钮可把下一条指令排队（显示在输入框上方，可取消），本轮结束后自动发送；点停止按钮会同时取消排队。输入框上方显示当前空间最近 5 条已发送指令，点一下填入草稿。
- **代码块**：助手回复里的 ``` 围栏代码块渲染为独立的等宽代码块（带语言标签与「复制代码」按钮），流式输出尚未闭合的围栏也按代码块显示。
- **Markdown 回复渲染**：助手回复按 Markdown 渲染标题（H1–H6）、粗体/斜体/粗斜体/删除线、行内代码、链接/自动链接/裸 URL、有序/无序/嵌套列表、任务列表（✓/未完成框）、引用、分割线与 GFM 表格；不显示原始 Markdown 符号，流式未闭合标记与未闭合链接会降级为可读文本；原生 HTML 仅作为纯文本转义、不执行；链接在浏览器新标签 / APK 系统浏览器打开。
- **快捷筛选**：对话项目切换弹层支持「只看有备注」并置顶收藏空间（搜索同时匹配备注）；历史会话支持「全部 / 今天 / 近 7 天」时间筛选。
- **三档操作权限**：点输入框左侧盾牌、底部权限提示文字或「我的 → 操作权限」打开权限面板，可选「每次询问（默认）」「自动接受编辑」「完全访问（跳过全部权限确认）」。CodeBuddy 驱动映射到 ACP `default / acceptEdits / fullAccess`；Codex 驱动映射到 `approvalPolicy + sandbox`（`untrusted + read-only` / `untrusted + workspace-write` / `never + danger-full-access`）；OpenCode 驱动通过子进程 `OPENCODE_CONFIG_CONTENT` 将 `shell / edit / external_directory` 设为 `ask`（保留用户已有权限规则在后），由驱动逐次裁决：ask 全部交手机确认、edits 自动允许文件修改类请求、full 全部自动放行。「完全访问」必须经过红色二次确认才会生效，生效后盾牌与输入提示变橙；切换后当前正在执行的轮次也会按新权限执行（CodeBuddy 中途 `session/set_mode`；Codex 中途升档由后续审批自动放行实现、运行中不支持降档会明确报错并回滚手机档位；OpenCode 升降档均可即时生效）。设置保存在手机 `localStorage`（`cb-pocket-permission`），旧 `cb-pocket-allow-write` 偏好自动迁移。
- **操作确认窗口**：默认「每次询问」。Agent 想运行命令或修改文件时（CodeBuddy / OpenCode 均经 ACP `session/request_permission`，Codex 经 `item/commandExecution/requestApproval` / `item/fileChange/requestApproval`）发出权限请求，手机弹出确认窗显示项目、真实命令或文件路径与内容预览，可选择「允许一次」或「拒绝」；拒绝会立即停止本轮并标记工具卡。确认窗还提供「本会话改为完全访问并允许这次」快捷入口（同样先弹出红色确认）：CodeBuddy 在本轮中途执行 ACP `session/set_mode fullAccess`，Codex 则将后续命令/文件审批自动放行并在下一轮 `thread/resume` 时下发 `never + danger-full-access`，OpenCode 由驱动立即使后续审批自动放行。确认窗不可误触关闭，10 分钟无响应自动拒绝，断线重连后补发未决请求。
- **会话恢复**：每轮结束记录会话 id（CodeBuddy / OpenCode `sessionId`、Codex `threadId`），下一轮分别通过 ACP `session/load`、Codex `thread/resume` 或 OpenCode `session/load` 恢复；历史会话可单独载入并继续。「新会话」清空 Pocket 当前线程引用，不删除 CLI 原始历史。
- **断线重连**：手机 WS 自动退避重连；重连后按节点快照恢复运行中的轮次（执行中 / 停止按钮、流式文本与工具卡）与未决确认，不会被上次浏览的历史会话覆盖，历史读不到时自动回退当前线程；节点重启后重新握手，线程与 sessionId 从节点状态恢复，重启前未完成的消息标记为已中断。
- **应用自动更新**：连接节点成功后自动对比版本；Android APK 有新版本时从节点下载（校验 SHA-256、包名与签名）并拉起系统安装器，每个会话每个版本只自动一次；「我的 → 应用更新」可手动检查。浏览器端节点更新后刷新页面即可。
- **收件箱**：每轮完成 / 失败会生成回执，可跳到对应会话。

### 4. 冒烟验收

```powershell
npm.cmd run smoke
```

会启动一个独立节点（8799 端口 + 临时状态目录），自动验证：错误配对码被拒绝 → 正确配对 → WebSocket 认证 → 空间与技能扫描 → CLI 模型列表和未知模型拒绝 → 历史会话读取 → 指定模型的真实 ACP 流式回复并核对 CLI 实际报告模型 → 显式选择 sessionId 续聊 → 线程持久化。需要本机 CLI 已登录；若账号付费额度耗尽，可运行 `$env:SMOKE_MODEL='hy4flash-free'; npm.cmd run smoke` 使用免费模型。权限确认流程用 `npm.cmd run smoke:approval`（假 CLI 固件，不消耗额度）。

### 5. M1 边界

真实审批卡、公网中继、推送通知、扫码配对、账号体系、TLS / 端到端加密都不在 M1。局域网内是明文 `ws://`，请只在可信 Wi-Fi 下使用。写入模式没有逐条确认，打开前请确认工作区干净或已提交。

---

## 打包 Android APK

仓库自带一个纯 Java 的 Android 原生壳（`android/`）：把 Vite 构建产物打进 `app/src/main/assets/www/`，WebView 通过 `http://appassets.androidplatform.net/` 虚拟域名直接读取。**不依赖 AndroidX / Kotlin，静态页面不需要网络，也不跳系统浏览器**；配对后通过局域网 WebSocket 连接桌面节点。

### 直接安装

- 产物：`release/AgentDock-v1.0.0.apk`（约 10.48 MB，`applicationId dev.codebuddy.pocket`，最低 Android 8.0 / API 26，targetSdk 34，仅竖屏）。
- 品牌显示名已从 CodeBuddy Pocket 改为 **AgentDock**；为支持覆盖安装并保留已配对 token / 历史，内部 `applicationId`、`localStorage` 键前缀、节点状态目录 `~/.codebuddy-pocket` 与签名密钥 `codebuddy-pocket.jks` 保持兼容不变。
- 方式一：`adb install -r "release\AgentDock-v1.0.0.apk"`。
- 方式二：把 APK 发到手机上，允许「安装未知来源应用」后点击安装。

### 重新打包

```powershell
npm.cmd run build:apk        # 构建 Web → 同步资源 → Gradle assembleRelease → release/AgentDock-v1.0.0.apk
npm.cmd run build:apk:debug  # debug 变体（applicationId 为 dev.codebuddy.pocket.debug）
npm.cmd run sync:android     # 只把现有 dist/ 同步到 android/app/src/main/assets/www/
```

`scripts/build-apk.mjs` 会自动定位工具链：优先读取环境变量 `JAVA_HOME` / `ANDROID_HOME`（或 `ANDROID_SDK_ROOT`）/ `GRADLE_BIN`（`GRADLE_HOME` 亦可），其次查找本机的 `D:\WorkBuddy\_toolchain\`（JDK 17、Android SDK、Gradle 8.7），最后尝试 `PATH` 中的 `gradle`。换机器时需要自备：

- **JDK 17**
- **Android SDK**：Platform 34 与 Build-Tools 34.0.0，`ANDROID_HOME` 指向 SDK 根目录
- **Gradle 8.7**（AGP 8.5.2）：首次构建需联网从 Maven 镜像解析 Gradle 插件与依赖，之后可离线

脚本先尝试 `--offline`，失败时自动联网重试；`android/local.properties` 会按当前机器的 SDK 路径自动重写。`versionName` / `versionCode` 由仓库根 `package.json` 的版本推导（Gradle 直接读取），保证 APK 文件名、节点 `/api/app-version` 与安装包版本一致。产物复制到 `release/` 后打印体积与 SHA-256。

### 原生壳做了什么

- **离线资源服务**：`MainActivity` 重写 `shouldInterceptRequest`，拦截虚拟域名的请求并按扩展名返回 MIME；`/assets/*` 带一年不可变缓存头，非法路径（含 `..`）返回 404。虚拟域名用 **http** 而不是 https，是为了让页面里的 `ws://` 局域网连接不被 WebView 当作混合内容拦截。
- **App 全屏布局**：原生壳在 User-Agent 末尾追加 `AgentDockApp/<version>`；`src/main.tsx` 检测到该标记（或 PWA `display-mode: standalone` / iOS `navigator.standalone`）时给 `<html>` 加 `is-app`，`showcase.css` 据此隐藏桌面展台与假状态栏，任意宽度都按手机全屏渲染。
- **系统返回键**：`App.tsx` 注册 `window.__cbBack()`，依次关闭语音 / 配对 / Diff / 审批 / 项目详情 / 对话历史（通过可取消的 `cb-back` 事件），回到「指挥台」后返回 `false`，原生侧调用 `moveTaskToBack(true)` 退到后台并保留现场；再次回到 App 仍在原页面。真实模式下返回键也会先关配对面板与弹层。
- **外观细节**：深色 `#0B0D0B` 状态栏 / 导航栏、Android 12+ 启动页同色背景、自适应图标（深色底 + 青柠 `>_` 方块，含 Android 13+ 单色 monochrome 图层）、竖屏锁定、`adjustResize` 键盘避让、`configChanges` 避免旋转重建。
- **外链与安全**：指向 `appassets.androidplatform.net` 之外的 http(s) 链接交给系统浏览器，其它 scheme 忽略；`allowFileAccess(false)`、`usesCleartextTraffic(true)`（M1 需要连接局域网 `ws://` 节点）、`allowBackup(false)`。
- **配对深链与自动更新桥**：`agentdock://pair` 深链由 `singleTask` Activity 接收，经 `__agentdockPair` 桥交给前端预填地址和配对码。`__agentdockUpdater` 桥暴露版本号、未知来源权限与安装入口：APK 下载到缓存目录并校验 SHA-256，再由 `ApkProvider`（`content://`，无 androidx FileProvider）交给系统安装器；下载与安装全程仍需用户在系统弹窗中确认。
- **原型期调试**：debug 包保留 `WebView.setWebContentsDebuggingEnabled(true)`，可用桌面 Chrome 的 `chrome://inspect` 调试 WebView；release 包已关闭，避免更新/配对桥被 adb 检查。

### 签名与权限说明

- 签名密钥：`android/keystore/codebuddy-pocket.jks`（PKCS12，别名 `codebuddy-pocket`，口令见 `android/keystore.properties`）。**仅用于原型侧载演示，口令随仓库公开**；上架应用商店或正式分发前请替换为你自己的密钥，并勿将正式密钥提交到仓库。
- 已声明权限：`INTERNET`（配对后连接局域网桌面节点）、`ACCESS_NETWORK_STATE`（判断网络可用性）、`VIBRATE`（让 WebView 中的 `navigator.vibrate` 触感反馈生效）。未申请通知、相机、定位、存储等其它权限。
- APK 打开后默认仍是**演示模式**；配对节点后进入真实模式。真实模式的数据来自本机 CodeBuddy CLI，演示模式的数据全部在本地模拟。

### PWA（可选）

`public/manifest.webmanifest` 与 `public/icons/`（192 / 512 / maskable 512）已经就绪。部署到 HTTPS 后，手机浏览器可通过「添加到主屏幕」以独立窗口运行，独立窗口同样自动启用 `is-app` 全屏布局。未注册 Service Worker，因此 PWA 安装不等同于离线缓存；需要离线使用时请直接安装上面的 APK。

---

## 5 分钟演示路线

1. **移动审批**：在「指挥台」点橙色的「处理审批」→ 底部弹出授权单，展示项目、分支、风险等级、原始命令与安全边界 → 点「允许一次」。看首页 Hero 文案从「一个等你拍板」变成「一个已经闭环」，任务时间线推进到 100%，收件箱收到新回执。
2. **再发起一次审批**：切到「对话」，发一句 **「部署到预览环境」**（或点快捷胶囊）。CodeBuddy 会回复并把一条新的部署审批卡片直接放进对话流；批准后自动执行部署并回传预览地址。
3. **拒绝也有反馈**：刷新页面回到初始状态，在审批单里点「拒绝」——首页变为「推送已拒绝，改动留在本地」，对话里出现 CodeBuddy 的确认消息。
4. **语音指令**：点首页或输入框旁的麦克风，进入语音层。识别结果会模拟逐字转写（循环演示三条示例指令），也可点示例直接切换；按发送后指令进入当前项目的对话。
5. **逐行 Diff 审查**：在「项目」打开 `checkout-api` → 「文件」→ 点任意文件；或在对话里点「查看 Diff」。Diff 面板带行号、增删底色和横向滚动，4 个文件可上下翻阅。
6. **项目驾驶舱**：项目页支持搜索、按「进行中 / 有变更 / 已收藏」筛选、星标收藏（实时反映到筛选结果）、空状态与清除筛选。点卡片进入详情，含概览、文件、提交三个分段页。
7. **其他可玩细节**：
   - 对话顶部项目名/历史按钮打开会话列表，5 个线程可切换；`docs-site` 和 `infra-live` 是空会话，可体验空状态与引导提示词。
   - 「收件箱」支持全部已读、单条已读并跳转到对应会话。
   - 「我的」里「测试连接」会模拟握手并返回随机延迟；「添加节点」弹出配对面板（二维码为示意图，配对码可复制）。
   - 偏好设置的四个开关会写入 `localStorage`（`cb-pocket-settings`），刷新后保留；业务数据刷新即重置。

> 对话里的关键词会触发不同的模拟回复：`部署 / 发布`、`PR / 合并请求`、`提交 / 推送`、`测试`、`解释 / 风险`、`Diff / 改动`、`并发 / 边界`。其余输入会得到一段合理的默认回复。

---

## 功能地图

| 页面 | 核心内容 | 可交互点 |
| --- | --- | --- |
| **指挥台** | 品牌头部与节点在线态、日期行、随推送阶段变化的衬线大标题、全局指令条、主任务卡（阶段胶囊 / 进度条 / 四步时间线 / 动态主按钮）、`ledger-core` 次要运行条、最近项目横滑卡、活动流 | 处理审批、查看对话 / 总结 / 活动记录、横滑项目、打开任意项目详情、打开语音、跳转收件箱与我的 |
| **项目** | 搜索、四个带计数的筛选胶囊、项目卡（状态、分支、变更文件、增删行、测试通过数、运行进度） | 搜索、清空、筛选、收藏、打开项目详情、空状态清除筛选 |
| **项目详情** | 全屏覆盖层：Hero、分支与语言、可复制路径、「继续/开始对话」与 Diff 按钮、待审批提示、分段切换（概览 / 文件 / 提交） | 收藏、复制路径（Toast）、处理待审批、分段切换、点文件打开 Diff、继续对话 |
| **对话** | 项目切换头部、同步状态条、消息流（用户气泡、富文本、流式光标、工具卡、测试卡、审批卡）、快捷指令、自动增高输入框、会话列表底部弹层 | 切换项目、发送 / 快捷短语、展开探索类工具卡、打开 Diff、卡片内直接审批、历史会话、语音输入 |
| **收件箱** | 「等你拍板」待审批列表（或清空态）、「任务回执」通知列表、未读圆点 | 查看并处理（打开审批单）、全部已读、点通知标记已读并跳到会话 |
| **我的** | 个人资料卡、奶油色「Studio Mac」指挥节点卡、四个偏好开关、安全说明、原型声明 | 测试连接（加载态 + 随机延迟 Toast）、添加节点（配对面板 + 复制配对码）、切换设置并持久化 |
| **全局浮层** | 审批单、Diff 审查、语音指令、配对面板、项目详情、Toast | 点击遮罩 / 关闭按钮 / `Esc` 关闭；审批单处理结果自动收起 |

---

## 模拟与真实边界（演示模式）

> 下表描述**演示模式**。已落地的真实链路（空间与备注、流式对话、工具调用、操作确认窗口、会话恢复）见 [`docs/LIVE.md`](docs/LIVE.md)。

| 部分 | 演示模式中的行为 | 真实产品中应替换为 |
| --- | --- | --- |
| 项目、提交、文件、Diff、通知 | 写死在 `src/data.ts`，刷新重置 | 来自桌面节点对 Git 工作区与 CodeBuddy CLI 事件的归一化同步 |
| Agent 回复与工具调用 | `useBuddy.ts` 中 `buildReply` 基于关键词返回模板 + 定时流式输出 | 发送到桌面节点，由 CodeBuddy 执行并通过 WebSocket/SSE 回传事件 |
| 审批与执行 | `resolveApproval` 用定时器模拟推送、部署、命令执行，并追加消息与回执 | 审批绑定到具体命令摘要，经端到端加密通道回传节点后真实执行 |
| 语音识别 | 无麦克风采集，循环展示示例短语的模拟转写 | 系统 ASR 或端侧识别，结果写入输入框由用户确认发送 |
| 配对二维码 / 配对码 | 确定性生成的示意图与演示码 `7K2-9QF-4LX` | 一次性配对令牌二维码，扫码后完成 X25519 密钥协商 |
| 触感反馈 | `navigator.vibrate`（支持的设备上生效，可在设置关闭；APK 已声明 `VIBRATE` 权限） | 系统触感 API（Core Haptics / VibratorManager） |
| 设置 | 持久化到 `localStorage['cb-pocket-settings']` | 同步到账户或本地安全存储 |

运行时不请求任何外部接口；字体通过 npm 包随构建产物一起打包，离线可用。Android 壳只读取 APK 内置的静态资源（虚拟域名拦截）；唯一的外部连接是配对后到局域网桌面节点的 `ws://` 通道。会尝试调用的浏览器能力是剪贴板（复制路径、配对码）与触感反馈，失败时会静默降级或给出 Toast。

---

## 项目结构

```text
CodeBuddyApp/
├─ index.html
├─ shared/
│  └─ pairLink.mjs             # agentdock://pair 深链的构建/解析（节点终端、App、浏览器共用）
├─ public/
│  ├─ favicon.svg
│  ├─ manifest.webmanifest      # PWA manifest（standalone / 竖屏 / 深色主题）
│  └─ icons/                    # icon-192 / icon-512 / icon-maskable-512
├─ scripts/
│  ├─ sync-android.mjs          # 同步 dist/ → android/app/src/main/assets/www/
│  ├─ smoke-live.mjs            # 真实链路：配对 → 空间/技能/历史/模型 → ACP 两轮续聊
│  └─ build-apk.mjs             # 一键构建 + 签名 + 收集 APK
├─ tests/
│  ├─ live-features.test.mjs    # 解析器、模型、提醒清洗、文件工具与审批详情
│  ├─ acp-approval.test.mjs     # 假 ACP CLI：权限允许/拒绝/重连补发/停止 + 备注广播
│  ├─ codex-agent.test.mjs      # 假 Codex app-server：驱动/权限/审批/停止/续聊/历史解析/agent:set
│  ├─ opencode-agent.test.mjs   # 假 OpenCode CLI：ACP/三档权限/模型配置/历史导出/agent:set
│  ├─ markdown.test.mjs         # Markdown 块/行内解析、安全链接、流式降级
│  ├─ project-diff.test.mjs     # unified diff 解析、真实 git 工作区（含未跟踪文件）
│  ├─ pair-link.test.mjs        # 配对深链/浏览器配对参数
│  ├─ app-update.test.mjs       # 版本比较与更新决策
│  ├─ skills.test.mjs           # 全局技能目录合并、项目优先与 CB_SKILL_ROOTS
│  ├─ tailscale.test.mjs        # 同账户 Tailscale 身份判断（同用户/共享设备/IPv6）
│  ├─ spaces.test.mjs           # 客户端空间分组、去重与 SQLite 读取
│  └─ fixtures/                 # fake-acp-cli.mjs / fake-codex-cli.mjs / fake-opencode-cli.mjs（不消耗模型额度）
├─ node/                        # 桌面节点（真实连接）
│  ├─ server.mjs                # HTTP 静态托管 + WebSocket + 配对 + 轮次/审批/备注/驱动切换
│  └─ lib/
│     ├─ store.mjs              # ~/.codebuddy-pocket 状态、token 哈希、模型/备注/收藏/Agent/线程持久化
│     ├─ agent.mjs              # Agent 驱动注册表与安装状态
│     ├─ agent-codebuddy.mjs    # CodeBuddy 驱动包装（ACP）
│     ├─ agent-codex.mjs        # Codex 驱动包装（app-server + 会话 + skills）
│     ├─ codex.mjs              # Codex app-server JSON-RPC 驱动、权限映射、审批与模型列表
│     ├─ codexSessions.mjs      # ~/.codex/sessions rollout 解析、历史会话与工作区扫描
│     ├─ agent-opencode.mjs     # OpenCode 驱动包装（opencode acp + 历史 + skills）
│     ├─ opencode.mjs           # OpenCode ACP 驱动、三档审批裁决、OPENCODE_CONFIG_CONTENT 权限注入、模型/CLI 定位
│     ├─ opencodeSessions.mjs   # opencode session list/export 历史解析与模型清单解析
│     ├─ opencodeProjects.mjs   # OpenCode 本地 sqlite project/session 表 → 驱动工作区扫描
│     ├─ acp.mjs                # CodeBuddy CLI ACP 驱动（会话/模型/权限模式/确认请求/中途切模式）
│     ├─ permission.mjs         # 三档权限归一（ask/edits/full）
│     ├─ cli.mjs                # CLI 定位 / 模型发现 / spawn 与进程树清理
│     ├─ spaces.mjs             # 读取 ~/.codebuddy/codebuddy.db → 空间聚合与项目分组
│     ├─ projects.mjs           # 合并客户端空间、本地 JSONL 与 Codex 工作区 + git 信息
│     ├─ diff.mjs               # 工作区真实 Diff（git diff HEAD + 未跟踪文件 → DiffFile）
│     ├─ sessions.mjs           # 读取项目下 CLI JSONL 会话与消息
│     ├─ skills.mjs             # 扫描已加载技能的 SKILL.md 元数据
│     ├─ tailscale.mjs          # Tailscale 身份（同账户设备免配对码）
│     └─ version.mjs            # 根 package.json 版本（唯一版本来源）
├─ android/                     # 原生 WebView 壳（纯 Java，无 androidx 依赖）
│  ├─ settings.gradle.kts / build.gradle.kts / gradle.properties
│  ├─ keystore.properties       # 原型签名配置（storeFile / 口令 / 别名）
│  ├─ keystore/codebuddy-pocket.jks
│  └─ app/
│     ├─ build.gradle.kts       # applicationId dev.codebuddy.pocket · minSdk 26 · targetSdk 34
│     ├─ proguard-rules.pro
│     └─ src/main/
│        ├─ AndroidManifest.xml
│        ├─ java/dev/codebuddy/pocket/MainActivity.java   # WebView + 虚拟域名离线资源 + 返回键/配对深链/更新桥
│        ├─ java/dev/codebuddy/pocket/ApkProvider.java     # 更新 APK 的只读 content:// 提供者
│        ├─ res/                # 主题、颜色、自适应图标与 monochrome 图层
│        └─ assets/www/         # 构建时由 dist/ 同步（不提交）
├─ release/
│  └─ AgentDock-v1.0.0.apk   # 已签名 release 产物
├─ src/
│  ├─ main.tsx                  # 字体、样式、原生壳 / PWA 标记与挂载入口
│  ├─ App.tsx                   # 模式路由：已配对 → LiveApp，否则 DemoApp
│  ├─ DemoApp.tsx               # 演示模式外壳：展台 + 手机画框 + 页面/浮层 + __cbBack
│  ├─ clipboard.ts              # 剪贴板复制（navigator.clipboard + execCommand 回退）
│  ├─ data.ts                   # 演示用的项目、Diff、审批、回执、会话与提示词
│  ├─ types.ts                  # 领域类型
│  ├─ live/                     # 真实模式
│  │  ├─ config.ts              # 配对配置存取、pairNode、建议地址
│  │  ├─ useLive.ts             # WebSocket 客户端、重连、流式线程、通知、审批、备注、偏好
│  │  ├─ appUpdate.mjs / updateClient.ts # 版本比较、自动更新决策与原生安装桥
│  │  ├─ ApprovalPrompt.tsx     # 操作确认弹窗（允许一次 / 拒绝 / 完全访问并允许）
│  │  ├─ PermissionSheet.tsx    # 三档操作权限面板（含完全访问红色二次确认）
│  │  ├─ permissionModes.mjs    # 三档权限文案与标签
│  │  ├─ approvalDetails.mjs    # 权限请求 → 命令/文件路径/预览
│  │  ├─ groupBlocks.mjs        # 仅展示层聚合连续 Read/Grep/Glob 工具卡与文件名摘要
│  │  ├─ modelLabel.mjs / sessionGroups.mjs # 模型短名/分组、历史按天分组
│  │  ├─ messageActions.mjs / useLongPress.ts # 消息引用格式化、长按/右键手势
│  │  ├─ codeBlocks.mjs / recentPrompts.mjs # 代码围栏拆分、最近指令存取
│  │  ├─ LiveApp.tsx            # 真实模式外壳
│  │  ├─ format.ts / types.ts   # 时间、工具标签、事件类型
│  │  └─ screens/               # LiveHome / LiveProjects（空间）/ LiveChat / LiveInbox / LiveMe
│  ├─ hooks/
│  │  └─ useBuddy.ts            # 演示模式的状态、流式模拟、关键词回复、审批决策
│  ├─ components/
│  │  ├─ ui.tsx                 # BrandMark / ProjectMark / Toggle / Sheet / TypingDots / Stagger
│  │  ├─ BottomNav.tsx          # 五栏底部导航与角标
│  │  ├─ MessageCards.tsx       # RichText（Markdown + 围栏代码块与复制）/ ToolCard / TestsCard / ApprovalCard
│  │  ├─ markdown.mjs           # 轻量 Markdown AST 解析（块级 + 行内 + 安全链接，无 innerHTML）
│  │  ├─ ProjectDetail.tsx      # 项目详情全屏层
│  │  ├─ ApprovalSheet.tsx      # 审批底部弹层
│  │  ├─ DiffSheet.tsx          # 逐行 Diff 审查弹层（自动计算新旧行号）
│  │  ├─ VoiceOverlay.tsx       # 语音指令全屏层（模拟转写）
│  │  ├─ FakeStatusBar.tsx      # 手机画框里的状态栏
│  │  └─ PairSheet.tsx          # 配对面板（浏览器只填 6 位配对码；APK 另填节点地址）
│  ├─ screens/                 # 演示模式页面
│  │  ├─ HomeScreen.tsx
│  │  ├─ ProjectsScreen.tsx
│  │  ├─ ChatScreen.tsx         # 含 cb-back 事件，用于关闭会话历史弹层
│  │  ├─ InboxScreen.tsx
│  │  └─ MeScreen.tsx
│  ├─ styles.css                # 聚合入口
│  └─ styles/
│     ├─ base.css               # 设计令牌、重置、通用按钮/弹层/Toast/动效
│     ├─ home.css               # 指挥台
│     ├─ screens.css            # 项目 / 收件箱 / 我的
│     ├─ chat.css               # 对话、消息卡、输入区、底部导航
│     ├─ overlays.css           # 审批单、Diff、语音、配对、项目详情
│     ├─ live.css               # 真实模式的连接态、空间分组、备注、对话、审批弹窗、设置
│     └─ showcase.css           # 桌面展台、手机机身、响应式、安全区与 html.is-app 全屏覆盖
└─ docs/
   ├─ LIVE.md                   # M1 真实连接：启动、配对、协议、安全边界、验收
   ├─ ARCHITECTURE.md           # 真实产品架构、协议、安全与路线图
   ├─ DESIGN.md                 # 信息架构、视觉系统与交互设计说明
   ├─ superpowers/plans/        # 已确认功能实现计划
   └─ screenshots/              # Web 与 Android 实机预览截图
```

技术栈：React 19、Vite 8、TypeScript 7（strict）、lucide-react 图标、手写 CSS（无 UI 框架、无 Tailwind）。演示模式的状态集中在 `useBuddy`，真实模式的状态集中在 `useLive`，因此切换 Tab 不会打断正在进行的流式回复，审批结果会同时更新首页、对话、项目详情、收件箱与导航角标。

---

## 设计系统速览

- **气质**：Field Dark / 任务控制台。深墨绿黑底 + 暖米白「纸张」+ 信号青柠色主操作 + 警示橙审批色；不使用常见的 AI 紫色渐变。
- **字体**：标题用宋体气质的 Noto Serif SC（高对比、有编辑部质感），正文用 Noto Sans SC，标签 / 代码 / 数据用 JetBrains Mono。
- **桌面展台**：暖米色纸面、细网格、编辑部式排版；左侧宣言、右侧「上手试一试」与四色色板。手机画框 432px，带灵动岛、状态栏与侧键。
- **动效**：内容块按序上浮（`Stagger`）、审批 / 推送 / 完成状态间平滑过渡、流式光标、声波条、Toast 回弹；支持 `prefers-reduced-motion`。
- **可访问性**：语义化按钮与 `aria-*` 标签、弹层 `role="dialog"`、`Esc` 关闭、清晰焦点环、颜色对比度满足深色界面阅读；已移除禁止缩放的 viewport 设置。

更完整的设计说明见 [`docs/DESIGN.md`](docs/DESIGN.md)。

---

## 已知限制

- **演示模式**的业务数据仅存在于内存，刷新即恢复初始场景（设置除外）。
- 语音为演示用的模拟转写，不会请求麦克风权限，也不做真实识别。
- **真实模式**：仍只支持同一 Wi-Fi（或 Tailscale/隧道）直连，没有公网中继、推送通知、扫码配对、账号体系或 TLS；局域网内为明文 `ws://`，请只在可信网络使用。操作确认窗口只在 App 前台连接时生效，没有系统级推送唤醒；10 分钟无响应会自动拒绝。只有底层 Agent 实际发起权限请求的操作才会弹窗（CodeBuddy ACP `default`；OpenCode `untrusted` 式的逐次 `ask`；Codex `untrusted`）；「自动接受编辑」下文件修改不再询问、命令仍会弹窗；「完全访问」会跳过全部权限确认，命令/文件修改/删除直接执行，开启前请确认工作区可恢复且只连接可信设备。账号付费额度用尽时真实模型会返回 429，可临时选免费模型（如 `hy4flash-free`）验证。
- **Codex 驱动**依赖本机已安装并登录的 `codex` CLI（`app-server` 协议为实验性，不同版本事件字段可能变化）。节点支持 `CB_CODEX_CLI` 指定可执行文件、`CODEX_HOME` 指定 Codex 状态目录；Codex 会话历史读取 `~/.codex/sessions` 与 `archived_sessions` 的 rollout JSONL，中文被 Codex 在部分 Windows 环境写成 `?` 时与 CodeBuddy 一样显示占位说明。Codex 未登录时仍可完成模型列表、建会话与历史浏览，但真实对话轮次需要先在电脑上登录 `codex` 并信任工作区；Codex 的 MCP 用户问答 / elicitation 等交互暂不支持，收到时会明确返回错误而不是静默放行。
- **OpenCode 驱动**依赖本机 OpenCode CLI（`opencode acp` / `models` / `session list|export`，当前验证版本 2.5.1；桌面版会自动发现 `resources/opencode-cli.exe`，也可用 `CB_OPENCODE_CLI` 指定入口）。驱动通过 `OPENCODE_CONFIG_CONTENT` 为子进程注入 `shell/edit/external_directory: ask`，并读取全局与项目 `opencode.json(c)` 中已有的权限规则追加在后，避免覆盖用户显式配置的 `deny/allow`；会话里的自定义 Agent 私有权限仍以 OpenCode 自身配置为准。历史会话列表/导出与模型清单通过同步 CLI 调用（超时返回空列表或错误提示；导出超大活跃会话可能超时）；OpenCode 的免费模型可能返回 429 配额错误，会直接显示在对话失败信息中。OpenCode 工作区来自本地 `opencode.db` 的 `project` 表并随驱动切换刷新。
- **空间列表**依赖本机 `~/.codebuddy/codebuddy.db`（CodeBuddy 桌面客户端）与 `~/.codebuddy/projects` 的 JSONL；没有这些数据时只能看到本地 JSONL 扫描到的项目。目录已不存在的空间仅展示与备注，不能进入对话；备注（最多 80 字）与收藏保存在节点 `node.json` 的 `notes` / `favorites`；最近指令保存在手机 `localStorage`（`cb-pocket-recent-prompts`），不上传节点。
- **应用更新**只对 Android APK 生效：节点需要在 `release/` 下提供与自身版本一致的 APK；系统安装器仍会要求用户确认，首次需在系统设置里允许「安装未知应用」。`/api/app-version` 与 `/api/app.apk` 都要求已配对的 Bearer token，且 App 在安装前会校验 APK 的包名与签名。
- Diff 只读展示，不支持评论、逐行暂存或编辑。
- 桌面展台在高度小于 700px 的窗口里可能需要缩小浏览器缩放比例以获得最完整的观感；手机全屏布局不受影响。
- Android APK 使用仓库内公开口令的原型自签名密钥，只适合侧载体验，不应作为正式分发包；未接入系统推送、生物识别、文件选择等原生能力。原型期开启了 WebView 远程调试，正式发布前应关闭。
- PWA 未注册 Service Worker，安装后不等同于离线缓存；离线使用请安装 APK。

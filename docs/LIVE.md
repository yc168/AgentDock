# M1 · 真实连接（同一 Wi-Fi 直连）

> 这一版把 AgentDock 从「高保真原型」推进到**能真连**：电脑上跑一个桌面节点，手机通过同一 Wi-Fi 连上，看到真实项目，发出真实指令，CodeBuddy CLI 在电脑的工作区里执行，文本与工具调用流式回到手机。

---

## 1. 范围

**已实现**

- 真实空间列表：合并 CodeBuddy 桌面客户端的空间（`~/.codebuddy/codebuddy.db`）与本地 CLI 会话（`~/.codebuddy/projects`），带项目分组、会话数、最近时间、git 分支/变更数
- 空间备注：节点侧保存，追加显示在空间名后
- 真实流式对话：文本增量、工具卡片、工具输出与失败标记
- **操作确认窗口**：通过 ACP 协议接入真实权限请求，手机弹窗选择「允许一次 / 拒绝」，回答回传 CLI 继续或中止本轮
- 会话恢复（ACP `session/load`）、断线重连（补发未决确认 + 恢复运行中的轮次与流式内容）、节点重启后线程恢复（未完成的消息明确标记为已中断）
- 三档权限：默认「每次询问」，可切「自动接受编辑」（ACP `acceptEdits`）或经红色二次确认开启「完全访问」（ACP `fullAccess`，跳过全部确认）；确认窗提供「完全访问并允许这次」快捷入口并立即作用于当前轮
- 技能快捷插入、项目历史会话读取与续聊、按会话选择模型、文件工具聚合、首页命令条直达
- 6 位配对码换取 token，token 只在节点侧保存 SHA-256
- Android APK 内置页面 + 局域网 `ws://` 连接
- 假 CLI 权限流测试（`npm run smoke:approval`）与真实链路冒烟（`npm run smoke`）

**明确不做**

逐条审批白名单 / 总是允许 UI、后台推送唤醒、公网中继、扫码配对、账号体系、TLS / 端到端加密。这些属于后续阶段，见第 13 节。

---

## 2. 结构

```text
手机（浏览器 / APK WebView）
   │  HTTP  :8787  （配对、静态页面）
   │  WS    :8787/ws （token 认证后的双向通道）
   ▼
桌面节点 node/server.mjs
   │  读取 ~/.codebuddy/codebuddy.db（客户端空间）
   │  读取 ~/.codebuddy/projects（本地 CLI 会话/项目）
   │  读取 / 写入 ~/.codebuddy-pocket（token 哈希、模型、备注、线程）
   ▼
CodeBuddy CLI（每轮一个 ACP 子进程）
   node <cli 入口> --acp
   JSON-RPC: initialize → session/new | session/load → session/set_model
             → session/set_mode <default|acceptEdits> → session/prompt
   权限请求: CLI → session/request_permission → 手机 approval:request
             手机 approval:respond → CLI 继续 / 取消本轮
   cwd = 真实空间目录
```

手机只负责下指令、确认操作和看结果，**代码始终在电脑上执行**。

---

## 3. 启动节点

```powershell
cd D:\CodebuddyApp
npm.cmd run node        # 等价于 node node/server.mjs
```

可选环境变量：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | 监听端口 |
| `CB_POCKET_HOME` | `~/.codebuddy-pocket` | 状态目录（测试用临时目录） |
| `CB_CLI` | 自动查找 | CodeBuddy CLI 入口 |
| `CB_CLIENT_DB` | `~/.codebuddy/codebuddy.db` | CodeBuddy 客户端数据库（空间来源） |
| `CB_ASK_TIMEOUT_MS` | `600000`（10 分钟） | 操作确认超时，超时自动拒绝 |
| `CB_PAIR_CODE` | 每次启动随机 | 固定 6 位配对码（也可用 `--pair-code=123456`）；仅建议在可信环境使用 |

启动后终端会打印：

```text
  配对码：123 456

  手机打开下面任一地址（同一 Wi-Fi / Tailscale）：
    http://192.168.10.139:8787
    http://localhost:8787

  免手输地址：点开配对链接，或扫下面的二维码（地址 + 配对码自动填好）：
    agentdock://pair?host=http%3A%2F%2F192.168.10.139%3A8787&code=123456
    浏览器配对：http://192.168.10.139:8787/?pair=123456

  识别到 27 个真实空间，CLI：已找到
  模型：deepseek-v4.1-flash
```

二维码编码第一条非本机地址的配对深链（优先 `100.x` 的 Tailscale 地址）。

配对码每次启动随机生成，重启节点即更换。Windows 防火墙首次监听可能弹窗；没有弹窗且手机连不上时：

```powershell
netsh advfirewall firewall add rule name="AgentDock 8787" dir=in action=allow protocol=TCP localport=8787
```

开发模式（带 HMR）也可以：

```powershell
npm.cmd run dev         # 5173；vite 已把 /api 与 /ws 代理到 127.0.0.1:8787
```

---

## 4. 配对

1. 手机与电脑连同一个 Wi-Fi。
2. 浏览器：直接打开终端打印的 `http://<电脑IP>:8787`；APK：打开应用 →「我的」→「连接真实节点」/ 配对面板。
3. 填写节点地址（APK 必须填 `http://<电脑IP>:8787`；浏览器在 5173 / 4173 / 8787 下可留空）与 6 位配对码。终端配对链接/二维码（`agentdock://pair?host=…&code=…`）会自动填好两者并打开配对面板；配对成功的地址保存在「最近节点」里可一键选择。
4. `POST /api/pair` 校验配对码（每 IP 每分钟最多 12 次尝试），成功后返回 token。

节点侧状态：

```text
~/.codebuddy-pocket/
├─ node.json      # tokens、model、sessionModels、notes（空间备注）、createdAt
└─ threads.json   # 按项目归一化的消息与 sessionId
```

- token 是 32 字节随机数的 base64url，节点只保存 `sha256(token)`。
- 手机把明文 token 存在 `localStorage['cb-pocket-live']`，WS 握手时放在 `hello` 帧里。
- 断开配对会删除手机本地 token，节点上的历史保留。

---

## 5. 协议

### 5.1 客户端 → 节点

| type | 字段 | 说明 |
| --- | --- | --- |
| `hello` / `auth` | `token` | 握手认证；6 秒内未认证会被关闭（4001） |
| `ping` | — | 25 秒一次，服务端回 `pong` |
| `projects:refresh` | — | 重新扫描空间并广播 |
| `thread:get` | `projectId`、可选 `sessionId`、可选 `fallback` | 拉取某个项目的线程或某个历史会话；`fallback:true` 时历史会话读不到会回退到实时线程并带 `missingSessionId`（重连补拉用），不带则按原语义回 `error` |
| `thread:reset` | `projectId` | 拒绝该空间未决确认、停止正在跑的一轮、清空线程与 sessionId |
| `thread:model` | `projectId`、`sessionId`、`model` | 为当前/指定会话保存模型 |
| `model:set` | `model` | 切换默认模型并持久化 |
| `note:set` | `projectId`、`note` | 保存/清空空间备注（≤80 字，节点侧持久化） |
| `chat:send` | `projectId`、`text`、`requestId`、`permissionMode`（`ask` / `edits` / `full`，兼容旧 `allowWrite`）、可选 `model`/`sessionId` | 发起一轮（每项目同时只允许一轮） |
| `chat:stop` | `projectId` | 拒绝未决确认并终止当前轮的 CLI 进程树 |
| `approval:respond` | `id`、`decision`（`allow` / `reject`）、可选 `permissionMode: 'full'` | 回应一次操作确认请求；带 `full` 时先中途切 `fullAccess` 再允许 |
| `permission:set` | `projectId`、`mode`（`ask` / `edits` / `full`） | 在当前进行中的轮次上立即下发 `session/set_mode` |

### 5.2 节点 → 客户端

| type | 关键字段 | 说明 |
| --- | --- | --- |
| `ready` | `node`、`projects`、`threads`、`notices`、`pendingAsks`、`running` | 认证成功后的全量快照（空间带 `note`；`pendingAsks` 为断线期间未决的操作确认；`running` 为运行中的轮次快照 `projectId / requestId / messageId / sessionId / startedAt / agent`） |
| `unauthorized` | `message` | token 无效或未认证 |
| `projects` | `projects` | 空间列表更新（每个空间带 `group`、`exists`、`sessionCount`、`note`） |
| `note` | `projectId`、`note` | 空间备注已更新（广播） |
| `node` | `node` | 节点信息 / 模型变更 |
| `approval:request` | `approval` | CLI 请求执行操作：`id`、`projectId`、`toolName`、`title`、`kind`、`rawInput` 等 |
| `approval:resolved` | `id`、`projectId`、`decision`、`reason` | 确认已结束（`user` / `stopped` / `reset` / `ended` / `timeout`） |
| `thread` | `projectId`、`thread`、可选 `missingSessionId` | 线程全量；`missingSessionId` 表示请求的历史会话已读不到、已回退到实时线程 |
| `turn:start` | `requestId`、`messageId`、`userMessage`、`resumed`、`allowWrite` | 一轮开始 |
| `turn:text` | `messageId`、`blockId`、`text`、`done` | 文本增量（客户端按 `blockId` 追加） |
| `turn:tool` | `blockId`、`toolId`、`name`、`input`、`done` | 工具调用开始 / 参数补全 |
| `turn:tool-result` | `blockId`、`toolId`、`output`、`isError`、`status` | 工具结果 |
| `turn:reset` | `messageId` | 未显式选择历史会话时，旧续聊失效自动重试前清空显示内容 |
| `turn:done` | `ok`、`error`、`durationMs`、`stopped`、`sessionId`、`cliModel`、`autoRetried` | 一轮结束（`cliModel` 来自 CLI init 事件） |
| `notice` | `notice` | 完成 / 失败 / 自动重试回执 |
| `error` | `message`、`requestId` | 指令级错误（找不到项目、并发限制等） |
| `pong` | `at` | 心跳回应 |

---

## 6. 一轮的生命周期

1. `chat:send` → 服务端检查空间是否存在、文本、并发（每空间一轮）、模型与 CLI。
2. 写入用户消息和占位的助手消息，广播 `turn:start`。
3. 启动 `codebuddy --acp` 子进程并走 JSON-RPC：
   - `initialize` → `session/new`（新会话）或 `session/load`（续聊/历史会话）
   - `session/set_model`（按会话选中的模型）→ `session/set_mode`（每次询问 / 自动接受编辑）
   - 发出 `init` 事件（记录 sessionId 与 CLI 确认的模型）→ `session/prompt`
   - `session/update`：`agent_message_chunk` → 文本增量；`tool_call` / `tool_call_update` → 工具卡与结果
4. 权限请求：`session/request_permission` → 节点创建未决确认并广播 `approval:request` → 手机 `approval:respond` → 节点回传选项给 CLI；允许则工具继续执行并继续回答，拒绝则 CLI 返回 `cancelled`，节点把工具标为拒绝并广播 `stopped: true` 的 `turn:done`。
5. 正常结束后更新线程并广播 `turn:done`，同时生成回执。
6. 未显式选择历史会话的旧 session 失效时：如果没有任何内容块产出，自动清空 session 并用新会话重试一次（广播 `turn:reset` + 一条 `info` 回执）。显式选择的历史会话不会静默切换成新会话，会把原错误显示出来。
7. 停止：`approval:respond` 之外的 `chat:stop` 会先拒绝该空间未决确认，再杀掉进程树，返回 `stopped: true` 的 `turn:done`。

断线重连：手机重连后 `ready.running` 给出仍在运行的轮次，手机据此恢复「执行中 / 停止」状态；对运行中的项目一律补拉实时线程（含已产出的文本、工具卡与 streaming 标记），不会被上次浏览的只读历史会话覆盖。历史会话已读不到时（被清理或 CLI 偶发超时），重连补拉带 `fallback:true`，节点回退实时线程并带 `missingSessionId`，不再弹「找不到会话」。节点重启时，`threads.json` 中上次遗留的 streaming 消息会在启动时收尾为失败并注明「节点已重启，本轮执行被中断。」，不会再永远转圈。

超时保护：CLI 240 秒无输出视为卡死（等待用户确认期间不计入），单轮最长 25 分钟；操作确认 10 分钟无响应自动拒绝。

---

## 7. 三档操作权限（每次询问 / 自动接受编辑 / 完全访问）

| 模式 | ACP 模式 | 效果 |
| --- | --- | --- |
| 每次询问（默认） | `default` | 读文件、搜索直接进行；CLI 认为需要授权的操作（运行命令、改文件等）发出权限请求，手机弹窗确认后继续/取消 |
| 自动接受编辑 | `acceptEdits` | 文件修改自动通过；命令仍会弹出确认窗口 |
| 完全访问 | `fullAccess` | 跳过全部权限确认：命令、修改/删除文件、部署等操作直接执行，不再弹窗 |

手机上的切换入口：输入框左侧盾牌按钮、历史面板；「我的 → 操作权限」右侧当前档位按钮打开同一面板。权限面板为三档单选，选择「完全访问」会先展开红色二次确认区（说明直接执行命令/改文件/删除等风险），确认后才生效；当前模式在盾牌、输入提示、首页摘要与「我的」里持续可见（完全访问为橙色高亮）。设置保存在手机 `localStorage` 的 `cb-pocket-permission`（旧 `cb-pocket-allow-write` 自动迁移为 `edits`/`ask`）；每轮随 `chat:send.permissionMode` 下发，并兼容旧 `allowWrite` 布尔。

切换模式时只要当前有正在运行的轮次（从对话页或「我的」页切换都一样），手机会发送 `permission:set { projectId, mode, requestId }`，节点调用 ACP `session/set_mode` 在当前子进程上立即生效，下一轮继续沿用手机保存的档位。若节点切换失败（例如本轮已结束或 CLI 拒绝），错误帧带 `requestId`，手机把本地档位回滚到切换前，且不会因此解除运行中的 busy 状态。

确认窗口内容：项目名与路径、操作类型（如「运行命令」）、真实命令或文件路径、命令说明/文件内容预览；按钮为「允许一次」与「拒绝」。确认窗口不可通过遮罩/Esc 关闭；Android 返回键在确认期间不跳转。拒绝后立即结束子进程并停止本轮，显示「你拒绝了这次操作，已停止本轮。」，工具卡标记失败/拒绝（不依赖 CLI 是否返回 `cancelled`，也不会继续执行后续工具）。断线重连后 `ready.pendingAsks` 会补发未决请求；超时自动拒绝并在收件箱留回执。

快捷入口：确认窗底部提供「本会话改为完全访问并允许这次」。点击后先在弹窗内显示红色确认区，确认后手机权限档位切到 `full`，并通过 `approval:respond { id, decision: 'allow', permissionMode: 'full', requestId }` 让节点先对本轮 ACP 会话执行 `session/set_mode fullAccess` 再允许当前请求；因此本轮后续命令与后续对话都不再弹窗。节点会串行处理 `session/set_mode`（初始档位与中途切换按顺序落盘，避免切档丢失），并对同一确认加在途锁：切换失败、确认已超时/被停止或双端并发时不会放行当前操作，只会返回错误；手机收到错误后回滚本地档位并恢复按钮。

> 只有 CLI 实际发起的权限请求才会显示确认窗口；「完全访问」跳过全部确认，开启前请确认工作区可恢复且只连接可信设备。

---

## 8. 空间与项目扫描

`node/lib/spaces.mjs` + `node/lib/projects.mjs`：

- **CodeBuddy 桌面客户端空间**：只读打开 `~/.codebuddy/codebuddy.db`（`node:sqlite`），按 `conversations.workspace` 聚合；至少有一条带标题会话（`title` 或 `custom_title` 非空）的 workspace 才算空间，自动创建的空临时目录被忽略。保留会话总数与最近 `last_message_at`。
- **本地 CLI 会话**：读取 `~/.codebuddy/projects/<slug>/*.jsonl`，扫描开头记录找到 `cwd`（兼容新格式开头为无 cwd 的 `session-meta`），用最新 mtime 作为活动时间并统计本地会话数；两者按规范化路径去重合并，客户端已有空间优先采用客户端的名称/分组/会话数（与本地会话数取较大值）。
- 跳过临时目录（`os.tmpdir()`）与用户主目录。
- 项目分组：路径包含 `项目资料/<项目名>/…` 时按 `<项目名>` 分组（如 `广西岑科 → Code / iWMS5`），其余归入「其它空间」。空间名取 `workspace_display_name` 或路径末段。
- 存在目录的空间并发执行 `git status --porcelain=v1 -b` 与 `git config remote.origin.url` 得到分支/变更数/仓库名；客户端里目录已删除的空间仍保留并标记 `exists=false`（界面显示「目录不存在」，不可进入对话，但可备注）。
- 空间 id 是规范化 cwd 的 sha1 前 10 位（`p-xxxxxxxxxx`），跨重启稳定；备注按此 id 保存在 `node.json` 的 `notes`。
- `note:set` 最多 80 字，去空白后保存并广播 `note`；清空则删除键。备注追加显示在空间卡片、首页最近空间、切换项目列表与空对话页，不改变原名。

---

## 9. 安全模型与边界

**已有**

- 配对码 6 位数字，每 IP 每分钟最多 12 次尝试；配对成功才发放 token。
- token 32 字节随机；节点只存 SHA-256；WS 未认证 6 秒后关闭。
- 静态文件服务做了路径归一化与目录边界检查。
- CLI 以参数数组 spawn（不经过 shell 拼接）；spawn 的 cwd 只来自节点自己的扫描结果，客户端只能传空间 id。
- 默认「每次询问」：需要授权的操作必须由手机确认「允许一次」才会执行；拒绝即停止本轮。
- 恢复历史会话/读取历史前先按空间 cwd 校验 `sessionId` 归属，不能跨空间读取。
- 子进程只在空间目录内运行，单轮有超时与进程树清理；写盘失败保留旧状态并返回错误。

**已知边界（后续阶段处理）**

- 局域网内是明文 `ws://` / `http://`，同网段可被嗅探；没有 TLS。
- 没有 Origin 校验，也没有 token 过期 / 吊销界面（删除 `node.json` 里的 token 即可吊销全部）。
- 配对码在节点重启前一直有效；确认窗口没有推送，只有 App 在前台且 WS 在线时可见；10 分钟无响应自动拒绝。
- 「自动接受编辑」会跳过文件修改的确认，命令仍会询问；「完全访问」会跳过全部确认，命令/修改/删除直接执行，打开前请确认工作区可恢复。
- 没有审批白名单策略；客户端若被他人拿到已配对设备，可对弹窗选择允许或开启完全访问（开启完全访问需要在本机界面上二次确认）。
- APK 的原生壳开启了 WebView 远程调试（原型期保留）。

---

## 10. Android 壳

- 页面来自 APK 内置 assets，虚拟源站为 `http://appassets.androidplatform.net/`（用 http 而不是 https，避免 WebView 把局域网 `ws://` 当作混合内容拦截）。
- `AndroidManifest.xml`：`usesCleartextTraffic="true"`，权限 `INTERNET`、`ACCESS_NETWORK_STATE`、`VIBRATE`。
- 配对时必须显式填写电脑地址；`adb reverse tcp:8787 tcp:8787` 时可用 `http://127.0.0.1:8787` 测试。
- 产物：`release/AgentDock-v1.0.8.apk`（`dev.codebuddy.pocket`，minSdk 26 / targetSdk 34）。

---

## 11. 验收

### 自动测试

```powershell
npm.cmd run smoke:approval     # 假 ACP CLI：允许 / 拒绝 / 重连补发 / 停止 + 备注广播
$env:SMOKE_MODEL='hy4flash-free'; npm.cmd run smoke   # 真实 ACP 两轮冒烟（付费额度耗尽时用免费模型）
```

- **`smoke:approval`**（`tests/acp-approval.test.mjs`）：启动节点 + 假 ACP CLI，验证权限请求「允许一次」执行工具并完成本轮、拒绝后停止并标记工具、断线重连后 `ready.pendingAsks` 补发并继续、停止时拒绝未决确认、`note:set` 持久化/清空/广播，以及重连恢复：`ready.running` 带运行中的轮次、运行中项目补拉实时线程（含 streaming 消息）、历史会话读不到时 `fallback` 回退实时线程而不报错（不带 fallback 仍报错）、预置的孤儿 streaming 线程在节点启动时被收尾。
- **`smoke`**（`scripts/smoke-live.mjs`）：临时状态目录 + 8799 端口启动独立节点，验证健康检查、应用版本/APK 下载接口（大小与 SHA-256 一致）、错误配对码被拒、配对、WebSocket 认证、空间/技能扫描、CLI 模型列表、未知模型拒绝、真实 ACP 流式回复（核对 CLI 报告的实际模型）、历史会话读取、按 sessionId 保存模型、拒绝跨项目读取、显式选择 sessionId 续聊（`session/load`）与线程持久化。默认模型 `deepseek-v4.1-flash` 可用 `SMOKE_MODEL` 覆盖。

### 手工验收清单

- [x] 浏览器打开 8787，配对进入真实模式，首页显示最近空间
- [x] 「项目」页按项目/客户分组显示全部空间（含目录不存在的空间），可搜索、筛选、折叠
- [x] 给空间添加备注后卡片追加显示，刷新/重连仍在（节点 `node.json` 持久化）
- [x] 对话页选免费模型并发起命令，手机弹出真实操作确认窗，显示命令内容；「允许一次」后命令执行并返回结果
- [x] 「拒绝」后本轮停止，工具卡标记失败，显示「你拒绝了这次操作，已停止本轮。」
- [x] 操作确认期间断线重连，未决确认会重新出现；停止本轮会拒绝未决确认
- [x] 权限面板三档切换；选择「完全访问」出现红色二次确认，确认后盾牌/提示橙显，命令与文件操作直接执行不再弹窗
- [x] 确认窗点击「本会话改为完全访问并允许这次」→ 二次确认后当前轮与后续命令都不再弹窗
- [x] 切回「每次询问」后重新逐条弹窗确认；刷新页面/重装后权限档位保持
- [x] 停止按钮终止当前轮，显示「已停止这一轮。」
- [x] 杀掉节点再启动，手机自动重连并恢复线程/空间备注
- [x] 历史会话载入后切换到其它 Tab 再回来，仍停留在已选中的历史会话
- [x] `npm.cmd run build`、`npm.cmd run test:unit`、`npm.cmd run smoke:approval` 通过
- [x] `SMOKE_MODEL=hy4flash-free npm.cmd run smoke` 通过
- [x] APK 重建（`npm.cmd run build:apk`）

---

## 12. 故障排查

| 现象 | 处理 |
| --- | --- |
| 手机打不开 8787 | 同一 Wi-Fi？防火墙放行？用 `http://<电脑IP>:8787` 而不是 localhost |
| 配对码错误 | 终端里的 6 位数字，每次重启都会变 |
| 「配对已失效」 | token 被删除或节点状态目录被清空，重新配对 |
| 「桌面节点找不到 CodeBuddy CLI」 | `npm i -g @tencent-ai/codebuddy-code` 并登录；或设置 `CB_CLI` |
| 模型返回 400 / 429 额度已用尽 | 400 时换本账号可用模型；429 表示账号付费额度用尽，可切到免费模型（如 `hy4flash-free`）继续验证 |
| 操作没有弹出确认窗口 | 确认手机与节点在线（WS 已连接）、当前是「每次询问」模式；读文件/搜索不会弹窗，只有 CLI 实际请求授权的操作才会弹；超时 10 分钟会自动拒绝 |
| 确认窗口一直不消失 | 查看节点终端日志；窗口会在节点返回结果或本轮结束后关闭；可点「拒绝」立即停止本轮 |
| 「自动接受编辑」打开了但命令仍弹窗 | 这是预期行为：`acceptEdits` 只自动通过文件修改，命令仍由确认窗口把守 |
| 空间数量不对 | 确认 `~/.codebuddy/codebuddy.db` 存在且 CodeBuddy 客户端写过会话；没有标题的临时 workspace 会被过滤；重启节点或点「重新扫描」 |
| 备注没有同步到另一台手机 | 备注保存在桌面节点 `node.json` 的 `notes`，需要两台手机都连到同一个节点并保持在线 |
| 一轮没反应 | 查看节点终端日志；确认 `projects:refresh` 后空间还在 |
| APK 里连不上 | 必须填电脑局域网地址；确认 `usesCleartextTraffic` 与 Wi-Fi |

---

## 13. 后续（M2+）

- 审批增强：风险等级、命令摘要、本会话/永久允许白名单、审批队列。
- TLS 与端到端加密、token 过期 / 吊销、Origin 校验。
- 公网中继 / 内网穿透，推送通知（确认请求/完成/失败），扫码配对，账号与多设备管理。
- Diff 审查、文件树、提交历史等桌面侧能力的真实数据。
- 长任务的后台执行与断线续看（目前节点侧会继续跑，手机重连后能拉回线程）。

---

## 14. 对话增强：技能、历史会话与模型

### 技能

- 对话页「技能」打开可搜索列表。
- 节点读取全局技能目录中 `SKILL.md` 的 frontmatter 名称与简介：`~/.agents/skills`、`~/.codebuddy/skills`、`~/.codex/skills`、`~/.config/opencode/skills`、`~/.opencode/skills`、`~/.claude/skills`、`~/.workbuddy/skills`（可用 `CB_SKILL_ROOTS` 追加），再合并当前驱动对应的项目技能目录（如 CodeBuddy 的 `.codebuddy/skills`、Codex 的 `.codex/skills`、OpenCode 的 `.opencode/skills`）；同名技能项目目录优先。
- 选择技能会在输入草稿前插入 `请使用已加载技能「…」（skill: …）处理下面的任务：`，不会自动发送；用户可编辑或删除提示。

### 项目历史会话

- `sessions:list` 按项目 cwd 匹配 `~/.codebuddy/projects/<slug>/<sessionId>.jsonl`，返回时间、首条用户内容标题、最近消息摘要。
- `thread:get` 带 `sessionId` 时加载该 JSONL 的 user / assistant 文本记录；最多向手机返回最近 240 条消息，每条最多 40,000 字符，超长历史只显示最近记录。
- 历史原文件只读、不改写。选择会话后，发送请求带上该 sessionId，节点通过 ACP `session/load` 恢复该会话并继续；服务端先校验该 id 确属所选空间，避免客户端任意拼接路径或恢复别的项目会话。
- 历史中非文本工具细节不在回填视图展示；继续后的实时轮次仍显示原有工具卡。单项目同一时间仍只允许一轮运行。

### 会话模型

- 节点运行 CodeBuddy CLI `--help` 并从 `--model` 的 “Currently supported” 列表解析当前可用模型；列表数量随 CLI 版本和账号环境变化。若 CLI 不可用/帮助格式变化，节点打印警告且不展示未经确认的模型选项；模型选择 chip 禁用，对话不传 `--model`，由 CLI 自身选默认模型。
- 对话上下文行的模型 chip 打开可用模型清单。选择写入 `~/.codebuddy-pocket/node.json` 的 `sessionModels`，按 `projectId:sessionId` 隔离；`chat:send` 显式携带模型，节点再次校验后通过 ACP `session/set_model` 设置到 CLI 并核对返回的 modelId。
- 「我的」里的默认模型仍只影响新会话；已选会话的模型独立保存，不串到其它会话。

### 文件读取/搜索聚合

- 同一助手轮次中相邻的 Read / Grep / Glob 工具调用在手机端显示为单张可展开卡；展开后逐项显示路径、摘要、输出和错误状态。
- 此操作仅发生在 UI 展示层，不删除或重排节点的原始 blocks；其它工具调用及最终文字回复仍按原顺序显示。

### 界面收敛

- 对话顶部只保留连接状态、模型和技能；「每次询问 / 自动接受编辑」切换留在输入框盾牌，新会话入口移到历史会话弹层。
- 历史会话弹层支持搜索、按天（今天 / 昨天 / 更早）分组，并标出当前会话；模型弹层支持搜索、当前模型置顶和按模型族分组；项目切换弹层也支持搜索。
- 模型 chip 显示短名，完整 id 保留在提示与弹层中。
- 首页命令条是真实输入框：输入指令后直接带着草稿进入对话；节点就绪卡折叠为一行摘要，可展开查看四步细节，就绪时不再重复放「开始对话」按钮。
- 「我的 → 测试连接」改为 WebSocket `ping` / `pong` 实测往返时延，不再用固定延迟模拟。
- 浏览器同源打开时，配对面板只要求 6 位配对码，不再显示节点地址；Android 壳仍需填写电脑地址，但可点「最近节点」或打开终端配对深链自动填入。
- 弹层打开时圈定焦点、关闭后恢复原焦点；未读圆点改为对读屏器友好的隐藏文本。
- 旧 CLI 记录里被写成 `?` 的中文用户输入会显示为占位说明，并用可读的助手回复作为会话标题。

---

## 15. 操作确认窗口（ACP）

- 节点每轮以 `codebuddy --acp` 启动子进程，通过 stdin/stdout 的 JSON-RPC 通信：`initialize` → `session/new`（新会话）或 `session/load`（已有/历史会话）→ `session/set_model`（若选了模型）→ `session/set_mode`（`default` 或 `acceptEdits`）→ `session/prompt`。
- 流式事件映射：`agent_message_chunk` → `turn:text`；`tool_call` / `tool_call_update`（rawInput、状态与 rawOutput）→ `turn:tool` / `turn:tool-result`。`session/load` 回放的历史内容在 `prompt` 发出前被忽略（历史由 Pocket 从 JSONL 读取）。
- 权限请求：收到 `session/request_permission` 后，节点根据 `toolCall`（toolName、title、kind、rawInput）生成 `approval:request`，可选字段截断（字符串最多 4000 字符，总参数预算约 12KB）。手机端 `ApprovalPrompt` 显示真实命令或文件路径与预览，提供「允许一次 / 拒绝」；`approval:respond` 只接受目标确认的 allow/reject，回传 `allow_once` 或 `reject_once` 选项。
- 完全访问：`runTurn` 支持 `permissionMode: 'full'` → ACP `fullAccess`（开局即不产生权限请求）；运行中的 runner 暴露 `setPermissionMode(mode)`，在 `phase === 'prompting'` 时调用 `session/set_mode` 中途切换。`approval:respond` 带 `permissionMode:'full'` 时先等待 `setPermissionMode('full')` 成功再 resolve 确认；若切换失败则返回错误且不放行当前操作。`permission:set` 用于权限面板在当前轮中途切换档位。
- 状态管理：未决确认保存在节点内存 `pendingAsks`；手机重连时 `ready.pendingAsks` 补发；超时（默认 10 分钟）自动拒绝并推送 `info` 回执；`chat:stop` / `thread:reset` / 本轮结束都会清理未决确认。
- 拒绝时 ACP 返回 `cancelled`，节点为对应工具块写入「已在手机上拒绝这次操作。」并标记 `isError`，线程消息带 `stopped: true` 与「你拒绝了这次操作，已停止本轮。」。
- 失败路径：`session/load` 失败返回「恢复历史会话失败…」（未显式选历史时会按旧逻辑自动新会话重试一次）；`session/set_model` 失败返回「切换模型失败…」并不发起 prompt；CLI 进程退出、超时、写盘失败都会转成 `turn:done` 或 `error`，不会静默回退模型或崩溃节点。
- UI 文案：设置入口改为「每次询问（默认）/ 自动接受编辑」；首页与对话页的旧「只读/写入」文案同步更新。

---

## 16. 空间与项目备注

- 「项目」页升级为「CodeBuddy 空间」：头部 `SPACES / N`，说明行、搜索框（名称/路径/分组/备注/仓库/分支）、筛选（全部 / 运行中 / 有变更 / 有备注）。
- 按项目/客户分组：`项目资料/<项目名>/...` 归到该组，其余归入「其它空间」；分组可折叠，组头显示该组空间数。组内按最近活动时间排序。
- 空间卡片：色块标记 + 名称 + 备注胶囊 + 路径（等宽、超长省略）+ 状态胶囊（运行中 / 分支 / 变更数 / 目录不存在）+ 会话数 + 最近时间；右侧铅笔按钮打开备注编辑（最多 80 字，可保存/清空）。目录不存在的卡片置灰、禁用进入对话，但仍可添加备注。
- 备注保存在节点 `~/.codebuddy-pocket/node.json` 的 `notes[projectId]`，`note:set` 保存后广播 `note` 事件；所有已配对客户端（浏览器/APK）即时同步，重新配对或节点重启后仍保留。备注追加显示在空间卡片、首页最近空间卡片、对话项目切换列表与空对话页，不覆盖原名；搜索备注也可命中。
- 首页指挥台改为展示「最近空间」横滑卡（带备注小字），我的页统计改为空间数；筛选与同步按钮继续保留。
- 数据缺失兜底：读不到 `codebuddy.db` 或 Node 无 `node:sqlite` 时打印警告并退回仅 JSONL 扫描；目录不存在/权限异常不会让空间页崩溃。

---

## 17. 消息长按快捷操作

- 长按用户消息气泡或 CodeBuddy 文字回复气泡约 480ms，弹出「消息操作」底部菜单；按住后移动超过 10px（滚动）或提前抬起会取消，长按期间不弹出系统文本选择菜单。
- **快捷引用**：把消息内容转成 Markdown 引用块（每行加 `> `，超过 1200 字截断）并放到输入框草稿前面；已有草稿会保留在引用块下一行，用户可继续补充问题后发送。
- **复制**：调用 `navigator.clipboard.writeText`，不可用时退回隐藏 textarea + `document.execCommand('copy')`，Toast 提示成功/失败。
- **二次编辑**：把消息原文放回输入框（替换当前草稿）并聚焦，用户修改后自行发送；不直接改写历史消息。
- **再次执行**：把消息原文直接作为新指令再发送一次（复用正常发送校验：离线或上一轮未结束时给出现有提示，不会绕过并发限制/权限确认）。
- 工具卡与文件聚合卡不响应长按；记忆/文件等非文本块不在菜单范围内。桌面端右键气泡、长按回复头部或回复右上角复制按钮打开同一套菜单 / 复制整条回复（多段文字块合并）。

---

## 18. 操作便捷性优化

- **智能滚动跟随**：流式输出或新消息到达时，只有滚动条位于底部 72px 以内才自动跟随；用户上翻阅读历史时保持当前位置，并出现悬浮的「回到底部 / 有新内容 · 回到底部」按钮（平滑滚动在后台标签页不推进时 140ms 后直接落底）。
- **下一条排队**：本轮运行中提交输入（回车或输入框右侧排队按钮）不会发送，而是显示在输入框上方的排队条（可点 × 取消）；本轮结束且节点在线时自动调用正常发送流程，提示「已发送排队的下一条」。点停止按钮会同时取消排队并停止本轮。同一时间只保留一条排队指令。
- **消息操作增强**：`useLongPress` 同时处理 `contextmenu`：桌面端右键（鼠标）打开同一操作菜单，触屏长按触发的系统菜单被抑制；回复头部（`.live-turn__author`）长按打开整条回复的操作菜单，「复制整条回复」按钮把该回复所有 `text` block 合并复制；空对话页增加手势提示。
- **首页命令条目标空间**：右侧目标空间名是可点击按钮，弹出可搜索的「选择目标空间」弹层（收藏置顶、显示备注/分支/路径/运行中状态，支持 `cb-back` 关闭）；选中后带着指令打开对应空间并填入草稿；未显式选择时默认顺序为「运行中空间 → 最近进入的空间（`activeProjectId`）→ 首个可用空间」。
- **权限提示可点**：输入框下方权限提示文字本身是按钮，点击打开同一个三档权限面板。
- **代码块与复制**：`src/live/codeBlocks.mjs` 的 `splitCodeBlocks` 按行识别 ``` 围栏（支持 `\r\n`、语言标签、未闭合流式围栏）；`RichText` 将代码块渲染为独立 `.code-block`（语言标签 + 复制代码按钮，复制成功短暂显示「已复制」，失败显示「复制失败」）；非代码文本沿用原有段落与引用块渲染。
- **空间收藏**：节点 `node.json` 新增 `favorites` map；协议新增 `favorite:set { projectId, favorite, requestId }`，校验项目存在、写盘失败回滚并返回错误，成功后广播 `favorite { projectId, favorite }` 给所有已认证客户端。`publicProjects()` 与 `projects` 全量帧带 `favorite` 字段；前端 `useLive.setProjectFavorite` 等待广播并带 8 秒超时。项目页新增「收藏」筛选与星标按钮，收藏分组置顶显示在「收藏」分组；项目切换/目标选择弹层同步置顶并显示星标。
- **最近指令**：每次成功发送后把指令写入 `localStorage['cb-pocket-recent-prompts']`（按 projectId 保存，最新在前、去重、每空间最多 5 条）；对话输入框上方显示胶囊，点击填入草稿并聚焦。
- **快捷筛选**：对话项目切换弹层增加「只看有备注 · N」开关（搜索同时匹配备注）；历史会话弹层增加「全部 / 今天 / 近 7 天」时间筛选（按 `updatedAt` 本地时间判断）。
- **Android 状态栏**：复核 APK 实机截图，顶部标题、按钮与系统状态栏无重叠，未改动原生壳。
- 新增单元测试覆盖代码围栏拆分、最近指令去重/截断、节点收藏持久化；`npm.cmd run test:unit` 共 32 项。

---

## 19. Codex CLI 驱动（完整版）

- **驱动抽象**：`node/lib/agent.mjs` 注册 `codebuddy`（包装现有 `cli.mjs`/`acp.mjs`/`sessions.mjs`/`skills.mjs`）与 `codex` 两套驱动；所有模型列表、历史会话、技能扫描、轮次执行都通过当前驱动。`~/.codebuddy-pocket/node.json` 新增 `agent`（旧文件缺省按 `codebuddy` 载入）。
- **切换协议 `agent:set`**：`{ type:'agent:set', agent:'codebuddy'|'codex', requestId }`。非法驱动、存在运行中轮次、目标 CLI 未安装时返回带 `requestId` 的错误；成功写入 `node.json` 后刷新当前驱动模型并广播 `node`（`node.agent` / `node.agentLabel` / `node.agents:[{id,label,available}]`）。`ready.node` 与 `/api/node` 同步携带这些字段。`projects:refresh` 也会刷新模型/驱动可用性并广播 `node`。
- **实时线程隔离**：thread 记录带 `agent` 字段；切换驱动时当前实时线程暂存到 `threads['<projectId>::<agent>']`，切回时恢复，避免把 CodeBuddy 的 `sessionId` 交给 Codex 续聊。旧 `threads.json` 无 `agent` 的记录启动时迁移为 `codebuddy`；`threadSummary()` 只返回当前驱动的线程，避免重连时泄露旧驱动的预览；前端收到 `node.agent` 变化（或重连 ready 时 Agent 变化）会清空旧线程、历史选择、技能缓存，对话页重新拉取当前驱动的 thread/sessions/skills 并清掉草稿。
- **Codex app-server 通信**：每轮启动 `codex app-server`（stdio），`initialize`（`clientInfo` + `capabilities.experimentalApi=false`）→ `initialized` → 新会话 `thread/start`（`cwd` / `approvalPolicy` / `sandbox` / `approvalsReviewer:'user'` / `model`）或续聊 `thread/resume` → `turn/start`（`input:[{type:'text',text}]`，带 `approvalPolicy` + `sandboxPolicy`）。stdio 帧解析同时兼容换行 JSONL 与 LSP 风格 `Content-Length`。
- **事件映射**：`item/agentMessage/delta` + `agentMessage` 完成 → `turn:text`；`commandExecution` → `Bash` 工具卡（`aggregatedOutput`/`exitCode` 作输出与错误状态）；`fileChange` → `Edit` 工具卡（文件路径与 diff 摘要）；`mcpToolCall`/`dynamicToolCall`/`webSearch` 也映射为工具卡；`turn/completed` 的 `completed/failed/interrupted` 映射为 `turn:done` 的 `ok/error/stopped`；`error` 通知记录最后错误用于失败文案。
- **三档权限映射**：

  | Pocket 档位 | Codex approvalPolicy | sandbox | 行为 |
  | --- | --- | --- | --- |
  | 每次询问 `ask` | `untrusted` | `read-only` | 命令与文件修改都弹确认窗（`item/commandExecution/requestApproval` / `item/fileChange/requestApproval`） |
  | 自动接受编辑 `edits` | `untrusted` | `workspace-write` | 文件修改自动 `accept`，命令仍弹窗 |
  | 完全访问 `full` | `never` | `danger-full-access` | 所有审批请求由驱动自动 `accept`，不弹窗 |

- **审批**：确认窗「允许一次」回 `accept`；「拒绝」回 `cancel` 并立即结束本轮、给工具卡标红（复制到 `拒绝` 文案与 CodeBuddy 一致）；`本会话改为完全访问并允许这次` / `permission:set` 中途**升档**会更新驱动当前模式：后续命令/文件审批自动放行（`setPermissionMode('full')`），切回 `ask/edits` 在下一轮通过 `thread/resume` + `turn/start` 重新下发策略。**中途降档限制**：Codex app-server 没有修改运行中线程 `sandbox/approvalPolicy` 的接口，完全访问/自动接受编辑运行中切回更低档位时驱动明确抛错「无法中途降档」，节点返回带 `requestId` 的错误、前端回滚档位，需停止本轮后下一轮生效（不再出现“提示已切回询问但命令照跑”的假成功）。若 Codex 发送 `serverRequest/resolved` 自行取消审批，驱动不再等待旧请求并 emit `approval-dismiss`，节点以 `cancelled` 收起手机确认窗；驱动 `emit`/消息处理带 `settled` 闸门，停止后的残留帧不会再把已结束消息标回进行中。旧版 `applyPatchApproval` / `execCommandApproval` 也做了兼容映射（`approved` / `abort`）。不支持的交互型 ServerRequest（用户问答、MCP elicitation 等）返回 JSON-RPC `-32601`，不挂起进程。普通失败（未登录、模型错误）不再被当作“旧会话失效”去新建空线程；只有错误文案匹配恢复会话失败/thread not found 等才退化为新会话重试。
- **模型与终止**：`model/list`（`limit:100`）解析 `data[].model||id` 去重缓存 5 分钟；`turn/interrupt` 用于停止（随后结束子进程）；空闲 240s / 硬超时 25 分钟看门狗与 ACP 驱动一致。
- **Codex 历史与空间**：`node/lib/codexSessions.mjs` 扫描 `$CODEX_HOME/sessions` 与 `archived_sessions` 下的 rollout JSONL（默认 `~/.codex`），解析 `session_meta`（id/cwd）、`response_item` 的 user/assistant `message` 与 `event_msg` 的 `user_message/agent_message`（相邻去重），过滤纯环境上下文消息；中文落盘为 `?` 时显示占位说明并回退助手回复作标题；会话列表按 cwd 匹配项目，`readCodexSession` 用于历史续聊，`scanCodexWorkspaces` 把 Codex 工作区并入 `scanProjects()`。Codex 技能扫描 `.agents/skills` 与 `.codex/skills`（项目与用户主目录）。
- **前端**：「我的 → 执行 Agent」卡片展示 CodeBuddy / Codex / OpenCode 三项（当前使用、CLI 检测状态；未检测到禁用并 Toast 提示；切换中显示 spinner，失败由错误帧复位），设备卡、模型下拉、对话空态/历史/模型/消息操作、首页占位与运行卡片、审批窗标题都随 `node.agentLabel` 切换；权限确认文案改为不绑定品牌的「助手」。新增 `.agent-picker` / `.agent-option` 样式。
- **测试**：`tests/codex-agent.test.mjs`（17 项）用 `tests/fixtures/fake-codex-cli.mjs` 覆盖策略映射、模型解析、双帧解析、流式文本、续聊参数、命令允许/拒绝、文件修改 ask/edits、完全访问、中途切 full、中途降档拒绝、`serverRequest/resolved` 取消审批、停止、失败、model/list、rollout 解析/中文问号回退/空间扫描，以及真实节点进程的 `agent:set` 切换 + Codex 对话审批 + 普通失败不新建线程 + 运行中降档报错/拒绝切换 + 切回 CodeBuddy 的端到端用例。`tests/acp-approval.test.mjs` 隔离 `CODEX_HOME` 防止真实 Codex 会话影响测试。
- **真实 Codex CLI 验证进度（codex-cli 0.178.0 已安装）**：
  - 已验证：`resolveEntry()` 定位到 npm 全局 `@openai/codex`；真实 app-server `initialize` + `model/list` 返回 12 个模型；真实 `thread/start` 返回 thread id 并生成 `~/.codex/sessions/.../rollout-*.jsonl`；真实 rollout 用 `codexSessions` 可列出会话并解析（含中文落盘为 `?` 的占位回退）；`turn/interrupt`/停止能正常结束进程并落盘 `turn_aborted`。
  - 待验（需完成 Codex 登录）：真实对话流式文本、命令/文件审批弹窗、完全访问与中途切档、历史续聊；当前 `codex login status` 返回 Not logged in，真实 `turn/start` 后会等待认证无输出，45s 后由停止按钮结束。

---

## 20. OpenCode 作为第三个 Agent 驱动

- **驱动注册**：`node/lib/agent.mjs` 的 `AGENT_IDS = ['codebuddy','codex','opencode']`；`node.json.agent` 允许 `opencode`（旧值兼容）；Me 页「执行 Agent」按 `node.agents` 渲染三项（Grid `repeat(3, minmax(0, 1fr))`，360dp 不折行），切换/隔离/模型/历史/审批全部复用现有 `agent:set` 与协议，无需新增前端协议字段。
- **CLI 发现**：`CB_OPENCODE_CLI` / `OPENCODE_BIN` 优先；否则依次查找 Windows 桌面版 `%LOCALAPPDATA%/Programs/ai.opencode.desktop/resources/opencode-cli.exe`、npm 全局 `@opencode/cli`、`~/.opencode/bin`、PATH `opencode` 等（macOS/Linux 也列出常见路径）。本机桌面版 2.5.1 的 `opencode-cli.exe` 可直接执行 `acp` / `models` / `session list|export`。
- **ACP 通信**：每轮 `opencode acp`（stdio JSONL）：`initialize` → `initialized` → `session/new` 或 `session/load` →（有模型时）`session/set_config_option { configId:'model', value }` → `session/prompt`。解析 `session/update` 的 `agent_message_chunk`、`tool_call`、`tool_call_update` 映射到现有 `turn:text` / `turn:tool` / `turn:tool-result`；工具完成输出优先取 `content:[{type:'content',content:{type:'text',text}}]` 里的真实 stdout（`rawOutput` 对 OpenCode 通常只是 `{metadata:{status,exit}}`，仅作兜底）；`session/load` 返回 `configOptions`，实际模型取 `configOptions` 里 `id='model'` 的 `currentValue`。
- **模型清单**：`opencode models` 输出逐行 `provider/model`（本机 43 个，含 `opencode-go/*` 与 `opencode/*-free`），`parseModelsOutput` 过滤 ANSI/噪声并去重，缓存 5 分钟；切换模型在会话中调用 `session/set_config_option`，失败返回「切换模型失败：…」。
- **三档权限（重点）**：OpenCode v2 默认基础策略允许全部工具，仅用户配置 `effect: ask` 才发 `session/request_permission`。驱动在启动 `opencode acp` 时注入环境变量 `OPENCODE_CONFIG_CONTENT`：`permissions` 依次为 Pocket 的 `shell:*:ask`、`edit:*:ask`、`external_directory:*:ask`，随后追加 `collectUserPermissionRules(cwd)` 读到的全局/项目 `opencode.json(c)` 已有规则与外部环境变量中的原始权限（并保留 `OPENCODE_CONFIG_CONTENT` 其它字段如 providers/agents）——OpenCode 规则为“最后匹配生效”，因此用户显式配置的 `deny` / `allow` 不会被 Pocket 覆盖。驱动在 `session/request_permission` 处裁决：
  - `ask`：全部交手机确认窗（真实 OpenCode 的 `options` 为 `once/always/reject`，`permissionOptions` 选 `allow_once`/`reject_once`，始终按“允许一次”回传）；
  - `edits`：仅对明确的文件操作 `kind`（edit/delete/move/write/patch/apply_patch/file_change）自动回 `allow`；`kind` 为空或其它 `kind`（如 MCP 工具、命令类）一律交手机确认，不按标题/工具名猜测；
  - `full`：所有请求自动回 `allow`，不调用手机确认；
  - `setPermissionMode` 即时更新当前模式，升降档均对后续请求立即生效（与 Codex 不同，无“无法降档”限制）；拒绝回 reject、工具卡标红并立即停止本轮（与 CodeBuddy/Codex 语义一致）。
- **历史会话**：`opencodeSessions.mjs` 通过同步 CLI 调用（8s/12s 超时、32MB buffer）：
  - 列表：`opencode session list --format json -n 60`（cwd=项目路径），解析 `id/title/updated/created/directory`，按项目路径过滤并映射为现有 `LiveSession`；无标题的会话显示“OpenCode 会话”。
  - 导出：`opencode session export <id>`，解析 `info` 与 `messages`：`type:'user'` 取 `text`，`type:'assistant'` 只取 `content[]` 中 `type:'text'`（跳过 reasoning/tool/step-start 等），支持顶层 `text` 兜底；标题优先 `info.title`，否则首条用户/助手文本；导出目录与项目不匹配返回 null；最多 240 条消息、每条 40000 字。超大活跃会话导出可能超过 12s 超时并返回空（会打印警告）。
- **技能**：项目目录扫 `.opencode/skills`、`.opencode/skill`、`.agents/skills`；全局目录由 `skills.mjs` 的 `globalSkillRoots()` 统一合并各 Agent 主目录（含 `~/.config/opencode/skills`），不再只读当前驱动。
- **测试**：`tests/opencode-agent.test.mjs`（10 项）+ `tests/fixtures/fake-opencode-cli.mjs` 覆盖模型/权限辅助函数、子进程配置注入顺序、流式文本与模型配置、续聊、非法模型、命令允许/拒绝、文件修改 ask/edits、full、中途升 full、停止、失败、模型清单、session list/export 解析，以及真实节点进程 `agent:set opencode` → 审批允许 → edits 自动通过 → 历史读取 → 运行中拒绝切换 → 切回 CodeBuddy 的端到端。
- **驱动工作空间刷新（按驱动重建项目列表）**：`scanProjects(agentId)` 按驱动来源建空间：`codebuddy` = 客户端 `codebuddy.db` 空间 + `~/.codebuddy/projects` JSONL；`codex` = `scanCodexWorkspaces()`（`$CODEX_HOME/sessions` 里的 cwd）；`opencode` = `node/lib/opencodeProjects.mjs` 读取 OpenCode 本地 `opencode.db`（`project` 表 + `session_v2` 统计，`CB_OPENCODE_DB` 可覆盖路径）里的 worktree/名称/活跃时间/会话数；三个来源都会用 CodeBuddy 客户端空间补全显示名与分组，同一路径 `stableId` 一致，收藏/备注跨驱动保留；统一过滤临时目录、用户主目录、盘符根及 OpenCode 配置/数据目录。`agent:set` 成功后先 `reloadProjects()` → `refreshModels()` → 广播 `projects` → 广播 `node`（前端先换空间列表，再按 `node.agent` 清线程并重新拉取）；`projects:refresh` 与启动也走当前驱动的 `scanProjects(currentAgentId)`（默认 `all` 仅供兼容/测试）。Codex/OpenCode 服务端测试分别在临时 `CODEX_HOME` 与临时 `opencode.db` 写入夹具工作区，断言切换后 `projects` 广播只包含对应驱动的空间。
- **稳定性与安全修正**：`session/prompt` 不设 30s 单请求超时（由整轮空闲 240s / 硬超时 25 分钟看门狗兜底，`session/load` 放宽到 60s）；edits 的自动放行只看明确的文件操作 `kind`（edit/delete/move/write/patch/apply_patch/file_change），kind 为空或其它 kind（如 MCP 工具）一律不自动放行，避免标题/工具名误判；历史列表与导出都要求目录字段存在且与项目路径一致（缺失/不匹配一律拒绝跨项目读取/续聊）；Me 页 Agent 切换等待 15s（覆盖 OpenCode 模型清单 CLI 最长 12s），三列 Agent 卡片使用 `repeat(3, minmax(0,1fr))` 在 360dp 屏不折行；工具输出优先提取 OpenCode `content[].content.text` 的真实 stdout。
- **Markdown 实时渲染**：`src/components/markdown.mjs` 把助手文本解析成 JSON 块/行内 AST，`MessageCards.tsx` 的 `RichText` 用 React 元素渲染（不使用 `dangerouslySetInnerHTML`）：标题、段落/软换行、粗体/斜体/粗斜体/删除线、行内代码（内部不再解析）、链接/自动链接/裸 URL、图片（降级为可点击文字链接，不加载外链图）、有序/无序/嵌套列表、任务列表、引用、分割线与 GFM 表格；`safeHref` 仅允许 http(s)/www 链接，`javascript:`/`data:` 等降级为普通文字；流式未闭合的 `**`/`[text](url` 等按可读文本显示，不显示原码；Markdown 代码围栏仍先经 `splitCodeBlocks` 拆给 `.code-block`（复制按钮保留）。样式在 `base.css` 的 `.rich-text` 区（`.md-li-body` / `.md-check` / `.md-table-wrap` 等），链接沿用 AgentDock 外链处理：浏览器新标签、原生壳系统浏览器。
- **真实 OpenCode CLI 验证（桌面版 2.5.1）**：
  - 已验证：`resolveEntry()` 自动定位桌面内置 `opencode-cli.exe`；`listModels()` 返回 43 个真实模型；真实 `opencode acp` 的 `initialize` / `session/new`（configOptions model/effort/mode）/ `session/load` / `session/set_config_option` 成功；使用 `opencode-go/deepseek-v4.1-flash-fast` 完成真实流式回合（文本 + Read 工具卡 + `tool-result`，8.2s 完成）；真实 `session/request_permission` 审批：注入 ask 配置后驱动收到 `Bash` 请求（`kind:'execute'`，`rawInput.command`，option `once/reject`），手机模拟允许后命令输出并完成本轮（ask=1）；full 档下 asks=0 自动放行；服务端真实环境 `session list` 列出 5 条会话、`session export` 解析出用户/助手文本；免费模型 `opencode/hy4-flash-free` 触发 429 配额错误能在结果中正确透出。
  - 已通过独立临时节点（`CB_POCKET_HOME` 临时目录、node.json agent=opencode）完成真实端到端：配对 ready 返回 43 个模型与三驱动 agents；`chat:send` 指定 `opencode-go/deepseek-v4.1-flash-fast`（ask 档）真实流式回合 4.5s 返回 `ok`，`turn:done ok:true`、`cliModel` 与请求一致、线程持久化 sessionId 为真实 `ses_...`。
  - 备注：验证过程中创建的若干 OpenCode 测试会话（Untitled/探测用，含真实模型小对话）保留在用户 OpenCode 数据库中；`codex` 仍未登录，与 OpenCode 驱动无关。

---

## 21. 配对免手输、全局技能与 APK 自动更新

### 配对深链 / 二维码 / 最近节点
- 节点启动时按每个非本机地址打印 `agentdock://pair?host=<urlencoded 地址>&code=<6 位>`，并对首选地址（优先 Tailscale `100.x`）打印终端二维码；二维码使用短参数深链（`agentdock://pair?h=…&c=…`，省略 `http://`）以降低密度，按全尺寸块输出并留出缩进，二维码下方再次显示配对码与完整配对链接；同时打印浏览器配对链接 `http://<地址>:8787/?pair=<6 位>`。二维码使用仅节点依赖的 `qrcode-terminal`。
- 共享解析器 `shared/pairLink.mjs`（配 `.d.mts`）负责地址归一化与构建/解析：只接受不带凭据的 `http(s)` 地址、配对码必须恰好 6 位；`src/live/config.ts` 的 `normalizeBase` 复用同一实现。测试覆盖往返、非法链接、浏览器查询参数。
- Android 壳：`MainActivity` 使用 `singleTask` + `agentdock://pair` intent-filter 接收深链；初始启动由 `__agentdockPair.consumePairLink()` 取走，运行中由 `onNewIntent` 调用 `window.__agentdockPairLink()`（`onPageFinished` 会补投一次），返回 true 后清除待处理值；前端对同一链接 10 秒内去重。`App.tsx` 把链接转成 `pairSeed` 传给 `DemoApp` / `LiveApp`，自动打开 `PairSheet` 并填入地址与配对码；`PairSheet` 应用后回调 `onSeedConsumed`，`App` 立即清空 seed，避免配对成功后再次弹窗或重放旧配对码。
- 浏览器：`?pair=<6 位>`（可带 `host`）在启动时读取并从地址栏清理。
- `PairSheet` 在 Android 壳显示「最近节点」（`localStorage['cb-pocket-recent-nodes']`，最多 6 个，配对成功后写入），点选即填地址。
- Tailscale：不嵌入 VPN SDK，继续复用已安装的 Tailscale 作为传输层；地址可填 `100.x.y.z:8787` 或 MagicDNS 名称，`https` / `wss` 已支持。

### 全局技能
- `skills.mjs` 新增 `globalSkillRoots()`：`~/.agents/skills`、`~/.codebuddy/skills`（含 marketplace）、`~/.codex/skills`、`~/.config/opencode/skills`、`~/.opencode/skills`、`~/.claude/skills`、`~/.workbuddy/skills`、`~/.workbuddy-ai/skills`、`~/.joycode/skills`、`~/.qoder/skills`、`~/.qoder-cn/skills`、`~/.trae/skills`、`~/.trae-cn/skills`、`~/.zcode/skills`、`~/.cursor/skills`、`~/.copilot/skills`、`~/.gemini/skills`；支持 `CODEX_HOME` / `CLAUDE_CONFIG_DIR` / `XDG_CONFIG_HOME` 覆盖，外加 `CB_SKILL_ROOTS`（按 `path.delimiter` 分隔）。
- `scanSkills()` 依次扫描「当前驱动的项目技能目录 → 额外目录 → 全局目录」，路径规范化后去重（Windows 忽略大小写），按目录名去重（项目优先）；三个驱动只传各自的 `projectRoots`，全局部分统一。frontmatter 解析支持 `>-` / `|-` 块标量与 BOM。

### APK 自动更新
- 节点：`VERSION` 改为读 `package.json`（容忍 BOM）；新增需配对 Bearer token 的 `GET /api/app-version`（版本 + APK 名称/大小/SHA-256）与 `GET|HEAD /api/app.apk`（流式返回 `release/AgentDock-v<version>.apk`，`application/vnd.android.package-archive`）。APK 元数据按大小 + mtime 缓存，流读取错误会销毁响应而不是崩溃节点。Gradle 也直接读根 `package.json` 生成 `versionName`，并由版本推导 `versionCode`，避免版本来源分裂。
- App：`src/live/appUpdate.mjs` 做版本解析/比较/决策与可注入的 `runUpdateCheck`，`src/live/updateClient.ts` 在连接成功（`ready`）后带 token 拉取 `/api/app-version`（8s 超时 + `AbortController`，卸载即取消）；有新版且是 Android 壳时调用原生桥下载安装，每个会话每个版本只自动一次（`sessionStorage`），浏览器只提示。`LiveMe` 增加「应用更新」行（当前/节点版本 + 手动检查）。
- 原生：`__agentdockUpdater` 暴露 `getVersionName` / `canInstallPackages` / `requestInstallPermission` / `installApk`；下载线程带 Bearer token 写入缓存、边下边算 SHA-256，与节点声明不一致即丢弃；安装前用 `PackageManager` 校验 APK 包名与签名必须与已安装应用一致；`ApkProvider`（`${applicationId}.apk`，只接受固定的 APK 路径）以只读 `content://` 交给系统安装器；`AtomicBoolean` 防止并发下载；`REQUEST_INSTALL_PACKAGES` 权限，未知来源未授权时跳系统设置。WebView 远程调试只在 debuggable 包开启。系统安装器始终需要用户确认。
- 测试：`tests/pair-link.test.mjs`、`tests/app-update.test.mjs`（含 `runUpdateCheck` 的安装/已提示/强制/Web 提示/权限/缺包/取数失败/取消/安装异常/同版本/非法版本）、`tests/skills.test.mjs`（多 Agent 目录、env 覆盖、项目优先、`CB_SKILL_ROOTS` 真路径）；smoke 校验更新接口需要 token，并核对 APK 大小与 SHA-256。
- 实测（LDPlayer / Android 14）：运行中深链打开配对面板并填入 `http://127.0.0.1:8787` 与配对码；配对成功后关闭且「最近节点」写入，10 秒内重复投递不再重开；debug 包验证更新包包名不匹配时被拒绝；用临时 `9.9.9` 节点验证 release 包自动更新全链路：自动检测 → 带 token 下载 → SHA-256 校验 → 包名/签名校验 → 系统安装器 → `InstallSuccess`。

---

## 22. 对话模块补全与弹层层级修复

- **底部遮挡根因**：`Sheet` 原来渲染在 `.app-body` 内，而 `.app-body` 带 `z-index: 1` 形成层叠上下文，弹层的 `z-index: 70` 被锁在这个上下文里，仍低于兄弟节点底部导航的 `z-index: 30`，所以历史会话列表滚到底时最后几项被导航栏盖住、点不到。修复：`Sheet` 用 `createPortal` 挂到 `.app`（`position: relative`），弹层与底部导航处于同一层叠上下文，70 > 30。实测历史会话滚到底后，最后一个会话项中心点的 `elementFromPoint` 命中 `thread-item__body`，不再命中导航栏。
- **工作区真实改动**：协议新增 `diff:get { projectId, requestId }`，节点回 `diff { projectId, requestId, files, truncated, error? }`。新增 `node/lib/diff.mjs`：`git diff HEAD`（含暂存）解析为前端 `DiffFile` 结构，并补充未跟踪文件（文本按新增文件展示，二进制给说明），限制总大小与单文件大小。前端 `useLive` 新增 `diffsByProject` / `requestProjectDiff`（15 秒超时），`DiffSheet` 支持外部 `files`、`loading`、`error`；对话页「改动」、工具卡「查看 Diff」、项目信息「查看改动」都可打开。
- **项目信息**：对话页「项目」chip 打开只读面板：路径、分支、仓库、分组、改动数、最近活动、备注、收藏、目录状态；可复制路径或跳到改动。
- **快捷指令与日期线**：有消息、在线且没有「最近指令」时，输入框上方显示「解释一下改动 / 跑一遍测试 / 总结未提交改动」快捷 chip；消息流日期线显示「月日 · 项目 · 分支」。
- **测试与实测**：`tests/project-diff.test.mjs` 覆盖 unified diff 解析（修改/新增/删除/二进制/hunk 内容里含 `++`/`--`）、真实临时 git 仓库（含未跟踪文件）与非 git 错误；WebSocket 实测对真实项目返回合法 `diff` 帧；LDPlayer 实测 DataPlatform 的 DiffSheet 渲染未跟踪文件 `.workbuddy-ai/memory/2026-10-03.md`（+27 行）与 hunk 行号，非 git 项目显示明确错误。

---

## 23. 同一 Tailscale 账户免配对码

- **背景**：AgentDock 没有自己的账户体系；能可靠判断「同一个账户」的身份来源是 Tailscale 的 tailnet 用户。
- **节点**：`node/lib/tailscale.mjs` 读取 `tailscale status --json`（成功结果缓存 30 秒，`TAILSCALE_BIN` 可覆盖），把请求来源 IP 规范化（含 IPv6 简写）后与 `Self`/`Peer` 的 `TailscaleIPs` 匹配，并要求该设备的 `UserID` 等于本机 `Self.UserID`；`ShareeNode`、子网路由器（`PrimaryRoutes`）、出口节点（`ExitNode`）、带 `Tags` 的服务节点都不信任；`CB_TRUST_TAILNET=0` 可关闭。
- **`/api/pair`**：配对码为空或不正确时，若 `sameTailnetUser(req.socket.remoteAddress)` 命中则照常发放 token，响应带 `via:'tailscale'`；否则仍返回 401。该接口不使用通配 CORS：只允许 App origin、开发服务器 origin，或 Host 确属本节点的同源页面，其它 Origin 返回 403（防 CSRF / DNS rebinding）；忽略 `X-Forwarded-For`，速率限制与配对码仍保留。
- **App**：`PairSheet` 允许配对码留空（按钮变「同账户直接连接」），`pairNode` 只在 1–5 位时拒绝；成功后 Toast 区分同账户连接。地址仍来自深链、最近节点或手输。
- **验证**：`tests/tailscale.test.mjs` 覆盖同用户 IPv4/IPv6/`::ffff:`/非规范 IPv6、Self IP、不同用户、共享设备、被标记的 CI 节点、子网路由、出口节点、缺失或 0 UserID、未知 IP、地址归一化与 `CB_TRUST_TAILNET=0`；本机真实 `tailscale status` 能把手机 `REDMI Turbo 4` 识别为同账户；smoke 实测跨站 Origin 403、`localhost` 无码 401、`100.70.186.13` 无码 200 `via:'tailscale'`。
- **边界**：手机仍需能访问节点地址；Tailscale 未运行或不可用时退回 6 位配对码；同一账户内的其它设备被视为可信设备（可用 ACL 或 `CB_TRUST_TAILNET=0` 收紧）。


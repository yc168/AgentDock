# 对话技能、历史会话与模型选择 Implementation Plan

> **For agentic workers:** Execute inline in this session in small TDD steps. Do not edit implementation files before the user approves this plan.

**Goal:** 在真实对话区提供技能快捷选择、项目历史会话读取与续聊、按会话选择模型，并将连续文件读取/搜索工具收拢为单张卡片。

**Architecture:** 桌面节点负责发现本地 CLI 可用技能、读取项目 JSONL 历史并提供安全的会话元数据/消息；JSONL 是历史会话的来源，现有 Pocket 每项目单线程存储保持原格式，新增模型偏好按 `projectId:sessionId` 隔离并兼容旧 `node.json`。每条新请求显式传当前会话模型；前端以会话列表、技能入口、模型入口承载选择，文件工具分组只影响展示、不丢原始结果。

**Tech Stack:** Node.js ESM、Node `node:test` / 现有 `scripts/smoke-live.mjs`、React 19、TypeScript、WebSocket、CodeBuddy CLI `--resume` / `--model`。

---

### Task 1: 建立行为回归测试和可发现目录接口

**Files:**
- Modify: `scripts/smoke-live.mjs`
- Create: `node/lib/skills.mjs`
- Create: `node/lib/sessions.mjs`
- Test: 使用 Node 内置 `node:test` 的新测试文件，覆盖技能元数据解析、JSONL 会话解析、空/损坏记录与旧线程兼容。

- [x] 先为技能 metadata、会话 JSONL 解析写失败测试；观察到预期的缺少导出失败后再实现。
- [x] 实现只返回技能 id、名称、描述（不暴露本机路径）的技能扫描；按已扫描项目 cwd 过滤历史会话，解析 sessionId、时间、摘要和可显示消息。
- [x] 扩展 smoke：认证后拉取技能、指定项目会话及消息；验证跨项目 sessionId 无法读取，旧数据仍能读。

### Task 2: 多会话存储、续聊与模型请求

**Files:**
- Modify: `node/lib/store.mjs`
- Modify: `node/server.mjs`
- Modify: `node/lib/cli.mjs`
- Modify: `scripts/smoke-live.mjs`

- [x] 先为 `--resume`、模型 help 解析、旧 store 加载、大小写路径匹配和写盘失败保留旧目标增加失败断言；运行看到预期失败后再修复。
- [x] 增加 `skills:list`、`sessions:list`、带 sessionId 的 `thread:get` WebSocket 请求；所有查询校验配对状态和项目归属。
- [x] 保持旧 `threads.json` 形状；会话历史从 CLI JSONL 读取，继续时按选中 sessionId 还原当前线程。节点 store 增加可选 `sessionModels`，旧 `node.json` 缺字段时初始化为空 map。
- [x] 从 CodeBuddy CLI `--help` 解析并缓存模型列表；未知模型拒绝。CLI/help 不可用时不展示猜测选项、不传 `--model`（使用 CLI 自身默认），写盘失败保留旧状态并报错。

### Task 3: 对话区技能、历史会话与模型选择

**Files:**
- Modify: `src/live/types.ts`
- Modify: `src/live/useLive.ts`
- Modify: `src/live/screens/LiveChat.tsx`
- Modify: `src/styles/live.css`

- [x] 浏览器与 Android WebView 实测技能选择只插入可编辑草稿，不会自动发送。
- [x] 对话区技能按钮打开可搜索列表；选中后插入技能调用提示，保留用户编辑/发送操作。
- [x] 历史入口按项目列出 CLI 会话，打开后展示历史消息；选择后续聊使用选中 sessionId。
- [x] 对话上下文行显示模型 chip；列表来自 CLI help，选中模型按当前会话保存并在后续请求显式传递。

### Task 4: 聚合文件工具卡、文档与交付验收

**Files:**
- Modify: `src/live/screens/LiveChat.tsx`
- Modify: `src/styles/live.css`
- Modify: `docs/LIVE.md`
- Modify: `README.md`
- Modify: `变更.md`（只追加本次记录）
- Rebuild: `release/AgentDock-v0.2.0.apk`

- [x] 先增加失败测试证明同一轮连续 Read/Grep/Glob 聚合，保留每项记录与错误状态；观察到预期失败后实现。
- [x] 实现连续文件工具聚合；最终助手文字仍独立显示，节点原始 blocks 不改写。
- [x] 运行 build、unit、smoke、APK 构建；浏览器和 Android WebView 实测技能、历史会话、模型列表与文件工具聚合。
- [x] 更新使用文档与变更台账；旧 `threads.json` 兼容、非文件工具仍独立、会话模型隔离已通过测试/检查。

**验收备注：** 真实 CLI 冒烟曾完整通过（两轮实际模型均为 `deepseek-v4.1-flash`）。最终复跑期间 CodeBuddy 账号返回额度 429 / `error_during_execution`；未将该次外部服务失败记录为通过。额度恢复后可执行 `npm.cmd run smoke` 复验。

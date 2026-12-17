# 04 · Agent 驱动

节点内置三套 Agent 驱动，默认 `codebuddy`，可在「我的 → 执行 Agent」切换。切换写入 `node.json.agent`，重连后保持。

## 三套驱动

| 驱动 | CLI | 协议入口 | 入口发现 |
| --- | --- | --- | --- |
| CodeBuddy | `codebuddy` | `codebuddy --acp`（ACP） | `CB_CLI` → PATH → npm 全局 |
| Codex | `codex` | `codex app-server` | `CB_CODEX_CLI` → PATH → npm 全局；`CODEX_HOME` 可改状态目录 |
| OpenCode | `opencode` | `opencode acp` / `models` / `session` | `CB_OPENCODE_CLI` → PATH → 桌面版内置 `resources/opencode-cli.exe` |

## 切换驱动

- `agent:set { agent }`：未安装 / 有轮次在跑时拒绝。
- 成功后节点依次：重建项目列表 → 刷新模型 → 广播 `projects` → 广播 `node`。
- 前端收到 `node.agent` 变化会清空旧驱动的线程、历史选择、技能与 busy 状态，并重新拉取当前驱动的数据。
- 不同驱动的实时线程按 `threads['<projectId>::<agent>']` 暂存，切回来时恢复，避免把 CodeBuddy 的 sessionId 交给 Codex 续聊。同一路径的项目 id 一致，收藏与备注跨驱动保留。

## 三档权限如何映射

手机上的档位：`ask`（每次询问，默认）、`edits`（自动接受编辑）、`full`（完全访问，需红色二次确认）。

| 档位 | CodeBuddy（ACP） | Codex（app-server） | OpenCode |
| --- | --- | --- | --- |
| `ask` | `default` | `untrusted` + `read-only` | 注入 `shell/edit/external_directory: ask`，逐次交手机裁决 |
| `edits` | `acceptEdits` | `untrusted` + `workspace-write` | 文件修改类请求自动允许，命令仍询问 |
| `full` | `fullAccess` | `never` + `danger-full-access` | 全部自动放行 |

- CodeBuddy / OpenCode：运行中可即时升 / 降档。
- Codex：运行中可升档（后续审批自动放行），但 app-server 不支持中途降档，会明确报错并由手机回滚档位。
- OpenCode 的 `OPENCODE_CONFIG_CONTENT` 只把 `ask` 规则排在你已有规则之前，不覆盖你显式配置的 `deny/allow`。

## 模型

- 模型列表从当前驱动动态读取：CodeBuddy `--help`、Codex `model/list`、OpenCode `models`。
- 每轮 `chat:send.model` 显式下发；会话模型保存在 `node.json.sessionModels`（键为 `projectId:sessionId`）。
- 不会把未验证的模型传给 CLI；模型列表为空时禁用选择。

## 历史会话

| 驱动 | 来源 | 续聊 |
| --- | --- | --- |
| CodeBuddy | `~/.codebuddy/projects/<slug>/*.jsonl` | ACP `session/load` |
| Codex | `~/.codex/sessions/**/rollout-*.jsonl` | `thread/resume` |
| OpenCode | `opencode session list/export` | `session/load` |

Pocket 只读原始记录，不改写、不删除；载入历史后继续输入即可在原 sessionId 上续聊。

## 技能

对话区可搜索全局技能与当前项目技能。全局目录会合并多个 Agent 的 skills 目录（`~/.agents/skills`、`~/.codebuddy/skills`、`~/.codex/skills`、`~/.config/opencode/skills`、`~/.claude/skills` 等，支持 `CODEX_HOME` / `CLAUDE_CONFIG_DIR` / `XDG_CONFIG_HOME` 覆盖，`CB_SKILL_ROOTS` 可追加）。选择技能只把提示插入草稿，不会自动发送。

## 已知限制

- Codex app-server 协议为实验性，版本差异可能改变事件字段；未登录时只能浏览模型 / 会话 / 历史，真实对话需要先在电脑上登录并信任工作区。
- OpenCode 历史导出是同步 CLI 调用：列表 8 秒、导出 12 秒超时，超大活跃会话可能超时；免费模型可能返回 429。
- CodeBuddy 账号额度用尽时真实模型会返回 429，可临时选免费模型（如 `hy4flash-free`）验证。

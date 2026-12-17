# AgentDock Wiki

> 手机上的编码 Agent 指挥舱：把 CodeBuddy / Codex / OpenCode 的桌面工作区收进手机，查看项目、发指令、批准关键操作。

这个 Wiki 面向开发与使用，按主题拆成短页面；更完整的单篇文档在 [`docs/`](../) 下（[LIVE.md](../LIVE.md)、[ARCHITECTURE.md](../ARCHITECTURE.md)、[DESIGN.md](../DESIGN.md)）。

## 页面目录

| 页面 | 内容 |
| --- | --- |
| [01 · 快速开始](01-快速开始.md) | 环境要求、安装、启动、演示模式与真实模式 |
| [02 · 架构总览](02-架构总览.md) | 前端 / 节点分层、状态管理、一轮对话的数据流 |
| [03 · 节点与协议](03-节点与协议.md) | WebSocket 协议、消息类型、一轮的生命周期、重连语义 |
| [04 · Agent 驱动](04-Agent-驱动.md) | CodeBuddy / Codex / OpenCode 三套驱动、切换、权限映射、模型与历史 |
| [05 · Android 与 PWA](05-Android-与-PWA.md) | APK 构建、原生壳能力、深链、自动更新、PWA |
| [06 · 测试与验收](06-测试与验收.md) | 单测、假 CLI 冒烟、真实链路冒烟、手工验收清单 |
| [07 · 故障排查](07-故障排查.md) | 常见现象与处理（连接、配对、审批、模型、重连） |
| [08 · 重连与会话状态](08-重连与会话状态.md) | 断线重连如何恢复执行状态、历史会话丢失问题的修复 |

## 一分钟版本

```powershell
npm.cmd install
npm.cmd run dev      # 演示模式（浏览器 / 手机同网段）
npm.cmd run node     # 桌面节点（真实模式，端口 8787）
npm.cmd run test:unit
```

- 未配对：演示模式，数据全部在本地模拟。
- 已配对：真实模式，指令经局域网 WebSocket 送到电脑，由本机 Agent CLI 执行。
- 代码始终留在电脑上；手机只保存配对 token。

## 仓库里的其它文档

- `README.md`：项目总览与快速开始
- `docs/LIVE.md`：真实连接的完整说明（协议、安全、验收）
- `docs/ARCHITECTURE.md`：原型现状 + 真实产品蓝图
- `docs/DESIGN.md`：信息架构与视觉系统
- `变更.md`：逐次改动的台账（级别、范围、验收、结论）

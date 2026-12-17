# AgentDock · A mobile command deck for coding agents

> Put your coding agent in your pocket. Check projects, direct CodeBuddy / Codex / OpenCode and approve critical operations even when you are away from your desk.

**English** · [中文](README.md)

Related: [OpenCode](https://opencode.ai/) (open-source AI coding agent) · [Deep docs](docs/) · [Project Wiki](docs/wiki/Home.md) · [Change log](变更.md)

AgentDock is an **interactive, high-fidelity web prototype**: a mobile app interface plus a desktop "showcase" frame, shipped with an installable **Android APK** (a native WebView shell with bundled static assets) and a PWA manifest. It comes in two forms:

- **Demo mode** when unpaired: a fully playable interface backed by simulated data (projects, diffs, approvals, receipts, threads) to explore the design and interactions.
- **Live mode (M1)** after pairing with the **desktop node** on your computer: it reads your real CodeBuddy / Codex / OpenCode projects, sends instructions over the local WebSocket network, lets the selected agent CLI run in the real workspace, and streams text and tool calls back.

"Dock" means both docking your phone to the desktop node and docking your desktop coding agents into one pocket console.

![Desktop showcase](docs/screenshots/desktop-home.png)

| Mobile · Home | Mobile · Approval | Mobile · Chat | Mobile · Voice |
| --- | --- | --- | --- |
| ![Mobile home](docs/screenshots/mobile-home.png) | ![Mobile approval](docs/screenshots/mobile-approval.png) | ![Mobile chat](docs/screenshots/mobile-chat.png) | ![Voice command](docs/screenshots/mobile-voice.png) |

| Android APK · Home | Android APK · Approval | Android APK · Chat |
| --- | --- | --- |
| ![Android home](docs/screenshots/android-home.png) | ![Android approval](docs/screenshots/android-approval.png) | ![Android chat](docs/screenshots/android-chat.png) |

> Android screenshots were captured on an Android 14 emulator (LDPlayer, 910 × 1600): the native shell tints the status bar, the back key closes overlays level by level, and the approval, deploy and chat loops all run inside the WebView.

---

## Highlights

- **Five mobile pages**: Home / Projects / Chat / Inbox / Me, in a dark mission-control style, with a warm paper desktop showcase.
- **Real connection**: direct to the desktop node over the same Wi-Fi (or Tailscale). Code never leaves your computer; a pairing code is exchanged for a token, and the node only stores its SHA-256.
- **Three agent drivers**: CodeBuddy (ACP), OpenAI Codex CLI (app-server) and OpenCode CLI (`opencode acp`). Switch under "Me → Agent"; each driver keeps its own workspaces, models, history and skills.
- **Real streaming chat**: text deltas, tool cards, tool output and failure markers; consecutive Read / Grep / Glob calls collapse into one expandable card.
- **Approval prompts**: when the agent wants to run a command or edit a file, your phone shows the real command / file path with "Allow once" or "Reject".
- **Three permission tiers**: Ask every time (default) / Auto-accept edits / Full access (with a red double confirmation). You can switch mid-turn.
- **Sessions and models**: per-session model selection, local history browsing and continuation, `session/load` resume, and a session id recorded after every turn.
- **Reconnect**: automatic backoff reconnect that restores the running turn, streamed content and pending approvals; after a node restart, unfinished messages are explicitly marked as interrupted.
- **Project tooling**: grouped spaces with notes, favorites, real `git diff` viewer, project info panel, diff review.
- **Skills**: global and project skills from every agent, inserted into the draft before sending.
- **Works offline**: demo mode makes no external requests; fonts are bundled; the APK embeds all static assets.

---

## Quick start

Requires Node.js 20+ (developed with Node 24 / npm 11).

```powershell
# from the repository root
npm.cmd install --registry=https://registry.npmmirror.com
npm.cmd run dev
```

Open the printed address (default <http://localhost:5173>).

- **Desktop browser (width ≥ 881px)**: warm paper showcase with the product statement on the left, a 432px phone frame in the middle, and an interaction guide plus palette on the right. The guide collapses below 1160px.
- **Phone or narrow window (width ≤ 880px)**: the showcase is hidden and the app fills the viewport with notch-safe areas. You can also use DevTools at 390 × 844.
- On **Windows PowerShell**, `npm.ps1` may be blocked, so use `npm.cmd`.

---

## Live mode (M1): direct over the same Wi-Fi

In one sentence: the computer runs a node, the phone connects to it, and code stays on the computer. Full details in [`docs/LIVE.md`](docs/LIVE.md).

### 1. Start the node on your computer

```powershell
npm.cmd run node
```

The first run creates `~/.codebuddy-pocket/node.json` (token hashes, model, per-session model preferences, space notes/favorites, current agent driver). The terminal prints:

- a **6-digit pairing code** (random per start; restarts change it)
- the **phone URL** (e.g. `http://192.168.10.139:8787`)
- the number of real spaces detected, plus the current agent and model

Windows Firewall may prompt on the first 8787 listen. If the phone cannot connect and nothing popped up:

```powershell
netsh advfirewall firewall add rule name="AgentDock 8787" dir=in action=allow protocol=TCP localport=8787
```

### 2. Pair on the phone

- **Browser**: same Wi-Fi, open the printed `http://<computer-ip>:8787` and enter the 6-digit code.
- **APK**: install `release/AgentDock-v<version>.apk` (see `package.json` for the current version) → "Me" → "Connect real node" → enter the address and code. You can also open the pairing link or scan the QR code from the node terminal (`agentdock://pair?host=…&code=…`) to fill both fields automatically; successful addresses are saved under "Recent nodes".
- With Tailscale, use `100.x.y.z:8787` or the MagicDNS name to connect across networks.

After pairing, the phone stores the plain token (localStorage) while the node keeps only its SHA-256; every WebSocket handshake authenticates with that token.

### 3. What you can do once connected

- **Switch agent driver**: CodeBuddy / Codex / OpenCode. Switching rebuilds the workspace and project list for the new driver and refreshes models. Switching is blocked while a turn runs; live threads are isolated per driver, while favorites and notes survive across drivers for the same project path.
- **Spaces and notes**: real spaces grouped by project/customer, searchable and filterable, with favorites and notes persisted on the node.
- **Real streaming chat**: instructions go over the WebSocket to the node, which starts the CLI for the current driver; text deltas and tool cards appear live, failed tools turn red.
- **Approvals and permissions**: "Ask every time" by default; the prompt shows the project, the real command or file path and a preview. "Full access" requires a red double confirmation.
- **Session resume**: every turn records a session id (CodeBuddy / OpenCode `sessionId`, Codex `threadId`) and resumes it next turn; history sessions can be loaded and continued.
- **Workspace diff**: the "Changes" button or a tool card's "View diff" requests a real `git diff HEAD` (including staged and untracked files).
- **App auto-update**: after connecting, the app compares versions, downloads a newer APK from the node (verifying SHA-256, package name and signature) and opens the system installer.
- **Reconnect**: the WebSocket reconnects with backoff. On reconnect the node snapshot restores running turns and pending approvals, without being overwritten by the last history session you browsed; after a node restart, unfinished messages are marked as interrupted instead of spinning forever.

### 4. Smoke test

```powershell
npm.cmd run smoke
```

It starts an isolated node (port 8799, temporary state directory) and verifies pairing, auth, space/skill scanning, model lists, history sessions, a real ACP streaming reply and continuation. The local CLI must be logged in; if paid quota is exhausted, run `$env:SMOKE_MODEL='hy4flash-free'; npm.cmd run smoke`. Permission and reconnect flows use `npm.cmd run smoke:approval` (fake CLI, no quota).

### 5. M1 boundaries

Public relay, push notifications, QR pairing, accounts and TLS / end-to-end encryption are out of scope for M1. Traffic inside the LAN is plain `ws://`, so only use it on trusted Wi-Fi.

---

## Building the Android APK

The repo ships a pure-Java Android WebView shell (`android/`) without AndroidX or Kotlin: the WebView reads bundled assets from the virtual `http://appassets.androidplatform.net/` origin, so static pages need no network; after pairing it connects to the desktop node over the LAN WebSocket.

```powershell
npm.cmd run build:apk        # build web → sync assets → signed release APK
npm.cmd run build:apk:debug  # debug variant (applicationId suffixed with .debug)
npm.cmd run sync:android    # only sync the current dist/ into android assets
```

On another machine you need **JDK 17**, **Android SDK** (Platform 34 + Build-Tools 34.0.0) and **Gradle 8.7** (AGP 8.5.2). `scripts/build-apk.mjs` prefers `JAVA_HOME` / `ANDROID_HOME` / `GRADLE_BIN`, then a local toolchain, then `PATH`.

Install with `adb install -r "release\AgentDock-v<version>.apk"`, or copy the APK to the phone and allow "Install unknown apps".

**Signing**: `android/keystore/codebuddy-pocket.jks` is a demo key for prototype sideloading with a public password. Replace it with your own key before real distribution and never commit a production key.

PWA: `public/manifest.webmanifest` and icons are ready. Once deployed over HTTPS you can "Add to Home Screen"; no Service Worker is registered, so install the APK if you need offline use.

---

## Project structure

```text
AgentDock/
├─ index.html
├─ src/                        # frontend (React + TypeScript)
│  ├─ App.tsx                  # mode routing: paired → LiveApp, else DemoApp
│  ├─ DemoApp.tsx / screens/    # demo shell and its five pages
│  ├─ components/              # shared UI, message cards, Markdown, Diff, approval, pairing
│  ├─ hooks/useBuddy.ts        # demo state and simulated streaming replies
│  ├─ live/                    # live mode: useLive, LiveApp, live screens, pure helpers
│  ├─ styles/                  # hand-written CSS (tokens, pages, overlays, live, showcase)
│  └─ data.ts / types.ts        # demo data and domain types
├─ node/                       # desktop node (Node.js, no framework)
│  ├─ server.mjs               # HTTP static hosting + WebSocket + pairing + turns/approvals/threads
│  └─ lib/                     # drivers (CodeBuddy/Codex/OpenCode), space scanning, diff, sessions, storage
├─ shared/pairLink.mjs         # agentdock://pair deep-link build/parse
├─ scripts/                    # APK build, asset sync, live smoke test
├─ tests/                      # node:test unit tests + fake CLI fixtures
├─ android/                    # native WebView shell (pure Java, no androidx)
├─ docs/                       # LIVE / ARCHITECTURE / DESIGN / wiki / screenshots
├─ public/                     # favicon, PWA manifest and icons
└─ release/                    # signed APK output (not tracked)
```

Stack: React 19, Vite 8, TypeScript 7 (strict), lucide-react icons, hand-written CSS (no UI framework, no Tailwind), Node.js (`ws`, `qrcode-terminal`).

---

## Tests

```powershell
npm.cmd run test:unit       # unit tests: parsers, models, permissions, Markdown, spaces, skills, drivers, node protocol, reconnect state
npm.cmd run smoke:approval  # fake ACP CLI: allow / reject / reconnect resend / stop / notes / reconnect state restore
npm.cmd run smoke           # real chain: pair → spaces/skills/history → two ACP turns (CLI must be logged in)
npm.cmd run build           # tsc --noEmit strict type check + vite build
```

See [`docs/wiki/06-测试与验收.md`](docs/wiki/06-测试与验收.md) for what each suite covers.

---

## Design system at a glance

- **Mood**: Field Dark / mission control. Deep ink-green black, warm off-white "paper", lime signal color for primary actions, warning orange for approvals; no generic AI purple gradients.
- **Type**: Noto Serif SC for headings (editorial feel), Noto Sans SC for body, JetBrains Mono for labels / code / data.
- **Desktop showcase**: warm paper, fine grid, editorial layout; statement on the left, "try it" guide and a four-color palette on the right; 432px phone frame with dynamic island, status bar and side buttons.
- **Motion**: staggered block entrance, smooth approval / push / done transitions, streaming caret, waveform bars, Toast spring; respects `prefers-reduced-motion`.
- **Accessibility**: semantic buttons and `aria-*` labels, `role="dialog"` overlays, Esc to close, visible focus rings, readable contrast on dark surfaces.

See [`docs/DESIGN.md`](docs/DESIGN.md) for the full design notes.

---

## Docs and Wiki

| Document | Contents |
| --- | --- |
| [`docs/wiki/Home.md`](docs/wiki/Home.md) | Wiki entry (quick start, architecture, protocol, drivers, Android, tests, troubleshooting, reconnect) |
| [`docs/LIVE.md`](docs/LIVE.md) | Live connection: startup, pairing, protocol, permissions, space scanning, security, acceptance |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Prototype state and the real-product architecture, protocol and roadmap |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Information architecture, visual system and interaction design |
| [`变更.md`](变更.md) | Per-change ledger (level, scope, acceptance, conclusion) |

---

## Known limitations

- Demo-mode business data lives in memory and resets on refresh (settings excepted); voice is a simulated transcript with no microphone access.
- Live mode only supports direct connections over the same Wi-Fi (or Tailscale / a tunnel); no public relay, push notifications, QR pairing, accounts or TLS. LAN traffic is plain `ws://`.
- Approval prompts are only visible while the app is in the foreground with an open connection; there is no system-level push wake-up. Requests are auto-rejected after 10 minutes.
- "Full access" skips every permission check: commands, file edits and deletions run directly. Only enable it on trusted devices and in recoverable workspaces.
- A node restart interrupts any running turn (a CLI process cannot be resumed); the UI marks it as interrupted and does not auto-run it again.
- The Codex driver needs a locally installed and logged-in `codex` (the app-server protocol is experimental); the OpenCode driver needs the local OpenCode CLI (verified with 2.5.1).
- The Android APK uses a prototype self-signed key with a public password and is meant for sideloading; native push, biometrics and file picking are not integrated.
- The PWA registers no Service Worker, so installing it is not the same as offline caching.

---

## License

[MIT](LICENSE) © 2026 yc168

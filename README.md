<div align="center">

# CARBON
### The Sovereign Local-First Autonomous AI Operating System

**One Brain &bull; Zero Cloud Lock-In &bull; Four Unified Interfaces &bull; Zero-VRAM Idle Architecture**

</div>

---

## What is Carbon? *(For Everyone)*

Most AI tools today are either **just a chat window in a browser** or **expensive cloud subscriptions** that forget who you are, send your personal emails and files to external servers, and stop helping the moment you want real action on your computer.

**Carbon** is built differently. Think of Carbon as **JARVIS living natively inside your PC**:
- **Talk or type anywhere, get one continuous mind:** Speak directly through floating Siri-style voice waves (`"Carbon"`), press a hotkey anywhere on Windows for a compact liquid-crystal command bar, open the `carbon` terminal CLI, or message `@CarboonnBot` on Telegram from your phone — all four interfaces share **the exact same memory and brain**.
- **Cross-interface intelligence:** Message Carbon from your terminal and tell him *"reply to me on Telegram"* — or ask him from voice to close the waves or track an active Google Chrome download and ping you on Telegram the instant it finishes.
- **Zero-cost, privacy-first by design:** Your personal memories, contacts, relationships, API keys, and habits live **encrypted on your own machine**, not on an ad-tech company's cloud.
- **Doesn't burn your laptop:** Carbon stays awake 24/7 watching system health, Windows Defender security alerts, downloads, emails, and calendar events using **0 MB of GPU VRAM** — waking up the local AI model *only* when an actual thought or task requires it.

---

## Core Thesis: Why Architecture Wins Over Raw Model Hype

> *"AI intelligence is a swappable engine; **sovereign system architecture** is the car, the cockpit, the memory, and the hands."*

Anyone can rent the smartest cloud model today — and tomorrow a stronger open-weights offline model (`Qwen`, `Llama`, `DeepSeek`, etc.) drops that runs right on local hardware. Because Carbon isolates **reasoning models** cleanly behind modular local/cloud adapters (`OllamaClient` + `CloudLLMRouter`), **upgrading Carbon's offline model immediately upgrades every interface, skill, browser, email, MCP, and automation capability across your entire life — forever, with zero vendor lock-in.**

---

## Competitive Comparison

### 1. Carbon vs Next-Gen Consumer/Autonomous Agents (`Dots`, `Muse`, `Grok Bot`)

| Capability | **OpenAI Dots** | **Meta Muse** | **xAI Grok / Grok Bot** | **Carbon** |
|---|---|---|---|---|
| **Ownership & Privacy** | Closed OpenAI cloud & subscription tiers | Closed Meta cloud (privacy concerns over mail/messages) | Closed xAI cloud ($30–$300/mo tiers) | **100% Local-first sovereign data (`SQLite` + `AES-256-GCM` Vault)** |
| **Background Execution Cost** | Expensive cloud VM quotas | Cloud VM + frequent approval friction | Expensive monthly tiers | **$0/day local execution + Zero-VRAM deterministic Cron** |
| **Real Computer Control** | Cloud VM + desktop sync app | Cloud VM browser + file bridge | Cloud computer only | **Native Windows host + ALL local browsers (Chrome/Edge/Brave/Firefox via live CDP) + local CLI/Python** |
| **Memory Continuity** | Cloud profile memory | Session/feed & connected Meta apps | Cloud thread memory | **Living Cognitive Graph (`entities`, `relations`, `facts`, `traits`, `style_profiles`)** |
| **Extensibility** | Fixed platform integrations | Meta ecosystem + connectors | X ecosystem + API | **Self-authoring skills, dynamic `OpenAPI` importer, and Bidirectional MCP Server + Custom MCP Builder** |
| **Control & Safety Guardrails** | Custom Rules (cloud) | Activity feed + human approvals | Basic safety filters | **Local `RulesEngine` (`allow` / `ask` / `deny`) + three-level `PermissionGatekeeper` (request / auto / full) + Master Desktop Kill Switch** |
| **Live Transparency & Deep Research** | Async reports | Live Cloud Browser tab + Canvas | Grok Voice 3.0 + X `DeepSearch` (prone to social noise) | **Live Browser Mirror + Workspace Canvas HTML/PDF (`/canvas`) + Multi-Provider Cross-Verified `DeepResearch` + Streaming Sentence TTS** |

### 2. Carbon vs Developer Coding Agents (`Claude Code`, `Codex CLI`, `OpenClaw`, `Cline`)

| Capability | **Claude Code / Codex CLI** | **OpenClaw / Cline** | **Carbon** |
|---|---|---|---|
| **Primary Scope** | Terminal / IDE software engineering | Workspace coding + tool loops | **Full Personal & Technical OS** (coding + desktop + voice + Telegram + browser + Google Workspace + smart home/automation) |
| **Voice & Wake Word** | None | None | **Offline CPU Whisper STT + British JARVIS Kokoro TTS (Streaming Sentence-Level) + Wake Word** |
| **Mobile Gateway** | Cloud/web sessions only | Usually IDE-bound | **Native Telegram Bot (`@CarboonnBot`) with text, voice notes, photos, files & cross-channel routing** |
| **Proactive 24/7 Monitoring** | Session-bound only | Session-bound only | **Zero-LLM Proactive Cron** (RAM/Disk/Defender security, Gmail, Calendar, Chrome downloads, custom watchers) |
| **Cost Control** | Per-token / steep Pro Max plans | API token burn | **Offline Ollama default ($0) + rotating free/multi-account cloud router when parallel power is needed** |

---

## Technical Architecture *(For Engineers)*

```text
Carbon/
├── src/
│   ├── index.ts                              # Unified Hub Daemon (Port 4141) + Clean Shutdown Hooks
│   ├── server.ts                             # Fastify HTTP/WebSocket Hub, /mcp JSON-RPC, /canvas, Streaming Voice Pipeline
│   └── core/
│       ├── llm/                              # OllamaClient (on-demand keep_alive), CloudLLMRouter (rotating Vault keys), PromptBuilder
│       ├── memory/                           # node:sqlite CognitiveEngine (entities, relations, facts, traits, cron_watches, app_state)
│       ├── automation/                       # ProactiveScheduler (Zero-LLM deterministic Cron for downloads, security, Gmail, Calendar)
│       ├── mcp/                              # Bidirectional JSON-RPC 2.0 MCP Client, Dynamic Manager & Exposed CarbonMcpServer
│       ├── security/                         # AES-256-GCM VaultManager, PermissionGatekeeper, Custom RulesEngine
│       ├── skills-engine/                    # Dynamic trigger matching + lazy skills_list / skills_load + SkillAuthor
│       ├── orchestrator/                     # AutonomousReActLoop, DeliveryRouter (cross-interface), TaskSupervisor, DeepResearchOrchestra
│       ├── runtime/                          # WorkspaceManager (scratch/artifacts), PythonRunner (3.13), ShellRunner
│       └── identity/                         # Smoked Obsidian + Liquid-Crystal Ring & Twin Pill tokens, CSS, WebGL engine, carbon.ico
├── src/interfaces/
│   ├── cli/                                  # Global `carbon` REPL (UAX#9 Bidi), `carbon control` Master Switch, `carbon mcp-server`
│   ├── floating-bar/                         # Win32 WebView2 Frameless Bar, Siri Alpha Waves overlay, LiveCanvas & Artifact Viewer
│   ├── voice-hud/                            # Faster-Whisper CPU + Kokoro JARVIS TTS + Continuous Wake Word worker
│   └── telegram/                             # Grammy Telegram Gateway (@CarboonnBot) subscribed to DeliveryRouter
└── src/skills/
    ├── carbon-control/                       # AI self-control (close waves/bar/service, sleep VRAM, Cron watches, cross-channel routing, rules)
    ├── mcp-bridge/                           # Connect any MCP + scaffold & hot-connect brand-new custom Node.js MCP servers
    ├── api-bridge/                           # Encrypted Vault REST/GraphQL client + OpenAPI/Swagger auto-importer
    ├── cli-toolbox/                          # Dynamic CLI discovery (`--help`) & execution (`gh`, `git`, `vercel`, etc.)
    ├── browser-automation/                   # Multi-browser launcher + live CDP hijack across Chrome/Edge/Brave/Comet/Firefox/WebKit
    ├── google-workspace/                     # Unrestricted Gmail, Calendar, Tasks, Drive, Docs, Sheets, Slides, Forms, Contacts, YouTube + Generic
    ├── agent-orchestra/                      # Multi-provider parallel fanout, bounded collaboration loops & DeepResearch
    ├── social-intelligence/                  # Relationship graph & linguistic tone extractor
    ├── system-environment/                   # Win32 hardware, screenshots, audio & app control
    └── media-controller/                     # Audio & stream playback
```

```mermaid
flowchart TD
    Othman["Othman (Owner)"] -->|CLI / Bar / Voice / Telegram| Hub["Unified Carbon Hub (:4141)"]
    Cron["Zero-LLM Proactive Cron"] -->|"Deterministic Alerts - 0 MB VRAM"| Router["Cross-Interface DeliveryRouter"]
    Hub --> Brain["AutonomousReActLoop + Custom RulesEngine"]
    Brain <--> Memory["SQLite Cognitive Memory"]
    Brain --> Router
    Router -->|Smart Routing| Outputs["CLI | Floating Bar | Voice HUD | Telegram"]
    Brain -->|On-Demand| Ollama["Local Ollama (Swappable Model)"]
    Brain -->|Parallel Fanout & DeepResearch| Cloud["CloudLLMRouter (Gemini/Groq/OpenRouter/NVIDIA)"]
    Brain <--> MCP["Bidirectional MCP Hub + Custom MCP Builder"]
    Brain --> Execution["Multi-Browser CDP | Google Workspace | Vault APIs | CLI/Python"]
```

---

## Quick Start & Control Commands

```bash
# Install Node dependencies
pnpm install

# Optional native desktop + voice runtime (Python 3.11+)
py -3.13 -m pip install -r requirements.txt

# Build once so the `carbon` binary (dist/) exists; re-run after source changes
pnpm build

# Launch interactive Carbon CLI
carbon

# Open Master Control Center (Turn Service ON / Complete Kill Switch / Live Canvas / Sleep VRAM)
carbon control

# Instant CLI toggles
carbon on                # Start hidden 24/7 service (Hub + Telegram + Wake Word + Zero-LLM Cron)
carbon off               # Full kill switch across all interfaces & VRAM
carbon restart           # Stop then start, verified
carbon status            # Hub / port / PID health
carbon mcp-server        # Run Carbon over stdio as an MCP server for Cursor / Claude / Antigravity
# HTTP MCP endpoint: POST http://127.0.0.1:4141/mcp  (send x-carbon-token from storage/hub.token)
carbon desktop-shortcut  # Create the Carbon Control Center shortcut with Carbon icon
```


### Configuration (`.env`)
Keep secrets strictly in `.env` (gitignored) or Carbon's encrypted `storage/vault/`:
- `CARBON_PORT` (Hub port, default `4141`) / `CARBON_HOST` (default `127.0.0.1`)
- `OLLAMA_BASE_URL` / `OLLAMA_MODEL` (default local model, e.g. `qwen2.5:7b`)
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_USER_ID` (required), `TELEGRAM_ADMIN_CHAT_ID`
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`
- `CARBON_VAULT_KEY` (optional; otherwise the key lives in `storage/.vault.key`, outside the ciphertext folder)
- `CARBON_APPROVAL_TIMEOUT_SEC` (approval lifetime, default 180)
- `CARBON_ALLOW_SHELL_WATCHES=1` (opt in to unattended shell Cron watches — off by default)
- `CARBON_INHERIT_ENV=1` (give generated child processes the full environment — off by default)
- Optional cloud keys encrypted cleanly into Vault (`groq`, `google_ai_studio`, `openrouter`, `nvidia_nim`, `n8n`, `supabase`, etc.).

### Security model
- **Levels:** `request` (every side effect asks), `auto` (default — only critical actions ask), `full` (blanket permission). Switch at runtime from `carbon control` or `POST /api/security/mode`.
- **Approvals** are real blocking questions: answer them in the floating bar, from the CLI (`/approve <id>`), on Telegram (inline buttons) or via `POST /api/approvals/resolve`. They expire to *denied*.
- **Rules** (`allow` / `ask` / `deny`) are written by the owner only; the model can read them, never edit them.
- **Hub authentication:** every state-changing route and the WebSocket require the per-install token in `storage/hub.token` (pages get it as an HttpOnly, SameSite=Strict cookie; scripts send `x-carbon-token`).
- **Child processes** (shell, Python, third-party MCP servers) receive a scrubbed environment, so provider keys and OAuth tokens are not readable from generated code.

---

## License
Private Sovereign Repository &mdash; Built by **Othman**.

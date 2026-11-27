<div align="center">

# CARBON

### Local-first agentic desktop workspace

**One core · Chat + Forge · Persistent sessions · Tools with real permissions · Prism Glass**

</div>

---

## What this is

Carbon is a desktop environment where an agent actually works on your machine. A local daemon owns
sessions, runs, tools, approvals and channels; the Electron app is the cockpit. It is not a chat
window wrapped around an API.

- **Two modes, one session model:** **Chat** for thinking, **Forge** for real work (files, terminal,
  plan → build → verify).
- **Real runtime, not a mock:** every run is stored in SQLite, streamed over SSE, cancellable, and
  every sensitive tool passes the permission engine.
- **Prism Glass identity:** monochrome smoked glass, iOS-style controls, Auto/Light/Dark themes and a
  motion system; Arabic, English, German, French, Italian, Portuguese, Chinese, Japanese and Turkish
  with live RTL/LTR switching.
- **All surfaces on the same core:** Desktop · Quick Bar (`Ctrl+Shift+Space`) · `carbon` CLI. Voice
  lives inside the app. Telegram is configured from Settings and talks to the same daemon.
- **No feature without a backend path:** a page that is not implemented says so instead of showing
  dead buttons.

---

## Repository layout

```text
Carbon/
├── apps/
│   ├── core/                 # daemon: HTTP + SSE, runs, tools, sessions, routines, channels
│   │   └── src/
│   │       ├── run-engine.ts     # the run pipeline (history → model → tools → events)
│   │       ├── providers/        # Ollama, OpenAI-compatible, Anthropic, Echo, routed
│   │       ├── brain.ts          # provider registry, keys, failover candidates
│   │       ├── services.ts       # API keys for external services
│   │       ├── integrations.ts   # the tools those services expose
│   │       └── mcp/              # discovery, client, manager, Carbon as an MCP server
│   ├── desktop/              # Electron main + preload, React renderer, Quick Bar
│   │   └── src/renderer/src/
│   │       ├── pages/            # Home, Projects, Library, Routines, Tracking, Skills, Settings, QuickBar
│   │       └── components/       # Composer, Sidebar, ThreadView, Workbench, Connections, VoiceDock
│   └── cli/                  # `carbon` client for the same daemon
├── packages/
│   ├── protocol/             # Zod contracts + event types
│   ├── shared/               # ULID, time, small utilities
│   └── ui/                   # Prism Glass components, iOS primitives, tokens (prism.css)
├── scripts/                  # sync-providers · sync-models
└── docs/                     # plan.md · status.md · architecture.md · assets/
```

Request flow:

```text
Renderer → typed API → Daemon POST /api/threads/:id/messages
  → RunEngine (mode + permission + workspace context + selected skills)
  → Provider (Ollama · OpenAI-compatible · Anthropic · offline Echo, with key failover)
  → tool calls → permission engine → approval → tool
  → events persisted and streamed over SSE → UI
```

### Security boundaries

- The daemon binds to `127.0.0.1` and requires a bearer token.
- The renderer uses `contextIsolation`, no Node integration, a locked preload API and a strict CSP.
- Tool paths resolve inside the workspace; destructive system commands are blocked.
- Every tool decision is written to `audit_log`; approvals expire to **denied**.
- Provider keys live in `~/.carbon/` (mode `0600`), never in the repository or the renderer bundle.

---

## Run it

Requirements: Node 24+ and pnpm.

```bash
pnpm install
pnpm build:pkgs          # protocol + shared contracts
pnpm build:core          # daemon
pnpm dev                 # Electron app
```

Browser-only renderer for UI work:

```bash
# terminal 1 — daemon
CARBON_TOKEN=dev-token CARBON_PORT=4318 node apps/core/dist/index.js

# terminal 2 — renderer
pnpm dev:web             # http://127.0.0.1:5175
```

The renderer falls back to `http://127.0.0.1:4318` + `dev-token` outside Electron.

### CLI

```bash
node apps/cli/src/index.ts status
node apps/cli/src/index.ts chat "لخّص حالة المشروع"
node apps/cli/src/index.ts threads
node apps/cli/src/index.ts routines
```

The CLI reads `~/.carbon/runtime.json` (port + per-run token) written by the daemon.

---

## Brains, services, MCP

**Settings → Engine** chooses how Carbon thinks: Auto (probe Ollama, then configured API keys,
falling back to a clearly labelled offline engine), Ollama (installed models only), API
(OpenAI-compatible presets plus any custom `/v1` gateway) or Echo (deterministic, for UI work).
Cloud keys support failover: a 401/429/5xx on one key moves to the next key before the run fails.

**Settings → Brain · LLM providers** lists every configured provider with live probe results, model
counts and enable switches. **Settings → APIs · services** does the same for the non-LLM services
(Linear, NASA, Supabase, n8n, GitHub, Telegram, ElevenLabs). **MCP** discovers servers from Claude
Code, Codex and Antigravity, and links Carbon itself into all three.

Keys are local: `~/.carbon/brain.json` and `~/.carbon/services.json` (mode `0600`). They are never
committed, logged or sent to a model. `pnpm sync:providers <APIs.txt>` and `pnpm sync:models`
refresh them from an inventory file and the live catalogs.

---

## Data locations

| What | Where |
|---|---|
| Sessions, runs, messages, settings, channel config | `~/.carbon/carbon.sqlite` (or `CARBON_DATA_DIR`) |
| Provider and service keys | `~/.carbon/brain.json`, `~/.carbon/services.json` |
| Workspace files produced by the agent | `~/Carbon Workspace` (or `CARBON_WORKSPACE_DIR`) |
| Runtime handshake for the CLI | `~/.carbon/runtime.json` |

There is no Windows service and no startup entry: Carbon is a normal desktop app, and closing it
closes the daemon it spawned. Telegram is an adapter inside `apps/core`, enabled and paired from
**Settings → Channels**.

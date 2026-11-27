# Carbon — Architecture

Short, current map of the system. The current state is [`status.md`](./status.md).

---

## Shape

Three apps, three packages, one daemon.

| Unit | Responsibility | Depends on |
|---|---|---|
| `apps/core` | The only owner of state: SQLite, runs, tools, approvals, routines, channels, MCP | protocol, shared |
| `apps/desktop` | Electron main/preload + React renderer (cockpit). No business logic | protocol, ui |
| `apps/cli` | Terminal client for the same HTTP API | — |
| `packages/protocol` | Zod request/response contracts and event types | — |
| `packages/shared` | ULID, time helpers, small pure utilities | — |
| `packages/ui` | Monolith components (monochrome surfaces, white accent), design tokens, light/dark themes | `docs/design.md` |

The renderer never touches the filesystem, the database or a provider key. It speaks HTTP + SSE to
`127.0.0.1` with a bearer token supplied by the Electron main process.

---

## Core internals

| File | Role |
|---|---|
| `index.ts` | daemon entry: config, database, engine, HTTP server |
| `server.ts` | HTTP + SSE routes (`/api/*`), auth, static workbench endpoints |
| `run-engine.ts` | one run: build history → resolve provider → stream → execute tools → emit events |
| `providers/` | `ollama`, `openai`, `anthropic`, `echo`, `routed` (failover), `types`, `index` (status) |
| `brain.ts` | provider inventory: keys, models, probes, enable state, candidate order |
| `prompt.ts` | system prompt assembly (mode, workspace instructions, memories, tools) |
| `tools.ts` | built-in tool registry (`fs_list`, `fs_read`, `fs_write`, `shell_run`, …) |
| `integrations.ts` + `services.ts` | external services and the tools they expose |
| `mcp/` | discovery from other clients, connection manager, Carbon-as-server |
| `routines.ts` | interval/daily/weekly scheduler driving the same run engine |
| `channels.ts` | Telegram adapter with allowlist and pairing |
| `db.ts` | schema and repositories (explicit SQL over `node:sqlite`) |
| `bus.ts` | in-process event fan-out to SSE subscribers |

A run is a row, not a promise: it is created before the first token, every event is persisted, and a
crash leaves a resumable `runs` row rather than lost output.

---

## Renderer internals

- `App.tsx` — shell: rail, sidebar, main header, page switch.
- `store.ts` — the single client store (settings, threads, runs, channels, workspaces, toasts).
- `api.ts` — typed client; base URL and token come from the Electron bridge or the dev fallback.
- `pages/` — one file per surface: Home, Projects, Library, Routines, Tracking, Skills, Settings, QuickBar.
- `components/` — Composer, Sidebar, ThreadView, Workbench, Connections (brain/MCP/services), TitleBar, VoiceDock.
- `i18n.ts` — 9 locales; `ar` is the reference for RTL.
- `styles.css` — app-level layout and components; identity tokens live in `packages/ui/src/prism.css`.

---

## Invariants

1. **One writer.** Only `apps/core` mutates durable state.
2. **Contracts first.** Anything crossing a boundary is defined in `packages/protocol`.
3. **Keys stay local.** Provider/service keys live in `~/.carbon/` at `0600`, never in the repo,
   the renderer bundle or a log.
4. **Permissions are real.** `ask` pauses the run until a decision arrives; expiry means denied.
5. **Workspace boundary.** Tool paths resolve inside the project workspace; system destructive
   commands are refused.
6. **Honest UI.** A control without a backend path is not shipped.

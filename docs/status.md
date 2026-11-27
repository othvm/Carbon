# Carbon — implementation status

Honest snapshot of what exists in `apps/` today. Anything not listed here is not implemented.

---

## Working

| Area | State |
|---|---|
| Daemon | HTTP + SSE, bearer-token auth, SQLite event store, runtime handshake for the CLI |
| Chat | streaming responses, persisted messages, cancel, rewind/regenerate, search |
| Forge | tool loop with `fs_list`, `fs_read`, `fs_write`, `shell_run`, permission gate and approvals |
| Projects | per-project path, description, instructions, commands, memory, permission ceiling, own chats |
| Brains | Ollama, OpenAI-compatible, Anthropic, offline Echo; key failover; live provider probes |
| Services | Linear, NASA, n8n, Supabase, GitHub, Telegram, ElevenLabs with per-service keys and probes |
| MCP | discovery from Claude Code / Codex / Antigravity, connection manager, Carbon as an MCP server |
| Workbench | file explorer, file preview, command runner |
| Routines | interval/daily/weekly/cron schedules, run-now, history |
| Tracking | live run list with status, provider, duration, token counts and estimated cost |
| Knowledge | attached files/folders chunked into a per-workspace BM25 index, cited excerpts in the prompt, list and clear in Settings |
| Library | artifacts from tool runs |
| Channels | Telegram adapter with allowlist and pairing, configured in Settings |
| Desktop | Electron shell, Monolith identity, 9 languages with RTL, Auto/Light/Dark, motion controls |
| Quick Bar | separate always-on-top window on `Ctrl+Shift+Space` |
| Voice | in-app waveform, mic input, wake word and speech synthesis via Web Speech |
| CLI | status, chat, threads, routines, shortcut |

---

## Not implemented yet

- Persistent PTY tabs, Monaco editor and diff panels in the workbench.
- PDF/image knowledge ingestion and web crawling (text files only today).
- Local voice stack (offline STT/wake word/TTS) replacing Web Speech.
- Channel adapters beyond Telegram.
- Run replay, step steering and checkpoints in Tracking.
- Installers and packaging.

---

## Environment-dependent

These code paths exist but need something outside the repository to be usable:

- A real Ollama installation for local models (detection and streaming are implemented).
- A live Telegram bot token for the channel adapter.
- Microphone permission on the machine for voice.
- Third-party keys for services that are not configured yet.

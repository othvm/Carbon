import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  DEFAULT_SETTINGS,
  LOCALES,
  SettingsSchema,
  type Channel,
  type Message,
  type Mode,
  type PermissionMode,
  type Routine,
  type RoutineSchedule,
  type Run,
  type RunStatus,
  type RunUsage,
  type Settings,
  type SubMode,
  type Thread,
  type Workspace,
} from "@carbon/protocol";
import { iso, ulid } from "@carbon/shared";

type Row = Record<string, unknown>;

export interface KnowledgeHit {
  id: string;
  source: string;
  chunkIndex: number;
  text: string;
  score: number;
}

function parseUsage(text: string): RunUsage {
  const fallback: RunUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0, estimated: true };
  try {
    const parsed = JSON.parse(text) as Partial<RunUsage>;
    const inputTokens = Number(parsed.inputTokens ?? 0);
    const outputTokens = Number(parsed.outputTokens ?? 0);
    if (!Number.isFinite(inputTokens) || !Number.isFinite(outputTokens)) return fallback;
    return {
      inputTokens,
      outputTokens,
      totalTokens: Number(parsed.totalTokens ?? inputTokens + outputTokens),
      ...(typeof parsed.costUsd === "number" ? { costUsd: parsed.costUsd } : {}),
      ...(parsed.model ? { model: String(parsed.model) } : {}),
      estimated: parsed.estimated !== false,
    };
  } catch {
    return fallback;
  }
}

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const num = (v: unknown, fallback = 0): number => (typeof v === "number" ? v : fallback);
const bool = (v: unknown): boolean => v === 1 || v === true;

function toWorkspace(r: Row): Workspace {
  return {
    id: str(r.id),
    name: str(r.name),
    description: str(r.description),
    instructions: str(r.instructions),
    commands: str(r.commands),
    path: str(r.path),
    icon: str(r.icon, "cube"),
    defaultMode: str(r.default_mode, "chat") as Mode,
    permission: str(r.permission, "ask") as PermissionMode,
    model: str(r.model),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

function toThread(r: Row): Thread {
  return {
    id: str(r.id),
    workspaceId: str(r.workspace_id),
    title: str(r.title, "New chat"),
    mode: str(r.mode, "chat") as Mode,
    subMode: str(r.sub_mode, "build") as SubMode,
    permission: str(r.permission, "ask") as PermissionMode,
    incognito: bool(r.incognito),
    pinned: bool(r.pinned),
    archived: bool(r.archived),
    sortOrder: num(r.sort_order),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

function toMessage(r: Row): Message {
  let meta: Record<string, unknown> | undefined;
  try {
    meta = r.meta ? (JSON.parse(str(r.meta)) as Record<string, unknown>) : undefined;
  } catch {
    meta = undefined;
  }
  return {
    id: str(r.id),
    threadId: str(r.thread_id),
    role: str(r.role, "assistant") as Message["role"],
    content: str(r.content),
    ...(meta ? { meta } : {}),
    createdAt: str(r.created_at),
  };
}

function toRun(r: Row): Run {
  return {
    id: str(r.id),
    threadId: str(r.thread_id),
    workspaceId: str(r.workspace_id),
    mode: str(r.mode, "chat") as Mode,
    subMode: str(r.sub_mode, "build") as SubMode,
    status: str(r.status, "queued") as RunStatus,
    ...(r.error ? { error: str(r.error) } : {}),
    ...(r.provider ? { provider: str(r.provider) } : {}),
    ...(r.usage ? { usage: parseUsage(str(r.usage)) } : {}),
    startedAt: str(r.started_at),
    ...(r.ended_at ? { endedAt: str(r.ended_at) } : {}),
  };
}

function toChannel(r: Row): Channel {
  let config: Record<string, string> = {};
  try {
    config = JSON.parse(str(r.config, "{}")) as Record<string, string>;
  } catch {
    config = {};
  }
  return {
    id: str(r.id),
    kind: str(r.kind, "telegram") as Channel["kind"],
    name: str(r.name),
    enabled: bool(r.enabled),
    workspaceId: str(r.workspace_id),
    permission: str(r.permission, "read-only") as PermissionMode,
    config,
    status: str(r.status, "stopped"),
    createdAt: str(r.created_at),
  };
}

function toRoutine(r: Row): Routine {
  let schedule: RoutineSchedule = { kind: "daily", time: "08:00" };
  try {
    schedule = JSON.parse(str(r.schedule, "{}")) as RoutineSchedule;
  } catch {
    /* keep default */
  }
  return {
    id: str(r.id),
    name: str(r.name),
    prompt: str(r.prompt),
    workspaceId: str(r.workspace_id),
    schedule,
    permission: str(r.permission, "read-only") as PermissionMode,
    enabled: bool(r.enabled),
    voice: bool(r.voice),
    announce: bool(r.announce),
    ...(r.next_run_at ? { nextRunAt: str(r.next_run_at) } : {}),
    ...(r.last_run_at ? { lastRunAt: str(r.last_run_at) } : {}),
    ...(r.last_status ? { lastStatus: str(r.last_status) } : {}),
    createdAt: str(r.created_at),
  };
}

export interface MemoryRow {
  id: string;
  scope: string;
  workspaceId?: string;
  threadId?: string;
  title: string;
  content: string;
  tags: string[];
  why: string;
  createdAt: string;
  updatedAt: string;
}

/** A memory's title is its handle in the prompt index, so a missing one is derived
 *  from the first line instead of leaving an unnamed row. */
export function deriveMemoryTitle(content: string): string {
  const firstLine = content.trim().split(/\r?\n/)[0] ?? "";
  const clipped = firstLine.length > 80 ? `${firstLine.slice(0, 77)}…` : firstLine;
  return clipped || "Untitled memory";
}

function toMemory(r: Row): MemoryRow {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(str(r.tags, "[]"));
    if (Array.isArray(parsed)) tags = parsed.filter((tag): tag is string => typeof tag === "string");
  } catch {
    tags = [];
  }
  return {
    id: str(r.id),
    scope: str(r.scope, "global"),
    ...(r.workspace_id ? { workspaceId: str(r.workspace_id) } : {}),
    ...(r.thread_id ? { threadId: str(r.thread_id) } : {}),
    title: str(r.title) || deriveMemoryTitle(str(r.content)),
    content: str(r.content),
    tags,
    why: str(r.why),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at, str(r.created_at)),
  };
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

function deepMerge<T>(base: T, patch: unknown): T {
  if (!isPlainObject(patch)) return base;
  const output: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const current = output[key];
    output[key] = isPlainObject(value) && isPlainObject(current) ? deepMerge(current, value) : value;
  }
  return output as T;
}

/** Reads stored settings and upgrades an older `provider` block in place (never written
 *  back until the user saves). One shape reaches the rest of the daemon. */
function normalizeSettings(raw: unknown): Settings {
  const value = isPlainObject(raw) ? { ...raw } : {};
  const appearance = isPlainObject(value.appearance) ? { ...value.appearance } : {};
  if (typeof appearance.language === "string" && !LOCALES.some((item) => item.id === appearance.language)) {
    appearance.language = DEFAULT_SETTINGS.appearance.language;
  }
  value.appearance = appearance;
  const previous = isPlainObject(value.provider) ? value.provider : null;
  if (previous && !value.engine) {
    const kind = str(previous.kind, "auto");
    value.engine = {
      mode: kind === "ollama" ? "local" : kind === "echo" ? "echo" : "auto",
      temperature: num(previous.temperature, DEFAULT_SETTINGS.engine.temperature),
      local: {
        url: str(previous.ollamaUrl, DEFAULT_SETTINGS.engine.local.url),
        model: str(previous.model),
      },
      cloud: { ...DEFAULT_SETTINGS.engine.cloud },
    };
    delete value.provider;
  }
  return SettingsSchema.parse(deepMerge(DEFAULT_SETTINGS, value));
}

function mergeSettings(patch: unknown, base: Settings): Settings {
  const parsed = SettingsSchema.safeParse(deepMerge(base, patch));
  return parsed.success ? parsed.data : base;
}

export class Store {
  readonly db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        instructions TEXT NOT NULL DEFAULT '', commands TEXT NOT NULL DEFAULT '',
        path TEXT NOT NULL, icon TEXT NOT NULL DEFAULT 'cube',
        default_mode TEXT NOT NULL DEFAULT 'chat', permission TEXT NOT NULL DEFAULT 'ask',
        model TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT 'New chat',
        mode TEXT NOT NULL DEFAULT 'chat', sub_mode TEXT NOT NULL DEFAULT 'build',
        permission TEXT NOT NULL DEFAULT 'ask', incognito INTEGER NOT NULL DEFAULT 0,
        pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_threads_workspace ON threads(workspace_id, updated_at DESC);
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL,
        meta TEXT, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, created_at);
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'chat', sub_mode TEXT NOT NULL DEFAULT 'build',
        status TEXT NOT NULL DEFAULT 'queued', error TEXT, provider TEXT,
        started_at TEXT NOT NULL, ended_at TEXT, usage TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_runs_thread ON runs(thread_id, started_at DESC);
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, thread_id TEXT NOT NULL,
        run_id TEXT, type TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_events_run ON events(run_id, seq);
      CREATE TABLE IF NOT EXISTS run_steps (
        id TEXT PRIMARY KEY, run_id TEXT NOT NULL, idx INTEGER NOT NULL, kind TEXT NOT NULL,
        name TEXT NOT NULL, input TEXT, output TEXT, status TEXT NOT NULL,
        started_at TEXT NOT NULL, ended_at TEXT
      );
      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY, run_id TEXT NOT NULL, tool TEXT NOT NULL, input TEXT,
        reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL, resolved_at TEXT
      );
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS channels (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
        workspace_id TEXT NOT NULL DEFAULT '', permission TEXT NOT NULL DEFAULT 'read-only',
        config TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'stopped', created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS routines (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, prompt TEXT NOT NULL, workspace_id TEXT NOT NULL,
        schedule TEXT NOT NULL, permission TEXT NOT NULL DEFAULT 'read-only', enabled INTEGER NOT NULL DEFAULT 1,
        next_run_at TEXT, last_run_at TEXT, last_status TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY, scope TEXT NOT NULL, workspace_id TEXT, thread_id TEXT,
        content TEXT NOT NULL, source TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS knowledge_docs (
        workspace_id TEXT NOT NULL, source TEXT NOT NULL, hash TEXT NOT NULL,
        chunks INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL,
        PRIMARY KEY (workspace_id, source)
      );
      CREATE TABLE IF NOT EXISTS knowledge_chunks (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, source TEXT NOT NULL,
        chunk_index INTEGER NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_knowledge_workspace ON knowledge_chunks(workspace_id, source);
      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY, thread_id TEXT, run_id TEXT, name TEXT NOT NULL, kind TEXT NOT NULL,
        path TEXT, size INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT, action TEXT NOT NULL,
        detail TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS signals (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, key TEXT NOT NULL, value REAL NOT NULL,
        severity TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_signals_key ON signals(key, created_at DESC);
      CREATE TABLE IF NOT EXISTS checkpoints (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, path TEXT NOT NULL,
        run_id TEXT, content TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_checkpoints_path ON checkpoints(workspace_id, path, created_at DESC);
    `);

    try {
      this.db.exec("ALTER TABLE threads ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0");
    } catch {
      /* already migrated */
    }
    try {
      this.db.exec("ALTER TABLE workspaces ADD COLUMN commands TEXT NOT NULL DEFAULT ''");
    } catch {
      /* already migrated */
    }
    // Memory grew from a flat list of notes into titled entries with tags and a
    // reason, so an older database gains the columns instead of being rebuilt.
    for (const column of [
      "title TEXT NOT NULL DEFAULT ''",
      "tags TEXT NOT NULL DEFAULT '[]'",
      "why TEXT NOT NULL DEFAULT ''",
      "updated_at TEXT",
    ]) {
      try {
        this.db.exec(`ALTER TABLE memories ADD COLUMN ${column}`);
      } catch {
        /* already migrated */
      }
    }
    this.db.exec("UPDATE memories SET title = substr(content, 1, 80) WHERE title = ''");
    this.db.exec("UPDATE memories SET updated_at = created_at WHERE updated_at IS NULL");
    for (const column of ["voice INTEGER NOT NULL DEFAULT 0", "announce INTEGER NOT NULL DEFAULT 0"]) {
      try {
        this.db.exec(`ALTER TABLE routines ADD COLUMN ${column}`);
      } catch {
        /* already migrated */
      }
    }

    const count = this.db.prepare("SELECT COUNT(*) AS c FROM workspaces").get() as Row;
    if (num(count.c) === 0) {
      const ts = iso();
      this.db
        .prepare(
          `INSERT INTO workspaces (id,name,description,instructions,path,icon,default_mode,permission,model,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .run(
          ulid(),
          "Personal",
          "Your default personal workspace",
          "",
          this.workspacePath(),
          "cube",
          "chat",
          "ask",
          "",
          ts,
          ts,
        );
    }

    const channelCount = this.db.prepare("SELECT COUNT(*) AS c FROM channels").get() as Row;
    if (num(channelCount.c) === 0) {
      const ws = this.listWorkspaces()[0];
      this.db
        .prepare(
          "INSERT INTO channels (id,kind,name,enabled,workspace_id,permission,config,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
        )
        .run(
          ulid(),
          "telegram",
          "Telegram",
          0,
          ws?.id ?? "",
          "read-only",
          JSON.stringify({ token: "", allowedChatIds: "", pairingCode: String(Math.floor(100000 + Math.random() * 900000)) }),
          "stopped",
          iso(),
        );
    }
  }

  private workspacePath(): string {
    return process.env.CARBON_WORKSPACE_DIR ?? path.join(homedir(), "Carbon Workspace");
  }

  /* ---------------- settings ---------------- */

  getSettings(): Settings {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'settings'").get() as Row | undefined;
    if (!row) return DEFAULT_SETTINGS;
    try {
      return normalizeSettings(JSON.parse(str(row.value)));
    } catch {
      return DEFAULT_SETTINGS;
    }
  }

  previewSettings(patch: unknown): Settings {
    return mergeSettings(patch, this.getSettings());
  }

  patchSettings(patch: unknown): Settings {
    const merged = mergeSettings(patch, this.getSettings());
    this.db
      .prepare(
        "INSERT INTO settings (key,value) VALUES ('settings',?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(JSON.stringify(merged));
    return merged;
  }

  /* ---------------- workspaces ---------------- */

  listWorkspaces(): Workspace[] {
    return (this.db.prepare("SELECT * FROM workspaces ORDER BY created_at").all() as Row[]).map(toWorkspace);
  }

  getWorkspace(id: string): Workspace | undefined {
    const row = this.db.prepare("SELECT * FROM workspaces WHERE id = ?").get(id) as Row | undefined;
    return row ? toWorkspace(row) : undefined;
  }

  createWorkspace(input: {
    name: string;
    description?: string;
    instructions?: string;
    commands?: string;
    path?: string;
    icon?: string;
    defaultMode?: Mode;
    permission?: PermissionMode;
    model?: string;
  }): Workspace {
    const ts = iso();
    const id = ulid();
    this.db
      .prepare(
        `INSERT INTO workspaces (id,name,description,instructions,commands,path,icon,default_mode,permission,model,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        input.name,
        input.description ?? "",
        input.instructions ?? "",
        input.commands ?? "",
        input.path || this.workspacePath(),
        input.icon ?? "cube",
        input.defaultMode ?? "chat",
        input.permission ?? "ask",
        input.model ?? "",
        ts,
        ts,
      );
    return this.getWorkspace(id)!;
  }

  patchWorkspace(
    id: string,
    patch: {
      name?: string;
      description?: string;
      instructions?: string;
      commands?: string;
      path?: string;
      icon?: string;
      defaultMode?: Mode;
      permission?: PermissionMode;
      model?: string;
    },
  ): Workspace | undefined {
    const current = this.getWorkspace(id);
    if (!current) return undefined;
    this.db
      .prepare(
        `UPDATE workspaces SET name=?, description=?, instructions=?, commands=?, path=?, icon=?, default_mode=?, permission=?, model=?, updated_at=? WHERE id=?`,
      )
      .run(
        patch.name ?? current.name,
        patch.description ?? current.description,
        patch.instructions ?? current.instructions,
        patch.commands ?? current.commands,
        patch.path ?? current.path,
        patch.icon ?? current.icon,
        patch.defaultMode ?? current.defaultMode,
        patch.permission ?? current.permission,
        patch.model ?? current.model,
        iso(),
        id,
      );
    return this.getWorkspace(id);
  }

  /* ---------------- threads ---------------- */

  listThreads(workspaceId?: string): Thread[] {
    const rows = workspaceId
      ? (this.db
          .prepare("SELECT * FROM threads WHERE archived = 0 AND workspace_id = ? ORDER BY pinned DESC, sort_order, updated_at DESC")
          .all(workspaceId) as Row[])
      : (this.db
          .prepare("SELECT * FROM threads WHERE archived = 0 ORDER BY pinned DESC, sort_order, updated_at DESC")
          .all() as Row[]);
    return rows.map(toThread);
  }

  getThread(id: string): Thread | undefined {
    const row = this.db.prepare("SELECT * FROM threads WHERE id = ?").get(id) as Row | undefined;
    return row ? toThread(row) : undefined;
  }

  createThread(input: {
    workspaceId: string;
    title?: string;
    mode?: Mode;
    subMode?: SubMode;
    permission?: PermissionMode;
    incognito?: boolean;
  }): Thread {
    const ts = iso();
    const id = ulid();
    this.db
      .prepare(
        `INSERT INTO threads (id,workspace_id,title,mode,sub_mode,permission,incognito,pinned,archived,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,0,0,?,?)`,
      )
      .run(
        id,
        input.workspaceId,
        input.title ?? "New chat",
        input.mode ?? "chat",
        input.subMode ?? "build",
        input.permission ?? "ask",
        input.incognito ? 1 : 0,
        ts,
        ts,
      );
    return this.getThread(id)!;
  }

  patchThread(
    id: string,
    patch: {
      title?: string;
      mode?: Mode;
      subMode?: SubMode;
      permission?: PermissionMode;
      pinned?: boolean;
      archived?: boolean;
      sortOrder?: number;
    },
  ): Thread | undefined {
    const current = this.getThread(id);
    if (!current) return undefined;
    this.db
      .prepare(
        `UPDATE threads SET title=?, mode=?, sub_mode=?, permission=?, pinned=?, archived=?, sort_order=?, updated_at=? WHERE id=?`,
      )
      .run(
        patch.title ?? current.title,
        patch.mode ?? current.mode,
        patch.subMode ?? current.subMode,
        patch.permission ?? current.permission,
        patch.pinned === undefined ? (current.pinned ? 1 : 0) : patch.pinned ? 1 : 0,
        patch.archived === undefined ? (current.archived ? 1 : 0) : patch.archived ? 1 : 0,
        patch.sortOrder ?? current.sortOrder,
        iso(),
        id,
      );
    return this.getThread(id);
  }

  deleteThread(id: string): void {
    this.db.exec("BEGIN");
    try {
      this.db.prepare("DELETE FROM messages WHERE thread_id = ?").run(id);
      this.db.prepare("DELETE FROM runs WHERE thread_id = ?").run(id);
      this.db.prepare("DELETE FROM threads WHERE id = ?").run(id);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /** Removes a message and everything after it, so an edit or retry starts from that point. */
  deleteMessagesFrom(threadId: string, messageId: string): boolean {
    const row = this.db
      .prepare("SELECT created_at FROM messages WHERE id = ? AND thread_id = ?")
      .get(messageId, threadId) as Row | undefined;
    if (!row) return false;
    this.db
      .prepare("DELETE FROM messages WHERE thread_id = ? AND created_at >= ?")
      .run(threadId, str(row.created_at));
    return true;
  }

  touchThread(id: string, mode?: Mode): void {
    if (mode) this.db.prepare("UPDATE threads SET mode = ?, updated_at = ? WHERE id = ?").run(mode, iso(), id);
    else this.db.prepare("UPDATE threads SET updated_at = ? WHERE id = ?").run(iso(), id);
  }

  /* ---------------- messages ---------------- */

  listMessages(threadId: string, limit = 200): Message[] {
    const rows = this.db
      .prepare("SELECT * FROM (SELECT * FROM messages WHERE thread_id = ? ORDER BY created_at DESC LIMIT ?) ORDER BY created_at")
      .all(threadId, limit) as Row[];
    return rows.map(toMessage);
  }

  addMessage(input: {
    threadId: string;
    role: Message["role"];
    content: string;
    meta?: Record<string, unknown>;
    incognito?: boolean;
  }): Message {
    const msg: Message = {
      id: ulid(),
      threadId: input.threadId,
      role: input.role,
      content: input.content,
      ...(input.meta ? { meta: input.meta } : {}),
      createdAt: iso(),
    };
    if (!input.incognito) {
      this.db
        .prepare("INSERT INTO messages (id,thread_id,role,content,meta,created_at) VALUES (?,?,?,?,?,?)")
        .run(msg.id, msg.threadId, msg.role, msg.content, msg.meta ? JSON.stringify(msg.meta) : null, msg.createdAt);
    }
    return msg;
  }

  search(query: string, limit = 30): Array<{
    threadId: string;
    threadTitle: string;
    messageId: string;
    role: string;
    snippet: string;
    createdAt: string;
  }> {
    const like = `%${query.replace(/[%_]/g, "")}%`;
    const rows = this.db
      .prepare(
        `SELECT m.id, m.thread_id, m.role, m.content, m.created_at, t.title
         FROM messages m JOIN threads t ON t.id = m.thread_id
         WHERE m.content LIKE ? AND t.archived = 0
         ORDER BY m.created_at DESC LIMIT ?`,
      )
      .all(like, limit) as Row[];
    return rows.map((r) => {
      const content = str(r.content);
      const idx = content.toLowerCase().indexOf(query.toLowerCase());
      const start = Math.max(0, idx - 40);
      return {
        threadId: str(r.thread_id),
        threadTitle: str(r.title),
        messageId: str(r.id),
        role: str(r.role),
        snippet: content.slice(start, start + 160),
        createdAt: str(r.created_at),
      };
    });
  }

  /* ---------------- runs / events ---------------- */

  createRun(input: {
    threadId: string;
    workspaceId: string;
    mode: Mode;
    subMode: SubMode;
  }): Run {
    const run: Run = {
      id: ulid(),
      threadId: input.threadId,
      workspaceId: input.workspaceId,
      mode: input.mode,
      subMode: input.subMode,
      status: "queued",
      startedAt: iso(),
    };
    this.db
      .prepare(
        "INSERT INTO runs (id,thread_id,workspace_id,mode,sub_mode,status,started_at) VALUES (?,?,?,?,?,?,?)",
      )
      .run(run.id, run.threadId, run.workspaceId, run.mode, run.subMode, run.status, run.startedAt);
    return run;
  }

  setRunUsage(id: string, usage: RunUsage): void {
    this.db.prepare("UPDATE runs SET usage = ? WHERE id = ?").run(JSON.stringify(usage), id);
  }

  setRunStatus(id: string, status: RunStatus, extra?: { error?: string; provider?: string }): void {
    const ended = ["succeeded", "failed", "cancelled", "interrupted"].includes(status) ? iso() : null;
    this.db
      .prepare("UPDATE runs SET status = ?, error = COALESCE(?, error), provider = COALESCE(?, provider), ended_at = ? WHERE id = ?")
      .run(status, extra?.error ?? null, extra?.provider ?? null, ended, id);
  }

  /** A run cannot outlive the process that was streaming it. */
  failInterruptedRuns(): number {
    const result = this.db
      .prepare(
        "UPDATE runs SET status = 'interrupted', error = COALESCE(error, 'Interrupted by a restart'), ended_at = ? WHERE status IN ('queued','running','waiting_approval')",
      )
      .run(iso());
    return Number(result.changes ?? 0);
  }

  getRun(id: string): Run | undefined {
    const row = this.db.prepare("SELECT * FROM runs WHERE id = ?").get(id) as Row | undefined;
    return row ? toRun(row) : undefined;
  }

  listRuns(limit = 40): Run[] {
    return (this.db.prepare("SELECT * FROM runs ORDER BY started_at DESC LIMIT ?").all(limit) as Row[]).map(toRun);
  }

  listRunsForThread(threadId: string): Run[] {
    return (this.db
      .prepare("SELECT * FROM runs WHERE thread_id = ? ORDER BY started_at DESC")
      .all(threadId) as Row[]).map(toRun);
  }

  appendEvent(threadId: string, runId: string | null, event: { type: string; at: string }): void {
    this.db
      .prepare("INSERT INTO events (id,thread_id,run_id,type,payload,created_at) VALUES (?,?,?,?,?,?)")
      .run(ulid(), threadId, runId, event.type, JSON.stringify(event), event.at);
  }

  listEvents(runId: string): unknown[] {
    const rows = this.db
      .prepare("SELECT payload FROM events WHERE run_id = ? ORDER BY seq")
      .all(runId) as Row[];
    return rows.map((r) => {
      try {
        return JSON.parse(str(r.payload));
      } catch {
        return null;
      }
    });
  }

  addStep(input: {
    runId: string;
    idx: number;
    kind: string;
    name: string;
    input?: unknown;
    output?: string;
    status: string;
    startedAt: string;
    endedAt?: string;
  }): void {
    this.db
      .prepare(
        "INSERT INTO run_steps (id,run_id,idx,kind,name,input,output,status,started_at,ended_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      )
      .run(
        ulid(),
        input.runId,
        input.idx,
        input.kind,
        input.name,
        input.input === undefined ? null : JSON.stringify(input.input),
        input.output ?? null,
        input.status,
        input.startedAt,
        input.endedAt ?? null,
      );
  }

  listSteps(runId: string): Array<Record<string, unknown>> {
    return this.db
      .prepare("SELECT * FROM run_steps WHERE run_id = ? ORDER BY idx")
      .all(runId) as Array<Record<string, unknown>>;
  }

  /* ---------------- checkpoints ---------------- */

  saveCheckpoint(input: { workspaceId: string; path: string; content: string; runId?: string | null }): string | null {
    const last = this.db
      .prepare("SELECT content FROM checkpoints WHERE workspace_id = ? AND path = ? ORDER BY created_at DESC LIMIT 1")
      .get(input.workspaceId, input.path) as Row | undefined;
    if (last && str(last.content) === input.content) return null;
    const id = ulid();
    this.db
      .prepare("INSERT INTO checkpoints (id,workspace_id,path,run_id,content,created_at) VALUES (?,?,?,?,?,?)")
      .run(id, input.workspaceId, input.path, input.runId ?? null, input.content, iso());
    // Keep the history bounded: twenty snapshots per file is plenty to walk back.
    this.db
      .prepare(
        "DELETE FROM checkpoints WHERE id IN (SELECT id FROM checkpoints WHERE workspace_id = ? AND path = ? ORDER BY created_at DESC LIMIT -1 OFFSET 20)",
      )
      .run(input.workspaceId, input.path);
    return id;
  }

  listCheckpoints(workspaceId: string, filePath: string): Array<{ id: string; runId: string | null; bytes: number; createdAt: string }> {
    return (this.db
      .prepare(
        "SELECT id, run_id, length(content) AS bytes, created_at FROM checkpoints WHERE workspace_id = ? AND path = ? ORDER BY created_at DESC LIMIT 20",
      )
      .all(workspaceId, filePath) as Row[]).map((row) => ({
      id: str(row.id),
      runId: row.run_id ? str(row.run_id) : null,
      bytes: Number(row.bytes ?? 0),
      createdAt: str(row.created_at),
    }));
  }

  getCheckpoint(id: string): { id: string; workspaceId: string; path: string; content: string } | undefined {
    const row = this.db.prepare("SELECT * FROM checkpoints WHERE id = ?").get(id) as Row | undefined;
    if (!row) return undefined;
    return { id: str(row.id), workspaceId: str(row.workspace_id), path: str(row.path), content: str(row.content) };
  }

  /* ---------------- approvals ---------------- */

  createApproval(input: { id: string; runId: string; tool: string; input: unknown; reason: string }): void {
    this.db
      .prepare("INSERT INTO approvals (id,run_id,tool,input,reason,status,created_at) VALUES (?,?,?,?,?,'pending',?)")
      .run(input.id, input.runId, input.tool, JSON.stringify(input.input), input.reason, iso());
  }

  resolveApproval(id: string, approved: boolean): void {
    this.db
      .prepare("UPDATE approvals SET status = ?, resolved_at = ? WHERE id = ?")
      .run(approved ? "approved" : "denied", iso(), id);
  }

  audit(action: string, detail: string, runId?: string): void {
    this.db
      .prepare("INSERT INTO audit_log (run_id,action,detail,created_at) VALUES (?,?,?,?)")
      .run(runId ?? null, action, detail, iso());
  }

  /* ---------------- channels ---------------- */

  listChannels(): Channel[] {
    return (this.db.prepare("SELECT * FROM channels ORDER BY created_at").all() as Row[]).map(toChannel);
  }

  getChannel(id: string): Channel | undefined {
    const row = this.db.prepare("SELECT * FROM channels WHERE id = ?").get(id) as Row | undefined;
    return row ? toChannel(row) : undefined;
  }

  upsertChannel(input: {
    id?: string;
    kind: Channel["kind"];
    name: string;
    enabled: boolean;
    workspaceId: string;
    permission: PermissionMode;
    config: Record<string, string>;
  }): Channel {
    const existing = input.id ? this.getChannel(input.id) : this.listChannels().find((c) => c.kind === input.kind);
    if (!existing) {
      const id = ulid();
      this.db
        .prepare(
          "INSERT INTO channels (id,kind,name,enabled,workspace_id,permission,config,status,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
        )
        .run(
          id,
          input.kind,
          input.name,
          input.enabled ? 1 : 0,
          input.workspaceId,
          input.permission,
          JSON.stringify(input.config),
          "stopped",
          iso(),
        );
      return this.getChannel(id)!;
    }
    this.db
      .prepare("UPDATE channels SET name=?, enabled=?, workspace_id=?, permission=?, config=?, status=? WHERE id=?")
      .run(
        input.name,
        input.enabled ? 1 : 0,
        input.workspaceId,
        input.permission,
        JSON.stringify({ ...existing.config, ...input.config }),
        existing.enabled === input.enabled ? existing.status : "stopped",
        existing.id,
      );
    return this.getChannel(existing.id)!;
  }

  setChannelStatus(id: string, status: string): void {
    this.db.prepare("UPDATE channels SET status = ? WHERE id = ?").run(status, id);
  }

  patchChannelConfig(id: string, patch: Record<string, string>): void {
    const channel = this.getChannel(id);
    if (!channel) return;
    this.db
      .prepare("UPDATE channels SET config = ? WHERE id = ?")
      .run(JSON.stringify({ ...channel.config, ...patch }), id);
  }

  removeChannel(id: string): void {
    this.db.prepare("DELETE FROM channels WHERE id = ?").run(id);
  }

  /* ---------------- routines ---------------- */

  listRoutines(): Routine[] {
    return (this.db.prepare("SELECT * FROM routines ORDER BY created_at DESC").all() as Row[]).map(toRoutine);
  }

  getRoutine(id: string): Routine | undefined {
    const row = this.db.prepare("SELECT * FROM routines WHERE id = ?").get(id) as Row | undefined;
    return row ? toRoutine(row) : undefined;
  }

  createRoutine(input: {
    name: string;
    prompt: string;
    workspaceId: string;
    schedule: RoutineSchedule;
    permission: PermissionMode;
    enabled: boolean;
    voice?: boolean;
    announce?: boolean;
    nextRunAt?: string;
  }): Routine {
    const id = ulid();
    this.db
      .prepare(
        "INSERT INTO routines (id,name,prompt,workspace_id,schedule,permission,enabled,voice,announce,next_run_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      )
      .run(
        id,
        input.name,
        input.prompt,
        input.workspaceId,
        JSON.stringify(input.schedule),
        input.permission,
        input.enabled ? 1 : 0,
        input.voice ? 1 : 0,
        input.announce ? 1 : 0,
        input.nextRunAt ?? null,
        iso(),
      );
    return this.getRoutine(id)!;
  }

  updateRoutineRun(id: string, status: string, nextRunAt?: string): void {
    this.db
      .prepare("UPDATE routines SET last_run_at=?, last_status=?, next_run_at=COALESCE(?, next_run_at) WHERE id=?")
      .run(iso(), status, nextRunAt ?? null, id);
  }

  removeRoutine(id: string): void {
    this.db.prepare("DELETE FROM routines WHERE id = ?").run(id);
  }

  /* ---------------- misc ---------------- */

  /* ---------------- memory ---------------- */

  listMemoryRows(limit = 500): MemoryRow[] {
    return (this.db.prepare("SELECT * FROM memories ORDER BY updated_at DESC LIMIT ?").all(limit) as Row[]).map(
      toMemory,
    );
  }

  listMemoryRowsForWorkspace(workspaceId: string, limit = 500): MemoryRow[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM memories WHERE scope = 'global' OR workspace_id = ? ORDER BY updated_at DESC LIMIT ?",
        )
        .all(workspaceId, limit) as Row[]
    ).map(toMemory);
  }

  getMemoryRow(id: string): MemoryRow | undefined {
    const row = this.db.prepare("SELECT * FROM memories WHERE id = ?").get(id) as Row | undefined;
    return row ? toMemory(row) : undefined;
  }

  createMemoryRow(input: {
    scope?: string;
    workspaceId?: string;
    threadId?: string;
    title?: string;
    content: string;
    tags?: string[];
    why?: string;
    source?: string;
  }): MemoryRow {
    const id = ulid();
    const now = iso();
    const content = input.content.trim();
    const title = (input.title ?? "").trim() || deriveMemoryTitle(content);
    this.db
      .prepare(
        "INSERT INTO memories (id,scope,workspace_id,thread_id,title,content,tags,why,source,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
      )
      .run(
        id,
        input.scope ?? (input.workspaceId ? "workspace" : "global"),
        input.workspaceId ?? null,
        input.threadId ?? null,
        title.slice(0, 120),
        content,
        JSON.stringify(input.tags ?? []),
        input.why ?? input.source ?? "",
        input.source ?? null,
        now,
        now,
      );
    return this.getMemoryRow(id)!;
  }

  updateMemoryRow(
    id: string,
    patch: { title?: string; content?: string; tags?: string[]; why?: string },
  ): MemoryRow | undefined {
    const current = this.getMemoryRow(id);
    if (!current) return undefined;
    const content = patch.content?.trim() || current.content;
    const title = patch.title?.trim() || (patch.content ? deriveMemoryTitle(content) : current.title);
    this.db
      .prepare("UPDATE memories SET title=?, content=?, tags=?, why=?, updated_at=? WHERE id=?")
      .run(
        title.slice(0, 120),
        content,
        JSON.stringify(patch.tags ?? current.tags),
        patch.why ?? current.why,
        iso(),
        id,
      );
    return this.getMemoryRow(id);
  }

  deleteMemoryRow(id: string): boolean {
    const result = this.db.prepare("DELETE FROM memories WHERE id = ?").run(id);
    return Number(result.changes ?? 0) > 0;
  }

  clearMemoryRows(workspaceId?: string): number {
    const result = workspaceId
      ? this.db.prepare("DELETE FROM memories WHERE workspace_id = ?").run(workspaceId)
      : this.db.prepare("DELETE FROM memories").run();
    return Number(result.changes ?? 0);
  }

  addMemory(input: { scope: string; content: string; workspaceId?: string; threadId?: string; source?: string }): void {
    this.createMemoryRow(input);
  }

  listMemories(limit = 100): MemoryRow[] {
    return this.listMemoryRows(limit);
  }

  listMemoriesForWorkspace(workspaceId: string, limit = 50): MemoryRow[] {
    return this.listMemoryRowsForWorkspace(workspaceId, limit);
  }

  /* ---------------- watcher signals ---------------- */

  addSignal(input: { kind: string; key: string; value: number; severity: string; note?: string }): void {
    this.db
      .prepare("INSERT INTO signals (id,kind,key,value,severity,note,created_at) VALUES (?,?,?,?,?,?,?)")
      .run(ulid(), input.kind, input.key, input.value, input.severity, input.note ?? null, iso());
  }

  listSignals(limit = 100): Array<{
    id: string;
    kind: string;
    key: string;
    value: number;
    severity: string;
    note: string;
    createdAt: string;
  }> {
    return (this.db.prepare("SELECT * FROM signals ORDER BY created_at DESC LIMIT ?").all(limit) as Row[]).map(
      (row) => ({
        id: str(row.id),
        kind: str(row.kind),
        key: str(row.key),
        value: num(row.value),
        severity: str(row.severity, "info"),
        note: str(row.note),
        createdAt: str(row.created_at),
      }),
    );
  }

  /** Minutes since the last alert for this key, so the same problem is not repeated. */
  minutesSinceSignal(key: string): number | null {
    const row = this.db
      .prepare("SELECT created_at FROM signals WHERE key = ? ORDER BY created_at DESC LIMIT 1")
      .get(key) as Row | undefined;
    if (!row) return null;
    return (Date.now() - Date.parse(str(row.created_at))) / 60_000;
  }

  pruneSignals(days = 7): number {
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    return Number(this.db.prepare("DELETE FROM signals WHERE created_at < ?").run(cutoff).changes ?? 0);
  }

  knowledgeDocHash(workspaceId: string, source: string): string | undefined {
    const row = this.db
      .prepare("SELECT hash FROM knowledge_docs WHERE workspace_id = ? AND source = ?")
      .get(workspaceId, source) as Row | undefined;
    return row ? str(row.hash) : undefined;
  }

  /** Store a document's chunks, skipping the write when its content is unchanged. */
  saveKnowledgeDoc(workspaceId: string, source: string, hash: string, chunks: string[]): number {
    if (this.knowledgeDocHash(workspaceId, source) === hash) return 0;
    const now = iso();
    this.db.prepare("DELETE FROM knowledge_chunks WHERE workspace_id = ? AND source = ?").run(workspaceId, source);
    const insert = this.db.prepare(
      "INSERT INTO knowledge_chunks (id,workspace_id,source,chunk_index,text,created_at) VALUES (?,?,?,?,?,?)",
    );
    chunks.forEach((text, index) => insert.run(ulid(), workspaceId, source, index, text, now));
    this.db
      .prepare(
        "INSERT INTO knowledge_docs (workspace_id,source,hash,chunks,updated_at) VALUES (?,?,?,?,?)" +
          " ON CONFLICT(workspace_id,source) DO UPDATE SET hash = excluded.hash, chunks = excluded.chunks, updated_at = excluded.updated_at",
      )
      .run(workspaceId, source, hash, chunks.length, now);
    return chunks.length;
  }

  listKnowledgeChunks(workspaceId: string, limit = 4000): KnowledgeHit[] {
    const rows = this.db
      .prepare(
        "SELECT id, source, chunk_index, text FROM knowledge_chunks WHERE workspace_id = ? ORDER BY source, chunk_index LIMIT ?",
      )
      .all(workspaceId, limit) as Row[];
    return rows.map((row) => ({
      id: str(row.id),
      source: str(row.source),
      chunkIndex: Number(row.chunk_index ?? 0),
      text: str(row.text),
      score: 0,
    }));
  }

  removeKnowledgeDoc(workspaceId: string, source: string): number {
    const before = this.db
      .prepare("SELECT count(*) AS total FROM knowledge_chunks WHERE workspace_id = ? AND source = ?")
      .get(workspaceId, source) as Row;
    this.db.prepare("DELETE FROM knowledge_chunks WHERE workspace_id = ? AND source = ?").run(workspaceId, source);
    this.db.prepare("DELETE FROM knowledge_docs WHERE workspace_id = ? AND source = ?").run(workspaceId, source);
    return Number(before.total ?? 0);
  }

  clearKnowledge(workspaceId: string): number {
    const before = this.db
      .prepare("SELECT count(*) AS total FROM knowledge_chunks WHERE workspace_id = ?")
      .get(workspaceId) as Row;
    this.db.prepare("DELETE FROM knowledge_chunks WHERE workspace_id = ?").run(workspaceId);
    this.db.prepare("DELETE FROM knowledge_docs WHERE workspace_id = ?").run(workspaceId);
    return Number(before.total ?? 0);
  }

  listKnowledgeDocs(workspaceId: string): Array<{ source: string; chunks: number; updatedAt: string }> {
    const rows = this.db
      .prepare("SELECT source, chunks, updated_at FROM knowledge_docs WHERE workspace_id = ? ORDER BY source")
      .all(workspaceId) as Row[];
    return rows.map((row) => ({
      source: str(row.source),
      chunks: Number(row.chunks ?? 0),
      updatedAt: str(row.updated_at),
    }));
  }

  addArtifact(input: { name: string; kind: string; path?: string; size?: number; threadId?: string; runId?: string }): void {
    this.db
      .prepare("INSERT INTO artifacts (id,thread_id,run_id,name,kind,path,size,created_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(ulid(), input.threadId ?? null, input.runId ?? null, input.name, input.kind, input.path ?? null, input.size ?? 0, iso());
  }

  listArtifacts(limit = 60): Array<Record<string, unknown>> {
    return this.db.prepare("SELECT * FROM artifacts ORDER BY created_at DESC LIMIT ?").all(limit) as Array<
      Record<string, unknown>
    >;
  }

  stats(): { threads: number; messages: number; runs: number; routines: number } {
    const one = (sql: string): number => num((this.db.prepare(sql).get() as Row).c);
    return {
      threads: one("SELECT COUNT(*) AS c FROM threads WHERE archived = 0"),
      messages: one("SELECT COUNT(*) AS c FROM messages"),
      runs: one("SELECT COUNT(*) AS c FROM runs"),
      routines: one("SELECT COUNT(*) AS c FROM routines"),
    };
  }
}

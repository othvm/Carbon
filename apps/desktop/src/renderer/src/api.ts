import type {
  Bootstrap,
  Channel,
  CreateRoutineInput,
  CreateThreadInput,
  Message,
  PatchThreadInput,
  PatchWorkspaceInput,
  Routine,
  Run,
  RunEvent,
  SearchHit,
  SendMessageInput,
  EngineStatus,
  Memory,
  Settings,
  Thread,
  UpsertChannelInput,
  Workspace,
} from "@carbon/protocol";

export interface Connection {
  baseUrl: string;
  token: string;
}

let connection: Connection | null = null;

export async function getConnection(): Promise<Connection> {
  if (connection) return connection;
  if (window.carbon) {
    connection = await window.carbon.connection();
  } else {
    connection = {
      baseUrl: import.meta.env.VITE_CORE_URL ?? "http://127.0.0.1:4318",
      token: import.meta.env.VITE_CORE_TOKEN ?? "dev-token",
    };
  }
  return connection;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const conn = await getConnection();
  const res = await fetch(`${conn.baseUrl}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${conn.token}`,
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      /* keep default */
    }
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface ThreadDetail {
  thread: Thread;
  messages: Message[];
  runs: Run[];
}

export interface BrainProviderView {
  id: string;
  label: string;
  baseUrl: string;
  api: "openai" | "anthropic";
  models: string[];
  model: string;
  keyCount: number;
  /** Priority order, masked by the core. */
  maskedKeys: string[];
  enabled: boolean;
  ready: boolean;
  priority: number;
  problem: string;
}

export interface BrainResponse {
  file: string;
  providers: BrainProviderView[];
  chain: string[];
}

export interface BrainTestResult {
  ok: boolean;
  provider: string;
  model: string;
  latencyMs: number;
  sample?: string;
  error?: string;
}

export interface ServiceView {
  id: string;
  label: string;
  fields: Array<{ name: string; set: boolean }>;
  configured: boolean;
  hint: string;
}

export interface SignalView {
  id: string;
  kind: string;
  key: string;
  value: number;
  severity: string;
  note: string;
  createdAt: string;
}

export interface SkillView {
  name: string;
  description: string;
  tags: string[];
  permissions: string[];
  path: string;
  source: "store" | "extra";
  bytes: number;
}

export interface RemoteStatus {
  enabled: boolean;
  port: number;
  passwordSet: boolean;
  url: string;
  lanUrl: string;
  devices: Array<{ id: string; name: string; createdAt: string; lastSeenAt: string }>;
  pairingExpiresAt?: number;
}

export interface ServiceStatus {
  platform: string;
  running: boolean;
  pid: number;
  port: number;
  background: boolean;
  installed: boolean;
  entry: string;
  logFile: string;
  message?: string;
}

export interface McpServerView {
  name: string;
  source: string;
  transport: string;
  command: string;
  connected: boolean;
  tools: string[];
  error?: string;
}

export const apiClient = {
  bootstrap: () => api<Bootstrap>("/api/bootstrap"),
  threads: (workspaceId?: string) =>
    api<Thread[]>(`/api/threads${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ""}`),
  thread: (id: string) => api<ThreadDetail>(`/api/threads/${id}`),
  createThread: (input: CreateThreadInput) =>
    api<Thread>("/api/threads", { method: "POST", body: JSON.stringify(input) }),
  patchThread: (id: string, input: PatchThreadInput) =>
    api<Thread>(`/api/threads/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteThread: (id: string) => api<{ ok: boolean }>(`/api/threads/${id}`, { method: "DELETE" }),
  steer: (threadId: string, text: string) =>
    api<{ ok: boolean }>(`/api/threads/${encodeURIComponent(threadId)}/steer`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  replay: (runId: string) =>
    api<{
      run: { id: string; status: string; startedAt: string; endedAt?: string; provider?: string };
      steps: Array<Record<string, unknown>>;
      events: Array<Record<string, unknown>>;
    }>(`/api/runs/${encodeURIComponent(runId)}/replay`),
  checkpoints: (workspaceId: string, path: string) =>
    api<{ checkpoints: Array<{ id: string; runId: string | null; bytes: number; createdAt: string }> }>(
      `/api/checkpoints?workspaceId=${encodeURIComponent(workspaceId)}&path=${encodeURIComponent(path)}`,
    ),
  restoreCheckpoint: (id: string) =>
    api<{ path: string; bytes: number }>(`/api/checkpoints/${encodeURIComponent(id)}/restore`, {
      method: "POST",
    }),
  rewind: (threadId: string, messageId: string, text: string) =>
    api<{ runId: string }>(`/api/threads/${threadId}/messages/${messageId}/rewind`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  uploadAttachment: (input: { workspaceId?: string; name: string; kind: string; data: string }) =>
    api<{ name: string; kind: string; size: number; path: string }>("/api/attachments", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  attachFolder: (input: { workspaceId?: string; path: string }) =>
    api<{ name: string; kind: string; size: number; path: string; files: number }>("/api/attachments/folder", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  send: (threadId: string, input: SendMessageInput) =>
    api<{ runId: string }>(`/api/threads/${threadId}/messages`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  cancel: (runId: string) => api<{ ok: boolean }>(`/api/runs/${runId}/cancel`, { method: "POST" }),
  approve: (runId: string, approvalId: string, approved: boolean) =>
    api<{ ok: boolean }>(`/api/runs/${runId}/approvals/${approvalId}`, {
      method: "POST",
      body: JSON.stringify({ approved }),
    }),
  engine: () => api<EngineStatus>("/api/engine"),
  cloudModels: (patch: unknown) =>
    api<{ models: string[] }>("/api/engine/models", { method: "POST", body: JSON.stringify(patch) }),
  settings: () => api<Settings>("/api/settings"),
  service: () => api<ServiceStatus>("/api/service"),
  remote: () => api<RemoteStatus>("/api/remote"),
  setRemotePassword: (password: string) =>
    api<RemoteStatus>("/api/remote/password", { method: "POST", body: JSON.stringify({ password }) }),
  createPairing: () =>
    api<{ url: string; token: string; expiresAt: number }>("/api/remote/pairing", { method: "POST" }),
  revokeDevices: () =>
    api<{ ok: boolean; revoked: number }>("/api/remote/devices", { method: "DELETE" }),
  setBackgroundService: (enabled: boolean) =>
    api<ServiceStatus>("/api/service/background", { method: "POST", body: JSON.stringify({ enabled }) }),
  patchSettings: (patch: unknown) =>
    api<Settings>("/api/settings", { method: "PATCH", body: JSON.stringify(patch) }),
  channels: () => api<Channel[]>("/api/channels"),
  saveChannel: (input: UpsertChannelInput & { id?: string }) =>
    api<Channel>("/api/channels", { method: "POST", body: JSON.stringify(input) }),
  testChannel: (id: string) =>
    api<{ ok: boolean; message: string }>(`/api/channels/${id}/test`, { method: "POST" }),
  routines: () => api<Routine[]>("/api/routines"),
  createRoutine: (input: CreateRoutineInput) =>
    api<Routine>("/api/routines", { method: "POST", body: JSON.stringify(input) }),
  runRoutine: (id: string) =>
    api<{ ok: boolean; runId?: string }>(`/api/routines/${id}/run`, { method: "POST" }),
  deleteRoutine: (id: string) => api<{ ok: boolean }>(`/api/routines/${id}`, { method: "DELETE" }),
  search: (q: string) => api<SearchHit[]>(`/api/search?q=${encodeURIComponent(q)}`),
  tools: () => api<Array<{ name: string; description: string; risk: string }>>("/api/tools"),
  watcher: () => api<{ enabled: boolean; signals: SignalView[] }>("/api/watcher"),
  skills: () => api<{ skills: SkillView[]; root: string }>("/api/skills"),
  installSkill: (source: string) =>
    api<SkillView>("/api/skills", { method: "POST", body: JSON.stringify({ source }) }),
  removeSkill: (name: string) =>
    api<{ ok: boolean }>(`/api/skills/${encodeURIComponent(name)}`, { method: "DELETE" }),
  library: () => api<Array<Record<string, unknown>>>("/api/library"),
  memories: (workspaceId?: string) =>
    api<Memory[]>(`/api/memories${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ""}`),
  searchMemories: (workspaceId: string, query: string) =>
    api<Memory[]>(
      `/api/memories?workspaceId=${encodeURIComponent(workspaceId)}&q=${encodeURIComponent(query)}`,
    ),
  patchMemory: (id: string, input: { title?: string; content?: string; tags?: string[]; why?: string }) =>
    api<Memory>(`/api/memories/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  deleteMemory: (id: string) =>
    api<{ ok: boolean }>(`/api/memories/${encodeURIComponent(id)}`, { method: "DELETE" }),
  clearMemories: (workspaceId: string) =>
    api<{ ok: boolean; removed: number }>(`/api/memories?workspaceId=${encodeURIComponent(workspaceId)}`, {
      method: "DELETE",
    }),
  brain: () => api<BrainResponse>("/api/brain"),
  patchBrain: (
    providers: Array<{
      id: string;
      enabled?: boolean;
      baseUrl?: string;
      models?: string[];
      keys?: string[];
      priority?: number;
      keyMove?: { from: number; to: number };
      keyRemove?: number;
      keyAdd?: string;
    }>,
  ) => api<BrainResponse>("/api/brain", { method: "PATCH", body: JSON.stringify({ providers }) }),
  testBrain: (id?: string) =>
    api<BrainTestResult | { results: BrainTestResult[] }>("/api/brain/test", {
      method: "POST",
      body: JSON.stringify({ id }),
    }),
  syncBrain: (id?: string) =>
    api<{ results: Array<{ id: string; ok: boolean; count?: number; error?: string }>; providers: BrainProviderView[] }>(
      "/api/brain/sync",
      { method: "POST", body: JSON.stringify({ id }) },
    ),
  services: () => api<{ services: ServiceView[] }>("/api/services"),
  knowledge: (workspaceId: string) =>
    api<{ docs: Array<{ source: string; chunks: number; updatedAt: string }> }>(
      `/api/knowledge?workspaceId=${encodeURIComponent(workspaceId)}`,
    ),
  clearKnowledge: (workspaceId: string) =>
    api<{ ok: boolean; removed: number }>(`/api/knowledge?workspaceId=${encodeURIComponent(workspaceId)}`, {
      method: "DELETE",
    }),
  ingestUrl: (workspaceId: string, url: string) =>
    api<{ source: string; title: string; chunks: number }>("/api/knowledge", {
      method: "POST",
      body: JSON.stringify({ workspaceId, url }),
    }),
  removeKnowledgeDoc: (workspaceId: string, source: string) =>
    api<{ ok: boolean; removed: number }>(
      `/api/knowledge/${encodeURIComponent(source)}?workspaceId=${encodeURIComponent(workspaceId)}`,
      { method: "DELETE" },
    ),
  patchServices: (services: Record<string, Record<string, string>>) =>
    api<{ services: ServiceView[] }>("/api/services", { method: "PATCH", body: JSON.stringify({ services }) }),
  testService: (id: string) =>
    api<{ ok: boolean; message: string }>("/api/services/test", {
      method: "POST",
      body: JSON.stringify({ id }),
    }),
  mcp: () => api<{ servers: McpServerView[]; tools: number; initialized: boolean }>("/api/mcp"),
  connectMcp: (name: string) =>
    api<{ servers: McpServerView[]; tools: number }>("/api/mcp/connect", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  disconnectMcp: (name: string) =>
    api<{ servers: McpServerView[]; tools: number }>("/api/mcp/disconnect", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  linkMcp: (target: "claude" | "codex" | "antigravity") =>
    api<{ ok: boolean; path: string; message: string }>("/api/mcp/link", {
      method: "POST",
      body: JSON.stringify({ target }),
    }),
  addMemory: (input: {
    workspaceId?: string;
    content: string;
    title?: string;
    tags?: string[];
    why?: string;
  }) => api<Memory>("/api/memories", { method: "POST", body: JSON.stringify(input) }),
  runs: () => api<Bootstrap>("/api/bootstrap").then((b) => b.runs),
  workspaces: () => api<Workspace[]>("/api/workspaces"),
  createWorkspace: (input: {
    name: string;
    path?: string;
    description?: string;
    instructions?: string;
    commands?: string;
    permission?: "read-only" | "ask" | "auto" | "full";
    defaultMode?: "chat" | "forge";
  }) =>
    api<Workspace>("/api/workspaces", { method: "POST", body: JSON.stringify(input) }),
  patchWorkspace: (id: string, input: PatchWorkspaceInput) =>
    api<Workspace>(`/api/workspaces/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  system: () =>
    api<{
      version: string;
      platform: string;
      node: string;
      port: number;
      dataDir: string;
      workspaceRoot: string;
      uptime: number;
      stats: Record<string, number>;
      channels: Record<string, string>;
      engine: Settings["engine"]["mode"];
    }>("/api/system/status"),
  fsList: (workspaceId: string, path: string) =>
    api<{ path: string; entries: Array<{ name: string; dir: boolean; size: number }> }>(
      `/api/fs/list?workspaceId=${encodeURIComponent(workspaceId)}&path=${encodeURIComponent(path)}`,
    ),
  fsRead: (workspaceId: string, path: string) =>
    api<{ path: string; content: string }>(
      `/api/fs/read?workspaceId=${encodeURIComponent(workspaceId)}&path=${encodeURIComponent(path)}`,
    ),
  fsWrite: (workspaceId: string, path: string, content: string) =>
    api<{ path: string; bytes: number }>("/api/fs/write", {
      method: "POST",
      body: JSON.stringify({ workspaceId, path, content }),
    }),
  terminalOpen: (workspaceId: string) =>
    api<{ id: string; shell: string; cwd: string; alive: boolean }>("/api/terminals", {
      method: "POST",
      body: JSON.stringify({ workspaceId, cols: 100, rows: 30 }),
    }),
  terminalRead: (id: string, since: number) =>
    api<{ data: string; cursor: number; alive: boolean; exitCode?: number }>(
      `/api/terminals/${encodeURIComponent(id)}?since=${since}`,
    ),
  terminalWrite: (id: string, data: string) =>
    api<{ ok: boolean }>(`/api/terminals/${encodeURIComponent(id)}/write`, {
      method: "POST",
      body: JSON.stringify({ data }),
    }),
  terminalResize: (id: string, cols: number, rows: number) =>
    api<{ ok: boolean }>(`/api/terminals/${encodeURIComponent(id)}/resize`, {
      method: "POST",
      body: JSON.stringify({ cols, rows }),
    }),
  terminalClose: (id: string) =>
    api<{ ok: boolean }>(`/api/terminals/${encodeURIComponent(id)}`, { method: "DELETE" }),
  exec: (workspaceId: string, command: string) =>
    api<{ output: string }>("/api/terminal/exec", {
      method: "POST",
      body: JSON.stringify({ workspaceId, command }),
    }),
};

export async function subscribeThread(
  threadId: string,
  onEvent: (event: RunEvent) => void,
  onError?: () => void,
): Promise<() => void> {
  const conn = await getConnection();
  const source = new EventSource(
    `${conn.baseUrl}/api/threads/${encodeURIComponent(threadId)}/stream?token=${encodeURIComponent(conn.token)}`,
  );
  source.onmessage = (event) => {
    try {
      onEvent(JSON.parse(event.data) as RunEvent);
    } catch {
      /* ignore malformed */
    }
  };
  source.onerror = () => onError?.();
  return () => source.close();
}

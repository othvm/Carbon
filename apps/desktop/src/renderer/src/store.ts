import { create } from "zustand";
import type {
  Attachment,
  Bootstrap,
  Channel,
  EngineStatus,
  Message,
  Mode,
  PermissionMode,
  Run,
  RunEvent,
  RunStatus,
  SearchHit,
  Settings,
  SubMode,
  Thread,
  Workspace,
} from "@carbon/protocol";
import { apiClient, subscribeThread } from "./api";

export type Page = "home" | "thread" | "workspaces" | "library" | "routines" | "tracking" | "skills" | "settings";

export interface LiveTool {
  id: string;
  name: string;
  input: unknown;
  output?: string;
  ok?: boolean;
  running: boolean;
}

export interface PendingApproval {
  id: string;
  runId: string;
  tool: string;
  input: unknown;
  reason: string;
}

interface State {
  ready: boolean;
  error?: string;
  page: Page;
  sidebarOpen: boolean;
  workspaces: Workspace[];
  threads: Thread[];
  runs: Run[];
  channels: Channel[];
  settings: Settings | null;
  stats: Bootstrap["stats"];
  engineMode: Settings["engine"]["mode"];
  engineStatus: EngineStatus | null;
  activeThreadId: string | null;
  thread: Thread | null;
  draftMode: Mode;
  draftPermission: PermissionMode;
  skills: string[];
  queued: { text: string; attachments: Attachment[] } | null;
  voiceMode: boolean;
  messages: Message[];
  liveText: string;
  liveTools: LiveTool[];
  approvals: PendingApproval[];
  runStatus: RunStatus | null;
  activeRunId: string | null;
  searchQuery: string;
  searchHits: SearchHit[];
  toast: string | null;

  init: () => Promise<void>;
  refresh: () => Promise<void>;
  setPage: (page: Page) => void;
  toggleSidebar: () => void;
  openThread: (id: string) => Promise<void>;
  newThread: (mode?: Mode, workspaceId?: string) => Promise<void>;
  setMode: (mode: Mode) => Promise<void>;
  setSubMode: (subMode: SubMode) => Promise<void>;
  setPermission: (permission: PermissionMode) => Promise<void>;
  setDraftMode: (mode: Mode) => void;
  setDraftPermission: (permission: PermissionMode) => void;
  toggleSkill: (name: string) => void;
  clearSkills: () => void;
  setVoiceMode: (open: boolean) => void;
  renameThread: (id: string, title: string) => Promise<void>;
  removeThread: (id: string) => Promise<void>;
  moveThread: (id: string, delta: -1 | 1) => Promise<void>;
  togglePin: (id: string) => Promise<void>;
  patchWorkspace: (id: string, patch: Parameters<typeof apiClient.patchWorkspace>[1]) => Promise<void>;
  rewriteMessage: (messageId: string, text: string) => Promise<void>;
  queueSend: (text: string, attachments: Attachment[]) => void;
  flushQueued: () => Promise<void>;
  interruptAndSend: (text: string, attachments: Attachment[]) => Promise<void>;
  send: (text: string, attachments: Attachment[], options?: { voice?: boolean }) => Promise<void>;
  stop: () => Promise<void>;
  approve: (approvalId: string, approved: boolean) => Promise<void>;
  patchSettings: (patch: unknown) => Promise<void>;
  saveChannel: (input: Parameters<typeof apiClient.saveChannel>[0]) => Promise<void>;
  testChannel: (id: string) => Promise<string>;
  runRoutine: (id: string) => Promise<void>;
  search: (query: string) => Promise<void>;
  setToast: (message: string | null) => void;
  refreshRuns: () => Promise<void>;
  refreshEngine: () => Promise<void>;
}

let unsubscribe: (() => void) | null = null;

export const useApp = create<State>((set, get) => ({
  ready: false,
  page: "home",
  sidebarOpen: true,
  workspaces: [],
  threads: [],
  runs: [],
  channels: [],
  settings: null,
  stats: { threads: 0, messages: 0, runs: 0, routines: 0 },
  engineMode: "auto",
  engineStatus: null,
  activeThreadId: null,
  thread: null,
  draftMode: "chat",
  draftPermission: "ask",
  skills: [],
  queued: null,
  voiceMode: false,
  messages: [],
  liveText: "",
  liveTools: [],
  approvals: [],
  runStatus: null,
  activeRunId: null,
  searchQuery: "",
  searchHits: [],
  toast: null,

  init: async () => {
    try {
      const bootstrap = await apiClient.bootstrap();
      set({
        ready: true,
        workspaces: bootstrap.workspaces,
        threads: bootstrap.threads,
        runs: bootstrap.runs,
        channels: bootstrap.channels,
        settings: bootstrap.settings,
        stats: bootstrap.stats,
        engineMode: bootstrap.engineMode,
        draftPermission: bootstrap.settings.permissions.defaultMode,
        sidebarOpen: bootstrap.settings.appearance.sidebarOpen,
        error: undefined,
      });
      void get().refreshEngine();
    } catch (error) {
      set({ ready: true, error: error instanceof Error ? error.message : String(error) });
    }
  },

  refresh: async () => {
    const bootstrap = await apiClient.bootstrap();
    set({
      workspaces: bootstrap.workspaces,
      threads: bootstrap.threads,
      runs: bootstrap.runs,
      channels: bootstrap.channels,
      settings: bootstrap.settings,
      stats: bootstrap.stats,
      engineMode: bootstrap.engineMode,
    });
    void get().refreshEngine();
  },

  setPage: (page) => set({ page }),
  toggleSidebar: () => {
    const sidebarOpen = !get().sidebarOpen;
    set({ sidebarOpen });
    void get().patchSettings({ appearance: { sidebarOpen } });
  },

  openThread: async (id) => {
    unsubscribe?.();
    unsubscribe = null;
    const detail = await apiClient.thread(id);
    set({
      activeThreadId: id,
      thread: detail.thread,
      draftMode: detail.thread.mode,
      draftPermission: detail.thread.permission,
      messages: detail.messages,
      page: "thread",
      liveText: "",
      liveTools: [],
      approvals: [],
      activeRunId: null,
      runStatus: detail.runs[0]?.status ?? null,
      searchHits: [],
    });

    unsubscribe = await subscribeThread(id, (event) => handleEvent(event, set, get), () => undefined);
  },

  newThread: async (mode, workspaceId) => {
    const state = get();
    const workspace = workspaceId ?? state.thread?.workspaceId ?? state.workspaces[0]?.id;
    if (!workspace) return;
    const target = state.workspaces.find((w) => w.id === workspace);
    const thread = await apiClient.createThread({
      workspaceId: workspace,
      title: "New chat",
      mode: mode ?? state.draftMode ?? target?.defaultMode ?? "chat",
      subMode: "build",
      permission: state.draftPermission ?? target?.permission ?? "ask",
      incognito: false,
    });
    set({ threads: [thread, ...state.threads] });
    await get().openThread(thread.id);
  },

  setMode: async (mode) => {
    const thread = get().thread;
    if (!thread) return;
    const updated = await apiClient.patchThread(thread.id, { mode });
    set({
      thread: updated,
      draftMode: mode,
      threads: get().threads.map((t) => (t.id === updated.id ? updated : t)),
    });
  },

  setDraftMode: (draftMode) => set({ draftMode }),
  setDraftPermission: (draftPermission) => set({ draftPermission }),
  toggleSkill: (name) =>
    set({
      skills: get().skills.includes(name)
        ? get().skills.filter((skill) => skill !== name)
        : [...get().skills, name],
    }),
  clearSkills: () => set({ skills: [] }),
  setVoiceMode: (voiceMode) => set({ voiceMode }),

  setSubMode: async (subMode) => {
    const thread = get().thread;
    if (!thread) return;
    const updated = await apiClient.patchThread(thread.id, { subMode });
    set({ thread: updated });
  },

  setPermission: async (permission) => {
    const thread = get().thread;
    if (!thread) return;
    const updated = await apiClient.patchThread(thread.id, { permission });
    set({ thread: updated });
  },

  renameThread: async (id, title) => {
    const clean = title.trim();
    if (!clean) return;
    const updated = await apiClient.patchThread(id, { title: clean });
    set({
      threads: get().threads.map((thread) => (thread.id === id ? updated : thread)),
      ...(get().thread?.id === id ? { thread: updated } : {}),
    });
  },

  removeThread: async (id) => {
    await apiClient.deleteThread(id);
    const threads = get().threads.filter((thread) => thread.id !== id);
    const removingActive = get().thread?.id === id;
    if (removingActive) {
      unsubscribe?.();
      unsubscribe = null;
    }
    set({
      threads,
      ...(removingActive
        ? {
            thread: null,
            activeThreadId: null,
            messages: [],
            page: "home" as const,
            runStatus: null,
            activeRunId: null,
          }
        : {}),
    });
    void get().refreshRuns();
  },

  moveThread: async (id, delta) => {
    const target = get().threads.find((thread) => thread.id === id);
    if (!target) return;
    const siblings = get()
      .threads.filter((thread) => thread.workspaceId === target.workspaceId)
      .sort((a, b) => a.sortOrder - b.sortOrder || b.updatedAt.localeCompare(a.updatedAt));
    const index = siblings.findIndex((thread) => thread.id === id);
    const swap = siblings[index + delta];
    if (index < 0 || !swap) return;
    const ordered = [...siblings];
    ordered[index] = swap;
    ordered[index + delta] = target;
    const updated = await Promise.all(
      ordered.map((thread, position) => apiClient.patchThread(thread.id, { sortOrder: position * 10 })),
    );
    const byId = new Map(updated.map((thread) => [thread.id, thread]));
    set({ threads: get().threads.map((thread) => byId.get(thread.id) ?? thread) });
  },

  togglePin: async (id) => {
    const current = get().threads.find((thread) => thread.id === id);
    if (!current) return;
    const updated = await apiClient.patchThread(id, { pinned: !current.pinned });
    set({ threads: get().threads.map((thread) => (thread.id === id ? updated : thread)) });
  },

  patchWorkspace: async (id, patch) => {
    const updated = await apiClient.patchWorkspace(id, patch);
    set({ workspaces: get().workspaces.map((workspace) => (workspace.id === id ? updated : workspace)) });
  },

  send: async (text, attachments, options) => {
    let thread = get().thread;
    if (!thread) {
      await get().newThread("chat");
      thread = get().thread;
    }
    if (!thread) return;
    const optimistic: Message = {
      id: `local-${Date.now()}`,
      threadId: thread.id,
      role: "user",
      content: text,
      createdAt: new Date().toISOString(),
    };
    set({
      messages: [...get().messages, optimistic],
      liveText: "",
      liveTools: [],
      approvals: [],
      runStatus: "running",
      toast: null,
    });
    try {
      const { runId } = await apiClient.send(thread.id, {
        text,
        mode: thread.mode,
        subMode: thread.subMode,
        permission: thread.permission ?? get().draftPermission,
        attachments,
        skills: get().skills,
        voice: options?.voice ?? false,
      });
      set({ activeRunId: runId });
    } catch (error) {
      set({ toast: error instanceof Error ? error.message : String(error), runStatus: "failed" });
    }
  },

  rewriteMessage: async (messageId, text) => {
    const thread = get().thread;
    if (!thread) return;
    const index = get().messages.findIndex((message) => message.id === messageId);
    if (index < 0) return;
    const remaining = get().messages.slice(0, index);
    await apiClient.rewind(thread.id, messageId, text);
    const optimistic: Message = {
      id: `local-${Date.now()}`,
      threadId: thread.id,
      role: "user",
      content: text,
      createdAt: new Date().toISOString(),
    };
    set({
      messages: [...remaining, optimistic],
      liveText: "",
      liveTools: [],
      approvals: [],
      runStatus: "running",
    });
  },

  queueSend: (text, attachments) => set({ queued: { text, attachments } }),
  flushQueued: async () => {
    const pending = get().queued;
    if (!pending || ["running", "queued", "waiting_approval"].includes(get().runStatus ?? "")) return;
    set({ queued: null });
    await get().send(pending.text, pending.attachments);
  },
  interruptAndSend: async (text, attachments) => {
    await get().stop();
    await new Promise((resolve) => setTimeout(resolve, 450));
    await get().send(text, attachments);
  },

  stop: async () => {
    const runId = get().activeRunId;
    if (!runId) return;
    await apiClient.cancel(runId);
  },

  approve: async (approvalId, approved) => {
    const approval = get().approvals.find((a) => a.id === approvalId);
    if (!approval) return;
    await apiClient.approve(approval.runId, approvalId, approved);
    set({ approvals: get().approvals.filter((a) => a.id !== approvalId) });
  },

  patchSettings: async (patch) => {
    const settings = await apiClient.patchSettings(patch);
    set({ settings, engineMode: settings.engine.mode });
    if (patch && typeof patch === "object" && "engine" in patch) void get().refreshEngine();
  },

  saveChannel: async (input) => {
    const channel = await apiClient.saveChannel(input);
    set({
      channels: get().channels.map((c) => (c.id === channel.id ? channel : c)).concat(
        get().channels.some((c) => c.id === channel.id) ? [] : [channel],
      ),
    });
  },

  testChannel: async (id) => {
    const result = await apiClient.testChannel(id);
    await get().refresh();
    return result.message;
  },

  runRoutine: async (id) => {
    await apiClient.runRoutine(id);
    await get().refresh();
    set({ toast: "Routine started" });
  },

  search: async (query) => {
    set({ searchQuery: query });
    if (query.trim().length < 2) {
      set({ searchHits: [] });
      return;
    }
    try {
      set({ searchHits: await apiClient.search(query.trim()) });
    } catch {
      set({ searchHits: [] });
    }
  },

  setToast: (toast) => set({ toast }),

  refreshRuns: async () => {
    try {
      const bootstrap = await apiClient.bootstrap();
      set({ runs: bootstrap.runs, stats: bootstrap.stats, threads: bootstrap.threads });
    } catch {
      /* ignore */
    }
  },

  refreshEngine: async () => {
    try {
      set({ engineStatus: await apiClient.engine() });
    } catch {
      set({ engineStatus: null });
    }
  },
}));

type SetState = (partial: Partial<State> | ((state: State) => Partial<State>)) => void;
type GetState = () => State;

function handleEvent(event: RunEvent, set: SetState, get: GetState): void {
  switch (event.type) {
    case "run.created":
      set({ activeRunId: event.runId, runStatus: "running" });
      break;
    case "run.status": {
      const status = event.status;
      set({ runStatus: status, ...(event.detail ? { toast: event.detail } : {}) });
      if (["succeeded", "failed", "cancelled", "interrupted"].includes(status)) {
        void (async () => {
          const id = get().activeThreadId;
          if (!id) return;
          await new Promise((resolve) => setTimeout(resolve, 350));
          try {
            const detail = await apiClient.thread(id);
            set({ messages: detail.messages, thread: detail.thread, liveText: "", activeRunId: null });
            void get().refreshRuns();
            void get().flushQueued();
          } catch {
            /* ignore */
          }
        })();
        if (status === "failed" && event.detail) set({ toast: event.detail });
      }
      break;
    }
    case "message.started":
      set({ liveText: "" });
      break;
    case "message.delta":
      set({ liveText: get().liveText + event.text });
      break;
    case "message.completed": {
      const live = get().liveText;
      set({
        messages: [...get().messages, event.message],
        liveText: live && live !== event.message.content ? "" : "",
      });
      break;
    }
    case "tool.started":
      set({
        liveTools: [
          ...get().liveTools,
          { id: event.call.id, name: event.call.name, input: event.call.input, running: true },
        ],
      });
      break;
    case "tool.completed":
      set({
        liveTools: get().liveTools.map((tool) =>
          tool.id === event.call.id
            ? { ...tool, output: event.call.output, ok: event.call.ok, running: false }
            : tool,
        ),
      });
      break;
    case "approval.requested":
      set({
        approvals: [
          ...get().approvals,
          {
            id: event.approval.id,
            runId: event.runId,
            tool: event.approval.tool,
            input: event.approval.input,
            reason: event.approval.reason,
          },
        ],
      });
      break;
    case "thread.updated":
      if (get().thread && event.title) {
        set({
          thread: { ...get().thread!, title: event.title },
          threads: get().threads.map((t) => (t.id === event.threadId ? { ...t, title: event.title! } : t)),
        });
      }
      break;
    case "error":
      set({ toast: event.message });
      break;
    default:
      break;
  }
}

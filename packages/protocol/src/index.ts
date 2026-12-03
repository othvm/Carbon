import { z } from "zod";

/* ------------------------------------------------------------------ */
/* Core enums                                                          */
/* ------------------------------------------------------------------ */

export const MODES = ["chat", "forge"] as const;
export const ModeSchema = z.enum(MODES);
export type Mode = z.infer<typeof ModeSchema>;

export const FORGE_SUBMODES = ["plan", "build", "mission", "research"] as const;
export const SubModeSchema = z.enum(FORGE_SUBMODES);
export type SubMode = z.infer<typeof SubModeSchema>;

export const PERMISSION_MODES = ["read-only", "ask", "auto", "full"] as const;
export const PermissionModeSchema = z.enum(PERMISSION_MODES);
export type PermissionMode = z.infer<typeof PermissionModeSchema>;

export const RUN_STATUSES = [
  "queued",
  "running",
  "waiting_approval",
  "succeeded",
  "failed",
  "cancelled",
  "interrupted",
] as const;
export const RunStatusSchema = z.enum(RUN_STATUSES);
export type RunStatus = z.infer<typeof RunStatusSchema>;

export const ATTACHMENT_KINDS = [
  "file",
  "folder",
  "image",
  "video",
  "audio",
  "screen",
  "library",
] as const;
export const AttachmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(ATTACHMENT_KINDS),
  size: z.number().optional(),
  path: z.string().optional(),
  source: z.enum(["attach", "embed"]).default("attach"),
});
export type Attachment = z.infer<typeof AttachmentSchema>;

/* ------------------------------------------------------------------ */
/* Entities                                                            */
/* ------------------------------------------------------------------ */

export interface Workspace {
  id: string;
  name: string;
  description: string;
  instructions: string;
  commands: string;
  path: string;
  icon: string;
  defaultMode: Mode;
  permission: PermissionMode;
  model: string;
  createdAt: string;
  updatedAt: string;
}

export interface Thread {
  id: string;
  workspaceId: string;
  title: string;
  mode: Mode;
  subMode: SubMode;
  permission: PermissionMode;
  incognito: boolean;
  pinned: boolean;
  archived: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  id: string;
  threadId: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  meta?: Record<string, unknown>;
  createdAt: string;
}

export interface RunUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Estimated spend in US dollars; absent when no price is known for the model. */
  costUsd?: number;
  /** Model or provider chain the tokens were spent on. */
  model?: string;
  /** True when the provider reported no usage and the numbers were estimated. */
  estimated: boolean;
}

export interface Run {
  id: string;
  threadId: string;
  workspaceId: string;
  mode: Mode;
  subMode: SubMode;
  status: RunStatus;
  error?: string;
  provider?: string;
  usage?: RunUsage;
  startedAt: string;
  endedAt?: string;
}

export interface ToolCallView {
  id: string;
  name: string;
  input: unknown;
  output?: string;
  ok?: boolean;
  startedAt: string;
  endedAt?: string;
}

/* ------------------------------------------------------------------ */
/* Streaming events                                                    */
/* ------------------------------------------------------------------ */

export type RunEvent =
  | { type: "run.created"; runId: string; threadId: string; mode: Mode; at: string }
  | { type: "run.status"; runId: string; status: RunStatus; detail?: string; at: string }
  | { type: "message.started"; runId: string; messageId: string; at: string }
  | { type: "message.delta"; runId: string; messageId: string; text: string; at: string }
  | { type: "message.completed"; runId: string; message: Message; at: string }
  | {
      type: "tool.started";
      runId: string;
      call: { id: string; name: string; input: unknown };
      at: string;
    }
  | {
      type: "tool.completed";
      runId: string;
      call: { id: string; name: string; output: string; ok: boolean };
      at: string;
    }
  | {
      type: "approval.requested";
      runId: string;
      approval: { id: string; tool: string; input: unknown; reason: string };
      at: string;
    }
  | { type: "approval.resolved"; runId: string; id: string; approved: boolean; at: string }
  | { type: "usage"; runId: string; promptTokens?: number; completionTokens?: number; at: string }
  | { type: "error"; runId: string; message: string; at: string }
  | { type: "thread.updated"; threadId: string; title?: string; mode?: Mode; at: string };

/* ------------------------------------------------------------------ */
/* API inputs                                                          */
/* ------------------------------------------------------------------ */

export const CreateWorkspaceInput = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).default(""),
  instructions: z.string().max(20000).default(""),
  commands: z.string().max(20000).default(""),
  path: z.string().default(""),
  icon: z.string().default("cube"),
  defaultMode: ModeSchema.default("chat"),
  permission: PermissionModeSchema.default("ask"),
  model: z.string().default(""),
});
export type CreateWorkspaceInput = z.infer<typeof CreateWorkspaceInput>;

export const CreateThreadInput = z.object({
  workspaceId: z.string().min(1),
  title: z.string().max(200).default("New chat"),
  mode: ModeSchema.default("chat"),
  subMode: SubModeSchema.default("build"),
  permission: PermissionModeSchema.optional(),
  incognito: z.boolean().default(false),
});
export type CreateThreadInput = z.infer<typeof CreateThreadInput>;

export const SendMessageInput = z.object({
  text: z.string().min(1).max(200000),
  mode: ModeSchema.optional(),
  subMode: SubModeSchema.optional(),
  permission: PermissionModeSchema.optional(),
  attachments: z.array(AttachmentSchema).default([]),
  /** Selected skills (tool names). Empty means the mode's default set. */
  skills: z.array(z.string().min(1).max(80)).max(40).default([]),
  /** The user is speaking aloud: answer in English, short and easy to read out. */
  voice: z.boolean().optional(),
});
export type SendMessageInput = z.infer<typeof SendMessageInput>;

export const PatchThreadInput = z.object({
  title: z.string().min(1).max(200).optional(),
  mode: ModeSchema.optional(),
  subMode: SubModeSchema.optional(),
  permission: PermissionModeSchema.optional(),
  pinned: z.boolean().optional(),
  archived: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});
export type PatchThreadInput = z.infer<typeof PatchThreadInput>;

export const PatchWorkspaceInput = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  instructions: z.string().max(20000).optional(),
  commands: z.string().max(20000).optional(),
  path: z.string().optional(),
  icon: z.string().max(40).optional(),
  defaultMode: ModeSchema.optional(),
  permission: PermissionModeSchema.optional(),
  model: z.string().max(200).optional(),
});
export type PatchWorkspaceInput = z.infer<typeof PatchWorkspaceInput>;

export const ApproveInput = z.object({ approved: z.boolean() });

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export const LOCALES = [
  { id: "ar", label: "العربية", dir: "rtl" },
  { id: "en", label: "English", dir: "ltr" },
  { id: "de", label: "Deutsch", dir: "ltr" },
  { id: "fr", label: "Français", dir: "ltr" },
  { id: "it", label: "Italiano", dir: "ltr" },
  { id: "pt", label: "Português", dir: "ltr" },
  { id: "zh", label: "中文", dir: "ltr" },
  { id: "ja", label: "日本語", dir: "ltr" },
  { id: "tr", label: "Türkçe", dir: "ltr" },
] as const;
export type Locale = (typeof LOCALES)[number]["id"];
export const LocaleSchema = z.enum(["ar", "en", "de", "fr", "it", "pt", "zh", "ja", "tr"]);

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/** One catalog for every cloud endpoint Carbon can speak to. */
export interface CloudPreset {
  id: string;
  label: string;
  baseUrl: string;
  api: "openai" | "anthropic";
  models: string[];
}

export const CLOUD_PRESETS: readonly CloudPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    api: "openai",
    models: ["gpt-4.1", "gpt-4.1-mini", "o4-mini"],
  },
  {
    id: "anthropic",
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    api: "anthropic",
    models: ["claude-sonnet-4-5", "claude-opus-4-1", "claude-haiku-4-5"],
  },
  {
    id: "gemini",
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    api: "openai",
    models: ["gemini-2.5-pro", "gemini-2.5-flash"],
  },
  {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    api: "openai",
    models: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b", "qwen/qwen3-32b"],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    api: "openai",
    models: ["anthropic/claude-sonnet-4.5", "openai/gpt-4.1", "google/gemini-2.5-pro"],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    api: "openai",
    models: ["deepseek-chat", "deepseek-reasoner"],
  },
  {
    id: "mistral",
    label: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    api: "openai",
    models: ["mistral-large-latest", "codestral-latest"],
  },
  {
    id: "together",
    label: "Together AI",
    baseUrl: "https://api.together.xyz/v1",
    api: "openai",
    models: ["meta-llama/Llama-3.3-70B-Instruct-Turbo", "Qwen/Qwen2.5-72B-Instruct-Turbo"],
  },
  {
    id: "xai",
    label: "xAI",
    baseUrl: "https://api.x.ai/v1",
    api: "openai",
    models: ["grok-4", "grok-3-mini"],
  },
  {
    id: "custom",
    label: "Custom / Local gateway",
    baseUrl: "",
    api: "openai",
    models: [],
  },
];

export const cloudPreset = (id: string): CloudPreset =>
  CLOUD_PRESETS.find((preset) => preset.id === id) ?? CLOUD_PRESETS[CLOUD_PRESETS.length - 1]!;

export interface LocalModel {
  name: string;
  sizeBytes: number;
  family?: string;
  parameterSize?: string;
  quantization?: string;
}

export interface EngineStatus {
  mode: Settings["engine"]["mode"];
  active: { kind: "ollama" | "cloud" | "echo"; label: string; model: string; reason: string };
  system: { platform: string; arch: string; cpu: string; cores: number; memoryGb: number; freeMemoryGb: number };
  local: {
    url: string;
    reachable: boolean;
    models: LocalModel[];
    recommended: string | null;
    reason: string;
  };
  cloud: { configured: boolean; preset: string; model: string; keyCount: number };
  brain?: { ready: number; total: number; chain: string[] };
}

const appearanceDefaults = {
  theme: "system" as const,
  language: "en" as const,
  motion: "full" as const,
  motionSpeed: 1,
  glass: 64,
  sidebarOpen: true,
};

const engineDefaults = {
  mode: "auto" as const,
  temperature: 0.4,
  // Auto lets Ollama place layers where they fit; "cpu" keeps the card empty for
  // another model, "gpu" insists on it.
  local: { url: "http://127.0.0.1:11434", model: "", gpu: "auto" as const },
  cloud: { preset: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini", keys: [] as string[] },
};

const permissionDefaults = { defaultMode: "ask" as const };

const runtimeDefaults = { launchAtLogin: false, startOllama: false };

const voiceDefaults = {
  enabled: false,
  wakeWord: "carbon",
  // manual = the microphone opens only from the waveform button, app = while
  // Carbon has the focus, system = keeps hearing the wake word from other apps.
  wakeScope: "app" as const,
  // One preset decides the voice for both scripts, so replies always sound the same.
  preset: "jarvis" as const,
  // Replies are spoken in English by default because Kokoro renders them locally
  // and instantly; "ar" switches to the best Arabic neural voice instead.
  replyLanguage: "en" as const,
  language: "en-US",
  speakReplies: false,
  kokoroUrl: "http://127.0.0.1:8880",
  sttUrl: "",
  sttModel: "whisper-1",
  // Voice runs on the CPU unless asked otherwise: the graphics card belongs to
  // the model, and a 6GB card has no room for both.
  ttsDevice: "cpu" as const,
  sttDevice: "cpu" as const,
};

const channelDefaults = { defaultWorkspaceId: "" };

const remoteDefaults = { enabled: false, port: 4320 };

const skillsDefaults = { paths: [] as string[] };

const watcherDefaults = {
  // Off by default: nothing samples the machine until the user asks for it.
  enabled: false,
  // Speaking first is a separate, louder permission than watching.
  speak: false,
  intervalSec: 60,
};

const memoryDefaults = {
  // Carbon writes facts by itself after a run; off leaves only explicit writes.
  autoLearn: true,
  // How many retrieved entries may enter one prompt. The index stays titles-only.
  retrieve: 5,
};

export const SettingsSchema = z.object({
  appearance: z
    .object({
      theme: z.enum(["system", "light", "dark"]).default("system"),
      language: LocaleSchema.default("en"),
      motion: z.enum(["full", "reduced"]).default("full"),
      motionSpeed: z.number().min(0.5).max(2).default(1),
      glass: z.number().min(0).max(100).default(64),
      sidebarOpen: z.boolean().default(true),
    })
    .default(appearanceDefaults),
  engine: z
    .object({
      mode: z.enum(["auto", "local", "cloud", "echo"]).default("auto"),
      temperature: z.number().min(0).max(2).default(0.4),
      local: z
        .object({
          url: z.string().default("http://127.0.0.1:11434"),
          model: z.string().default(""),
          gpu: z.enum(["auto", "cpu", "gpu"]).default("auto"),
        })
        .default(engineDefaults.local),
      cloud: z
        .object({
          preset: z.string().default("openai"),
          baseUrl: z.string().default("https://api.openai.com/v1"),
          model: z.string().default("gpt-4.1-mini"),
          keys: z.array(z.string().min(1).max(500)).max(8).default([]),
        })
        .default(engineDefaults.cloud),
    })
    .default(engineDefaults),
  runtime: z
    .object({
      // Both take effect when Carbon opens: the window at login, and `ollama serve`
      // only when nothing already answers on the local URL.
      launchAtLogin: z.boolean().default(false),
      startOllama: z.boolean().default(false),
    })
    .default(runtimeDefaults),
  permissions: z
    .object({
      defaultMode: PermissionModeSchema.default("ask"),
    })
    .default(permissionDefaults),
  voice: z
    .object({
      enabled: z.boolean().default(false),
      wakeWord: z.string().default("carbon"),
      wakeScope: z.enum(["manual", "app", "system"]).default("app"),
      language: z.string().default("en-US"),
      speakReplies: z.boolean().default(false),
      // The spoken persona: Jarvis or Maryam. It replaces the old engine switch,
      // which is what let a reply come back in an unrelated system voice.
      preset: z.enum(["jarvis", "maryam"]).default("jarvis"),
      replyLanguage: z.enum(["en", "ar"]).default("en"),
      kokoroUrl: z.string().default("http://127.0.0.1:8880"),
      // A local Whisper server (OpenAI-compatible) replaces browser recognition.
      sttUrl: z.string().default(""),
      sttModel: z.string().default("whisper-1"),
      ttsDevice: z.enum(["cpu", "cuda"]).default("cpu"),
      sttDevice: z.enum(["cpu", "cuda", "auto"]).default("cpu"),
    })
    .default(voiceDefaults),
  channels: z
    .object({
      defaultWorkspaceId: z.string().default(""),
    })
    .default(channelDefaults),
  memory: z
    .object({
      autoLearn: z.boolean().default(true),
      retrieve: z.number().min(0).max(12).default(5),
    })
    .default(memoryDefaults),
  remote: z
    .object({
      // The LAN listener only runs while this is on; loopback stays local always.
      enabled: z.boolean().default(false),
      port: z.number().int().min(1024).max(65535).default(4320),
    })
    .default(remoteDefaults),
  skills: z
    .object({
      // Extra folders the user points at; each holds skills or is one skill.
      paths: z.array(z.string().max(500)).max(20).default([]),
    })
    .default(skillsDefaults),
  watcher: z
    .object({
      enabled: z.boolean().default(false),
      speak: z.boolean().default(false),
      intervalSec: z.number().int().min(15).max(3600).default(60),
    })
    .default(watcherDefaults),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const MemoryScopeSchema = z.enum(["global", "workspace", "thread"]);
export type MemoryScope = z.infer<typeof MemoryScopeSchema>;

/** One durable fact Carbon keeps between conversations. The index in the prompt
 *  carries only id and title; the body is read on demand. */
export const MemorySchema = z.object({
  id: z.string(),
  scope: MemoryScopeSchema,
  workspaceId: z.string().optional(),
  threadId: z.string().optional(),
  title: z.string(),
  content: z.string(),
  tags: z.array(z.string()),
  /** Why it is remembered: the message, file or tool that taught it. */
  why: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Memory = z.infer<typeof MemorySchema>;

export const CreateMemoryInput = z.object({
  workspaceId: z.string().optional(),
  threadId: z.string().optional(),
  title: z.string().max(120).default(""),
  content: z.string().min(1).max(8000),
  tags: z.array(z.string().max(40)).max(12).default([]),
  why: z.string().max(300).default(""),
});
export type CreateMemoryInput = z.infer<typeof CreateMemoryInput>;

export const PatchMemoryInput = z.object({
  title: z.string().max(120).optional(),
  content: z.string().min(1).max(8000).optional(),
  tags: z.array(z.string().max(40)).max(12).optional(),
  why: z.string().max(300).optional(),
});
export type PatchMemoryInput = z.infer<typeof PatchMemoryInput>;

export const ChannelSchema = z.object({
  id: z.string(),
  kind: z.enum(["telegram", "discord"]),
  name: z.string(),
  enabled: z.boolean(),
  workspaceId: z.string(),
  permission: PermissionModeSchema,
  config: z.record(z.string(), z.string()),
  status: z.string(),
  createdAt: z.string(),
});
export type Channel = z.infer<typeof ChannelSchema>;

export const UpsertChannelInput = z.object({
  kind: ChannelSchema.shape.kind,
  name: z.string().min(1).max(80).default("Telegram"),
  enabled: z.boolean().default(false),
  workspaceId: z.string().default(""),
  permission: PermissionModeSchema.default("read-only"),
  config: z.record(z.string(), z.string()).default({}),
});
export type UpsertChannelInput = z.infer<typeof UpsertChannelInput>;

/* ------------------------------------------------------------------ */
/* Routines                                                            */
/* ------------------------------------------------------------------ */

export const RoutineScheduleSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("interval"), minutes: z.number().min(1).max(10080) }),
  z.object({ kind: z.literal("daily"), time: z.string().regex(/^\d{2}:\d{2}$/) }),
  z.object({ kind: z.literal("weekly"), day: z.number().min(0).max(6), time: z.string() }),
  z.object({ kind: z.literal("cron"), expression: z.string().min(9).max(120) }),
]);
export type RoutineSchedule = z.infer<typeof RoutineScheduleSchema>;

export const CreateRoutineInput = z.object({
  name: z.string().min(1).max(120),
  prompt: z.string().min(1).max(20000),
  workspaceId: z.string().min(1),
  schedule: RoutineScheduleSchema,
  permission: PermissionModeSchema.default("read-only"),
  enabled: z.boolean().default(true),
  voice: z.boolean().default(false),
  announce: z.boolean().default(false),
});
export type CreateRoutineInput = z.infer<typeof CreateRoutineInput>;

export interface Routine {
  id: string;
  name: string;
  prompt: string;
  workspaceId: string;
  schedule: RoutineSchedule;
  permission: PermissionMode;
  enabled: boolean;
  /** Read the result aloud on this machine when the routine finishes. */
  voice: boolean;
  /** Raise a notification (Telegram and the system tray) when it finishes. */
  announce: boolean;
  nextRunAt?: string;
  lastRunAt?: string;
  lastStatus?: string;
  createdAt: string;
}

/* ------------------------------------------------------------------ */
/* Read models                                                         */
/* ------------------------------------------------------------------ */

export interface Bootstrap {
  version: string;
  engineMode: Settings["engine"]["mode"];
  workspaces: Workspace[];
  threads: Thread[];
  runs: Run[];
  channels: Channel[];
  settings: Settings;
  stats: { threads: number; messages: number; runs: number; routines: number };
}

export interface SearchHit {
  threadId: string;
  threadTitle: string;
  messageId: string;
  role: string;
  snippet: string;
  createdAt: string;
}

export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});

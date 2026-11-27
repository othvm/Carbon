#!/usr/bin/env node
/**
 * Imports the "APIs.txt" inventory into Carbon's runtime config.
 *
 *   node scripts/sync-providers.mjs <path-to-APIs.txt>
 *
 * Writes two files inside the Carbon data dir (never into the repo):
 *   brain.json     - LLM providers, base URLs, model lists and key pools
 *   services.json  - API keys for n8n, Supabase, GitHub, Telegram, NASA, Linear, ElevenLabs
 *
 * The layout is intentionally loose because the source is hand-written notes.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const file = process.argv[2];
if (!file) {
  console.error("usage: node scripts/sync-providers.mjs <APIs.txt>");
  process.exit(1);
}

const dataDir = process.env.CARBON_DATA_DIR
  ? path.resolve(process.env.CARBON_DATA_DIR)
  : path.join(homedir(), ".carbon");
mkdirSync(dataDir, { recursive: true });

const raw = readFileSync(file, "utf8").replace(/\r/g, "");
const lines = raw.split("\n");

/** section name -> { pairs: {label: value}, list: string[] } */
const sections = new Map();
let current = null;
let pendingLabel = null;

for (const line of lines) {
  const trimmed = line.trim();
  if (!trimmed) continue;
  if (trimmed.startsWith("■")) {
    current = trimmed.replace(/^■\s*/, "").trim();
    sections.set(current, { pairs: {}, list: [] });
    pendingLabel = null;
    continue;
  }
  // "- Groq", "- ElevenLabs" style sub-headers inside ■ AI / ■ Services
  const sub = trimmed.match(/^[-•]\s+([A-Za-z][\w .()'-]{1,40})$/);
  if (sub) {
    current = sub[1].trim();
    if (!sections.has(current)) sections.set(current, { pairs: {}, list: [] });
    pendingLabel = null;
    continue;
  }
  if (!current) continue;
  const entry = sections.get(current);

  const account = trimmed.match(/^account\s*\d+\s*:\s*(.+)$/i);
  if (account) {
    entry.list.push(account[1].trim());
    pendingLabel = null;
    continue;
  }
  const pair = trimmed.match(/^([A-Za-z][\w /()'.-]{0,40})\s*:\s*(.*)$/);
  if (pair) {
    const label = pair[1].trim();
    const value = pair[2].trim();
    pendingLabel = label;
    if (value) {
      entry.pairs[label] = value;
      pendingLabel = null;
    }
    continue;
  }
  if (pendingLabel) {
    entry.pairs[pendingLabel] = trimmed;
    pendingLabel = null;
    continue;
  }
  // bare token lines inside an LLM section are treated as keys
  if (/^[A-Za-z0-9_.\-+/=]{12,}$/.test(trimmed)) entry.list.push(trimmed);
}

const section = (name) => {
  for (const [key, value] of sections) {
    if (key.toLowerCase() === name.toLowerCase()) return value;
  }
  return { pairs: {}, list: [] };
};

const clean = (list) => [...new Set(list.map((item) => item.trim()).filter(Boolean))];

const PROVIDERS = [
  {
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    api: "openai",
    models: ["openai/gpt-oss-120b", "llama-3.3-70b-versatile", "qwen/qwen3-32b"],
    source: "Groq",
    priority: 10,
  },
  {
    id: "google_ai_studio",
    label: "Google AI Studio",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    api: "openai",
    models: ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-flash-lite-latest"],
    source: "Google Ai studio",
    priority: 20,
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    api: "openai",
    models: ["openrouter/auto", "google/gemini-2.5-flash", "anthropic/claude-sonnet-4.5"],
    source: "OpenRouter",
    priority: 30,
  },
  {
    id: "nvidia_nim",
    label: "NVIDIA NIM",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    api: "openai",
    models: ["meta/llama-3.3-70b-instruct", "nvidia/llama-3.3-nemotron-super-49b-v1", "deepseek-ai/deepseek-r1"],
    source: "NVIDIA NIM",
    priority: 40,
  },
  {
    id: "xkiro",
    label: "xKiro",
    baseUrl: "https://api.xkiro.com/v1",
    api: "openai",
    models: ["openai/gpt-5.6-sol", "anthropic/claude-sonnet-4.5", "google/gemini-2.5-pro"],
    source: "xkiro",
    priority: 50,
  },
  {
    id: "apinex",
    label: "APInex",
    baseUrl: "https://api.apinex.bond/v1",
    api: "openai",
    models: ["gpt-4o-mini", "gpt-6.1-sol"],
    source: "apinex",
    priority: 60,
  },
  {
    id: "llm7",
    label: "LLM7",
    baseUrl: "https://api.llm7.io/v1",
    api: "openai",
    models: ["default", "gpt-4o-mini"],
    source: "LLM7",
    priority: 70,
  },
  {
    id: "agens",
    label: "Agens",
    baseUrl: process.env.AGENS_BASE_URL ?? "",
    api: "openai",
    models: ["gpt-4o-mini"],
    source: "Agens",
    priority: 80,
  },
  {
    id: "freellm",
    label: "FreeLLM API",
    baseUrl: process.env.FREELLM_BASE_URL ?? "",
    api: "openai",
    models: ["default"],
    source: "FreeLLM API",
    priority: 90,
  },
];

const brainPath = path.join(dataDir, "brain.json");
const existingBrain = existsSync(brainPath)
  ? JSON.parse(readFileSync(brainPath, "utf8"))
  : { providers: [] };

const providers = PROVIDERS.map((descriptor) => {
  const found = section(descriptor.source);
  const keys = clean(found.list);
  const previous = (existingBrain.providers ?? []).find((item) => item.id === descriptor.id);
  return {
    id: descriptor.id,
    label: descriptor.label,
    baseUrl: previous?.baseUrl || descriptor.baseUrl,
    api: descriptor.api,
    models: previous?.models?.length ? previous.models : descriptor.models,
    keys: keys.length > 0 ? keys : previous?.keys ?? [],
    enabled: keys.length > 0 || (previous?.keys?.length ?? 0) > 0,
    priority: previous?.priority ?? descriptor.priority,
  };
});

writeFileSync(brainPath, JSON.stringify({ providers }, null, 2), { encoding: "utf8", mode: 0o600 });

const n8n = section("n8n");
const supabase = section("Supabase");
const github = section("GitHub");
const telegram = section("Telegram");
const telegramPersonal = section("Telegram Personal");
const nasa = section("NASA");
const linear = section("Linear");
const eleven = section("ElevenLabs");
const google = section("Google");

const services = {
  n8n: {
    label: "n8n",
    fields: {
      apiKey: n8n.pairs["API Key"] ?? "",
      baseUrl: n8n.pairs["Base URL"] ?? "",
    },
  },
  supabase: {
    label: "Supabase",
    fields: {
      url: supabase.pairs["URL"] ?? "",
      serviceKey: supabase.pairs["Service Role Key"] ?? "",
      pat: supabase.pairs["Personal Access Token"] ?? "",
    },
  },
  github: {
    label: "GitHub",
    fields: {
      clientId: github.pairs["Client ID"] ?? "",
      clientSecret: github.pairs["Client Secret"] ?? "",
    },
  },
  telegram: {
    label: "Telegram",
    fields: {
      chatId: telegram.pairs["Chat ID"] ?? "",
      botToken: telegram.pairs["Bot Token"] ?? "",
      apiId: telegramPersonal.pairs["api_id"] ?? "",
      apiHash: telegramPersonal.pairs["api_hash"] ?? "",
      phone: telegramPersonal.pairs["phone"] ?? "",
      port: telegramPersonal.pairs["port"] ?? "",
      apiKey: telegramPersonal.pairs["API Key"] ?? "",
      session: telegramPersonal.pairs["Session"] ?? "",
      account: telegramPersonal.pairs["Account"] ?? "",
    },
  },
  elevenlabs: {
    label: "ElevenLabs",
    fields: {
      account1: clean(eleven.list)[0] ?? "",
      account2: clean(eleven.list)[1] ?? "",
      account3: clean(eleven.list)[2] ?? "",
      account4: clean(eleven.list)[3] ?? "",
      account5: clean(eleven.list)[4] ?? "",
      account6: clean(eleven.list)[5] ?? "",
    },
  },
  nasa: { label: "NASA", fields: { apiKey: clean(nasa.list)[0] ?? nasa.pairs["apiKey"] ?? "" } },
  linear: { label: "Linear", fields: { apiKey: clean(linear.list)[0] ?? linear.pairs["apiKey"] ?? "" } },
  google: {
    label: "Google",
    fields: { clientId: google.pairs["Client ID"] ?? "", clientSecret: google.pairs["Client Secret"] ?? "" },
  },
};

writeFileSync(path.join(dataDir, "services.json"), JSON.stringify(services, null, 2), {
  encoding: "utf8",
  mode: 0o600,
});

const summary = providers.map((p) => `${p.label}: ${p.keys.length} key(s)${p.baseUrl ? "" : " (needs base URL)"}`);
console.log(`brain.json  -> ${brainPath}`);
console.log(summary.map((line) => `  ${line}`).join("\n"));
console.log(`services.json -> ${path.join(dataDir, "services.json")}`);
console.log(
  `  ${Object.entries(services)
    .map(([id, entry]) => `${id}:${Object.values(entry.fields).filter(Boolean).length}`)
    .join("  ")}`,
);

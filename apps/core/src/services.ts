import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "./config.js";

/**
 * API credentials for the external services Carbon can drive (n8n, Supabase,
 * GitHub, Telegram, ElevenLabs, NASA, Linear, Google). Kept in the data dir,
 * never in the repo, and never echoed back to the UI or a model.
 */

export interface ServiceRecord {
  label: string;
  fields: Record<string, string>;
}

export const servicesPath = (): string => path.join(config.dataDir, "services.json");

const ENV_FALLBACK: Record<string, Record<string, string[]>> = {
  n8n: { apiKey: ["N8N_API_KEY"], baseUrl: ["N8N_BASE_URL"] },
  supabase: { url: ["SUPABASE_URL"], serviceKey: ["SUPABASE_SERVICE_KEY"], pat: ["SUPABASE_ACCESS_TOKEN"] },
  github: { clientId: ["GITHUB_CLIENT_ID"], clientSecret: ["GITHUB_CLIENT_SECRET"], token: ["GITHUB_TOKEN"] },
  telegram: { botToken: ["TELEGRAM_BOT_TOKEN"], chatId: ["TELEGRAM_ADMIN_CHAT_ID"] },
  elevenlabs: {
    account1: ["ELEVENLABS_API_KEY"],
    account2: [],
    account3: [],
    account4: [],
    account5: [],
    account6: [],
    voiceId: ["ELEVENLABS_VOICE_ID"],
  },
  nasa: { apiKey: ["NASA_API_KEY"] },
  linear: { apiKey: ["LINEAR_API_KEY"] },
  google: {
    clientId: ["GOOGLE_CLIENT_ID"],
    clientSecret: ["GOOGLE_CLIENT_SECRET"],
    refreshToken: ["GOOGLE_REFRESH_TOKEN"],
  },
};

export function loadServices(): Record<string, ServiceRecord> {
  const file = servicesPath();
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Record<string, ServiceRecord>;
    const out: Record<string, ServiceRecord> = {};
    for (const [id, entry] of Object.entries(parsed ?? {})) {
      if (!entry || typeof entry !== "object") continue;
      const fields: Record<string, string> = {};
      for (const [name, value] of Object.entries(entry.fields ?? {})) {
        if (typeof value === "string") fields[name] = value;
      }
      out[id] = { label: entry.label || id, fields };
    }
    return out;
  } catch {
    return {};
  }
}

export function saveServices(patch: Record<string, Record<string, string>>): Record<string, ServiceRecord> {
  const current = loadServices();
  for (const [id, fields] of Object.entries(patch)) {
    const existing = current[id] ?? { label: id, fields: {} };
    const merged: Record<string, string> = { ...existing.fields };
    for (const [name, value] of Object.entries(fields)) {
      if (typeof value !== "string") continue;
      merged[name] = value.trim();
    }
    current[id] = { label: existing.label || id, fields: merged };
  }
  writeFileSync(servicesPath(), JSON.stringify(current, null, 2), { encoding: "utf8", mode: 0o600 });
  return current;
}

/** A field value with env fallback; an explicit empty value wins over env. */
export function serviceField(id: string, name: string): string {
  const value = loadServices()[id]?.fields[name];
  if (typeof value === "string" && value.trim()) return value.trim();
  for (const envName of ENV_FALLBACK[id]?.[name] ?? []) {
    const envValue = process.env[envName];
    if (envValue && envValue.trim()) return envValue.trim();
  }
  return "";
}

export const elevenLabsKeys = (): string[] =>
  [1, 2, 3, 4, 5, 6]
    .map((index) => serviceField("elevenlabs", `account${index}`))
    .filter(Boolean);

export interface ServiceView {
  id: string;
  label: string;
  fields: Array<{ name: string; set: boolean }>;
  configured: boolean;
  hint: string;
}

const HINTS: Record<string, string> = {
  n8n: "Automate workflows: list, activate and trigger them from Carbon.",
  supabase: "Run SQL against the project with the personal access token.",
  github: "GitHub API + device sign-in. A token unlocks repositories, issues and PRs.",
  telegram: "Send messages to your chat from Carbon.",
  elevenlabs: "Speak Carbon's replies with a real ElevenLabs voice.",
  nasa: "Astronomy Picture of the Day and the NASA image library.",
  linear: "Query and update Linear issues through GraphQL.",
  google: "Google Workspace OAuth client (Calendar, Drive, Gmail).",
};

const REQUIRED: Record<string, string[]> = {
  n8n: ["apiKey", "baseUrl"],
  supabase: ["pat", "url"],
  github: ["clientId", "clientSecret"],
  telegram: ["botToken", "chatId"],
  elevenlabs: ["account1"],
  nasa: ["apiKey"],
  linear: ["apiKey"],
  google: ["clientId", "clientSecret"],
};

export function serviceViews(): ServiceView[] {
  const services = loadServices();
  const ids = new Set([...Object.keys(HINTS), ...Object.keys(services)]);
  return [...ids].map((id) => {
    const entry = services[id];
    const fieldNames = new Set<string>([
      ...Object.keys(entry?.fields ?? {}),
      ...(REQUIRED[id] ?? []),
      ...Object.keys(ENV_FALLBACK[id] ?? {}),
    ]);
    const fields = [...fieldNames].map((name) => ({ name, set: Boolean(serviceField(id, name)) }));
    const configured = (REQUIRED[id] ?? []).every((name) => Boolean(serviceField(id, name)));
    return {
      id,
      label: entry?.label || id,
      fields,
      configured,
      hint: HINTS[id] ?? "",
    };
  });
}

import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "./config.js";

/**
 * Carbon's brain: a pool of cloud LLM providers, each with its own base URL,
 * model list and key pool. Stored outside the repo (data dir, 0600) so the keys
 * never end up in git or in a model prompt.
 */

export interface BrainProvider {
  id: string;
  label: string;
  baseUrl: string;
  api: "openai" | "anthropic";
  models: string[];
  keys: string[];
  enabled: boolean;
  priority: number;
}

export interface BrainFile {
  providers: BrainProvider[];
}

export const brainPath = (): string => path.join(config.dataDir, "brain.json");

let cache: { stamp: number; value: BrainFile } | null = null;

const str = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback);
const bool = (value: unknown, fallback = true): boolean => (typeof value === "boolean" ? value : fallback);
const num = (value: unknown, fallback = 0): number => (typeof value === "number" ? value : fallback);

function normalizeProvider(raw: unknown): BrainProvider | null {
  if (!raw || typeof raw !== "object") return null;
  const entry = raw as Record<string, unknown>;
  const id = str(entry.id).trim();
  if (!id) return null;
  const keys = Array.isArray(entry.keys) ? entry.keys.map((key) => str(key).trim()).filter(Boolean) : [];
  const models = Array.isArray(entry.models) ? entry.models.map((model) => str(model).trim()).filter(Boolean) : [];
  return {
    id,
    label: str(entry.label, id),
    baseUrl: str(entry.baseUrl).replace(/\/$/, ""),
    api: entry.api === "anthropic" ? "anthropic" : "openai",
    models,
    keys,
    enabled: bool(entry.enabled, keys.length > 0),
    priority: num(entry.priority, 100),
  };
}

export function loadBrain(): BrainFile {
  const file = brainPath();
  if (!existsSync(file)) {
    cache = null;
    return { providers: [] };
  }
  let stamp = 0;
  try {
    stamp = statSync(file).mtimeMs;
  } catch {
    return cache?.value ?? { providers: [] };
  }
  if (cache && cache.stamp === stamp) return cache.value;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { providers?: unknown };
    const list = Array.isArray(parsed.providers) ? parsed.providers : [];
    const providers = list
      .map(normalizeProvider)
      .filter((item): item is BrainProvider => Boolean(item))
      .sort((a, b) => a.priority - b.priority || a.label.localeCompare(b.label));
    const value = { providers };
    cache = { stamp, value };
    return value;
  } catch {
    return { providers: [] };
  }
}

export function saveBrain(next: BrainFile): BrainFile {
  const providers = next.providers
    .map(normalizeProvider)
    .filter((item): item is BrainProvider => Boolean(item));
  writeFileSync(brainPath(), JSON.stringify({ providers }, null, 2), { encoding: "utf8", mode: 0o600 });
  cache = null;
  return loadBrain();
}

/** Keeps key values out of every API response. */
export interface BrainProviderView {
  id: string;
  label: string;
  baseUrl: string;
  api: "openai" | "anthropic";
  models: string[];
  model: string;
  keyCount: number;
  /** Keys in priority order, masked: the real values never leave the core. */
  maskedKeys: string[];
  enabled: boolean;
  ready: boolean;
  priority: number;
  problem: string;
}

/** `gsk_53K1…OUZ` — enough to tell two keys apart, too little to use. */
const maskKey = (key: string): string =>
  key.length <= 10 ? `…${key.slice(-3)}` : `${key.slice(0, 6)}…${key.slice(-4)}`;

export function brainViews(brain = loadBrain()): BrainProviderView[] {
  return brain.providers.map((provider) => {
    const problem = !provider.baseUrl
      ? "missing base URL"
      : provider.keys.length === 0
        ? "no API key"
        : provider.models.length === 0
          ? "no model"
          : "";
    return {
      id: provider.id,
      label: provider.label,
      baseUrl: provider.baseUrl,
      api: provider.api,
      models: provider.models,
      model: provider.models[0] ?? "",
      keyCount: provider.keys.length,
      maskedKeys: provider.keys.map(maskKey),
      enabled: provider.enabled,
      ready: problem === "" && provider.enabled,
      priority: provider.priority,
      problem,
    };
  });
}

export interface Candidate {
  provider: BrainProvider;
  model: string;
}

/** Ordered candidates for one run. `pinned` may be "model" or "provider:model". */
export function brainCandidates(brain: BrainFile, pinned = ""): Candidate[] {
  const usable = brain.providers.filter(
    (provider) => provider.enabled && provider.baseUrl && provider.keys.length > 0 && provider.models.length > 0,
  );
  const requested = pinned.trim();
  if (requested) {
    const [maybeProvider, maybeModel] = requested.includes(":") ? requested.split(":") : ["", requested];
    const target = usable.find((provider) => provider.id === maybeProvider);
    if (target) {
      const model = maybeModel || target.models[0]!;
      return [{ provider: target, model }, ...usable.filter((p) => p.id !== target.id).map((p) => ({ provider: p, model: p.models[0]! }))];
    }
    const matching = usable.find((provider) => provider.models.includes(requested));
    if (matching) {
      return [
        { provider: matching, model: requested },
        ...usable.filter((p) => p.id !== matching.id).map((p) => ({ provider: p, model: p.models[0]! })),
      ];
    }
  }
  return usable.map((provider) => ({ provider, model: provider.models[0]! }));
}

/** Picks one candidate per provider so a run always has a fallback. */
export function candidateLabel(candidate: Candidate): string {
  return `${candidate.provider.label} · ${candidate.model}`;
}

export async function syncProviderModels(id: string): Promise<string[]> {
  const brain = loadBrain();
  const provider = brain.providers.find((item) => item.id === id);
  if (!provider) throw new Error(`Unknown provider: ${id}`);
  if (!provider.baseUrl) throw new Error(`${provider.label}: no Base URL`);
  const key = provider.keys[0];
  if (!key) throw new Error(`${provider.label}: no key`);
  const base = provider.api === "anthropic" && !provider.baseUrl.endsWith("/v1")
    ? provider.baseUrl
    : provider.baseUrl;
  const headers: Record<string, string> =
    provider.api === "anthropic"
      ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
      : { authorization: `Bearer ${key}` };
  const response = await fetch(`${base}/models`, { headers, signal: AbortSignal.timeout(12_000) });
  const text = await response.text();
  if (!response.ok) throw new Error(`${provider.label}: HTTP ${response.status} ${text.slice(0, 180)}`);
  const data = JSON.parse(text) as { data?: Array<{ id?: string }>; models?: Array<{ name?: string } | string> };
  const models = [
    ...(data.data ?? []).map((item) => item.id ?? ""),
    ...(data.models ?? []).map((item) => (typeof item === "string" ? item : item.name ?? "")),
  ]
    .map((model) => model.trim())
    .filter(Boolean);
  const unique = [...new Set(models)].sort((a, b) => a.localeCompare(b));
  if (unique.length === 0) throw new Error(`${provider.label}: the list is empty`);
  saveBrain({
    providers: brain.providers.map((item) => (item.id === id ? { ...item, models: unique } : item)),
  });
  return unique;
}

export interface ProbeResult {
  ok: boolean;
  provider: string;
  model: string;
  latencyMs: number;
  sample?: string;
  error?: string;
}

/** One tiny real completion — proves the key, the URL and the model together. */
export async function probeProvider(id: string, model?: string): Promise<ProbeResult> {
  const brain = loadBrain();
  const provider = brain.providers.find((item) => item.id === id);
  const started = Date.now();
  if (!provider) return { ok: false, provider: id, model: "", latencyMs: 0, error: "Unknown provider" };
  const target = model || provider.models[0] || "";
  const key = provider.keys[0];
  if (!provider.baseUrl || !key || !target) {
    return {
      ok: false,
      provider: provider.label,
      model: target,
      latencyMs: 0,
      error: !provider.baseUrl ? "No Base URL" : !key ? "No key" : "No model",
    };
  }
  const { OpenAICloudProvider } = await import("./providers/openai.js");
  const { AnthropicProvider } = await import("./providers/anthropic.js");
  const preset = { id: provider.id, label: provider.label, baseUrl: provider.baseUrl, api: provider.api, models: provider.models };
  const engine =
    provider.api === "anthropic"
      ? new AnthropicProvider(preset, provider.baseUrl, target, provider.keys)
      : new OpenAICloudProvider(preset, provider.baseUrl, target, provider.keys);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  let sample = "";
  try {
    for await (const chunk of engine.stream({
      messages: [
        { role: "system", content: "Reply with exactly one short word." },
        { role: "user", content: "ping" },
      ],
      tools: [],
      model: target,
      temperature: 0,
      signal: controller.signal,
    })) {
      if (chunk.type === "text") sample += chunk.text;
      if (sample.length > 60) break;
    }
    return {
      ok: true,
      provider: provider.label,
      model: target,
      latencyMs: Date.now() - started,
      sample: sample.trim().slice(0, 60),
    };
  } catch (error) {
    return {
      ok: false,
      provider: provider.label,
      model: target,
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message.slice(0, 300) : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
}

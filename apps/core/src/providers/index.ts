import { cpus, freemem, platform, arch, totalmem } from "node:os";
import {
  cloudPreset,
  type EngineStatus,
  type LocalModel,
  type Settings,
} from "@carbon/protocol";
import { brainCandidates, loadBrain } from "../brain.js";
import { AnthropicProvider, listAnthropicModels } from "./anthropic.js";
import { EchoProvider } from "./echo.js";
import { listLocalModels, OllamaProvider, recommendModel } from "./ollama.js";
import { listOpenAIModels, OpenAICloudProvider } from "./openai.js";
import { BrainProviderClient } from "./routed.js";
import type { Provider } from "./types.js";

export type { ChatMessage, Provider, ProviderChunk, ToolCall, ToolDefinition } from "./types.js";
export { EchoProvider } from "./echo.js";

const memoryGb = (bytes: number): number => Math.round((bytes / 1024 ** 3) * 10) / 10;

export function systemInfo(): EngineStatus["system"] {
  const processors = cpus();
  return {
    platform: platform(),
    arch: arch(),
    cpu: processors[0]?.model?.trim() || "CPU",
    cores: processors.length,
    memoryGb: memoryGb(totalmem()),
    freeMemoryGb: memoryGb(freemem()),
  };
}

function cloudProvider(settings: Settings): Provider {
  const { cloud } = settings.engine;
  const preset = cloudPreset(cloud.preset);
  return preset.api === "anthropic"
    ? new AnthropicProvider(preset, cloud.baseUrl || preset.baseUrl, cloud.model, cloud.keys)
    : new OpenAICloudProvider(preset, cloud.baseUrl || preset.baseUrl, cloud.model, cloud.keys);
}

function localModelChoice(
  models: LocalModel[],
  preferred: string,
  memoryBytes: number,
): { model: string; reason: string } {
  const recommended = recommendModel(models, memoryBytes);
  if (preferred && models.some((model) => model.name === preferred)) {
    return { model: preferred, reason: "Configured local model" };
  }
  if (recommended.model) {
    return {
      model: recommended.model.name,
      reason: preferred ? `Configured model is not installed — using ${recommended.model.name}` : recommended.reason,
    };
  }
  if (preferred) return { model: preferred, reason: "Configured local model (not verified)" };
  throw new Error("No Ollama model installed. Pull one from Settings or `ollama pull qwen2.5-coder:7b`.");
}

export async function resolveProvider(
  settings: Settings,
  pinned = "",
): Promise<{ provider: Provider; model: string; reason: string }> {
  const { engine } = settings;
  const cloudReady = engine.cloud.keys.length > 0 && Boolean(engine.cloud.model);

  if (engine.mode === "echo") {
    return { provider: new EchoProvider(), model: "carbon-echo", reason: "offline" };
  }

  // The brain (every configured cloud provider + key pool) leads unless the user
  // deliberately pinned a local-only run.
  if (engine.mode !== "local") {
    const brain = loadBrain();
    const candidates = brainCandidates(brain, pinned);
    if (candidates.length > 0) {
      return {
        provider: new BrainProviderClient(candidates),
        model: pinned || `${candidates[0]!.provider.id}:${candidates[0]!.model}`,
        reason: `brain · ${candidates.length} provider(s)`,
      };
    }
  }

  if (engine.mode === "cloud") {
    if (!cloudReady) throw new Error("Cloud is selected but no API key/model is configured.");
    return { provider: cloudProvider(settings), model: engine.cloud.model, reason: "cloud" };
  }

  if (engine.mode === "local" || engine.mode === "auto") {
    try {
      const models = await listLocalModels(engine.local.url, 1500);
      const choice = localModelChoice(models, engine.local.model, totalmem());
      return {
        provider: new OllamaProvider(engine.local.url, choice.model, engine.local.gpu),
        model: choice.model,
        reason: choice.reason,
      };
    } catch (error) {
      if (engine.mode === "local") {
        throw new Error(
          `Ollama is unreachable at ${engine.local.url}. ${error instanceof Error ? error.message : ""}`.trim(),
        );
      }
    }
  }

  if (cloudReady) {
    return { provider: cloudProvider(settings), model: engine.cloud.model, reason: "cloud fallback" };
  }
  return { provider: new EchoProvider(), model: "carbon-echo", reason: "auto-offline" };
}

export async function engineStatus(settings: Settings): Promise<EngineStatus> {
  const { engine } = settings;
  const memoryBytes = totalmem();
  let models: LocalModel[] = [];
  let reachable = false;
  let localError = "";
  try {
    models = await listLocalModels(engine.local.url, 1200);
    reachable = true;
  } catch (error) {
    localError = error instanceof Error ? error.message : String(error);
  }
  const recommendation = recommendModel(models, memoryBytes);
  const preferred = engine.local.model;
  const chosen = preferred && models.some((model) => model.name === preferred) ? preferred : recommendation.model?.name ?? "";
  const cloudReady = engine.cloud.keys.length > 0 && Boolean(engine.cloud.model);
  const preset = cloudPreset(engine.cloud.preset);

  const brain = loadBrain();
  const brainChain = brainCandidates(brain);
  const brainReady = engine.mode !== "local" && engine.mode !== "echo" ? brainChain.length : 0;

  let active: EngineStatus["active"];
  if (brainReady > 0) {
    active = {
      kind: "cloud",
      label: "Carbon Brain",
      model: `${brainChain[0]!.provider.label} · ${brainChain[0]!.model}`,
      reason: `${brainReady} provider(s) with failover`,
    };
  } else if (engine.mode === "echo") {
    active = { kind: "echo", label: "Local echo", model: "carbon-echo", reason: "Selected" };
  } else if (engine.mode === "cloud") {
    active = cloudReady
      ? { kind: "cloud", label: preset.label, model: engine.cloud.model, reason: "Selected" }
      : { kind: "echo", label: "Local echo", model: "carbon-echo", reason: "Cloud has no API key" };
  } else if (engine.mode === "local") {
    active = reachable
      ? { kind: "ollama", label: "Ollama", model: chosen, reason: "Selected" }
      : { kind: "echo", label: "Offline", model: "carbon-echo", reason: localError || "Ollama unreachable" };
  } else if (reachable) {
    active = { kind: "ollama", label: "Ollama", model: chosen, reason: "Auto · local first" };
  } else if (cloudReady) {
    active = { kind: "cloud", label: preset.label, model: engine.cloud.model, reason: "Auto · cloud fallback" };
  } else {
    active = { kind: "echo", label: "Local echo", model: "carbon-echo", reason: "Auto · nothing configured" };
  }

  return {
    mode: engine.mode,
    active,
    brain: {
      ready: brainChain.length,
      total: brain.providers.length,
      chain: brainChain.map((item) => `${item.provider.label} · ${item.model}`),
    },
    system: systemInfo(),
    local: {
      url: engine.local.url,
      reachable,
      models,
      recommended: recommendation.model?.name ?? null,
      reason: reachable ? recommendation.reason : localError || "Ollama unreachable",
    },
    cloud: { configured: cloudReady, preset: preset.id, model: engine.cloud.model, keyCount: engine.cloud.keys.length },
  };
}

export async function listCloudModels(settings: Settings): Promise<string[]> {
  const { cloud } = settings.engine;
  const preset = cloudPreset(cloud.preset);
  const key = cloud.keys[0];
  if (!key) throw new Error("Add an API key first.");
  return preset.api === "anthropic"
    ? listAnthropicModels(cloud.baseUrl || preset.baseUrl, key)
    : listOpenAIModels(cloud.baseUrl || preset.baseUrl, key, preset);
}
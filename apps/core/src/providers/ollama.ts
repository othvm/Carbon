import type { LocalModel } from "@carbon/protocol";
import type { Provider, ProviderChunk, ProviderRequest } from "./types.js";

interface TagsResponse {
  models?: Array<{
    name?: string;
    size?: number;
    details?: { family?: string; parameter_size?: string; quantization_level?: string };
  }>;
}

interface OllamaChunk {
  message?: {
    content?: string;
    tool_calls?: Array<{ function?: { name?: string; arguments?: unknown } }>;
  };
  done?: boolean;
  error?: string;
}

const normalize = (url: string): string => url.replace(/\/$/, "");

const modelCache = new Map<string, { at: number; models: LocalModel[] }>();

export async function listLocalModels(url: string, timeoutMs = 1500): Promise<LocalModel[]> {
  const key = normalize(url);
  const cached = modelCache.get(key);
  if (cached && Date.now() - cached.at < 10_000) return cached.models;
  const res = await fetch(`${key}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`Ollama ${res.status}`);
  const data = (await res.json()) as TagsResponse;
  const models = (data.models ?? [])
    .filter((model): model is { name: string } & typeof model => Boolean(model.name))
    .map<LocalModel>((model) => ({
      name: model.name,
      sizeBytes: model.size ?? 0,
      ...(model.details?.family ? { family: model.details.family } : {}),
      ...(model.details?.parameter_size ? { parameterSize: model.details.parameter_size } : {}),
      ...(model.details?.quantization_level ? { quantization: model.details.quantization_level } : {}),
    }))
    .sort((a, b) => b.sizeBytes - a.sizeBytes);
  modelCache.set(key, { at: Date.now(), models });
  return models;
}

const QUALITY: Array<[RegExp, number]> = [
  [/coder|code/i, 34],
  [/qwen3|qwen2\.5/i, 26],
  [/deepseek/i, 24],
  [/llama3\.3|llama4/i, 22],
  [/mistral|devstral|magistral/i, 16],
  [/gemma3/i, 10],
  [/70b|72b|32b|34b/i, 18],
  [/14b|13b|12b/i, 10],
];

/** Picks the strongest model that fits comfortably in RAM with room for the OS,
 *  Electron and the current session. Tool-capable coding families get a bonus. */
export function recommendModel(
  models: LocalModel[],
  memoryBytes: number,
): { model: LocalModel | null; reason: string } {
  if (models.length === 0) return { model: null, reason: "No local models installed" };
  const memoryGb = memoryBytes / 1024 ** 3;
  const budget = Math.max(2 * 1024 ** 3, memoryBytes * 0.5 - 2 * 1024 ** 3);
  const scored = models.map((model) => {
    const fits = model.sizeBytes === 0 || model.sizeBytes <= budget;
    const quality = QUALITY.reduce((sum, [pattern, bonus]) => (pattern.test(model.name) ? sum + bonus : sum), 0);
    const sizeFit = model.sizeBytes === 0 ? 0 : 1 - Math.abs(budget - model.sizeBytes) / budget;
    return { model, score: (fits ? 100 : 0) + quality + sizeFit * 20, fits };
  });
  scored.sort((a, b) => b.score - a.score);
  const winner = scored[0]!;
  if (winner.fits) {
    return {
      model: winner.model,
      reason: `Fits ${memoryGb.toFixed(0)}GB RAM — best balance of size, coding and tool use`,
    };
  }
  const smallest = [...models].sort((a, b) => a.sizeBytes - b.sizeBytes)[0]!;
  return { model: smallest, reason: `Not enough RAM for the larger models (${memoryGb.toFixed(0)}GB)` };
}

export class OllamaProvider implements Provider {
  id = "ollama";
  label = "Ollama";
  constructor(
    private readonly baseUrl: string,
    readonly model: string,
    /** Where the model's layers may live; 0 pins it to system RAM. */
    private readonly gpu: "auto" | "cpu" | "gpu" = "auto",
  ) {}

  async *stream(request: ProviderRequest): AsyncGenerator<ProviderChunk> {
    const body: Record<string, unknown> = {
      model: this.model,
      messages: request.messages,
      stream: true,
      options: {
        temperature: request.temperature,
        ...(this.gpu === "auto" ? {} : { num_gpu: this.gpu === "cpu" ? 0 : 999 }),
      },
    };
    if (request.tools.length > 0) body.tools = request.tools;

    const res = await fetch(`${normalize(this.baseUrl)}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: request.signal,
    });
    if (!res.ok || !res.body) {
      throw new Error(`Ollama ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        let chunk: OllamaChunk;
        try {
          chunk = JSON.parse(line) as OllamaChunk;
        } catch {
          continue;
        }
        if (chunk.error) throw new Error(chunk.error);
        if (chunk.message?.content) yield { type: "text", text: chunk.message.content };
        for (const call of chunk.message?.tool_calls ?? []) {
          const name = call.function?.name;
          if (!name) continue;
          let args = call.function?.arguments ?? {};
          if (typeof args === "string") {
            try {
              args = JSON.parse(args) as Record<string, unknown>;
            } catch {
              args = { raw: args };
            }
          }
          yield {
            type: "tool_call",
            call: { id: crypto.randomUUID(), name, args: args as Record<string, unknown> },
          };
        }
        if (chunk.done) return;
      }
    }
    yield { type: "done" };
  }
}
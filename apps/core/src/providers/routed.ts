import type { CloudPreset } from "@carbon/protocol";
import { AnthropicProvider } from "./anthropic.js";
import { OpenAICloudProvider } from "./openai.js";
import type { Provider, ProviderChunk, ProviderRequest } from "./types.js";
import type { Candidate } from "../brain.js";

const presetOf = (candidate: Candidate): CloudPreset => ({
  id: candidate.provider.id,
  label: candidate.provider.label,
  baseUrl: candidate.provider.baseUrl,
  api: candidate.provider.api,
  models: candidate.provider.models,
});

/**
 * One provider that speaks for the whole brain: it walks the candidate list
 * (best priority first) and fails over on its own. Failover only happens while
 * no text has been emitted, so the user never sees two half answers glued together.
 */
export class BrainProviderClient implements Provider {
  id = "brain";
  label = "Carbon Brain";
  model = "";

  constructor(private readonly candidates: Candidate[]) {
    this.model = candidates.map((item) => `${item.provider.label}·${item.model}`).join(" → ");
  }

  async *stream(request: ProviderRequest): AsyncGenerator<ProviderChunk> {
    if (this.candidates.length === 0) throw new Error("Carbon Brain: no provider is ready (missing key or Base URL).");
    const failures: string[] = [];
    for (const candidate of this.candidates) {
      const preset = presetOf(candidate);
      const engine =
        candidate.provider.api === "anthropic"
          ? new AnthropicProvider(preset, candidate.provider.baseUrl, candidate.model, candidate.provider.keys)
          : new OpenAICloudProvider(preset, candidate.provider.baseUrl, candidate.model, candidate.provider.keys);
      let emitted = false;
      try {
        for await (const chunk of engine.stream({ ...request, model: candidate.model })) {
          if (chunk.type === "text" && chunk.text) emitted = true;
          yield chunk;
        }
        this.model = `${candidate.provider.label} · ${candidate.model}`;
        return;
      } catch (error) {
        if (request.signal.aborted) throw error;
        if (emitted) throw error;
        failures.push(`${candidate.provider.label}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    throw new Error(`Carbon Brain: every provider failed — ${failures.join(" · ").slice(0, 600)}`);
  }
}

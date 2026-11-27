import type { CloudPreset } from "@carbon/protocol";
import type { ChatMessage, Provider, ProviderChunk, ProviderRequest, ToolCall } from "./types.js";

interface DeltaToolCall {
  index?: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

interface StreamPayload {
  choices?: Array<{
    delta?: { content?: string; tool_calls?: DeltaToolCall[] };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}

const trimBase = (url: string): string => url.replace(/\/$/, "");

function toOpenAIMessages(messages: ChatMessage[]): unknown[] {
  return messages
    .map((message) => {
      if (message.role === "tool") {
        return {
          role: "tool",
          tool_call_id: message.tool_call_id ?? message.tool_name ?? "tool",
          content: message.content,
        };
      }
      if (message.role === "assistant" && message.tool_calls?.length) {
        return {
          role: "assistant",
          content: message.content || null,
          tool_calls: message.tool_calls.map((call) => ({
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: JSON.stringify(call.args) },
          })),
        };
      }
      return { role: message.role, content: message.content };
    })
    .filter((message) => (message as { role?: string }).role !== "tool" || Boolean((message as { tool_call_id?: string }).tool_call_id));
}

function toOpenAITools(request: ProviderRequest): unknown[] {
  return request.tools.map((tool) => ({
    type: "function",
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }));
}

/** OpenAI-compatible streaming (OpenAI, Groq, OpenRouter, Gemini-compat, DeepSeek,
 *  Mistral, Together, xAI and any private gateway). Keys are tried in order. */
export class OpenAICloudProvider implements Provider {
  id = "cloud";
  label: string;
  readonly model: string;
  private readonly keys: string[];
  private readonly baseUrl: string;
  private readonly preset: CloudPreset;

  constructor(preset: CloudPreset, baseUrl: string, model: string, keys: string[]) {
    this.preset = preset;
    this.label = preset.label;
    this.baseUrl = trimBase(baseUrl || preset.baseUrl);
    this.model = model;
    this.keys = keys;
  }

  async *stream(request: ProviderRequest): AsyncGenerator<ProviderChunk> {
    if (this.keys.length === 0) throw new Error(`${this.label}: no API key configured`);
    let lastError: Error | null = null;
    for (const key of this.keys) {
      try {
        const response = await fetch(`${this.baseUrl}/chat/completions`, {
          method: "POST",
          headers: this.headers(key),
          body: JSON.stringify({
            model: request.model || this.model,
            messages: toOpenAIMessages(request.messages),
            stream: true,
            stream_options: { include_usage: true },
            temperature: request.temperature,
            ...(request.tools.length > 0 ? { tools: toOpenAITools(request), tool_choice: "auto" } : {}),
          }),
          signal: request.signal,
        });
        if (!response.ok || !response.body) {
          const detail = await response.text().catch(() => "");
          throw new Error(`${response.status} ${detail.slice(0, 240)}`);
        }
        yield* this.parse(response.body, request.signal);
        return;
      } catch (error) {
        if (request.signal.aborted) throw error;
        lastError = error instanceof Error ? error : new Error(String(error));
      }
    }
    throw new Error(`${this.label}: all ${this.keys.length} key(s) failed — ${lastError?.message ?? "unknown error"}`);
  }

  private headers(key: string): Record<string, string> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      authorization: `Bearer ${key}`,
    };
    if (this.preset.id === "openrouter") {
      headers["http-referer"] = "https://carbon.local";
      headers["x-title"] = "Carbon";
    }
    return headers;
  }

  private async *parse(body: ReadableStream<Uint8Array>, signal: AbortSignal): AsyncGenerator<ProviderChunk> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const calls = new Map<number, { id: string; name: string; args: string }>();

    while (true) {
      if (signal.aborted) return;
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r/g, "");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let chunk: StreamPayload;
        try {
          chunk = JSON.parse(payload) as StreamPayload;
        } catch {
          continue;
        }
        if (chunk.error?.message) throw new Error(chunk.error.message);
        if (chunk.usage && (chunk.usage.prompt_tokens || chunk.usage.completion_tokens)) {
          yield {
            type: "usage",
            usage: {
              inputTokens: chunk.usage.prompt_tokens ?? 0,
              outputTokens: chunk.usage.completion_tokens ?? 0,
            },
          };
        }
        const choice = chunk.choices?.[0];
        if (choice?.delta?.content) yield { type: "text", text: choice.delta.content };
        for (const part of choice?.delta?.tool_calls ?? []) {
          const index = part.index ?? 0;
          const current = calls.get(index) ?? { id: part.id ?? crypto.randomUUID(), name: "", args: "" };
          if (part.id) current.id = part.id;
          if (part.function?.name) current.name = part.function.name;
          if (part.function?.arguments) current.args += part.function.arguments;
          calls.set(index, current);
        }
      }
    }

    for (const call of calls.values()) {
      if (!call.name) continue;
      let args: Record<string, unknown> = {};
      try {
        args = call.args ? (JSON.parse(call.args) as Record<string, unknown>) : {};
      } catch {
        args = { raw: call.args };
      }
      const toolCall: ToolCall = { id: call.id, name: call.name, args };
      yield { type: "tool_call", call: toolCall };
    }
    yield { type: "done" };
  }
}

export async function listOpenAIModels(
  baseUrl: string,
  key: string,
  preset: CloudPreset,
): Promise<string[]> {
  const headers: Record<string, string> = { authorization: `Bearer ${key}` };
  if (preset.id === "openrouter") headers["http-referer"] = "https://carbon.local";
  const res = await fetch(`${trimBase(baseUrl || preset.baseUrl)}/models`, {
    headers,
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { data?: Array<{ id?: string }>; models?: Array<{ name?: string }> };
  return (data.data?.map((model) => model.id).filter((id): id is string => Boolean(id)) ??
    data.models?.map((model) => model.name).filter((id): id is string => Boolean(id)) ?? [])
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 400);
}
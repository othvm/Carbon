import type { CloudPreset } from "@carbon/protocol";
import type { ChatMessage, Provider, ProviderChunk, ProviderRequest } from "./types.js";

interface AnthropicEvent {
  type?: string;
  index?: number;
  message?: { usage?: { input_tokens?: number; output_tokens?: number } };
  usage?: { input_tokens?: number; output_tokens?: number };
  content_block?: { type?: string; id?: string; name?: string };
  delta?: { type?: string; text?: string; partial_json?: string };
  error?: { message?: string };
}

const trimBase = (url: string): string => url.replace(/\/$/, "");

interface Block {
  type: "text" | "tool_use" | "tool_result";
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: string;
}

export class AnthropicProvider implements Provider {
  id = "cloud";
  label: string;
  readonly model: string;

  constructor(
    private readonly preset: CloudPreset,
    private readonly baseUrl: string,
    model: string,
    private readonly keys: string[],
  ) {
    this.label = preset.label;
    this.model = model;
  }

  async *stream(request: ProviderRequest): AsyncGenerator<ProviderChunk> {
    if (this.keys.length === 0) throw new Error(`${this.label}: no API key configured`);

    const system = request.messages
      .filter((message) => message.role === "system")
      .map((message) => message.content)
      .join("\n\n");
    const messages = this.toMessages(request.messages.filter((message) => message.role !== "system"));

    let lastError: Error | null = null;
    for (const key of this.keys) {
      try {
        const response = await fetch(`${trimBase(this.baseUrl || this.preset.baseUrl)}/messages`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": key,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: request.model || this.model,
            system,
            messages,
            max_tokens: 4096,
            temperature: request.temperature,
            stream: true,
            ...(request.tools.length > 0
              ? {
                  tools: request.tools.map((tool) => ({
                    name: tool.name,
                    description: tool.description,
                    input_schema: tool.parameters,
                  })),
                }
              : {}),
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

  private toMessages(messages: ChatMessage[]): unknown[] {
    const out: Array<{ role: "user" | "assistant"; content: Block[] }> = [];
    for (const message of messages) {
      if (message.role === "tool") {
        out.push({
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: message.tool_call_id ?? message.tool_name ?? "tool",
              content: message.content,
            },
          ],
        });
        continue;
      }
      if (message.role === "assistant") {
        const blocks: Block[] = [];
        if (message.content) blocks.push({ type: "text", text: message.content });
        for (const call of message.tool_calls ?? []) {
          blocks.push({ type: "tool_use", id: call.id, name: call.name, input: call.args });
        }
        if (blocks.length === 0) continue;
        out.push({ role: "assistant", content: blocks });
        continue;
      }
      out.push({ role: "user", content: [{ type: "text", text: message.content }] });
    }
    return out;
  }

  private async *parse(body: ReadableStream<Uint8Array>, signal: AbortSignal): AsyncGenerator<ProviderChunk> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const calls = new Map<number, { id: string; name: string; json: string }>();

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
        if (!payload) continue;
        let event: AnthropicEvent;
        try {
          event = JSON.parse(payload) as AnthropicEvent;
        } catch {
          continue;
        }
        if (event.error?.message) throw new Error(event.error.message);
        const reported = event.type === "message_start" ? event.message?.usage : event.usage;
        if (reported && (reported.input_tokens || reported.output_tokens)) {
          yield {
            type: "usage",
            usage: { inputTokens: reported.input_tokens ?? 0, outputTokens: reported.output_tokens ?? 0 },
          };
        }
        const index = event.index ?? 0;
        if (event.type === "content_block_start" && event.content_block?.type === "tool_use") {
          calls.set(index, {
            id: event.content_block.id ?? crypto.randomUUID(),
            name: event.content_block.name ?? "",
            json: "",
          });
        } else if (event.type === "content_block_delta") {
          if (event.delta?.type === "text_delta" && event.delta.text) {
            yield { type: "text", text: event.delta.text };
          } else if (event.delta?.type === "input_json_delta" && event.delta.partial_json) {
            const current = calls.get(index);
            if (current) current.json += event.delta.partial_json;
          }
        } else if (event.type === "content_block_stop") {
          const current = calls.get(index);
          if (current?.name) {
            let args: Record<string, unknown> = {};
            try {
              args = current.json ? (JSON.parse(current.json) as Record<string, unknown>) : {};
            } catch {
              args = { raw: current.json };
            }
            yield { type: "tool_call", call: { id: current.id, name: current.name, args } };
            calls.delete(index);
          }
        }
      }
    }
    yield { type: "done" };
  }
}

export async function listAnthropicModels(baseUrl: string, key: string): Promise<string[]> {
  const res = await fetch(`${trimBase(baseUrl)}/models`, {
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { data?: Array<{ id?: string }> };
  return (data.data ?? [])
    .map((model) => model.id)
    .filter((id): id is string => Boolean(id))
    .sort((a, b) => a.localeCompare(b));
}
import { spawn } from 'node:child_process';
import type { Message, ToolDefinition, ToolCall, LLMResponse } from './types.js';

let inFlightEnsure: Promise<boolean> | null = null;

export interface OllamaClientConfig {
  baseUrl?: string;
  model?: string;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
}

export class OllamaClient {
  private baseUrl: string;
  private model: string;
  private temperature: number;
  private topP: number;
  private maxTokens: number;

  constructor(config?: OllamaClientConfig) {
    this.baseUrl = config?.baseUrl || process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434';
    this.model = config?.model || process.env.OLLAMA_MODEL || 'qwen2.5:7b';
    this.temperature = config?.temperature ?? 0.2;
    this.topP = config?.topP ?? 0.9;
    this.maxTokens = config?.maxTokens ?? 4096;
  }

  public getModel(): string {
    return this.model;
  }

  public setModel(model: string): void {
    this.model = model;
  }

  public async ping(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/api/version`);
      return res.ok;
    } catch {
      return false;
    }
  }

  public async listModels(): Promise<string[]> {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`);
      if (!res.ok) return [];
      const data = await res.json() as { models?: Array<{ name: string }> };
      return (data.models || []).map((m) => m.name);
    } catch {
      return [];
    }
  }

  public async warmup(keepAlive: string | number = process.env.OLLAMA_KEEP_ALIVE || '5m'): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          messages: [],
          keep_alive: keepAlive,
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  public async unload(): Promise<boolean> {
    return this.warmup(0);
  }

  /**
   * Ensure local Ollama daemon is running when a request actually needs inference.
   * Uses on-demand keep_alive (default 5m) unless explicitly overridden so GPU VRAM stays free when idle.
   */
  public async ensureRunning(timeoutMs = 15000, warmOnBoot = false): Promise<boolean> {
    if (inFlightEnsure) return inFlightEnsure;

    inFlightEnsure = (async () => {
      if (await this.ping()) {
        if (warmOnBoot) await this.warmup();
        return true;
      }

      try {
        const pythonw =
          process.env.PYTHONW_PATH ||
          'C:\\Users\\othman\\AppData\\Local\\Programs\\Python\\Python313\\pythonw.exe';
        if (process.platform === 'win32') {
          // Use pythonw CREATE_NO_WINDOW (0x08000000) so Windows 11 Terminal NEVER flashes
          const helper = `import subprocess; subprocess.Popen(['ollama','serve'], creationflags=0x08000000|0x00000008, close_fds=True)`;
          const child = spawn(pythonw, ['-c', helper], {
            detached: false,
            stdio: 'ignore',
            windowsHide: true,
          });
          child.on('error', () => {
            const fallback = spawn('ollama', ['serve'], {
              detached: true,
              stdio: 'ignore',
              windowsHide: true,
            });
            fallback.on('error', () => {});
            fallback.unref();
          });
        } else {
          const child = spawn('ollama', ['serve'], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
          });
          child.on('error', () => {});
          child.unref();
        }
      } catch {
        return false;
      }

      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await this.ping()) {
          if (warmOnBoot) await this.warmup();
          return true;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    })();

    try {
      return await inFlightEnsure;
    } finally {
      inFlightEnsure = null;
    }
  }

  public async chat(
    messages: Message[],
    tools?: ToolDefinition[],
    onToken?: (token: string) => void
  ): Promise<LLMResponse> {
    const startTime = Date.now();

    const formattedMessages = messages.map((m) => {
      const msg: any = { role: m.role, content: m.content || '' };
      if (m.tool_calls && m.tool_calls.length > 0) {
        msg.tool_calls = m.tool_calls;
      }
      return msg;
    });

    const keepAlive = process.env.OLLAMA_KEEP_ALIVE || '5m';
    const body: Record<string, any> = {
      model: this.model,
      messages: formattedMessages,
      stream: Boolean(onToken),
      keep_alive: keepAlive,
      options: {
        temperature: this.temperature,
        top_p: this.topP,
        num_predict: this.maxTokens,
        num_ctx: Number(process.env.OLLAMA_NUM_CTX) || 8192,
      },
    };

    if (tools && tools.length > 0) {
      body.tools = tools;
    }

    if (inFlightEnsure) {
      await inFlightEnsure.catch(() => false);
    }

    const executeRequest = async (): Promise<Response> => {
      return fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    };

    try {
      let response: Response;
      try {
        response = await executeRequest();
      } catch (connErr: any) {
        const booted = await this.ensureRunning();
        if (!booted) throw connErr;
        response = await executeRequest();
      }

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Ollama API error (${response.status}): ${errorText}`);
      }

      if (onToken && response.body) {
        return await this.handleStream(response.body, onToken, startTime);
      } else {
        const data = (await response.json()) as any;
        const latencyMs = Date.now() - startTime;
        const message = data.message || {};
        const toolCalls: ToolCall[] = [];

        if (Array.isArray(message.tool_calls)) {
          for (const tc of message.tool_calls) {
            const fn = tc.function || {};
            let args: Record<string, any> = {};
            if (typeof fn.arguments === 'string') {
              try {
                args = JSON.parse(fn.arguments || '{}');
              } catch {
                args = {};
              }
            } else {
              args = fn.arguments || {};
            }
            toolCalls.push({
              id: tc.id || `call_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
              name: fn.name,
              arguments: args,
            });
          }
        }

        return {
          content: message.content || '',
          toolCalls,
          promptTokens: data.prompt_eval_count,
          completionTokens: data.eval_count,
          latencyMs,
        };
      }
    } catch (err: any) {
      throw new Error(`[OllamaClient] Failed inference with model ${this.model}: ${err.message}`);
    }
  }

  private async handleStream(
    body: ReadableStream<Uint8Array>,
    onToken: (token: string) => void,
    startTime: number
  ): Promise<LLMResponse> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let accumulatedContent = '';
    const toolCalls: ToolCall[] = [];
    let promptTokens = 0;
    let completionTokens = 0;
    let buffer = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;

          try {
            const chunk = JSON.parse(trimmed);
            const delta = chunk.message?.content || '';
            if (delta) {
              accumulatedContent += delta;
              onToken(delta);
            }

            if (chunk.message?.tool_calls) {
              for (const tc of chunk.message.tool_calls) {
                const fn = tc.function || {};
                const args = typeof fn.arguments === 'string' ? JSON.parse(fn.arguments || '{}') : fn.arguments || {};
                toolCalls.push({
                  id: tc.id || `call_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
                  name: fn.name,
                  arguments: args,
                });
              }
            }

            if (chunk.prompt_eval_count) promptTokens = chunk.prompt_eval_count;
            if (chunk.eval_count) completionTokens = chunk.eval_count;
          } catch {
            // Ignore incomplete chunks
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    return {
      content: accumulatedContent,
      toolCalls,
      promptTokens,
      completionTokens,
      latencyMs: Date.now() - startTime,
    };
  }
}

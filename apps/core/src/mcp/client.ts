import { spawn, type ChildProcess } from "node:child_process";
import type { McpServerDef, McpToolInfo } from "./types.js";

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

const PROTOCOL = "2025-06-18";

/** Minimal, dependency-free MCP client: newline-delimited JSON-RPC over stdio,
 *  or JSON/SSE over streamable HTTP. */
export class McpClient {
  private child?: ChildProcess;
  private buffer = "";
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private ready = false;
  readonly tools: McpToolInfo[] = [];

  constructor(readonly def: McpServerDef) {}

  get connected(): boolean {
    return this.ready;
  }

  private get http(): boolean {
    return !this.def.command && Boolean(this.def.url);
  }

  async connect(): Promise<void> {
    if (this.http) {
      await this.send("initialize", this.initializeParams());
      this.ready = true;
      await this.refreshTools();
      return;
    }
    if (!this.def.command) throw new Error(`${this.def.name}: no command or url`);

    await new Promise<void>((resolve, reject) => {
      const isWin = process.platform === "win32";
      const child = spawn(this.def.command!, this.def.args ?? [], {
        env: { ...process.env, ...(this.def.env ?? {}) },
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        shell: isWin,
      });
      this.child = child;
      const timer = setTimeout(() => reject(new Error(`${this.def.name}: did not start within 20 seconds`)), 20_000);
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(new Error(`${this.def.name}: ${error.message}`));
      });
      child.on("close", (code) => {
        this.ready = false;
        for (const [id, entry] of this.pending) {
          clearTimeout(entry.timer);
          entry.reject(new Error(`${this.def.name}: process exited (${code ?? 0})`));
          this.pending.delete(id);
        }
      });
      child.stdout?.on("data", (chunk: Buffer) => this.consume(chunk.toString("utf8")));
      child.stderr?.on("data", () => undefined);
      this.send("initialize", this.initializeParams())
        .then(async () => {
          clearTimeout(timer);
          this.write({ jsonrpc: "2.0", method: "notifications/initialized" });
          this.ready = true;
          await this.refreshTools();
          resolve();
        })
        .catch((error) => {
          clearTimeout(timer);
          reject(error instanceof Error ? error : new Error(String(error)));
        });
    });
  }

  private initializeParams(): Record<string, unknown> {
    return {
      protocolVersion: PROTOCOL,
      capabilities: { tools: {} },
      clientInfo: { name: "Carbon", version: "0.1.0" },
    };
  }

  private consume(chunk: string): void {
    this.buffer += chunk;
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const message = JSON.parse(trimmed) as {
          id?: number | string | null;
          result?: unknown;
          error?: { message?: string };
        };
        if (typeof message.id === "number" && this.pending.has(message.id)) {
          const entry = this.pending.get(message.id)!;
          clearTimeout(entry.timer);
          this.pending.delete(message.id);
          if (message.error) entry.reject(new Error(message.error.message ?? "MCP error"));
          else entry.resolve(message.result);
        }
      } catch {
        /* ignore non-JSON log lines */
      }
    }
  }

  private write(payload: Record<string, unknown>): void {
    if (!this.child?.stdin?.writable) throw new Error(`${this.def.name}: stdin is unavailable`);
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private async send(method: string, params?: Record<string, unknown>): Promise<unknown> {
    const id = this.nextId++;
    if (this.http) {
      const response = await fetch(this.def.url!, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(this.def.headers ?? {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        signal: AbortSignal.timeout(60_000),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`${this.def.name}: HTTP ${response.status}`);
      if (response.headers.get("content-type")?.includes("text/event-stream")) {
        for (const line of text.split(/\r?\n/)) {
          if (!line.startsWith("data:")) continue;
          try {
            const event = JSON.parse(line.slice(5).trim()) as {
              id?: number;
              result?: unknown;
              error?: { message?: string };
            };
            if (event.id === id) {
              if (event.error) throw new Error(event.error.message ?? "MCP error");
              return event.result;
            }
          } catch {
            /* keep scanning */
          }
        }
        throw new Error(`${this.def.name}: no JSON-RPC response`);
      }
      const parsed = JSON.parse(text) as { result?: unknown; error?: { message?: string } };
      if (parsed.error) throw new Error(parsed.error.message ?? "MCP error");
      return parsed.result;
    }

    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`${this.def.name}: ${method} timed out`));
      }, 60_000);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.write({ jsonrpc: "2.0", id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private async refreshTools(): Promise<void> {
    const result = (await this.send("tools/list")) as { tools?: McpToolInfo[] } | undefined;
    this.tools.length = 0;
    this.tools.push(...(result?.tools ?? []));
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<string> {
    const result = (await this.send("tools/call", { name, arguments: args })) as
      | { content?: Array<{ type?: string; text?: string }>; isError?: boolean }
      | undefined;
    const text = (result?.content ?? [])
      .map((item) => item.text ?? "")
      .filter(Boolean)
      .join("\n");
    if (result?.isError) throw new Error(text || `${this.def.name}/${name} failed`);
    return text || JSON.stringify(result ?? {});
  }

  close(): void {
    this.ready = false;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(`${this.def.name}: disconnected`));
    }
    this.pending.clear();
    if (this.child) {
      this.child.kill();
      this.child = undefined;
    }
  }
}

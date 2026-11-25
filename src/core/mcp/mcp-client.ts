import { spawn, type ChildProcess } from 'node:child_process';
import type { JsonRpcRequest, JsonRpcResponse, McpTool, McpServerConfig } from './mcp-types.js';
import { sanitizedChildEnv } from '../security/env.js';
import { storagePath } from '../config/paths.js';

/** Newest first; the server picks what it supports. */
export const MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
export const MCP_PROTOCOL_LATEST = MCP_PROTOCOL_VERSIONS[0];

export function negotiateProtocolVersion(requested?: unknown): string {
  const value = typeof requested === 'string' ? requested : '';
  return (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(value) ? value : MCP_PROTOCOL_LATEST;
}

function initializeParams(): Record<string, any> {
  return {
    protocolVersion: MCP_PROTOCOL_LATEST,
    capabilities: { tools: {} },
    clientInfo: { name: 'Carbon', version: '1.0.0' },
  };
}

export class McpClient {
  private config: McpServerConfig;
  private process?: ChildProcess;
  private nextId = 1;
  private pendingRequests = new Map<string | number, { resolve: (res: any) => void; reject: (err: any) => void }>();
  private buffer = '';
  private initialized = false;

  constructor(config: McpServerConfig) {
    this.config = config;
  }

  public isConnected(): boolean {
    return this.initialized;
  }

  public async connect(): Promise<void> {
    if (this.config.transport === 'http' || (!this.config.command && this.config.url)) {
      await this.sendRequest('initialize', initializeParams());
      this.initialized = true;
      return;
    }

    if (!this.config.command) {
      throw new Error(`MCP server "${this.config.name}" requires either command (stdio) or url (http).`);
    }

    return new Promise((resolve, reject) => {
      try {
        this.process = spawn(this.config.command!, this.config.args || [], {
          // Third-party MCP servers must not inherit Carbon's secrets.
          env: sanitizedChildEnv(this.config.env || {}),
          cwd: storagePath('mcp-servers'),
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
        });

        this.process.stdout?.on('data', (chunk) => {
          this.handleData(chunk.toString('utf-8'));
        });

        this.process.stderr?.on('data', () => {});

        this.process.on('error', (err) => {
          reject(new Error(`Failed to spawn MCP server ${this.config.name}: ${err.message}`));
        });

        this.process.on('close', () => {
          this.cleanup();
        });

        this.sendRequest('initialize', initializeParams())
          .then(() => {
            this.initialized = true;
            // Send MCP initialized notification cleanly (ignore no-id response)
            if (this.process?.stdin?.writable) {
              this.process.stdin.write(
                JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n'
              );
            }
            resolve();
          })
          .catch(reject);
      } catch (err) {
        reject(err);
      }
    });
  }

  private handleData(chunk: string): void {
    this.buffer += chunk;
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() || '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const msg = JSON.parse(trimmed) as JsonRpcResponse;
        if (msg.id !== undefined && msg.id !== null && this.pendingRequests.has(msg.id)) {
          const handler = this.pendingRequests.get(msg.id)!;
          this.pendingRequests.delete(msg.id);
          if (msg.error) {
            handler.reject(new Error(msg.error.message));
          } else {
            handler.resolve(msg.result);
          }
        }
      } catch {}
    }
  }

  private async sendRequest(method: string, params?: Record<string, any>): Promise<any> {
    const id = this.nextId++;
    const req: JsonRpcRequest = { jsonrpc: '2.0', id, method, params };

    if (this.config.transport === 'http' || (!this.config.command && this.config.url)) {
      const resp = await fetch(this.config.url!, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.config.headers || {}),
        },
        body: JSON.stringify(req),
        signal: AbortSignal.timeout(20000),
      });
      const json = (await resp.json()) as JsonRpcResponse;
      if (json.error) throw new Error(json.error.message);
      return json.result;
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingRequests.has(id)) {
          this.pendingRequests.delete(id);
          reject(new Error(`MCP request "${method}" timed out for ${this.config.name}`));
        }
      }, 20000);

      this.pendingRequests.set(id, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      if (!this.process?.stdin?.writable) {
        clearTimeout(timer);
        this.pendingRequests.delete(id);
        return reject(new Error(`MCP server ${this.config.name} stdin is not writable`));
      }
      this.process.stdin.write(JSON.stringify(req) + '\n');
    });
  }

  public async listTools(): Promise<McpTool[]> {
    if (!this.initialized) throw new Error('MCP client is not initialized');
    const result = await this.sendRequest('tools/list');
    return (result?.tools || []) as McpTool[];
  }

  public async callTool(name: string, args: Record<string, any>): Promise<any> {
    if (!this.initialized) throw new Error('MCP client is not initialized');
    return await this.sendRequest('tools/call', { name, arguments: args });
  }

  public disconnect(): void {
    this.cleanup();
    if (this.process) {
      this.process.kill();
      this.process = undefined;
    }
  }

  private cleanup(): void {
    for (const { reject } of this.pendingRequests.values()) {
      reject(new Error(`MCP server ${this.config.name} disconnected`));
    }
    this.pendingRequests.clear();
    this.initialized = false;
  }
}

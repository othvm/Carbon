import * as fs from 'node:fs';
import * as path from 'node:path';
import type { McpServerConfig, McpTool } from './mcp-types.js';
import { McpClient } from './mcp-client.js';
import { SkillRegistry } from '../skills-engine/skill-registry.js';
import type { ToolDefinition } from '../llm/types.js';
import { ensureDir, storagePath, writeFileAtomic } from '../config/paths.js';

export class McpManager {
  private static instance: McpManager;
  private configPath: string;
  private customServersDir: string;
  private clients = new Map<string, McpClient>();
  private serverTools = new Map<string, McpTool[]>();

  private constructor() {
    this.configPath = storagePath('mcp_servers.json');
    this.customServersDir = ensureDir(storagePath('mcp-servers'));
    this.ensureConfigFile();
  }

  public static getInstance(): McpManager {
    if (!McpManager.instance) {
      McpManager.instance = new McpManager();
    }
    return McpManager.instance;
  }

  private ensureConfigFile(): void {
    if (!fs.existsSync(this.configPath)) {
      fs.writeFileSync(this.configPath, JSON.stringify({ servers: [] }, null, 2), 'utf-8');
    }
  }

  private readConfigs(): McpServerConfig[] {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.configPath, 'utf-8')) as { servers?: McpServerConfig[] };
      return Array.isArray(parsed.servers) ? parsed.servers : [];
    } catch (err: any) {
      console.error(`[McpManager] Could not read ${this.configPath}: ${err.message}`);
      return [];
    }
  }

  private writeConfigs(servers: McpServerConfig[]): void {
    writeFileAtomic(this.configPath, JSON.stringify({ servers }, null, 2), 0o600);
  }

  public async connectServer(config: McpServerConfig): Promise<{ connected: boolean; tools: McpTool[]; error?: string }> {
    const prev = this.clients.get(config.name);
    if (prev) {
      prev.disconnect();
      this.clients.delete(config.name);
    }

    try {
      const client = new McpClient(config);
      await client.connect();
      this.clients.set(config.name, client);

      const mcpTools = await client.listTools();
      this.serverTools.set(config.name, mcpTools);

      const safeServerId = config.name.replace(/[^a-zA-Z0-9_-]/g, '_');
      const toolDefs: ToolDefinition[] = mcpTools.map((mt) => ({
        type: 'function',
        function: {
          name: `mcp_${safeServerId}_${mt.name}`,
          description: `[MCP: ${config.name}] ${mt.description || ''}`,
          parameters: {
            type: 'object',
            properties: mt.inputSchema?.properties || {},
            required: mt.inputSchema?.required || [],
          },
        },
      }));

      if (toolDefs.length > 0) {
        SkillRegistry.getInstance().registerSkill({
          name: `mcp-${config.name}`,
          displayName: `MCP: ${config.name}`,
          description: config.description || `External tools powered by MCP server ${config.name}`,
          triggers: [config.name, ...mcpTools.map((t) => t.name)],
          tools: toolDefs,
          handler: async (toolName, args) => {
            const prefix = `mcp_${safeServerId}_`;
            const targetTool = toolName.startsWith(prefix) ? toolName.slice(prefix.length) : toolName;
            return await client.callTool(targetTool, args);
          },
        });
      }

      return { connected: true, tools: mcpTools };
    } catch (err: any) {
      return { connected: false, tools: [], error: err.message };
    }
  }

  public async addAndConnectServer(config: McpServerConfig): Promise<{ connected: boolean; tools: McpTool[]; error?: string }> {
    const servers = this.readConfigs().filter((s) => s.name !== config.name);
    servers.push(config);
    this.writeConfigs(servers);
    return await this.connectServer(config);
  }

  public removeServer(name: string): boolean {
    const client = this.clients.get(name);
    if (client) {
      client.disconnect();
      this.clients.delete(name);
    }
    this.serverTools.delete(name);
    const before = this.readConfigs();
    const after = before.filter((s) => s.name !== name);
    this.writeConfigs(after);
    return after.length < before.length;
  }

  public async callServerTool(serverName: string, toolName: string, args: Record<string, any>): Promise<any> {
    const client = this.clients.get(serverName);
    if (!client) throw new Error(`MCP server "${serverName}" is not connected.`);
    return await client.callTool(toolName, args);
  }

  public listStatus(): Array<{
    name: string;
    transport: string;
    connected: boolean;
    disabled: boolean;
    tools: string[];
  }> {
    const configs = this.readConfigs();
    return configs.map((c) => {
      const client = this.clients.get(c.name);
      return {
        name: c.name,
        transport: c.transport || (c.url ? 'http' : 'stdio'),
        connected: Boolean(client?.isConnected()),
        disabled: Boolean(c.disabled),
        tools: (this.serverTools.get(c.name) || []).map((t) => t.name),
      };
    });
  }

  public getCustomServersDir(): string {
    return this.customServersDir;
  }

  public async initializeAll(): Promise<number> {
    const servers = this.readConfigs();
    let totalTools = 0;

    for (const s of servers) {
      if (s.disabled) continue;
      const res = await this.connectServer(s);
      if (res.connected) {
        totalTools += res.tools.length;
      } else if (res.error) {
        console.error(`[McpManager] Failed initializing MCP server ${s.name}:`, res.error);
      }
    }

    return totalTools;
  }

  public shutdownAll(): void {
    for (const client of this.clients.values()) {
      client.disconnect();
    }
    this.clients.clear();
  }
}

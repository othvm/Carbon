import * as readline from 'node:readline';
import type { JsonRpcRequest, JsonRpcResponse } from './mcp-types.js';
import { SkillRegistry } from '../skills-engine/skill-registry.js';
import { SkillLoader } from '../skills-engine/skill-loader.js';
import { MEMORY_TOOLS } from '../memory/memory-tools.js';
import { PermissionGatekeeper } from '../security/permissions.js';
import { negotiateProtocolVersion } from './mcp-client.js';

/**
 * Universal Bidirectional MCP Server (JSON-RPC 2.0 over stdio or HTTP POST /mcp)
 * Exposes all Carbon skills, cognitive memory, and workspace tools cleanly to ANY
 * external IDE/Agent/Client (Cursor, Claude Desktop, VS Code, Windsurf, Antigravity, n8n...).
 */
export class CarbonMcpServer {
  private static instance: CarbonMcpServer;
  private registry = SkillRegistry.getInstance();
  private gatekeeper = PermissionGatekeeper.getInstance();

  public static getInstance(): CarbonMcpServer {
    if (!CarbonMcpServer.instance) {
      CarbonMcpServer.instance = new CarbonMcpServer();
    }
    return CarbonMcpServer.instance;
  }

  private getExposedTools() {
    const coreTools = [
      ...MEMORY_TOOLS,
      {
        type: 'function' as const,
        function: {
          name: 'workspace_run_command',
          description: 'Run a shell/CLI command cleanly inside Carbon workspace.',
          parameters: {
            type: 'object',
            properties: {
              command: { type: 'string' },
            },
            required: ['command'],
          },
        },
      },
      {
        type: 'function' as const,
        function: {
          name: 'workspace_run_python',
          description: 'Execute a Python 3.13 script via Carbon runtime.',
          parameters: {
            type: 'object',
            properties: { code: { type: 'string' } },
            required: ['code'],
          },
        },
      },
    ];

    const skillTools = this.registry
      .getAllSkills()
      .filter((s) => !s.name.startsWith('mcp-'))
      .flatMap((s) => s.tools);

    return [...coreTools, ...skillTools].map((t) => ({
      name: t.function.name,
      description: t.function.description,
      inputSchema: {
        type: 'object' as const,
        properties: t.function.parameters?.properties || {},
        required: t.function.parameters?.required || [],
      },
    }));
  }

  private async executeTool(name: string, args: Record<string, any>): Promise<any> {
    const security = this.gatekeeper.evaluate(name, args, {
      origin: 'agent',
      // A stdio MCP client cannot answer an approval prompt; report instead of
      // leaving an orphaned question in the Hub.
      suppressApproval: true,
    });
    if (security.decision === 'deny') {
      throw new Error(security.reason || 'Blocked by security policy');
    }
    if (security.decision === 'ask') {
      throw new Error(
        `${security.reason} Approve it from Carbon Hub (Security panel) or raise the security level, then call the tool again.`
      );
    }

    return await this.registry.executeTool(name, args);
  }

  public async handleJsonRpc(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const id = req.id ?? null;

    if (req.method === 'notifications/initialized') {
      return null;
    }

    if (req.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: negotiateProtocolVersion(req.params?.protocolVersion),
          capabilities: { tools: {} },
          serverInfo: { name: 'carbon-mcp-server', version: '1.0.0' },
        },
      };
    }

    if (req.method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (req.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: this.getExposedTools() },
      };
    }

    if (req.method === 'tools/call') {
      try {
        const toolName = String(req.params?.name || '');
        const toolArgs = (req.params?.arguments as Record<string, any>) || {};
        const output = await this.executeTool(toolName, toolArgs);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: typeof output === 'string' ? output : JSON.stringify(output, null, 2),
              },
            ],
          },
        };
      } catch (err: any) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32000, message: err.message || String(err) },
        };
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    };
  }

  public async startStdio(): Promise<void> {
    await new SkillLoader().loadAllSkills();
    const rl = readline.createInterface({ input: process.stdin, terminal: false });
    rl.on('line', async (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const req = JSON.parse(trimmed) as JsonRpcRequest;
        const resp = await this.handleJsonRpc(req);
        if (resp) {
          process.stdout.write(JSON.stringify(resp) + '\n');
        }
      } catch (err: any) {
        process.stdout.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: `Parse error: ${err.message}` },
          }) + '\n'
        );
      }
    });
  }
}

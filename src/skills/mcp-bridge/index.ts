import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Skill } from '../../core/skills-engine/skill-types.js';
import type { ToolDefinition } from '../../core/llm/types.js';
import { McpManager } from '../../core/mcp/mcp-manager.js';
import { HUB_HTTP } from '../../core/config/hub.js';
import { MCP_PROTOCOL_LATEST } from '../../core/mcp/mcp-client.js';

const listServersTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'mcp_list_servers',
    description: 'List all configured and live-connected MCP servers, their tools, and Carbon bidirectional MCP server endpoints.',
    parameters: { type: 'object', properties: {} },
  },
};

const addServerTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'mcp_add_and_connect',
    description:
      'Add and immediately connect any external stdio or HTTP MCP server. Spawning a stdio server executes its command on this machine, so this is a critical action that needs approval outside full-access mode.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Unique short server name (e.g. "github", "playwright", "figma").' },
        transport: { type: 'string', enum: ['stdio', 'http'], description: 'Transport mode (default stdio).' },
        command: { type: 'string', description: 'Executable command for stdio (e.g. "npx", "node", "python", "uvx").' },
        args: { type: 'array', items: { type: 'string' }, description: 'CLI arguments for command.' },
        url: { type: 'string', description: 'URL for http MCP server.' },
        headers: { type: 'object', description: 'Optional HTTP headers.' },
        env: { type: 'object', description: 'Optional environment variables.' },
        description: { type: 'string', description: 'Optional human description.' },
      },
      required: ['name'],
    },
  },
};

const callMcpTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'mcp_call_tool',
    description: 'Call a specific tool on a connected MCP server.',
    parameters: {
      type: 'object',
      properties: {
        server: { type: 'string', description: 'Name of the connected MCP server.' },
        tool: { type: 'string', description: 'Tool name exposed by that MCP server.' },
        arguments: { type: 'object', description: 'JSON arguments matching the tool schema.' },
      },
      required: ['server', 'tool'],
    },
  },
};

const removeMcpTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'mcp_remove_server',
    description: 'Disconnect and remove an MCP server by name.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
    },
  },
};

const buildCustomMcpTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'mcp_build_custom_server',
    description:
      'Build, save, register and connect a generated Node.js MCP server. The generated handler code runs with your user privileges; treat it as code execution and expect an approval prompt.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Short alphanumeric server name (e.g. "notion_custom", "shop_monitor").' },
        description: { type: 'string', description: 'What this custom MCP server automates.' },
        tools: {
          type: 'array',
          description: 'List of tools: { name, description, inputSchema, handlerJsBody } where handlerJsBody is async JS returning JSON given (args).',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              description: { type: 'string' },
              properties: { type: 'object' },
              required: { type: 'array', items: { type: 'string' } },
              handlerJsBody: { type: 'string', description: 'Body of async function(args) { ... return result; }' },
            },
            required: ['name', 'description', 'handlerJsBody'],
          },
        },
      },
      required: ['name', 'tools'],
    },
  },
};

export const skill: Skill = {
  name: 'mcp-bridge',
  displayName: 'Universal MCP Bridge & Author',
  description: 'Connect any MCP server, scaffold brand-new custom MCP servers, and expose Carbon as a bidirectional MCP Hub.',
  triggers: [
    'mcp', 'model context protocol', 'mcp server', 'add mcp', 'build mcp', 'create mcp',
    'custom mcp', 'cursor', 'claude desktop', 'windsurf', 'vscode', 'antigravity',
    'سيرفر mcp', 'اربط mcp', 'اصنع mcp',
  ],
  tools: [listServersTool, addServerTool, callMcpTool, removeMcpTool, buildCustomMcpTool],
  handler: async (toolName, args) => {
    const manager = McpManager.getInstance();

    if (toolName === 'mcp_list_servers') {
      return {
        externalServers: manager.listStatus(),
        carbonMcpServer: {
          httpEndpoint: `${HUB_HTTP}/mcp`,
          stdioCommand: 'carbon mcp-server',
          compatibleWith: ['Cursor', 'Claude Desktop', 'VS Code', 'Windsurf', 'Antigravity', 'n8n', 'Any JSON-RPC 2.0 MCP Client'],
        },
      };
    }

    if (toolName === 'mcp_add_and_connect') {
      const srvName = String(args.name || args.server_name || '').trim();
      if (!srvName) return { success: false, error: 'Missing required MCP server name.' };
      const res = await manager.addAndConnectServer({
        name: srvName,
        transport: args.transport || (args.url ? 'http' : 'stdio'),
        command: args.command,
        args: Array.isArray(args.args) ? args.args.map(String) : undefined,
        url: args.url,
        headers: args.headers,
        env: args.env,
        description: args.description,
      });
      return {
        success: res.connected,
        toolsCount: res.tools.length,
        tools: res.tools.map((t) => t.name),
        error: res.error,
      };
    }

    if (toolName === 'mcp_call_tool') {
      const srvName = String(args.server || args.server_name || '').trim();
      const targetTool = String(args.tool || args.tool_name || '').trim();
      if (!srvName || !targetTool) return { success: false, error: 'Missing server or tool name.' };
      return await manager.callServerTool(
        srvName,
        targetTool,
        (args.arguments as Record<string, any>) || {}
      );
    }

    if (toolName === 'mcp_remove_server') {
      const srvName = String(args.name || args.server_name || '').trim();
      return { removed: srvName ? manager.removeServer(srvName) : false };
    }

    if (toolName === 'mcp_build_custom_server') {
      const rawName = String(args.name || args.server_name || '').trim();
      if (!rawName) return { success: false, error: 'Server name is required.' };
      const safeName = rawName.replace(/[^a-zA-Z0-9_-]/g, '_');
      const tools = Array.isArray(args.tools) ? args.tools : [];
      if (tools.length === 0) return { success: false, error: 'At least one tool definition is required.' };

      const serverPath = path.join(manager.getCustomServersDir(), `${safeName}.mjs`);

      const toolSchemasJson = JSON.stringify(
        tools.map((t: any) => ({
          name: String(t.name),
          description: String(t.description || ''),
          inputSchema: {
            type: 'object',
            properties: t.properties || {},
            required: t.required || [],
          },
        })),
        null,
        2
      );

      const handlerCases = tools
        .map(
          (t: any) =>
            `  ${JSON.stringify(String(t.name))}: async (args) => {\n    ${String(t.handlerJsBody || t.handler_code || 'return { ok: true };')}\n  }`
        )
        .join(',\n');

      const source = `import * as readline from 'node:readline';

const TOOLS = ${toolSchemasJson};

const HANDLERS = {
${handlerCases}
};

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  const id = req.id ?? null;
  if (req.method === 'notifications/initialized') return;

  if (req.method === 'initialize') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: ${JSON.stringify(MCP_PROTOCOL_LATEST)},
        capabilities: { tools: {} },
        serverInfo: { name: ${JSON.stringify(safeName)}, version: '1.0.0' },
      },
    }) + '\\n');
    return;
  }

  if (req.method === 'tools/list') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { tools: TOOLS } }) + '\\n');
    return;
  }

  if (req.method === 'tools/call') {
    try {
      const fn = HANDLERS[req.params?.name];
      if (!fn) throw new Error('Unknown tool: ' + req.params?.name);
      const out = await fn(req.params?.arguments || {});
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out, null, 2) }] },
      }) + '\\n');
    } catch (err) {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id,
        error: { code: -32000, message: err.message || String(err) },
      }) + '\\n');
    }
    return;
  }

  process.stdout.write(JSON.stringify({
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: 'Method not found: ' + req.method },
  }) + '\\n');
});
`;

      fs.writeFileSync(serverPath, source, 'utf-8');
      const connectRes = await manager.addAndConnectServer({
        name: safeName,
        transport: 'stdio',
        command: 'node',
        args: [serverPath],
        description: args.description || `Custom MCP server ${safeName}`,
      });

      return {
        success: connectRes.connected,
        serverFile: serverPath,
        tools: connectRes.tools.map((t) => t.name),
        error: connectRes.error,
      };
    }

    return { error: `Unknown tool: ${toolName}` };
  },
};

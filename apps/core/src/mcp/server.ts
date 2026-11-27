import * as readline from "node:readline";
import { config } from "../config.js";
import { INTEGRATION_TOOLS } from "../integrations.js";
import { TOOLS, type ToolSpec } from "../tools.js";

/** Carbon as an MCP server: exposes the real workspace + integration tools over
 *  stdio so Claude Code, Codex and Antigravity can drive Carbon's capabilities. */

interface JsonRpc {
  jsonrpc: "2.0";
  id?: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

const write = (payload: unknown): void => {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
};

export async function runCarbonMcpServer(): Promise<void> {
  // stdout is the protocol channel; anything else must go to stderr.
  console.log = (...args: unknown[]) => console.error(...args);
  console.info = (...args: unknown[]) => console.error(...args);

  const root = process.env.CARBON_MCP_WORKSPACE || process.env.CARBON_WORKSPACE_DIR || config.workspaceRoot;
  const tools: ToolSpec[] = [...TOOLS, ...INTEGRATION_TOOLS];

  const handle = async (message: JsonRpc): Promise<void> => {
    const id = message.id ?? null;
    if (message.method === "notifications/initialized") return;
    if (message.method === "initialize") {
      write({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "carbon-mcp-server", version: config.version },
        },
      });
      return;
    }
    if (message.method === "ping") {
      write({ jsonrpc: "2.0", id, result: {} });
      return;
    }
    if (message.method === "tools/list") {
      write({
        jsonrpc: "2.0",
        id,
        result: {
          tools: tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.parameters,
          })),
        },
      });
      return;
    }
    if (message.method === "tools/call") {
      const name = String(message.params?.name ?? "");
      const args = (message.params?.arguments as Record<string, unknown>) ?? {};
      const tool = tools.find((item) => item.name === name);
      if (!tool) {
        write({ jsonrpc: "2.0", id, error: { code: -32602, message: `أداة غير معروفة: ${name}` } });
        return;
      }
      try {
        const output = await tool.execute(args, root);
        write({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: output }] } });
      } catch (error) {
        write({
          jsonrpc: "2.0",
          id,
          error: { code: -32000, message: error instanceof Error ? error.message : String(error) },
        });
      }
      return;
    }
    write({ jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${message.method}` } });
  };

  // A client may close stdin right after sending a call; the answer still has to
  // be delivered, so exit only once every in-flight request has finished.
  let inflight = 0;
  let closed = false;
  const maybeExit = (): void => {
    if (closed && inflight === 0) setTimeout(() => process.exit(0), 20);
  };

  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message: JsonRpc;
    try {
      message = JSON.parse(trimmed) as JsonRpc;
    } catch {
      write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
      return;
    }
    inflight += 1;
    void handle(message)
      .catch((error: unknown) => {
        write({
          jsonrpc: "2.0",
          id: message.id ?? null,
          error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
        });
      })
      .finally(() => {
        inflight -= 1;
        maybeExit();
      });
  });
  rl.on("close", () => {
    closed = true;
    maybeExit();
  });
}

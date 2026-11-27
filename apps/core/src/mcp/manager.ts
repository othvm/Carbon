import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpClient } from "./client.js";
import { discoverServers } from "./discover.js";
import type { McpServerDef, McpServerStatus } from "./types.js";
import type { ToolSpec } from "../tools.js";

const sanitize = (value: string): string => value.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 40);

export class McpManager {
  private entries = new Map<string, { def: McpServerDef; client?: McpClient; error?: string }>();
  private toolMap = new Map<string, { server: string; tool: string }>();
  private started = false;

  async init(workspacePath?: string): Promise<void> {
    this.started = true;
    const defs = discoverServers(workspacePath);
    for (const def of defs) {
      if (!this.entries.has(def.name)) this.entries.set(def.name, { def });
    }
    await Promise.allSettled(
      [...this.entries.values()]
        .filter((entry) => !entry.def.disabled && !entry.client)
        .map((entry) => this.connect(entry.def.name)),
    );
  }

  get initialized(): boolean {
    return this.started;
  }

  async connect(name: string): Promise<void> {
    const entry = this.entries.get(name);
    if (!entry) throw new Error(`Unknown MCP server: ${name}`);
    if (entry.client?.connected) return;
    const client = new McpClient(entry.def);
    try {
      await client.connect();
      entry.client = client;
      entry.error = undefined;
    } catch (error) {
      entry.client = undefined;
      entry.error = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      this.rebuildToolMap();
    }
  }

  disconnect(name: string): void {
    const entry = this.entries.get(name);
    if (!entry) return;
    entry.client?.close();
    entry.client = undefined;
    this.rebuildToolMap();
  }

  private rebuildToolMap(): void {
    this.toolMap.clear();
    for (const [name, entry] of this.entries) {
      if (!entry.client?.connected) continue;
      for (const tool of entry.client.tools) {
        const local = `mcp__${sanitize(name)}__${sanitize(tool.name)}`.slice(0, 64);
        this.toolMap.set(local, { server: name, tool: tool.name });
      }
    }
  }

  toolSpecs(): ToolSpec[] {
    const specs: ToolSpec[] = [];
    for (const [local, ref] of this.toolMap) {
      const entry = this.entries.get(ref.server);
      const tool = entry?.client?.tools.find((item) => item.name === ref.tool);
      if (!entry?.client?.connected || !tool) continue;
      specs.push({
        name: local,
        description: `[MCP ${ref.server}] ${tool.description ?? tool.name}`,
        risk: "write",
        parameters: {
          type: "object",
          properties: tool.inputSchema?.properties ?? {},
          ...(tool.inputSchema?.required ? { required: tool.inputSchema.required } : {}),
        },
        async execute(args) {
          return entry.client!.callTool(ref.tool, args);
        },
      });
    }
    return specs;
  }

  async call(server: string, tool: string, args: Record<string, unknown>): Promise<string> {
    const entry = this.entries.get(server);
    if (!entry?.client?.connected) throw new Error(`${server}: not connected`);
    return entry.client.callTool(tool, args);
  }

  status(): McpServerStatus[] {
    return [...this.entries.values()].map((entry) => ({
      name: entry.def.name,
      source: entry.def.source,
      transport: entry.def.command ? "stdio" : "http",
      command: entry.def.command ?? entry.def.url ?? "",
      connected: entry.client?.connected ?? false,
      tools: entry.client?.tools.map((tool) => tool.name) ?? [],
      ...(entry.error ? { error: entry.error } : {}),
    }));
  }
}

export const mcpManager = new McpManager();

/** The stdio entry Point Claude Code / Codex / Antigravity should spawn. */
export function carbonMcpEntry(): { command: string; args: string[] } {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const dist = path.resolve(here, "..", "mcp-server.js");
  const source = path.resolve(here, "..", "mcp-server.ts");
  const entry = existsSync(dist) ? dist : source;
  return { command: process.execPath, args: [entry] };
}

export type LinkTarget = "claude" | "codex" | "antigravity";

export function linkCarbon(target: LinkTarget): { ok: boolean; path: string; message: string } {
  const entry = carbonMcpEntry();
  const server = { command: entry.command, args: entry.args, env: {} as Record<string, string> };

  if (target === "claude") {
    const file = path.join(homedir(), ".claude.json");
    const current = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : {};
    const servers = (current.mcpServers as Record<string, unknown> | undefined) ?? {};
    servers.carbon = { type: "stdio", ...server };
    current.mcpServers = servers;
    writeFileSync(file, JSON.stringify(current, null, 2));
    return { ok: true, path: file, message: "Carbon added to ~/.claude.json" };
  }

  if (target === "codex") {
    const dir = path.join(homedir(), ".codex");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "config.toml");
    const current = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (/\[mcp_servers\.carbon\]/.test(current)) {
      return { ok: true, path: file, message: "Carbon is already added to Codex" };
    }
    const escape = (value: string): string => value.replace(/\\/g, "\\\\");
    const args = entry.args.map((arg) => `"${escape(arg)}"`).join(", ");
    const block = `\n[mcp_servers.carbon]\ncommand = "${escape(entry.command)}"\nargs = [${args}]\n`;
    writeFileSync(file, `${current.replace(/\s*$/, "")}\n${block}`);
    return { ok: true, path: file, message: "Carbon added to ~/.codex/config.toml" };
  }

  const file = path.join(homedir(), ".gemini", "antigravity", "mcp_config.json");
  mkdirSync(path.dirname(file), { recursive: true });
  const current = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : {};
  const servers = (current.mcpServers as Record<string, unknown> | undefined) ?? {};
  servers.carbon = server;
  current.mcpServers = servers;
  writeFileSync(file, JSON.stringify(current, null, 2));
  return { ok: true, path: file, message: "Carbon added to Antigravity mcp_config.json" };
}

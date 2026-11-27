import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { config } from "../config.js";
import type { McpServerDef } from "./types.js";

/** Discovers MCP servers already configured by Claude Code, Codex and Antigravity,
 *  plus Carbon's own mcp.json and any workspace .mcp.json. */

const readJson = (file: string): Record<string, unknown> | null => {
  try {
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
};

type RawServer = {
  command?: string;
  args?: unknown;
  env?: Record<string, unknown>;
  url?: string;
  headers?: Record<string, unknown>;
  disabled?: boolean;
};

const toDef = (name: string, raw: RawServer, source: string): McpServerDef | null => {
  if (!raw || typeof raw !== "object") return null;
  const command = typeof raw.command === "string" ? raw.command : undefined;
  const url = typeof raw.url === "string" ? raw.url : undefined;
  if (!command && !url) return null;
  const args = Array.isArray(raw.args) ? raw.args.filter((item): item is string => typeof item === "string") : [];
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw.env ?? {})) {
    if (typeof value === "string") env[key] = value;
  }
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw.headers ?? {})) {
    if (typeof value === "string") headers[key] = value;
  }
  return {
    name,
    command,
    args,
    url,
    env,
    headers,
    source,
    disabled: raw.disabled === true,
  };
};

const fromMcpServersObject = (file: string, source: string): McpServerDef[] => {
  const json = readJson(file);
  if (!json) return [];
  const servers = (json.mcpServers ?? json.servers) as Record<string, RawServer> | undefined;
  if (!servers || typeof servers !== "object") return [];
  return Object.entries(servers)
    .map(([name, raw]) => toDef(name, raw, source))
    .filter((item): item is McpServerDef => Boolean(item));
};

/** Codex keeps its servers in TOML: [mcp_servers.name] with command/args/env. */
function parseCodexToml(file: string): McpServerDef[] {
  if (!existsSync(file)) return [];
  let text = "";
  try {
    text = readFileSync(file, "utf8").replace(/\r/g, "");
  } catch {
    return [];
  }
  const defs: McpServerDef[] = [];
  const lines = text.split("\n");
  let current: { name: string; body: string[]; env: string[] } | null = null;
  // TOML strings may be single- or double-quoted (Codex writes single quotes on Windows).
  const VALUE = `['\"]([^'\"]*)['\"]`;
  const flush = (): void => {
    if (!current) return;
    const body = current.body.join("\n");
    const command = body.match(new RegExp(`command\\s*=\\s*${VALUE}`))?.[1];
    const url = body.match(new RegExp(`url\\s*=\\s*${VALUE}`))?.[1];
    const argsBlock = body.match(/args\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? "";
    const args = [...argsBlock.matchAll(/['"]([^'"]*)['"]/g)].map((match) => match[1]!);
    const env: Record<string, string> = {};
    for (const line of current.env) {
      const match = line.match(/^\s*([A-Za-z_][\w]*)\s*=\s*['"]([^'"]*)['"]/);
      if (match) env[match[1]!] = match[2]!;
    }
    const def = toDef(current.name, { command, args, url, env }, "codex");
    if (def) defs.push(def);
    current = null;
  };
    let inEnv = false;
  for (const line of lines) {
    const header = line.match(/^\s*\[mcp_servers\.([\w.-]+)(\.env)?\]\s*$/);
    if (header) {
      if (header[2]) {
        inEnv = true;
        continue;
      }
      flush();
      current = { name: header[1]!, body: [], env: [] };
      inEnv = false;
      continue;
    }
    if (current && line.trim().startsWith("[")) {
      // another table ends the server block
      flush();
      inEnv = false;
      continue;
    }
    if (!current) continue;
    if (inEnv) current.env.push(line);
    else current.body.push(line);
  }
  flush();
  return defs;
}

export function mcpConfigFiles(): Array<{ label: string; file: string }> {
  return [
    { label: "carbon", file: path.join(config.dataDir, "mcp.json") },
    { label: "claude", file: path.join(homedir(), ".claude.json") },
    { label: "codex", file: path.join(homedir(), ".codex", "config.toml") },
    { label: "antigravity", file: path.join(homedir(), ".gemini", "antigravity", "mcp_config.json") },
    { label: "antigravity", file: path.join(homedir(), ".gemini", "config", "mcp_config.json") },
    { label: "antigravity", file: path.join(homedir(), ".codeium", "windsurf", "mcp_config.json") },
  ];
}

export function discoverServers(workspacePath?: string): McpServerDef[] {
  const found: McpServerDef[] = [];
  const add = (defs: McpServerDef[]): void => {
    for (const def of defs) {
      // Never attach Carbon to itself: the entry we write into other apps would
      // otherwise come back as a recursive MCP server.
      if (def.name === "carbon") continue;
      if (!found.some((item) => item.name === def.name)) found.push(def);
    }
  };

  add(fromMcpServersObject(path.join(config.dataDir, "mcp.json"), "carbon"));

  // Claude Code: global map plus per-project maps keyed by absolute path.
  const claudeFile = path.join(homedir(), ".claude.json");
  add(fromMcpServersObject(claudeFile, "claude"));
  const claude = readJson(claudeFile);
  const projects = claude?.projects as Record<string, RawServer & { mcpServers?: Record<string, RawServer> }> | undefined;
  if (projects && workspacePath) {
    const key = Object.keys(projects).find(
      (candidate) => path.resolve(candidate).toLowerCase() === path.resolve(workspacePath).toLowerCase(),
    );
    const servers = key ? projects[key]?.mcpServers : undefined;
    if (servers) {
      add(
        Object.entries(servers)
          .map(([name, raw]) => toDef(name, raw, "claude-project"))
          .filter((item): item is McpServerDef => Boolean(item)),
      );
    }
  }

  if (workspacePath) add(fromMcpServersObject(path.join(workspacePath, ".mcp.json"), "workspace"));

  add(parseCodexToml(path.join(homedir(), ".codex", "config.toml")));

  for (const candidate of [
    path.join(homedir(), ".gemini", "antigravity", "mcp_config.json"),
    path.join(homedir(), ".gemini", "config", "mcp_config.json"),
    path.join(homedir(), ".codeium", "windsurf", "mcp_config.json"),
    path.join(process.env.APPDATA ?? "", "Antigravity", "User", "mcp.json"),
  ]) {
    add(fromMcpServersObject(candidate, "antigravity"));
  }

  return found;
}

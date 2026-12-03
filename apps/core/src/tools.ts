import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ToolDefinition } from "./providers/types.js";
import { htmlToText } from "./extract.js";
import { openSkill, searchSkills } from "./skills.js";

export type ToolRisk = "read" | "write" | "exec";

export interface ToolSpec {
  name: string;
  description: string;
  risk: ToolRisk;
  parameters: Record<string, unknown>;
  execute(args: Record<string, unknown>, root: string): Promise<string>;
}

const MAX_READ = 120_000;
const MAX_OUTPUT = 24_000;

function safeResolve(root: string, target: string): string {
  const base = path.resolve(root);
  const resolved = path.resolve(base, target || ".");
  const rel = path.relative(base, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Path is outside the workspace: ${target}`);
  }
  return resolved;
}

export const TOOLS: ToolSpec[] = [
  {
    name: "fs_list",
    description: "List files and folders inside the workspace.",
    risk: "read",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "Relative path, default '.'" } },
    },
    async execute(args, root) {
      const dir = safeResolve(root, String(args.path ?? "."));
      const entries = await readdir(dir, { withFileTypes: true });
      const rows = await Promise.all(
        entries.slice(0, 200).map(async (entry) => {
          const full = path.join(dir, entry.name);
          let size = 0;
          try {
            size = (await stat(full)).size;
          } catch {
            size = 0;
          }
          return `${entry.isDirectory() ? "dir " : "file"}  ${entry.name}${entry.isDirectory() ? "/" : `  (${size} B)`}`;
        }),
      );
      return rows.join("\n") || "(empty)";
    },
  },
  {
    name: "fs_read",
    description: "Read a UTF-8 text file inside the workspace.",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative file path" },
        maxBytes: { type: "number", description: "Default 120000" },
      },
      required: ["path"],
    },
    async execute(args, root) {
      const file = safeResolve(root, String(args.path ?? ""));
      const limit = Math.min(Number(args.maxBytes ?? MAX_READ), MAX_READ);
      const info = await stat(file);
      if (info.isDirectory()) throw new Error("Path is a folder, not a file");
      const buf = await readFile(file);
      return buf.subarray(0, limit).toString("utf8");
    },
  },
  {
    name: "fs_write",
    description: "Create or overwrite a text file inside the workspace. Requires approval unless Full access.",
    risk: "write",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative file path" },
        content: { type: "string", description: "Full file content" },
      },
      required: ["path", "content"],
    },
    async execute(args, root) {
      const file = safeResolve(root, String(args.path ?? ""));
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, String(args.content ?? ""), "utf8");
      return `Wrote ${Buffer.byteLength(String(args.content ?? ""))} bytes to ${path.relative(root, file)}`;
    },
  },
  {
    name: "memory_write",
    description:
      'Save a durable fact about the user, their projects or their preferences. Use it immediately when they say "remember that…". Never store secrets or passwords.',
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        content: { type: "string", description: "The fact, one or two sentences in English" },
        title: { type: "string", description: "Short handle shown in the memory index" },
        tags: { type: "array", items: { type: "string" }, description: "Up to four short tags" },
        why: { type: "string", description: "Where this came from: a message, file or tool" },
      },
      required: ["content"],
    },
    async execute(args, root) {
      const tags = Array.isArray(args.tags)
        ? args.tags.filter((tag): tag is string => typeof tag === "string").slice(0, 4)
        : [];
      return bridge().write({
        content: String(args.content ?? ""),
        ...(typeof args.title === "string" ? { title: args.title } : {}),
        tags,
        ...(typeof args.why === "string" ? { why: args.why } : {}),
        workspaceId: bridge().resolveWorkspace(root),
      });
    },
  },
  {
    name: "memory_search",
    description:
      "Search everything Carbon remembers about the user and their work. The prompt lists titles only; use this to read the matching entries.",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to look for" },
        limit: { type: "number", description: "Default 5" },
      },
      required: ["query"],
    },
    async execute(args) {
      return bridge().search(String(args.query ?? ""), Math.min(Math.max(Number(args.limit ?? 5), 1), 12));
    },
  },
  {
    name: "skill_search",
    description:
      "Find an installed skill by what it does. The prompt lists names only; this returns matching names and descriptions.",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number", description: "Default 6" },
      },
      required: ["query"],
    },
    async execute(args) {
      const skills = await searchSkills(String(args.query ?? ""), Math.min(Math.max(Number(args.limit ?? 6), 1), 12));
      if (skills.length === 0) return "No installed skill matched that.";
      return skills
        .map((skill) => `- ${skill.name} — ${skill.description}${skill.tags.length ? ` [${skill.tags.join(", ")}]` : ""}`)
        .join("\n");
    },
  },
  {
    name: "skill_open",
    description: "Read one skill's SKILL.md in full so you can follow it.",
    risk: "read",
    parameters: {
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
    },
    async execute(args) {
      const found = await openSkill(String(args.name ?? ""));
      if (!found) return `No skill named "${String(args.name ?? "")}" is installed.`;
      return found.body.slice(0, 20_000);
    },
  },
  {
    name: "memory_read",
    description: "Read one memory entry in full by its id.",
    risk: "read",
    parameters: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
    async execute(args) {
      return bridge().read(String(args.id ?? ""));
    },
  },
  {
    name: "memory_update",
    description: "Correct or extend an existing memory entry instead of adding a duplicate.",
    risk: "write",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        content: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        why: { type: "string" },
      },
      required: ["id"],
    },
    async execute(args) {
      return bridge().update(String(args.id ?? ""), {
        ...(typeof args.title === "string" ? { title: args.title } : {}),
        ...(typeof args.content === "string" ? { content: args.content } : {}),
        ...(Array.isArray(args.tags)
          ? { tags: args.tags.filter((tag): tag is string => typeof tag === "string") }
          : {}),
        ...(typeof args.why === "string" ? { why: args.why } : {}),
      });
    },
  },
  {
    name: "memory_forget",
    description: "Delete a memory entry the user asked to forget.",
    risk: "write",
    parameters: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
    async execute(args) {
      return bridge().forget(String(args.id ?? ""));
    },
  },
  {
    name: "web_read",
    description:
      "Read a web page the way a person would: title, readable text and the labelled links on it. Use it to understand a page before deciding the next step; clicking and typing need a browser MCP server.",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "http(s) URL" },
        maxChars: { type: "number", description: "Default 8000" },
      },
      required: ["url"],
    },
    async execute(args) {
      const raw = String(args.url ?? "").trim();
      if (!/^https?:\/\//i.test(raw)) throw new Error("Only http(s) URLs can be read");
      const response = await fetch(raw, {
        headers: { "user-agent": "Carbon/0.1 (+page reader)", accept: "text/html,text/plain;q=0.9" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`${raw} → HTTP ${response.status}`);
      const body = (await response.text()).slice(0, 1_500_000);
      const contentType = response.headers.get("content-type") ?? "";
      const parsed = contentType.includes("html") ? htmlToText(body) : { title: "", text: body };
      const max = Math.min(Math.max(Number(args.maxChars ?? 8000), 500), 20_000);
      const links = contentType.includes("html")
        ? [...body.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]{0,120}?)<\/a>/gi)]
            .map((match) => ({
              href: new URL(match[1]!, raw).toString(),
              label: match[2]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
            }))
            .filter((link) => link.label && /^https?:/i.test(link.href))
            .slice(0, 40)
        : [];
      const linkText = links.length
        ? `\n\nLINKS\n${links.map((link) => `- ${link.label} → ${link.href}`).join("\n")}`
        : "";
      return `TITLE: ${parsed.title || "(none)"}\nURL: ${raw}\n\n${parsed.text.slice(0, max)}${linkText}`;
    },
  },
  {
    name: "shell_run",
    description: "Run a shell command in the workspace and return stdout/stderr (60s limit).",
    risk: "exec",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string" },
        cwd: { type: "string", description: "Relative working directory" },
      },
      required: ["command"],
    },
    async execute(args, root) {
      const command = String(args.command ?? "");
      const forbidden = [/format\s+[a-z]:/i, /diskpart/i, /rm\s+-rf\s+[\\/]\s*$/i, /shutdown\b/i];
      if (forbidden.some((pattern) => pattern.test(command))) {
        throw new Error("Command blocked to protect the system");
      }
      const cwd = safeResolve(root, String(args.cwd ?? "."));
      const isWin = process.platform === "win32";
      const shell = isWin ? "powershell.exe" : "/bin/bash";
      const shellArgs = isWin ? ["-NoProfile", "-Command", command] : ["-lc", command];
      return await new Promise<string>((resolve) => {
        const child = spawn(shell, shellArgs, { cwd, windowsHide: true });
        let out = "";
        const append = (chunk: Buffer): void => {
          if (out.length < MAX_OUTPUT) out += chunk.toString("utf8");
        };
        child.stdout.on("data", append);
        child.stderr.on("data", append);
        const timer = setTimeout(() => {
          child.kill();
          resolve(`${out}\n[timed out after 60 seconds]`.slice(0, MAX_OUTPUT));
        }, 60_000);
        child.on("error", (error) => {
          clearTimeout(timer);
          resolve(`Execution failed: ${error.message}`);
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          resolve(`${out}\n[exit ${code ?? 0}]`.trim().slice(0, MAX_OUTPUT));
        });
      });
    },
  },
];

/** The memory store lives in the database, outside the filesystem, so the tools reach
 *  it through this bridge instead of touching a file. It is wired once at startup. */
export interface MemoryBridge {
  resolveWorkspace(root: string): string;
  write(input: {
    content: string;
    title?: string;
    tags?: string[];
    why?: string;
    workspaceId?: string;
  }): string;
  search(query: string, limit: number): string;
  read(id: string): string;
  update(id: string, patch: { title?: string; content?: string; tags?: string[]; why?: string }): string;
  forget(id: string): string;
}

let memoryBridge: MemoryBridge | null = null;

export function setMemoryBridge(bridge: MemoryBridge | null): void {
  memoryBridge = bridge;
}

const bridge = (): MemoryBridge => {
  if (!memoryBridge) throw new Error("Memory is not available in this process");
  return memoryBridge;
};

/** Tools registered at runtime: API integrations and connected MCP servers. */
let dynamicTools: ToolSpec[] = [];

export function registerTools(next: ToolSpec[]): void {
  dynamicTools = next;
}

export function allTools(): ToolSpec[] {
  return [...TOOLS, ...dynamicTools];
}

export function toolDefinitions(forge: boolean): ToolDefinition[] {
  const allowed = allTools().filter((tool) => (forge ? true : tool.risk === "read"));
  return allowed.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  }));
}

export function getTool(name: string): ToolSpec | undefined {
  return allTools().find((tool) => tool.name === name);
}

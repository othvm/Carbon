import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ToolDefinition } from "./providers/types.js";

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

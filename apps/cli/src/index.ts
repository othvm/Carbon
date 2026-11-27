#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

interface Runtime {
  port: number;
  token: string;
  pid: number;
}

interface Bootstrap {
  workspaces: Array<{ id: string; name: string }>;
  threads: Array<{ id: string; title: string; mode: string; updatedAt: string }>;
  runs: Array<{ id: string; status: string; mode: string; startedAt: string }>;
  engineMode: string;
  stats: { threads: number; messages: number; runs: number };
}

const dataDir = process.env.CARBON_DATA_DIR ?? path.join(homedir(), ".carbon");
const runtimeFile = path.join(dataDir, "runtime.json");

function runtime(): Runtime {
  if (!existsSync(runtimeFile)) {
    console.error("The core is not running: runtime.json was not found. Run `pnpm dev:core` or open the Carbon app.");
    process.exit(1);
  }
  return JSON.parse(readFileSync(runtimeFile, "utf8")) as Runtime;
}

async function call<T>(route: string, init?: RequestInit): Promise<T> {
  const rt = runtime();
  const port = rt.port;
  let res: Response;
  try {
    res = await fetch(`http://127.0.0.1:${port}${route}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${rt.token}`,
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new Error(
      `The core is not responding on port ${port}. Run \`pnpm dev:core\` or open the Carbon app, then retry.`,
    );
  }
  if (!res.ok) {
    let text = `${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      text = body.error ?? text;
    } catch {
      /* ignore */
    }
    throw new Error(text);
  }
  return (await res.json()) as T;
}

async function bootstrap(): Promise<Bootstrap> {
  return call<Bootstrap>("/api/bootstrap");
}

function table(rows: string[][]): void {
  const widths = rows[0]!.map((_, index) => Math.max(...rows.map((row) => (row[index] ?? "").length)));
  for (const row of rows) {
    console.log(row.map((cell, index) => (cell ?? "").padEnd(widths[index]!)).join("  "));
  }
}

async function cmdStatus(): Promise<void> {
  const rt = runtime();
  const health = await call<{ ok: boolean; version: string; pid: number; uptime: number }>("/health").catch(
    () => null,
  );
  if (!health) {
    console.log("The core is not responding on port", rt.port, "— run pnpm dev:core or open the app.");
    return;
  }
  const data = await bootstrap();
  console.log(`Carbon v${health.version}  ·  PID ${health.pid}  ·  uptime ${health.uptime}s  ·  engine ${data.engineMode}`);
  console.log(`workspaces ${data.workspaces.length}  ·  threads ${data.stats.threads}  ·  messages ${data.stats.messages}  ·  runs ${data.stats.runs}`);
  const active = data.runs.filter((run) => run.status === "running" || run.status === "waiting_approval");
  if (active.length > 0) {
    console.log("Active runs:", active.map((run) => `${run.mode}:${run.id.slice(-6)}`).join(", "));
  }
}

async function cmdChat(args: string[]): Promise<void> {
  const text = args.join(" ").trim();
  if (!text) {
    console.error("Write your message: carbon chat \"...\"");
    process.exit(1);
  }
  const data = await bootstrap();
  const workspace = data.workspaces[0];
  if (!workspace) throw new Error("No workspace found");
  const thread = await call<{ id: string }>("/api/threads", {
    method: "POST",
    body: JSON.stringify({ workspaceId: workspace.id, mode: "chat", title: text.slice(0, 40) }),
  });
  const { runId } = await call<{ runId: string }>(`/api/threads/${thread.id}/messages`, {
    method: "POST",
    body: JSON.stringify({ text, mode: "chat", permission: "read-only", attachments: [] }),
  });
  process.stdout.write("Carbon: ");
  let lastLength = 0;
  for (let attempt = 0; attempt < 240; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const detail = await call<{
      messages: Array<{ role: string; content: string }>;
      runs: Array<{ id: string; status: string; error?: string }>;
    }>(`/api/threads/${thread.id}`);
    const assistant = [...detail.messages].reverse().find((message) => message.role === "assistant");
    if (assistant && assistant.content.length > lastLength) {
      process.stdout.write(assistant.content.slice(lastLength));
      lastLength = assistant.content.length;
    }
    const run = detail.runs.find((item) => item.id === runId);
    if (run && ["succeeded", "failed", "cancelled"].includes(run.status)) {
      process.stdout.write("\n");
      if (run.status !== "succeeded") console.error(`[${run.status}] ${run.error ?? ""}`);
      return;
    }
  }
  console.error("\nTimed out before the run completed");
}

async function cmdThreads(): Promise<void> {
  const data = await bootstrap();
  if (data.threads.length === 0) {
    console.log("No threads yet.");
    return;
  }
  table([
    ["MODE", "TITLE", "UPDATED", "ID"],
    ...data.threads.slice(0, 25).map((thread) => [
      thread.mode,
      thread.title.slice(0, 40),
      new Date(thread.updatedAt).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }),
      thread.id.slice(-8),
    ]),
  ]);
}

async function cmdRoutines(args: string[]): Promise<void> {
  const routines = await call<Array<{ id: string; name: string; enabled: boolean; nextRunAt?: string }>>(
    "/api/routines",
  );
  if (args[0] === "run" && args[1]) {
    const result = await call<{ ok: boolean; runId?: string }>(`/api/routines/${args[1]}/run`, { method: "POST" });
    console.log(result.ok ? `Started ${result.runId}` : "The run failed");
    return;
  }
  if (routines.length === 0) {
    console.log("No routines.");
    return;
  }
  table([
    ["NAME", "ENABLED", "NEXT", "ID"],
    ...routines.map((routine) => [
      routine.name,
      String(routine.enabled),
      routine.nextRunAt ? new Date(routine.nextRunAt).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }) : "-",
      routine.id.slice(-8),
    ]),
  ]);
}

function cmdShortcut(): void {
  const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "../../..");
  const electron = path.join(repo, "apps/desktop/node_modules/electron/dist/electron.exe");
  const desktop = path.join(homedir(), "Desktop");
  const link = path.join(desktop, "Carbon.lnk");
  if (!existsSync(electron)) {
    console.error(`Electron was not found at ${electron}. Run pnpm install first.`);
    process.exit(1);
  }
  const script = `
$W = New-Object -ComObject WScript.Shell
$S = $W.CreateShortcut('${link}')
$S.TargetPath = '${electron}'
$S.Arguments = '"${path.join(repo, "apps/desktop")}"'
$S.WorkingDirectory = '${path.join(repo, "apps/desktop")}'
$S.IconLocation = '${electron},0'
$S.Description = 'Carbon'
$S.Save()
`;
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  execFileSync("powershell.exe", ["-NoProfile", "-EncodedCommand", encoded], { windowsHide: true });
  console.log(`Shortcut created: ${link}`);
}

function help(): void {
  console.log(`Carbon CLI — client for the local core (no separate daemon)

Usage:
  carbon status                core state and counters
  carbon chat "text"            talk to the core and print the reply
  carbon threads               recent threads
  carbon routines [run <id>]   list or run scheduled routines
  carbon shortcut              create the desktop shortcut
  carbon help

Talks to 127.0.0.1 using runtime.json in ${dataDir}.`);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "help" || command === "--help") return help();
  if (command === "status") return cmdStatus();
  if (command === "chat") return cmdChat(args);
  if (command === "threads") return cmdThreads();
  if (command === "routines") return cmdRoutines(args as string[]);
  if (command === "shortcut") return cmdShortcut();
  if (command === "ping") {
    const rt = runtime();
    console.log(`127.0.0.1:${rt.port}`);
    return;
  }
  console.error(`Unknown command: ${command}`);
  help();
  process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});


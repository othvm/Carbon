import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { ulid } from "@carbon/shared";
import type { IPty } from "node-pty";

/**
 * Persistent shell sessions for the workbench.
 *
 * Each tab is a real PTY (node-pty) so prompts, colours, cursor movement and
 * full-screen TUI programs behave like a normal terminal. When the native
 * module cannot load, or CARBON_PTY=0 is set, the same tab degrades to piped
 * stdio: the working directory and running programs still survive between
 * commands, only line editing and screen control are missing.
 */

const MAX_BUFFER = 240_000;
const MAX_SESSIONS = 8;

type PtyModule = { spawn: typeof import("node-pty").spawn };

function loadPty(): PtyModule | null {
  const setting = (process.env.CARBON_PTY ?? "").trim().toLowerCase();
  if (setting === "0" || setting === "off" || setting === "false") return null;
  try {
    const require = createRequire(import.meta.url);
    const mod = require("node-pty") as PtyModule;
    return typeof mod.spawn === "function" ? mod : null;
  } catch (error) {
    console.warn(
      "[terminal] node-pty is unavailable, falling back to pipes:",
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

const pty = loadPty();

export interface TerminalView {
  id: string;
  shell: string;
  cwd: string;
  alive: boolean;
  pty: boolean;
  pid?: number;
  exitCode?: number;
}

interface Session {
  id: string;
  shell: string;
  cwd: string;
  cols: number;
  rows: number;
  pty: boolean;
  handle?: IPty;
  proc?: ChildProcessWithoutNullStreams;
  buffer: string;
  cursor: number;
  alive: boolean;
  exitCode?: number;
}

function defaultShell(): string {
  if (process.env.CARBON_SHELL) return process.env.CARBON_SHELL;
  if (process.platform === "win32") {
    const candidates = [
      "C:\\Program Files\\Git\\bin\\bash.exe",
      "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
      process.env.COMSPEC,
    ].filter(Boolean) as string[];
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate;
    }
    return "cmd.exe";
  }
  return process.env.SHELL || "/bin/sh";
}

/** Interactive shells need -i to print a prompt and read line edits from the PTY. */
function shellArgs(shell: string, pty: boolean): string[] {
  if (!pty) return [];
  return /(?:^|[\\/])(bash|zsh|sh|fish)(?:\.exe)?$/i.test(shell) ? ["-i"] : [];
}

export class TerminalManager {
  private readonly sessions = new Map<string, Session>();

  list(): TerminalView[] {
    return [...this.sessions.values()].map((session) => this.view(session));
  }

  open(input: { cwd: string; shell?: string; cols?: number; rows?: number }): TerminalView {
    if (this.sessions.size >= MAX_SESSIONS) {
      const oldest = this.sessions.values().next().value as Session | undefined;
      if (oldest) this.close(oldest.id);
    }
    const shell = input.shell?.trim() || defaultShell();
    const cols = input.cols ?? 100;
    const rows = input.rows ?? 30;
    const env = {
      ...process.env,
      TERM: "xterm-256color",
      COLORTERM: "truecolor",
      CARBON_TERM_COLS: String(cols),
      CARBON_TERM_ROWS: String(rows),
    };

    if (pty) {
      try {
        const handle = pty.spawn(shell, shellArgs(shell, true), {
          name: "xterm-256color",
          cols,
          rows,
          cwd: input.cwd,
          env,
        });
        const session: Session = {
          id: ulid(),
          shell,
          cwd: input.cwd,
          cols,
          rows,
          pty: true,
          handle,
          buffer: "",
          cursor: 0,
          alive: true,
        };
        handle.onData((data) => this.push(session, data));
        handle.onExit(({ exitCode }) => {
          session.alive = false;
          session.exitCode = exitCode ?? 0;
          this.push(session, `\n[process exited with code ${exitCode ?? 0}]\n`);
        });
        this.sessions.set(session.id, session);
        return this.view(session);
      } catch (error) {
        console.warn(
          "[terminal] PTY spawn failed, using pipes:",
          error instanceof Error ? error.message : error,
        );
      }
    }

    const proc = spawn(shell, [], { cwd: input.cwd, env, windowsHide: true });
    const session: Session = {
      id: ulid(),
      shell,
      cwd: input.cwd,
      cols,
      rows,
      pty: false,
      proc,
      buffer: "",
      cursor: 0,
      alive: true,
    };

    proc.stdout.setEncoding("utf8");
    proc.stderr.setEncoding("utf8");
    proc.stdout.on("data", (data: string) => this.push(session, data));
    proc.stderr.on("data", (data: string) => this.push(session, data));
    proc.on("exit", (code) => {
      session.alive = false;
      session.exitCode = code ?? 0;
      this.push(session, `\n[process exited with code ${code ?? 0}]\n`);
    });
    proc.on("error", (error) => {
      session.alive = false;
      this.push(session, `\n[shell error: ${error.message}]\n`);
    });

    this.sessions.set(session.id, session);
    return this.view(session);
  }

  read(id: string, since = 0): { data: string; cursor: number; alive: boolean; exitCode?: number } | undefined {
    const session = this.sessions.get(id);
    if (!session) return undefined;
    const start = Math.max(0, session.cursor - session.buffer.length);
    const offset = Math.max(0, since - start);
    return {
      data: session.buffer.slice(offset),
      cursor: session.cursor,
      alive: session.alive,
      ...(session.exitCode === undefined ? {} : { exitCode: session.exitCode }),
    };
  }

  write(id: string, data: string): boolean {
    const session = this.sessions.get(id);
    if (!session || !session.alive) return false;
    if (session.handle) {
      session.handle.write(data);
      return true;
    }
    session.proc?.stdin.write(data.replace(/\r/g, "\n"));
    return true;
  }

  resize(id: string, cols: number, rows: number): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;
    session.cols = cols;
    session.rows = rows;
    session.handle?.resize(cols, rows);
    return true;
  }

  close(id: string): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;
    session.alive = false;
    try {
      if (session.handle) {
        session.handle.kill();
      } else if (session.proc) {
        if (process.platform === "win32") session.proc.kill();
        else session.proc.kill("SIGHUP");
      }
    } catch {
      // already gone
    }
    this.sessions.delete(id);
    return true;
  }

  closeAll(): void {
    for (const id of [...this.sessions.keys()]) this.close(id);
  }

  private push(session: Session, chunk: string): void {
    session.buffer += chunk;
    session.cursor += chunk.length;
    if (session.buffer.length > MAX_BUFFER) {
      session.buffer = session.buffer.slice(session.buffer.length - MAX_BUFFER);
    }
  }

  private view(session: Session): TerminalView {
    const pid = session.handle?.pid ?? session.proc?.pid;
    return {
      id: session.id,
      shell: session.shell,
      cwd: session.cwd,
      alive: session.alive,
      pty: session.pty,
      ...(pid ? { pid } : {}),
      ...(session.exitCode === undefined ? {} : { exitCode: session.exitCode }),
    };
  }
}

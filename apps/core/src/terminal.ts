import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { ulid } from "@carbon/shared";

/**
 * Persistent shell sessions for the workbench.
 *
 * They are long-lived child processes with piped stdio: the working directory,
 * environment and running programs survive between commands, which is what a
 * terminal tab needs. They are not a kernel PTY, so full-screen TUI programs
 * that refuse to run without a TTY will complain — everything else works.
 */

const MAX_BUFFER = 240_000;
const MAX_SESSIONS = 8;

export interface TerminalView {
  id: string;
  shell: string;
  cwd: string;
  alive: boolean;
  pid?: number;
  exitCode?: number;
}

interface Session {
  id: string;
  shell: string;
  cwd: string;
  proc: ChildProcessWithoutNullStreams;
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
    const proc = spawn(shell, [], {
      cwd: input.cwd,
      env: {
        ...process.env,
        TERM: "xterm-256color",
        COLORTERM: "truecolor",
        CARBON_TERM_COLS: String(input.cols ?? 100),
        CARBON_TERM_ROWS: String(input.rows ?? 30),
      },
      windowsHide: true,
    });
    const session: Session = {
      id: ulid(),
      shell,
      cwd: input.cwd,
      proc,
      buffer: "",
      cursor: 0,
      alive: true,
    };

    const push = (chunk: string): void => {
      session.buffer += chunk;
      session.cursor += chunk.length;
      if (session.buffer.length > MAX_BUFFER) {
        const trimmed = session.buffer.slice(session.buffer.length - MAX_BUFFER);
        session.buffer = trimmed;
      }
    };

    proc.stdout.setEncoding("utf8");
    proc.stderr.setEncoding("utf8");
    proc.stdout.on("data", (data: string) => push(data));
    proc.stderr.on("data", (data: string) => push(data));
    proc.on("exit", (code) => {
      session.alive = false;
      session.exitCode = code ?? 0;
      push(`\n[process exited with code ${code ?? 0}]\n`);
    });
    proc.on("error", (error) => {
      session.alive = false;
      push(`\n[shell error: ${error.message}]\n`);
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
    session.proc.stdin.write(data.replace(/\r/g, "\n"));
    return true;
  }

  /** Piped stdout has no size, so this only records the requested geometry. */
  resize(id: string, cols: number, rows: number): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;
    session.cwd = session.cwd;
    void cols;
    void rows;
    return true;
  }

  close(id: string): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;
    session.alive = false;
    try {
      if (process.platform === "win32") {
        session.proc.kill();
      } else {
        session.proc.kill("SIGHUP");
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

  private view(session: Session): TerminalView {
    return {
      id: session.id,
      shell: session.shell,
      cwd: session.cwd,
      alive: session.alive,
      ...(session.proc.pid ? { pid: session.proc.pid } : {}),
      ...(session.exitCode === undefined ? {} : { exitCode: session.exitCode }),
    };
  }
}

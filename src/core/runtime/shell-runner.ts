import { spawn } from 'node:child_process';
import { WorkspaceManager } from './workspace-manager.js';
import { sanitizedChildEnv } from '../security/env.js';

export interface ShellResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  executionMs: number;
  timedOut: boolean;
}

const MAX_OUTPUT_CHARS = 200_000;

function cap(text: string): string {
  return text.length > MAX_OUTPUT_CHARS
    ? `${text.slice(0, MAX_OUTPUT_CHARS)}\n…[output truncated at ${MAX_OUTPUT_CHARS} chars]`
    : text;
}

export class ShellRunner {
  private workspace = WorkspaceManager.getInstance();

  public async execute(
    command: string,
    cwd?: string,
    timeoutMs: number = 30000
  ): Promise<ShellResult> {
    const startTime = Date.now();
    const workingDir = cwd || this.workspace.getScratchDir();
    const isWindows = process.platform === 'win32';
    const binary = isWindows ? 'powershell.exe' : '/bin/sh';
    const args = isWindows
      ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command]
      : ['-c', command];

    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let settled = false;

      const proc = spawn(binary, args, {
        cwd: workingDir,
        env: sanitizedChildEnv(),
        windowsHide: true,
      });

      const finish = (result: ShellResult) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      const timer = setTimeout(() => {
        timedOut = true;
        // Killing the shell alone leaves PowerShell/cmd children running.
        if (isWindows && proc.pid) {
          spawn('taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true,
          }).on('error', () => proc.kill('SIGKILL'));
        } else {
          proc.kill('SIGKILL');
        }
      }, timeoutMs);

      proc.stdout?.on('data', (d) => {
        if (stdout.length < MAX_OUTPUT_CHARS * 2) stdout += d.toString('utf-8');
      });

      proc.stderr?.on('data', (d) => {
        if (stderr.length < MAX_OUTPUT_CHARS * 2) stderr += d.toString('utf-8');
      });

      proc.on('close', (code) => {
        clearTimeout(timer);
        finish({
          stdout: cap(stdout.trim()),
          stderr: cap(stderr.trim()),
          exitCode: code ?? (timedOut ? -1 : 0),
          executionMs: Date.now() - startTime,
          timedOut,
        });
      });

      proc.on('error', (err) => {
        clearTimeout(timer);
        finish({
          stdout: '',
          stderr: `Failed to spawn shell: ${err.message}`,
          exitCode: -1,
          executionMs: Date.now() - startTime,
          timedOut: false,
        });
      });
    });
  }
}

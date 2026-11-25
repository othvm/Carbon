import { spawn } from 'node:child_process';
import { WorkspaceManager } from './workspace-manager.js';

export interface ShellResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  executionMs: number;
  timedOut: boolean;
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

    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;

      const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command], {
        cwd: workingDir,
        env: process.env,
        windowsHide: true,
      });

      const timer = setTimeout(() => {
        timedOut = true;
        proc.kill('SIGTERM');
      }, timeoutMs);

      proc.stdout.on('data', (d) => {
        stdout += d.toString('utf-8');
      });

      proc.stderr.on('data', (d) => {
        stderr += d.toString('utf-8');
      });

      proc.on('close', (code) => {
        clearTimeout(timer);
        resolve({
          stdout: stdout.trim(),
          stderr: stderr.trim(),
          exitCode: code ?? (timedOut ? -1 : 0),
          executionMs: Date.now() - startTime,
          timedOut,
        });
      });

      proc.on('error', (err) => {
        clearTimeout(timer);
        resolve({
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

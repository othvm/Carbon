import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import { WorkspaceManager } from './workspace-manager.js';
import { sanitizedChildEnv } from '../security/env.js';

export interface PythonExecutionResult {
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

export class PythonRunner {
  private pythonPath: string;
  private workspace: WorkspaceManager;

  constructor(pythonPath?: string) {
    this.pythonPath = this.resolvePython(pythonPath);
    this.workspace = WorkspaceManager.getInstance();
  }

  /**
   * Never hard-code one user's installation path. Honour PYTHON_PATH, then
   * probe the usual per-user and system locations, then fall back to PATH.
   */
  private resolvePython(explicit?: string): string {
    const candidates = [
      explicit,
      process.env.PYTHON_PATH,
      process.platform === 'win32'
        ? `${process.env.LOCALAPPDATA || ''}\\Programs\\Python\\Python313\\python.exe`
        : undefined,
      process.platform === 'win32'
        ? `${process.env.LOCALAPPDATA || ''}\\Programs\\Python\\Python312\\python.exe`
        : undefined,
      'C:\\Python313\\python.exe',
      process.platform === 'win32' ? 'py' : 'python3',
      'python',
    ].filter((c): c is string => Boolean(c));

    for (const candidate of candidates) {
      if (candidate.includes('\\') || candidate.includes('/')) {
        if (fs.existsSync(candidate)) return candidate;
      } else {
        return candidate;
      }
    }
    return process.platform === 'win32' ? 'python' : 'python3';
  }

  public getPythonPath(): string {
    return this.pythonPath;
  }

  public async executeCode(code: string, timeoutMs: number = 30000): Promise<PythonExecutionResult> {
    const scriptName = `script_${Date.now()}_${Math.random().toString(36).substring(2, 6)}.py`;
    const scriptPath = this.workspace.writeFile(scriptName, code, false);

    try {
      return await this.executeScript(scriptPath, [], timeoutMs);
    } finally {
      try {
        if (fs.existsSync(scriptPath)) fs.unlinkSync(scriptPath);
      } catch {
        // ignore
      }
    }
  }

  public async executeScript(
    scriptPath: string,
    args: string[] = [],
    timeoutMs: number = 30000
  ): Promise<PythonExecutionResult> {
    const startTime = Date.now();
    const workingDir = this.workspace.getScratchDir();
    const isWindows = process.platform === 'win32';

    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let settled = false;

      const proc = spawn(this.pythonPath, [scriptPath, ...args], {
        cwd: workingDir,
        windowsHide: true,
        env: sanitizedChildEnv({ PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' }),
      });

      const finish = (result: PythonExecutionResult) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      const timer = setTimeout(() => {
        timedOut = true;
        if (isWindows && proc.pid) {
          spawn('taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true,
          }).on('error', () => proc.kill('SIGKILL'));
        } else {
          proc.kill('SIGKILL');
        }
      }, timeoutMs);

      proc.stdout?.on('data', (data) => {
        if (stdout.length < MAX_OUTPUT_CHARS * 2) stdout += data.toString('utf-8');
      });

      proc.stderr?.on('data', (data) => {
        if (stderr.length < MAX_OUTPUT_CHARS * 2) stderr += data.toString('utf-8');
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
          stderr: `Failed to spawn Python process: ${err.message}`,
          exitCode: -1,
          executionMs: Date.now() - startTime,
          timedOut: false,
        });
      });
    });
  }
}

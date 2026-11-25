import { spawn } from 'node:child_process';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { WorkspaceManager } from './workspace-manager.js';

export interface PythonExecutionResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  executionMs: number;
  timedOut: boolean;
}

export class PythonRunner {
  private pythonPath: string;
  private workspace: WorkspaceManager;

  constructor(pythonPath?: string) {
    this.pythonPath =
      pythonPath ||
      process.env.PYTHON_PATH ||
      'C:\\Users\\othman\\AppData\\Local\\Programs\\Python\\Python313\\python.exe';

    // Fallback to 'python' if custom path not found
    if (!fs.existsSync(this.pythonPath)) {
      this.pythonPath = 'python';
    }
    this.workspace = WorkspaceManager.getInstance();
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
      // Clean up temp script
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

    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;

      const proc = spawn(this.pythonPath, [scriptPath, ...args], {
        cwd: workingDir,
        windowsHide: true,
        env: {
          ...process.env,
          PYTHONIOENCODING: 'utf-8',
          PYTHONUNBUFFERED: '1',
        },
      });

      const timer = setTimeout(() => {
        timedOut = true;
        proc.kill('SIGTERM');
      }, timeoutMs);

      proc.stdout.on('data', (data) => {
        stdout += data.toString('utf-8');
      });

      proc.stderr.on('data', (data) => {
        stderr += data.toString('utf-8');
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
          stderr: `Failed to spawn Python process: ${err.message}`,
          exitCode: -1,
          executionMs: Date.now() - startTime,
          timedOut: false,
        });
      });
    });
  }
}

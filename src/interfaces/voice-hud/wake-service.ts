import { spawn, type ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export class WakeWordManager {
  private static child: ChildProcess | null = null;

  private static resolvePython(): string {
    const candidates = [
      process.env.PYTHONW_PATH,
      process.env.PYTHON_PATH,
      process.platform === 'win32'
        ? `${process.env.LOCALAPPDATA || ''}\\Programs\\Python\\Python313\\pythonw.exe`
        : undefined,
      'pythonw',
    ].filter((c): c is string => Boolean(c));
    for (const candidate of candidates) {
      if (candidate.includes('\\') || candidate.includes('/')) {
        if (fs.existsSync(candidate)) return candidate;
      } else {
        return candidate;
      }
    }
    return 'pythonw';
  }

  public static start(): void {
    if (this.child && !this.child.killed) return;
    const here = path.dirname(fileURLToPath(import.meta.url));
    const scriptPath = path.join(here, 'wake_worker.py');
    if (!fs.existsSync(scriptPath)) return;

    const proc = spawn(this.resolvePython(), [scriptPath], {
      cwd: here,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = proc;

    proc.stdout?.on('data', (d) => {
      const t = d.toString('utf-8').trim();
      if (t) console.log(t);
    });
    proc.stderr?.on('data', (d) => {
      const t = d.toString('utf-8').trim();
      if (t) console.warn('[WakeWord]', t);
    });
    proc.on('exit', () => {
      this.child = null;
    });
  }

  public static stop(): void {
    if (this.child && !this.child.killed) {
      this.child.kill();
      this.child = null;
    }
  }
}

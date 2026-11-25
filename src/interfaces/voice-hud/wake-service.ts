import { spawn, type ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import * as fs from 'node:fs';

export class WakeWordManager {
  private static child: ChildProcess | null = null;

  private static resolvePython(): string {
    const preferredW =
      process.env.PYTHONW_PATH ||
      'C:\\Users\\othman\\AppData\\Local\\Programs\\Python\\Python313\\pythonw.exe';
    if (fs.existsSync(preferredW)) return preferredW;
    const preferred =
      process.env.PYTHON_PATH ||
      'C:\\Users\\othman\\AppData\\Local\\Programs\\Python\\Python313\\python.exe';
    return fs.existsSync(preferred) ? preferred : 'pythonw';
  }

  public static start(): void {
    if (this.child && !this.child.killed) return;
    const scriptPath = path.resolve(
      process.cwd(),
      'src',
      'interfaces',
      'voice-hud',
      'wake_worker.py'
    );
    if (!fs.existsSync(scriptPath)) return;

    const proc = spawn(this.resolvePython(), [scriptPath], {
      cwd: process.cwd(),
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

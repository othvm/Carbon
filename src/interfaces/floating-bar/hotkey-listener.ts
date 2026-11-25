import { spawn, type ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export class DesktopOverlayManager {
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

  public static start(initialMode?: 'bar' | 'voice'): void {
    if (this.child && !this.child.killed) {
      if (initialMode) this.showMode(initialMode);
      return;
    }

    // Resolve next to this module so src/ and dist/ both work.
    const here = path.dirname(fileURLToPath(import.meta.url));
    const scriptPath = path.join(here, 'desktop_host.py');
    if (!fs.existsSync(scriptPath)) {
      console.error('[DesktopOverlay] Missing desktop_host.py');
      return;
    }

    const args = [scriptPath];
    if (initialMode) {
      args.push('--show', initialMode);
    }

    const pythonBin = this.resolvePython();
    const proc = spawn(pythonBin, args, {
      cwd: here,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    this.child = proc;

    proc.stdout?.on('data', (d) => {
      const text = d.toString('utf-8').trim();
      if (text) console.log(text);
    });

    proc.stderr?.on('data', (d) => {
      const text = d.toString('utf-8').trim();
      if (text) console.warn('[DesktopOverlay]', text);
    });

    proc.on('exit', () => {
      this.child = null;
    });
  }

  public static showMode(mode: 'bar' | 'voice'): boolean {
    if (!this.child || this.child.killed) {
      this.start(mode);
      return true;
    }
    if (this.child.stdin?.writable) {
      this.child.stdin.write(JSON.stringify({ cmd: 'show', mode }) + '\n');
      return true;
    }
    return false;
  }

  public static hide(): void {
    if (this.child?.stdin?.writable) {
      this.child.stdin.write(JSON.stringify({ cmd: 'hide' }) + '\n');
    }
  }

  public static stop(): void {
    if (this.child && !this.child.killed) {
      this.child.kill();
      this.child = null;
    }
  }
}

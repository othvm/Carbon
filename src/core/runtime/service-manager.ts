import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { HUB_PORT } from '../config/hub.js';
import { CARBON_ROOT, storagePath } from '../config/paths.js';

export interface HubStatus {
  online: boolean;
  port: number;
  pid: number | null;
  pidAlive: boolean;
  listenerPids: number[];
}

export interface ServiceActionResult {
  ok: boolean;
  alreadyRunning?: boolean;
  message: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Windows-first lifecycle manager for the Carbon Hub.
 *
 * A stale Carbon process (crash, forced close, port conflict) used to make
 * `carbon on` / `carbon off` unreliable because everything relied on regex
 * matching only. This manager adds a PID file, port-owner detection, graceful
 * shutdown, forced cleanup and verification.
 */
export class CarbonServiceManager {
  private readonly root: string;
  private readonly port: number;
  private readonly pidFile: string;
  private readonly logFile: string;

  constructor(root = CARBON_ROOT, port = HUB_PORT) {
    this.root = root;
    this.port = port;
    this.pidFile = path.join(root, 'storage', 'carbon-service.pid');
    this.logFile = path.join(root, 'storage', 'logs', 'carbon-service.log');
  }

  public getPort(): number {
    return this.port;
  }

  public getLogFile(): string {
    return this.logFile;
  }

  public async ping(timeoutMs = 1200): Promise<boolean> {
    try {
      const res = await fetch(`http://127.0.0.1:${this.port}/api/health`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  public readPid(): number | null {
    try {
      const raw = fs.readFileSync(this.pidFile, 'utf-8').trim();
      const pid = Number(raw);
      return Number.isInteger(pid) && pid > 0 ? pid : null;
    } catch {
      return null;
    }
  }

  public isPidAlive(pid: number | null): boolean {
    if (!pid || pid <= 0) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  /** PIDs currently listening on the Hub port (Windows only; empty elsewhere). */
  public listenerPids(): number[] {
    if (process.platform !== 'win32') return [];
    try {
      const out = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-WindowStyle',
          'Hidden',
          '-Command',
          `Get-NetTCPConnection -LocalPort ${this.port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess | Sort-Object -Unique`,
        ],
        { encoding: 'utf-8', windowsHide: true, timeout: 8000 }
      );
      return out
        .split(/\r?\n/)
        .map((line) => Number(line.trim()))
        .filter((pid) => Number.isInteger(pid) && pid > 0);
    } catch {
      return [];
    }
  }

  public async status(): Promise<HubStatus> {
    const pid = this.readPid();
    const online = await this.ping();
    return {
      online,
      port: this.port,
      pid,
      pidAlive: this.isPidAlive(pid),
      listenerPids: this.listenerPids(),
    };
  }

  public async start(): Promise<ServiceActionResult> {
    if (await this.ping()) {
      return { ok: true, alreadyRunning: true, message: `Carbon Hub is already online on :${this.port}` };
    }

    // A listener without a healthy /api/health is a stale/crashed instance.
    for (const pid of this.listenerPids()) {
      this.killTree(pid);
    }
    this.killCarbonHelpers();

    const tsxBin = path.join(this.root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const entryTs = path.join(this.root, 'src', 'interfaces', 'cli', 'bin.ts');
    if (!fs.existsSync(tsxBin) || !fs.existsSync(entryTs)) {
      return {
        ok: false,
        message: `Carbon service entry is missing. Expected ${entryTs} and ${tsxBin}. Run "pnpm install" first.`,
      };
    }

    fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
    const fd = fs.openSync(this.logFile, 'a');
    try {
      const child = spawn(process.execPath, [tsxBin, entryTs, 'service'], {
        cwd: this.root,
        detached: true,
        windowsHide: true,
        stdio: ['ignore', fd, fd],
        env: {
          ...process.env,
          CARBON_PORT: String(this.port),
          PORT: String(this.port),
        },
      });
      child.unref();
      if (child.pid) {
        fs.writeFileSync(this.pidFile, String(child.pid), 'utf-8');
      }
    } finally {
      fs.closeSync(fd);
    }

    // Cold start loads skills + MCP servers; give it up to 25 seconds.
    for (let i = 0; i < 50; i++) {
      await sleep(500);
      if (await this.ping(700)) {
        return { ok: true, message: `Carbon Hub is online at http://127.0.0.1:${this.port}` };
      }
    }

    const pid = this.readPid();
    if (this.isPidAlive(pid)) this.killTree(pid as number);
    this.killCarbonHelpers();
    return {
      ok: false,
      message: `Carbon Hub did not respond. See the log: ${this.logFile}`,
    };
  }

  public async stop(): Promise<ServiceActionResult> {
    // 1. Graceful shutdown through the Hub API (requires the local hub token).
    let token = '';
    try {
      token = fs.readFileSync(storagePath('hub.token'), 'utf-8').trim();
    } catch {
      // Older installs before the token existed; fall through to PID cleanup.
    }
    try {
      await fetch(`http://127.0.0.1:${this.port}/api/service/shutdown`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { 'x-carbon-token': token } : {}) },
        body: '{}',
        signal: AbortSignal.timeout(1200),
      });
    } catch {
      // Hub may already be down.
    }

    for (let i = 0; i < 12; i++) {
      await sleep(250);
      if (!(await this.ping(500)) && this.listenerPids().length === 0) break;
    }

    // 2. PID from the pid file.
    const pid = this.readPid();
    if (this.isPidAlive(pid)) this.killTree(pid as number);

    // 3. Anything still holding the port.
    for (const listener of this.listenerPids()) {
      this.killTree(listener);
    }

    // 4. Python overlays, wake-word workers and legacy launchers.
    this.killCarbonHelpers();

    // 5. Verify.
    let closed = false;
    for (let i = 0; i < 20; i++) {
      const online = await this.ping(400);
      const listeners = this.listenerPids();
      if (!online && listeners.length === 0) {
        closed = true;
        break;
      }
      await sleep(250);
    }

    try {
      fs.rmSync(this.pidFile, { force: true });
    } catch {}

    return closed
      ? { ok: true, message: 'All Carbon services stopped; Hub port is free.' }
      : { ok: false, message: `Port ${this.port} is still in use. Check with: netstat -ano | findstr :${this.port}` };
  }

  public async restart(): Promise<ServiceActionResult> {
    const stopped = await this.stop();
    if (!stopped.ok) return stopped;
    return this.start();
  }

  private killTree(pid: number): void {
    if (!pid || pid === process.pid) return;
    try {
      execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 8000,
      });
    } catch {}
  }

  private killCarbonHelpers(): void {
    if (process.platform !== 'win32') return;
    const root = this.root.replace(/'/g, "''");
    const script = `
$root = '${root}'
$self = ${process.pid}
$targets = @(Get-CimInstance Win32_Process | Where-Object {
  $_.ProcessId -ne $self -and $_.CommandLine -and (
    (
      $_.Name -match '^pythonw?\.exe$' -and (
        $_.CommandLine -match 'desktop_host\.py' -or
        $_.CommandLine -match 'wake_worker\.py' -or
        $_.CommandLine -match 'voice_worker\.py' -or
        $_.CommandLine -match 'launch_service\.pyw'
      )
    ) -or
    (
      $_.Name -match '^node\.exe$' -and
      $_.CommandLine.IndexOf($root, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
      (
        $_.CommandLine -match 'bin\\.ts["'']?\\s+(service|desktop|voice|bar)\\b' -or
        $_.CommandLine -match 'src[\\\\/]index\\.ts'
      )
    )
  )
})
foreach ($p in $targets) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
`.trim();
    try {
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 15000,
      });
    } catch {}
  }
}

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as crypto from 'node:crypto';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { MemoryDatabase } from '../memory/database.js';
import { DeliveryRouter, type CarbonChannel } from '../orchestrator/delivery-router.js';
import { VaultManager } from '../security/vault.js';
import { sanitizedChildEnv } from '../security/env.js';
import { assertSafeFetchUrl } from '../security/url-guard.js';

const execAsync = promisify(exec);
const MAX_ALERT_KEYS = 500;

export type WatchType =
  | 'browser_download'
  | 'email'
  | 'calendar'
  | 'system_security'
  | 'url'
  | 'file'
  | 'process'
  | 'shell';

export interface CronWatch {
  id: string;
  name: string;
  watch_type: WatchType;
  target: string;
  interval_sec: number;
  target_channel: Exclude<CarbonChannel, 'auto'>;
  notify_prompt: string;
  enabled: number;
  one_shot: number;
  last_state: string | null;
  last_checked_at: number | null;
  created_at: number;
}

/**
 * ProactiveScheduler — Pure deterministic Zero-LLM / Zero-VRAM Cron engine.
 * Monitors system health/threats, Gmail, Calendar, active Chrome/Browser downloads,
 * and user-requested watches WITHOUT waking Ollama/Qwen until a trigger actually fires.
 */
export class ProactiveScheduler {
  private static instance: ProactiveScheduler;
  private db = MemoryDatabase.getInstance().getDb();
  private router = DeliveryRouter.getInstance();
  private timer: NodeJS.Timeout | null = null;
  private runningTick = false;
  private alertedKeys = new Set<string>();

  private rememberAlert(key: string): void {
    this.alertedKeys.add(key);
    if (this.alertedKeys.size > MAX_ALERT_KEYS) this.alertedKeys.clear();
  }

  public static getInstance(): ProactiveScheduler {
    const g = globalThis as any;
    if (!g.__carbonProactiveScheduler) {
      g.__carbonProactiveScheduler = new ProactiveScheduler();
    }
    return g.__carbonProactiveScheduler;
  }

  public start(tickIntervalMs = 15000): void {
    this.ensureDefaultWatches();
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch(() => {});
    }, tickIntervalMs);
    this.timer.unref?.();
    console.log('[ProactiveScheduler] Zero-LLM Cron engine active (0 MB VRAM idle).');
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private ensureDefaultWatches(): void {
    const existing = this.listWatches();
    const defaults: Array<{
      id: string;
      name: string;
      watch_type: WatchType;
      target: string;
      interval_sec: number;
      target_channel: Exclude<CarbonChannel, 'auto'>;
      notify_prompt: string;
    }> = [
      {
        id: 'default_sys_security',
        name: 'System Health & Defender Security Guard',
        watch_type: 'system_security',
        target: 'ram_disk_defender',
        interval_sec: 120,
        target_channel: 'telegram',
        notify_prompt: 'Security or resource alert detected on Othman PC.',
      },
      {
        id: 'default_gmail_important',
        name: 'Gmail Important Unread Monitor',
        watch_type: 'email',
        target: 'is:unread is:important',
        interval_sec: 180,
        target_channel: 'telegram',
        notify_prompt: 'New important unread email received.',
      },
      {
        id: 'default_calendar_upcoming',
        name: 'Calendar Upcoming Event Reminder',
        watch_type: 'calendar',
        target: '15m',
        interval_sec: 120,
        target_channel: 'telegram',
        notify_prompt: 'Upcoming Google Calendar event starting soon.',
      },
    ];

    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO cron_watches
      (id, name, watch_type, target, interval_sec, target_channel, notify_prompt, enabled, one_shot, last_state, last_checked_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, NULL, NULL, ?)
    `);

    for (const d of defaults) {
      if (!existing.some((w) => w.id === d.id)) {
        insert.run(d.id, d.name, d.watch_type, d.target, d.interval_sec, d.target_channel, d.notify_prompt, Date.now());
      }
    }
  }

  public createWatch(opts: {
    name: string;
    watch_type: WatchType;
    target?: string;
    interval_sec?: number;
    target_channel?: Exclude<CarbonChannel, 'auto'>;
    notify_prompt?: string;
    one_shot?: boolean;
  }): CronWatch {
    // A shell watch re-executes stored code every N seconds with no human in the
    // loop, which no approval prompt can make safe. It is opt-in only.
    if (opts.watch_type === 'shell' && process.env.CARBON_ALLOW_SHELL_WATCHES !== '1') {
      throw new Error(
        'Shell watches are disabled. Set CARBON_ALLOW_SHELL_WATCHES=1 in .env only if you accept unattended command execution.'
      );
    }
    if (opts.watch_type === 'url' && opts.target) {
      assertSafeFetchUrl(opts.target);
    }

    const id = `cron_${crypto.randomUUID().substring(0, 8)}`;
    const now = Date.now();
    const watch: CronWatch = {
      id,
      name: opts.name,
      watch_type: opts.watch_type,
      target: opts.target || '',
      interval_sec: Math.max(5, Number(opts.interval_sec) || 15),
      target_channel: opts.target_channel || 'telegram',
      notify_prompt: opts.notify_prompt || opts.name,
      enabled: 1,
      one_shot: opts.one_shot ? 1 : 0,
      last_state: null,
      last_checked_at: null,
      created_at: now,
    };

    // Snapshot initial active browser download state immediately so we detect exact completion!
    if (watch.watch_type === 'browser_download') {
      const snap = this.scanDownloadsSnapshot(watch.target);
      watch.last_state = JSON.stringify(snap);
    }

    this.db
      .prepare(
        `INSERT INTO cron_watches
        (id, name, watch_type, target, interval_sec, target_channel, notify_prompt, enabled, one_shot, last_state, last_checked_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        watch.id,
        watch.name,
        watch.watch_type,
        watch.target,
        watch.interval_sec,
        watch.target_channel,
        watch.notify_prompt,
        watch.enabled,
        watch.one_shot,
        watch.last_state,
        watch.last_checked_at,
        watch.created_at
      );

    return watch;
  }

  public listWatches(): CronWatch[] {
    return this.db.prepare('SELECT * FROM cron_watches ORDER BY created_at DESC').all() as unknown as CronWatch[];
  }

  public deleteWatch(idOrName: string): boolean {
    const info = this.db
      .prepare('DELETE FROM cron_watches WHERE id = ? OR lower(name) = lower(?)')
      .run(idOrName, idOrName);
    return Number(info.changes) > 0;
  }

  public async tick(forceWatchId?: string): Promise<Array<{ watchId: string; triggered: boolean; message?: string }>> {
    if (this.runningTick && !forceWatchId) return [];
    this.runningTick = true;
    const outcomes: Array<{ watchId: string; triggered: boolean; message?: string }> = [];

    try {
      const watches = this.listWatches().filter((w) => w.enabled === 1);
      const now = Date.now();

      for (const w of watches) {
        if (forceWatchId && w.id !== forceWatchId) continue;
        const elapsedSec = w.last_checked_at ? (now - w.last_checked_at) / 1000 : Infinity;
        if (!forceWatchId && elapsedSec < w.interval_sec) continue;

        const res = await this.evaluateWatch(w).catch((err) => ({
          triggered: false,
          nextState: w.last_state,
          error: err.message,
        }));

        this.db
          .prepare('UPDATE cron_watches SET last_state = ?, last_checked_at = ? WHERE id = ?')
          .run(res.nextState ?? w.last_state, now, w.id);

        if (res.triggered && 'message' in res && res.message) {
          await this.router.deliverTo(w.target_channel, {
            text: res.message,
            source: `cron:${w.watch_type}`,
          });
          if (w.one_shot === 1) {
            this.db.prepare('UPDATE cron_watches SET enabled = 0 WHERE id = ?').run(w.id);
          }
          outcomes.push({ watchId: w.id, triggered: true, message: res.message });
        } else {
          outcomes.push({ watchId: w.id, triggered: false });
        }
      }
    } finally {
      this.runningTick = false;
    }

    return outcomes;
  }

  private getDownloadsDirs(customTarget?: string): string[] {
    if (customTarget && fs.existsSync(customTarget) && fs.statSync(customTarget).isDirectory()) {
      return [customTarget];
    }
    const home = os.homedir();
    const candidates = [
      path.join(home, 'Downloads'),
      path.join(home, 'Desktop'),
    ];
    return candidates.filter((p) => fs.existsSync(p));
  }

  private scanDownloadsSnapshot(filterTarget?: string): {
    activePartials: Array<{ dir: string; file: string; baseName: string; size: number }>;
    seenFiles: string[];
  } {
    const dirs = this.getDownloadsDirs(filterTarget);
    const needle =
      filterTarget && !fs.existsSync(filterTarget) ? filterTarget.trim().toLowerCase() : '';
    const activePartials: Array<{ dir: string; file: string; baseName: string; size: number }> = [];
    const seenFiles: string[] = [];

    for (const dir of dirs) {
      let entries: string[] = [];
      try {
        entries = fs.readdirSync(dir);
      } catch {
        continue;
      }

      for (const file of entries) {
        if (needle && !file.toLowerCase().includes(needle)) continue;
        const full = path.join(dir, file);
        if (/\.(crdownload|part|tmp|opdownload)$/i.test(file)) {
          try {
            const st = fs.statSync(full);
            activePartials.push({
              dir,
              file,
              baseName: file.replace(/\.(crdownload|part|tmp|opdownload)$/i, ''),
              size: st.size,
            });
          } catch {}
        } else {
          seenFiles.push(full);
        }
      }
    }

    return { activePartials, seenFiles };
  }

  private async getGoogleAccessToken(): Promise<string | null> {
    const vault = VaultManager.getInstance();
    const vEntry = vault.getService('google_workspace') || vault.getService('google');
    const refresh = vEntry?.keys?.refresh_token || process.env.GOOGLE_REFRESH_TOKEN;
    if (!refresh) return null;
    const clientId = vEntry?.keys?.client_id || vEntry?.keys?.apiKey || process.env.GOOGLE_CLIENT_ID || '';
    const clientSecret = vEntry?.keys?.client_secret || process.env.GOOGLE_CLIENT_SECRET || '';
    if (!clientId || !clientSecret) return null;

    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refresh,
        grant_type: 'refresh_token',
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { access_token?: string };
    return data.access_token || null;
  }

  private async evaluateWatch(w: CronWatch): Promise<{
    triggered: boolean;
    message?: string;
    nextState?: string | null;
  }> {
    if (w.watch_type === 'browser_download') {
      let prev: { activePartials: Array<{ dir: string; file: string; baseName: string }> } = {
        activePartials: [],
      };
      if (w.last_state) {
        try {
          prev = JSON.parse(w.last_state);
          if (!Array.isArray(prev.activePartials)) prev = { activePartials: [] };
        } catch {
          prev = { activePartials: [] };
        }
      }
      const curr = this.scanDownloadsSnapshot(w.target);

      const completedNames: string[] = [];
      for (const p of prev.activePartials || []) {
        const stillPartial = curr.activePartials.some((c) => c.file === p.file && c.dir === p.dir);
        if (!stillPartial) {
          const finalExists = fs.existsSync(path.join(p.dir, p.baseName));
          if (finalExists) {
            completedNames.push(p.baseName || p.file);
          }
        }
      }

      if (completedNames.length > 0) {
        return {
          triggered: true,
          message: `✅ Download completed in Chrome/Downloads: ${completedNames.join(', ')}`,
          nextState: JSON.stringify(curr),
        };
      }

      return { triggered: false, nextState: JSON.stringify(curr) };
    }

    if (w.watch_type === 'system_security') {
      const totalMemGb = os.totalmem() / 1024 ** 3;
      const freeMemGb = os.freemem() / 1024 ** 3;
      const freePct = (freeMemGb / totalMemGb) * 100;
      const alerts: string[] = [];

      if (freePct < 8) {
        alerts.push(`Low RAM: only ${freeMemGb.toFixed(2)} GB free (${freePct.toFixed(1)}%).`);
      }

      try {
        const { stdout } = await execAsync(
          'powershell.exe -NoProfile -WindowStyle Hidden -Command "$t = Get-MpThreatDetection -ErrorAction SilentlyContinue | Where-Object { $_.InitialDetectionTime -gt (Get-Date).AddMinutes(-15) }; if ($t) { $t | Select-Object -First 3 ThreatID,Resources | ConvertTo-Json -Compress }"',
          { windowsHide: true, timeout: 6000, env: sanitizedChildEnv() }
        );
        const trimmed = stdout.trim();
        if (trimmed && !this.alertedKeys.has(`defender:${trimmed}`)) {
          this.rememberAlert(`defender:${trimmed}`);
          alerts.push(`🚨 Windows Defender recent threat detected: ${trimmed}`);
        }
      } catch {}

      try {
        const { stdout: diskOut } = await execAsync(
          'powershell.exe -NoProfile -WindowStyle Hidden -Command "[math]::Round((Get-PSDrive C).Free / 1GB, 2)"',
          { windowsHide: true, timeout: 4000, env: sanitizedChildEnv() }
        );
        const freeC = parseFloat(diskOut.trim());
        if (!Number.isNaN(freeC) && freeC < 8) {
          const key = `disk_c_${Math.floor(freeC)}`;
          if (!this.alertedKeys.has(key)) {
            this.rememberAlert(key);
            alerts.push(`Low Disk C: only ${freeC} GB remaining.`);
          }
        }
      } catch {}

      if (alerts.length > 0 && w.last_state !== alerts.join('|')) {
        return {
          triggered: true,
          message: `🛡️ Carbon Proactive Guard Alert:\n${alerts.join('\n')}`,
          nextState: alerts.join('|'),
        };
      }
      return { triggered: false, nextState: alerts.length === 0 ? 'healthy' : w.last_state };
    }

    if (w.watch_type === 'email') {
      const token = await this.getGoogleAccessToken();
      if (!token) return { triggered: false };

      const q = encodeURIComponent(w.target || 'is:unread is:important');
      const listResp = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=1&q=${q}`,
        { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) }
      );
      if (!listResp.ok) return { triggered: false };
      const listData = (await listResp.json()) as { messages?: Array<{ id: string }> };
      const latestId = listData.messages?.[0]?.id;
      if (!latestId) return { triggered: false };

      // First run establishes baseline without spamming old emails
      if (!w.last_state) {
        return { triggered: false, nextState: latestId };
      }

      if (latestId !== w.last_state) {
        const msgResp = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${latestId}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`,
          { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) }
        );
        let subj = 'New important email';
        let from = '';
        if (msgResp.ok) {
          const detail = (await msgResp.json()) as any;
          const headers: Array<{ name: string; value: string }> = detail.payload?.headers || [];
          subj = headers.find((h) => h.name === 'Subject')?.value || subj;
          from = headers.find((h) => h.name === 'From')?.value || '';
        }
        return {
          triggered: true,
          message: `📧 Important Email Received:\nFrom: ${from}\nSubject: ${subj}`,
          nextState: latestId,
        };
      }
      return { triggered: false, nextState: latestId };
    }

    if (w.watch_type === 'calendar') {
      const token = await this.getGoogleAccessToken();
      if (!token) return { triggered: false };

      const nowIso = new Date().toISOString();
      const soonIso = new Date(Date.now() + 16 * 60 * 1000).toISOString();
      const calResp = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${encodeURIComponent(nowIso)}&timeMax=${encodeURIComponent(soonIso)}&singleEvents=true&orderBy=startTime`,
        { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) }
      );
      if (!calResp.ok) return { triggered: false };
      const data = (await calResp.json()) as { items?: Array<{ id: string; summary?: string; start?: { dateTime?: string } }> };
      const first = data.items?.[0];
      if (!first) return { triggered: false };

      const dedupKey = `cal_${first.id}_${first.start?.dateTime || ''}`;
      if (w.last_state !== dedupKey && !this.alertedKeys.has(dedupKey)) {
        this.rememberAlert(dedupKey);
        return {
          triggered: true,
          message: `📅 Upcoming Calendar Event: "${first.summary || 'Untitled'}" at ${first.start?.dateTime || 'soon'}`,
          nextState: dedupKey,
        };
      }
      return { triggered: false };
    }

    if (w.watch_type === 'url') {
      assertSafeFetchUrl(w.target);
      const r = await fetch(w.target, {
        signal: AbortSignal.timeout(8000),
        redirect: 'follow',
      });
      const text = (await r.text()).slice(0, 1500);
      const sig = `${r.status}:${text.length}:${text.slice(0, 120)}`;
      if (!w.last_state) return { triggered: false, nextState: sig };
      if (sig !== w.last_state) {
        return {
          triggered: true,
          message: `🌐 Watch updated (${w.name}): HTTP ${r.status} changed on ${w.target}`,
          nextState: sig,
        };
      }
      return { triggered: false };
    }

    if (w.watch_type === 'file') {
      const exists = fs.existsSync(w.target);
      const stat = exists ? fs.statSync(w.target) : null;
      const sig = exists ? `1:${stat!.size}:${Math.floor(stat!.mtimeMs)}` : '0';
      if (!w.last_state) return { triggered: false, nextState: sig };
      if (sig !== w.last_state) {
        return {
          triggered: true,
          message: `📁 File Watch (${w.name}): ${w.target} ${exists ? `updated (${stat!.size} bytes)` : 'removed/renamed'}`,
          nextState: sig,
        };
      }
      return { triggered: false };
    }

    if (w.watch_type === 'process') {
      const safeProc = w.target.replace(/[^a-zA-Z0-9_.-]/g, '');
      const { stdout } = await execAsync(
        `powershell.exe -NoProfile -WindowStyle Hidden -Command "if (Get-Process -Name '${safeProc}' -ErrorAction SilentlyContinue) { 'RUNNING' } else { 'STOPPED' }"`,
        { windowsHide: true, timeout: 4000, env: sanitizedChildEnv() }
      ).catch(() => ({ stdout: 'UNKNOWN' }));
      const state = stdout.trim();
      if (!w.last_state) return { triggered: false, nextState: state };
      if (state !== w.last_state) {
        return {
          triggered: true,
          message: `⚙️ Process Watch (${safeProc}): state changed ${w.last_state} -> ${state}`,
          nextState: state,
        };
      }
      return { triggered: false };
    }

    if (w.watch_type === 'shell') {
      const encoded = Buffer.from(String(w.target || ''), 'utf16le').toString('base64');
      const { stdout } = await execAsync(
        `powershell.exe -NoProfile -WindowStyle Hidden -EncodedCommand ${encoded}`,
        { windowsHide: true, timeout: 8000, env: sanitizedChildEnv() }
      );
      const out = stdout.trim();
      if (!w.last_state) return { triggered: false, nextState: out };
      if (out && out !== w.last_state) {
        return {
          triggered: true,
          message: `🔔 Watch (${w.name}): ${out.slice(0, 600)}`,
          nextState: out,
        };
      }
      return { triggered: false };
    }

    return { triggered: false };
  }
}

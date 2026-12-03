import { statfsSync } from "node:fs";
import { cpus, freemem, totalmem } from "node:os";
import type { Store } from "./db.js";
import { announceTelegram, speakLocal } from "./notify.js";

/**
 * The watcher samples the machine, keeps a week of signals and speaks only when
 * something is both new and worth interrupting for. It never reads other apps'
 * content and never takes screenshots.
 */

interface Sample {
  cpu: number;
  freeMemoryRatio: number;
  freeDiskGb: number;
  uptimeHours: number;
}

const GB = 1024 ** 3;

export class Watcher {
  private timer: NodeJS.Timeout | undefined;
  private lastSampleAt = 0;
  private lastCpu: { idle: number; total: number } | null = null;
  private highCpuSamples = 0;
  private alertTimes: number[] = [];
  private startedAt = Date.now();

  constructor(private readonly store: Store) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), 15_000);
    this.timer.unref();
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private sample(): Sample {
    const totals = cpus().reduce(
      (sum, cpu) => {
        const times = cpu.times;
        return { idle: sum.idle + times.idle, total: sum.total + Object.values(times).reduce((a, b) => a + b, 0) };
      },
      { idle: 0, total: 0 },
    );
    let cpuPercent = 0;
    if (this.lastCpu) {
      const idle = totals.idle - this.lastCpu.idle;
      const total = totals.total - this.lastCpu.total;
      cpuPercent = total > 0 ? Math.max(0, Math.min(100, 100 * (1 - idle / total))) : 0;
    }
    this.lastCpu = totals;
    let freeDiskGb = 0;
    try {
      const stats = statfsSync(process.cwd());
      freeDiskGb = (Number(stats.bavail) * Number(stats.bsize)) / GB;
    } catch {
      freeDiskGb = 0;
    }
    return {
      cpu: cpuPercent,
      freeMemoryRatio: totalmem() > 0 ? freemem() / totalmem() : 1,
      freeDiskGb,
      uptimeHours: (Date.now() - this.startedAt) / 3_600_000,
    };
  }

  /** One quiet alert per key per hour, and never more than three in an hour. */
  private shouldAlert(key: string): boolean {
    const now = Date.now();
    this.alertTimes = this.alertTimes.filter((time) => now - time < 3_600_000);
    if (this.alertTimes.length >= 3) return false;
    const last = this.store.minutesSinceSignal(key);
    return last === null || last > 60;
  }

  private raise(key: string, severity: "medium" | "high", value: number, note: string): void {
    if (!this.shouldAlert(key)) return;
    this.alertTimes.push(Date.now());
    this.store.addSignal({ kind: "system", key, value, severity, note });
    const settings = this.store.getSettings();
    // Quiet hours cover speech, not the record: 23:00–07:00 stays silent.
    const hour = new Date().getHours();
    const quiet = hour >= 23 || hour < 7;
    if (settings.watcher.speak && !quiet) speakLocal(note);
    void announceTelegram(this.store, `Carbon noticed: ${note}`);
    this.store.audit("watch:alert", `${severity} ${key} ${value.toFixed(1)}`);
  }

  private async tick(): Promise<void> {
    const settings = this.store.getSettings();
    if (!settings.watcher.enabled) return;
    const now = Date.now();
    if (now - this.lastSampleAt < Math.max(15, settings.watcher.intervalSec) * 1000) return;
    this.lastSampleAt = now;

    const sample = this.sample();
    if (sample.cpu > 92) this.highCpuSamples += 1;
    else this.highCpuSamples = 0;

    if (this.highCpuSamples >= 3) {
      this.raise(
        "cpu-sustained",
        "medium",
        sample.cpu,
        `The CPU has stayed above 90% for several minutes (${Math.round(sample.cpu)}% now).`,
      );
    }
    if (sample.freeMemoryRatio < 0.08) {
      this.raise(
        "memory-low",
        "high",
        sample.freeMemoryRatio * 100,
        `Free memory is down to ${Math.round(sample.freeMemoryRatio * 100)}%.`,
      );
    }
    if (sample.freeDiskGb > 0 && sample.freeDiskGb < 5) {
      this.raise(
        "disk-low",
        "high",
        sample.freeDiskGb,
        `Only ${sample.freeDiskGb.toFixed(1)} GB of disk space is left.`,
      );
    }
    this.store.pruneSignals(7);
  }

  status(): { enabled: boolean; signals: ReturnType<Store["listSignals"]> } {
    return {
      enabled: this.store.getSettings().watcher.enabled,
      signals: this.store.listSignals(40),
    };
  }
}

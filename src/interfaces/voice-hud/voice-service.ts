import { spawn, type ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import * as fs from 'node:fs';
import * as crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WorkspaceManager } from '../../core/runtime/workspace-manager.js';

interface PendingRequest {
  resolve: (data: any) => void;
  reject: (err: Error) => void;
}

export class VoiceService {
  private static instance: VoiceService;
  private worker: ChildProcess | null = null;
  private readyPromise: Promise<void> | null = null;
  private pending = new Map<string, PendingRequest>();
  private buffer = '';
  private workspace = WorkspaceManager.getInstance();

  public static getInstance(): VoiceService {
    if (!VoiceService.instance) {
      VoiceService.instance = new VoiceService();
    }
    return VoiceService.instance;
  }

  private resolvePython(): string {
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

  public ensureStarted(): Promise<void> {
    if (this.readyPromise && this.worker && !this.worker.killed) {
      return this.readyPromise;
    }

    const here = path.dirname(fileURLToPath(import.meta.url));
    const scriptPath = path.join(here, 'voice_worker.py');
    const proc = spawn(this.resolvePython(), [scriptPath], {
      cwd: here,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.worker = proc;

    this.readyPromise = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        resolve(); // Continue even if warmup takes a moment
      }, 15000);

      proc.stdout?.on('data', (chunk) => {
        this.buffer += chunk.toString('utf-8');
        const lines = this.buffer.split('\n');
        this.buffer = lines.pop() || '';

        for (const raw of lines) {
          const trimmed = raw.trim();
          if (!trimmed) continue;
          try {
            const msg = JSON.parse(trimmed);
            if (msg.ready) {
              clearTimeout(timeout);
              resolve();
              continue;
            }
            if (msg.id && this.pending.has(msg.id)) {
              const req = this.pending.get(msg.id)!;
              this.pending.delete(msg.id);
              if (msg.error) req.reject(new Error(msg.error));
              else req.resolve(msg);
            }
          } catch {
            // ignore non-json log
          }
        }
      });

      proc.on('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });

      proc.on('exit', () => {
        for (const { reject: rej } of this.pending.values()) {
          rej(new Error('Voice worker exited'));
        }
        this.pending.clear();
        this.worker = null;
        this.readyPromise = null;
      });
    });

    return this.readyPromise;
  }

  private async sendCommand(payload: Record<string, any>, timeoutMs: number = 30000): Promise<any> {
    await this.ensureStarted();
    const id = crypto.randomUUID().substring(0, 8);
    return new Promise((resolve, reject) => {
      if (!this.worker?.stdin?.writable) {
        return reject(new Error('Voice worker stdin unavailable'));
      }
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) {
          reject(new Error(`Voice worker command "${payload.cmd}" timed out after ${timeoutMs}ms`));
        }
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (val) => { clearTimeout(timer); resolve(val); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
      this.worker.stdin.write(JSON.stringify({ id, ...payload }) + '\n');
    });
  }

  public async transcribeAudioBuffer(wavBuffer: Buffer): Promise<{ text: string; language: string }> {
    this.ttsSeq = (this.ttsSeq + 1) % 100000;
    const filename = `stt_${Date.now()}_${this.ttsSeq}.wav`;
    const wavPath = this.workspace.resolvePath(filename, false);
    fs.writeFileSync(wavPath, wavBuffer);

    try {
      const res = await this.sendCommand({ cmd: 'stt', audio_path: wavPath });
      return { text: res.text || '', language: res.language || 'en' };
    } finally {
      try {
        if (fs.existsSync(wavPath)) fs.unlinkSync(wavPath);
      } catch {}
    }
  }

  private ttsSeq = 0;

  public async synthesizeSpeech(text: string): Promise<{ audioUrl: string; filePath: string }> {
    this.ttsSeq = (this.ttsSeq + 1) % 100000;
    const filename = `tts_${Date.now()}_${this.ttsSeq}.wav`;
    const outPath = this.workspace.resolvePath(filename, false);
    const res = await this.sendCommand({ cmd: 'tts', text, out_path: outPath });
    const actualFile = path.basename(res.path || outPath);
    return {
      audioUrl: `/scratch/${encodeURIComponent(actualFile)}`,
      filePath: res.path || outPath,
    };
  }

  public getAckAudioUrl(): string | null {
    const candidates = ['ack_0.wav', 'ack_1.wav', 'ack_2.wav', 'ack_working.wav']
      .filter((name) => fs.existsSync(this.workspace.resolvePath(name, false)));
    if (candidates.length === 0) return null;
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    return `/scratch/${chosen}`;
  }

  public getListeningAckAudioUrl(): string | null {
    const p = this.workspace.resolvePath('ack_listening.wav', false);
    return fs.existsSync(p) ? '/scratch/ack_listening.wav' : this.getAckAudioUrl();
  }

  public stop(): void {
    if (this.worker && !this.worker.killed) {
      this.worker.kill();
      this.worker = null;
      this.readyPromise = null;
    }
  }
}

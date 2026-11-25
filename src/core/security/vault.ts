import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ensureDir, storagePath, writeFileAtomic } from '../config/paths.js';

interface EncryptedEnvelope {
  v: 1;
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  data: string;
}

export interface ServiceSecretEntry {
  baseUrl?: string;
  keys: Record<string, string>;
  accounts?: string[];
  meta?: Record<string, string>;
  updatedAt: number;
}

type VaultStore = Record<string, ServiceSecretEntry>;

/**
 * AES-256-GCM encrypted secrets vault.
 *
 * Hardening applied here:
 *  - the master key lives outside the ciphertext directory (storage/.vault.key),
 *    instead of next to secrets.enc.json where a single folder copy leaked both;
 *  - every write is atomic (temp + fsync + rename) so a crash cannot truncate it;
 *  - a corrupt store is backed up and reported instead of crashing the boot or
 *    being silently replaced by an empty vault.
 *
 * The OS keychain (DPAPI/Keychain) remains the next step; see the security notes.
 */
export class VaultManager {
  private static instance: VaultManager;
  private vaultDir: string;
  private keyFile: string;
  private storeFile: string;
  private masterKey: Buffer;
  private rotationCursor = new Map<string, number>();
  private lastError: string | null = null;

  private constructor() {
    this.vaultDir = ensureDir(storagePath('vault'));
    this.keyFile = storagePath('.vault.key');
    this.storeFile = path.join(this.vaultDir, 'secrets.enc.json');
    this.masterKey = this.loadOrCreateMasterKey();
  }

  public static getInstance(): VaultManager {
    if (!VaultManager.instance) {
      VaultManager.instance = new VaultManager();
    }
    return VaultManager.instance;
  }

  public getStatus(): { healthy: boolean; error: string | null; store: string } {
    return { healthy: this.lastError === null, error: this.lastError, store: this.storeFile };
  }

  private loadOrCreateMasterKey(): Buffer {
    const envKey = process.env.CARBON_VAULT_KEY;
    if (envKey) {
      // Kept byte-compatible with existing vaults. A passphrase-derived key
      // (scrypt/argon2) belongs with the OS keychain migration.
      return crypto.createHash('sha256').update(envKey).digest();
    }

    const readKey = (file: string): Buffer | null => {
      try {
        if (!fs.existsSync(file)) return null;
        const buf = Buffer.from(fs.readFileSync(file, 'utf-8').trim(), 'hex');
        return buf.length === 32 ? buf : null;
      } catch {
        return null;
      }
    };

    const current = readKey(this.keyFile);
    if (current) return current;

    // One-time migration away from storage/vault/.master.key.
    const legacyFile = path.join(this.vaultDir, '.master.key');
    const legacy = readKey(legacyFile);
    if (legacy) {
      writeFileAtomic(this.keyFile, legacy.toString('hex'), 0o600);
      try {
        fs.rmSync(legacyFile, { force: true });
        console.log('[Vault] Master key moved out of the ciphertext directory to storage/.vault.key');
      } catch {
        /* leave the legacy copy if it is locked; the new copy is authoritative */
      }
      return legacy;
    }

    const fresh = crypto.randomBytes(32);
    // 'wx' avoids two racing processes silently overwriting each other's key.
    try {
      fs.writeFileSync(this.keyFile, fresh.toString('hex'), { mode: 0o600, flag: 'wx' });
      return fresh;
    } catch {
      const raced = readKey(this.keyFile);
      if (raced) return raced;
      throw new Error(`Unable to create or read the vault key at ${this.keyFile}`);
    }
  }

  private readStore(): VaultStore {
    if (!fs.existsSync(this.storeFile)) return {};

    try {
      const raw = JSON.parse(fs.readFileSync(this.storeFile, 'utf-8')) as EncryptedEnvelope;
      if (raw?.alg !== 'aes-256-gcm' || !raw.iv || !raw.tag || !raw.data) {
        throw new Error('unrecognised vault envelope');
      }
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        this.masterKey,
        Buffer.from(raw.iv, 'base64')
      );
      decipher.setAuthTag(Buffer.from(raw.tag, 'base64'));
      const plain = Buffer.concat([
        decipher.update(Buffer.from(raw.data, 'base64')),
        decipher.final(),
      ]).toString('utf-8');
      const store = JSON.parse(plain) as VaultStore;
      this.lastError = null;
      return store && typeof store === 'object' ? store : {};
    } catch (err: any) {
      const backup = `${this.storeFile}.corrupt-${Date.now()}`;
      try {
        fs.copyFileSync(this.storeFile, backup);
      } catch {
        /* best effort */
      }
      this.lastError =
        `The encrypted vault could not be read (${err.message}). ` +
        `A copy was kept at ${backup}. Re-save the affected keys to restore access.`;
      console.error(`[Vault] ${this.lastError}`);
      return {};
    }
  }

  private writeStore(store: VaultStore): void {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.masterKey, iv);
    const encrypted = Buffer.concat([
      cipher.update(JSON.stringify(store), 'utf-8'),
      cipher.final(),
    ]);
    const env: EncryptedEnvelope = {
      v: 1,
      alg: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: encrypted.toString('base64'),
    };
    writeFileAtomic(this.storeFile, JSON.stringify(env, null, 2), 0o600);
    this.lastError = null;
  }

  public setService(
    service: string,
    payload: {
      baseUrl?: string;
      keys?: Record<string, string>;
      accounts?: string[];
      meta?: Record<string, string>;
    }
  ): void {
    const id = service.toLowerCase().trim();
    if (!/^[a-z0-9_-]{1,64}$/.test(id)) {
      throw new Error(`Invalid service id "${service}" (use letters, digits, _ or -).`);
    }
    const store = this.readStore();
    const prev = store[id] || { keys: {}, updatedAt: Date.now() };
    const cleanAccounts = (payload.accounts ?? prev.accounts ?? []).filter(
      (a) => a && a.trim().length > 0
    );
    store[id] = {
      baseUrl: payload.baseUrl ?? prev.baseUrl,
      keys: { ...prev.keys, ...(payload.keys || {}) },
      accounts: cleanAccounts.length > 0 ? cleanAccounts : undefined,
      meta: { ...(prev.meta || {}), ...(payload.meta || {}) },
      updatedAt: Date.now(),
    };
    this.writeStore(store);
  }

  public getService(service: string): ServiceSecretEntry | null {
    const id = service.toLowerCase().trim();
    const store = this.readStore();
    return store[id] || null;
  }

  public getSecret(service: string, keyName: string = 'api_key'): string | null {
    const entry = this.getService(service);
    if (!entry) return null;
    if (entry.keys[keyName]) return entry.keys[keyName];
    if (entry.accounts && entry.accounts.length > 0) return entry.accounts[0];
    return null;
  }

  public getAllAccounts(service: string): string[] {
    const entry = this.getService(service);
    if (!entry) return [];
    const list: string[] = [];
    if (entry.accounts) list.push(...entry.accounts);
    if (entry.keys.api_key && !list.includes(entry.keys.api_key)) {
      list.unshift(entry.keys.api_key);
    }
    return list.filter((k) => Boolean(k && k.trim()));
  }

  public getNextRotatedKey(service: string): string | null {
    const accounts = this.getAllAccounts(service);
    if (accounts.length === 0) return null;
    const id = service.toLowerCase().trim();
    const idx = (this.rotationCursor.get(id) ?? 0) % accounts.length;
    this.rotationCursor.set(id, (idx + 1) % accounts.length);
    return accounts[idx];
  }

  /** Safe redacted listing — never returns secret values to LLM context. */
  public listServices(): Array<{
    service: string;
    baseUrl?: string;
    keyNames: string[];
    accountsCount: number;
    meta?: Record<string, string>;
  }> {
    const store = this.readStore();
    return Object.entries(store).map(([service, entry]) => ({
      service,
      baseUrl: entry.baseUrl,
      keyNames: Object.keys(entry.keys || {}),
      accountsCount: entry.accounts?.length || (entry.keys?.api_key ? 1 : 0),
      meta: entry.meta,
    }));
  }
}

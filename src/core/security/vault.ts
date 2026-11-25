import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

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
 * AES-256-GCM Encrypted Secrets Vault
 * Stores all external API keys, tokens, and multi-account pools securely on disk.
 * Secret values are resolved strictly inside trusted TypeScript executors and never sent to LLM context.
 */
export class VaultManager {
  private static instance: VaultManager;
  private vaultDir: string;
  private keyFile: string;
  private storeFile: string;
  private masterKey: Buffer;
  private rotationCursor = new Map<string, number>();

  private constructor() {
    this.vaultDir = path.resolve(process.cwd(), 'storage', 'vault');
    fs.mkdirSync(this.vaultDir, { recursive: true });
    this.keyFile = path.join(this.vaultDir, '.master.key');
    this.storeFile = path.join(this.vaultDir, 'secrets.enc.json');
    this.masterKey = this.loadOrCreateMasterKey();
  }

  public static getInstance(): VaultManager {
    if (!VaultManager.instance) {
      VaultManager.instance = new VaultManager();
    }
    return VaultManager.instance;
  }

  private loadOrCreateMasterKey(): Buffer {
    if (process.env.CARBON_VAULT_KEY) {
      return crypto.createHash('sha256').update(process.env.CARBON_VAULT_KEY).digest();
    }
    if (fs.existsSync(this.keyFile)) {
      const hex = fs.readFileSync(this.keyFile, 'utf-8').trim();
      const buf = Buffer.from(hex, 'hex');
      if (buf.length === 32) return buf;
    }
    const fresh = crypto.randomBytes(32);
    fs.writeFileSync(this.keyFile, fresh.toString('hex'), { mode: 0o600 });
    return fresh;
  }

  private readStore(): VaultStore {
    if (!fs.existsSync(this.storeFile)) return {};
    const raw = JSON.parse(fs.readFileSync(this.storeFile, 'utf-8')) as EncryptedEnvelope;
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
    return JSON.parse(plain) as VaultStore;
  }

  private writeStore(store: VaultStore): void {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.masterKey, iv);
    const encrypted = Buffer.concat([
      cipher.update(JSON.stringify(store), 'utf-8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    const env: EncryptedEnvelope = {
      v: 1,
      alg: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      data: encrypted.toString('base64'),
    };
    fs.writeFileSync(this.storeFile, JSON.stringify(env, null, 2), { mode: 0o600 });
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
    const store = this.readStore();
    const prev = store[id] || { keys: {}, updatedAt: Date.now() };
    const cleanAccounts = (payload.accounts ?? prev.accounts ?? []).filter((a) => a && a.trim().length > 0);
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

  /** Safe redacted listing — never returns secret values to LLM context */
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

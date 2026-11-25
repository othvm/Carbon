import * as crypto from 'node:crypto';
import type { RiskLevel } from './permissions.js';

export interface PendingApproval {
  id: string;
  toolName: string;
  args: Record<string, any>;
  risk: RiskLevel;
  reason: string;
  origin: 'agent' | 'human';
  createdAt: number;
  expiresAt: number;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
}

interface Waiter {
  record: PendingApproval;
  resolve: (approved: boolean) => void;
  timer: NodeJS.Timeout;
}

export type ApprovalListener = (record: PendingApproval) => void;

/**
 * In-memory approval broker.
 *
 * An 'ask' decision used to be a dead end: the model was told to "ask Othman"
 * and the run simply stopped. The broker turns it into a real blocking question
 * that the Hub, the floating bar, the CLI or Telegram can answer, and that
 * expires safely (deny) instead of hanging forever.
 */
export class ApprovalBroker {
  private static instance: ApprovalBroker;
  private waiters = new Map<string, Waiter>();
  private history: PendingApproval[] = [];
  private listeners = new Set<ApprovalListener>();

  public static getInstance(): ApprovalBroker {
    if (!ApprovalBroker.instance) {
      ApprovalBroker.instance = new ApprovalBroker();
    }
    return ApprovalBroker.instance;
  }

  private timeoutMs(): number {
    const raw = Number(process.env.CARBON_APPROVAL_TIMEOUT_SEC);
    return Number.isFinite(raw) && raw > 5 ? raw * 1000 : 180_000;
  }

  public create(input: {
    toolName: string;
    args: Record<string, any>;
    risk: RiskLevel;
    reason: string;
    origin?: 'agent' | 'human';
  }): PendingApproval {
    const id = `apr_${crypto.randomUUID().slice(0, 8)}`;
    const now = Date.now();
    const record: PendingApproval = {
      id,
      toolName: input.toolName,
      args: input.args,
      risk: input.risk,
      reason: input.reason,
      origin: input.origin || 'agent',
      createdAt: now,
      expiresAt: now + this.timeoutMs(),
      status: 'pending',
    };

    const promise = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        const waiter = this.waiters.get(id);
        if (!waiter) return;
        waiter.record.status = 'expired';
        this.waiters.delete(id);
        this.promises.delete(id);
        this.remember(waiter.record);
        resolve(false);
      }, this.timeoutMs());
      timer.unref?.();

      this.waiters.set(id, { record, resolve, timer });
    });

    // Stash the promise on the record lookup path so callers can await later.
    this.promises.set(id, promise);

    for (const listener of this.listeners) {
      try {
        listener({ ...record });
      } catch {
        /* a broken interface must not break the run */
      }
    }

    return record;
  }

  private promises = new Map<string, Promise<boolean>>();
  private resolvedCache = new Map<string, boolean>();

  public waitFor(id: string): Promise<boolean> {
    if (this.resolvedCache.has(id)) {
      return Promise.resolve(Boolean(this.resolvedCache.get(id)));
    }
    const existing = this.promises.get(id);
    if (existing) return existing;
    // Unknown or already-expired id: deny.
    return Promise.resolve(false);
  }

  public resolve(id: string, approved: boolean): PendingApproval | null {
    const waiter = this.waiters.get(id);
    if (!waiter) {
      const past = this.history.find((h) => h.id === id);
      return past || null;
    }
    clearTimeout(waiter.timer);
    waiter.record.status = approved ? 'approved' : 'rejected';
    this.waiters.delete(id);
    this.promises.delete(id);
    this.remember(waiter.record);
    this.resolvedCache.set(id, approved);
    if (this.resolvedCache.size > 200) {
      const oldest = this.resolvedCache.keys().next().value;
      if (oldest) this.resolvedCache.delete(oldest);
    }
    waiter.resolve(approved);
    return waiter.record;
  }

  public listPending(): PendingApproval[] {
    return Array.from(this.waiters.values(), (w) => ({ ...w.record }));
  }

  public recent(limit = 20): PendingApproval[] {
    return this.history.slice(-limit).reverse();
  }

  public onRequest(listener: ApprovalListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public denyAll(reason = 'Carbon is shutting down'): void {
    for (const [id, waiter] of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.record.status = 'rejected';
      this.remember(waiter.record);
      this.resolvedCache.set(id, false);
      waiter.resolve(false);
    }
    this.waiters.clear();
    void reason;
  }

  private remember(record: PendingApproval): void {
    this.history.push(record);
    if (this.history.length > 200) this.history.shift();
  }
}

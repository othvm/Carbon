import { MemoryDatabase } from '../memory/database.js';
import * as fs from 'node:fs';

export type CarbonChannel = 'cli' | 'floating_bar' | 'voice_hud' | 'telegram' | 'auto';

export interface OutboundMessage {
  text: string;
  source?: string;
  filePath?: string;
  previewUrl?: string;
}

type ChannelSender = (msg: OutboundMessage) => Promise<void> | void;

export class DeliveryRouter {
  private static instance: DeliveryRouter;
  private db = MemoryDatabase.getInstance().getDb();
  private senders = new Map<string, Set<ChannelSender>>();
  private shutdownHandler: ((reason?: string) => Promise<void> | void) | null = null;
  private stickyRoute: CarbonChannel = 'auto';
  private nextTurnRoute: CarbonChannel | null = null;

  private constructor() {
    const saved = this.getState('reply_route');
    if (saved && ['cli', 'floating_bar', 'voice_hud', 'telegram', 'auto'].includes(saved)) {
      this.stickyRoute = saved as CarbonChannel;
    }
  }

  public static getInstance(): DeliveryRouter {
    const g = globalThis as any;
    if (!g.__carbonDeliveryRouter) {
      g.__carbonDeliveryRouter = new DeliveryRouter();
    }
    return g.__carbonDeliveryRouter;
  }

  public setState(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, value, Date.now());
  }

  public getState(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM app_state WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : null;
  }

  public registerTelegramOwnerChat(chatId: string | number): void {
    this.setState('telegram_owner_chat_id', String(chatId));
  }

  public getTelegramOwnerChatId(): string | null {
    return (
      this.getState('telegram_owner_chat_id') ||
      process.env.TELEGRAM_ADMIN_CHAT_ID ||
      process.env.TELEGRAM_ALLOWED_USER_ID ||
      null
    );
  }

  public subscribe(channel: Exclude<CarbonChannel, 'auto'>, sender: ChannelSender): () => void {
    if (!this.senders.has(channel)) {
      this.senders.set(channel, new Set());
    }
    this.senders.get(channel)!.add(sender);
    return () => {
      this.senders.get(channel)?.delete(sender);
    };
  }

  public setReplyRoute(channel: CarbonChannel, sticky = true): void {
    if (sticky) {
      this.stickyRoute = channel;
      this.nextTurnRoute = null;
      this.setState('reply_route', channel);
    } else {
      this.nextTurnRoute = channel;
    }
  }

  public resolveTargetChannel(currentInputChannel: Exclude<CarbonChannel, 'auto'>): Exclude<CarbonChannel, 'auto'> {
    if (this.nextTurnRoute && this.nextTurnRoute !== 'auto') {
      const target = this.nextTurnRoute;
      this.nextTurnRoute = null;
      return target;
    }
    if (this.stickyRoute && this.stickyRoute !== 'auto') {
      return this.stickyRoute;
    }
    return currentInputChannel;
  }

  public getRouteStatus(): { stickyRoute: CarbonChannel; activeSubscribers: Record<string, number>; telegramChatKnown: boolean } {
    const activeSubscribers: Record<string, number> = {};
    for (const [k, set] of this.senders.entries()) {
      activeSubscribers[k] = set.size;
    }
    return {
      stickyRoute: this.stickyRoute,
      activeSubscribers,
      telegramChatKnown: Boolean(this.getTelegramOwnerChatId()),
    };
  }

  public async deliverTo(
    channel: Exclude<CarbonChannel, 'auto'>,
    msg: OutboundMessage
  ): Promise<{ delivered: boolean; channel: string; note?: string }> {
    const subs = this.senders.get(channel);
    if (!subs || subs.size === 0) {
      // Fallback: if floating_bar or cli has no live listener, check if Telegram exists when requested
      if (msg.filePath && !fs.existsSync(msg.filePath)) {
        msg = { ...msg, filePath: undefined };
      }
      return {
        delivered: false,
        channel,
        note: `No active listener currently subscribed for channel "${channel}".`,
      };
    }

    let okCount = 0;
    for (const fn of subs) {
      try {
        await fn(msg);
        okCount++;
      } catch {}
    }

    return { delivered: okCount > 0, channel };
  }

  public registerShutdownHandler(fn: (reason?: string) => Promise<void> | void): void {
    this.shutdownHandler = fn;
  }

  public async requestServiceShutdown(reason = 'User requested shutdown'): Promise<boolean> {
    if (!this.shutdownHandler) return false;
    setTimeout(() => {
      this.shutdownHandler?.(reason);
    }, 350);
    return true;
  }
}

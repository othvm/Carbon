import * as fs from 'node:fs';
import { Bot, InputFile } from 'grammy';
import { AutonomousReActLoop } from '../../core/orchestrator/react-loop.js';
import { DeliveryRouter } from '../../core/orchestrator/delivery-router.js';
import { VoiceService } from '../voice-hud/voice-service.js';

export class TelegramGateway {
  private bot?: Bot;
  private orchestrator = AutonomousReActLoop.getInstance();
  private router = DeliveryRouter.getInstance();
  private voice = VoiceService.getInstance();
  private token: string;
  private allowedUserId?: string;
  private unsubscribeRouter?: () => void;

  constructor() {
    this.token = process.env.TELEGRAM_BOT_TOKEN || '';
    this.allowedUserId =
      process.env.TELEGRAM_ALLOWED_USER_ID || process.env.TELEGRAM_ADMIN_CHAT_ID;
  }

  private rememberOwnerChat(ctx: any): void {
    const id = ctx.chat?.id ?? ctx.from?.id;
    if (id !== undefined && id !== null) {
      this.router.registerTelegramOwnerChat(String(id));
    }
  }

  private async handlePrompt(ctx: any, prompt: string): Promise<void> {
    this.rememberOwnerChat(ctx);
    await ctx.replyWithChatAction('typing');
    const typingTimer = setInterval(() => {
      ctx.replyWithChatAction('typing').catch(() => {});
    }, 4000);

    try {
      const result = await this.orchestrator.run(prompt, {
        interfaceSource: 'telegram',
      });

      clearInterval(typingTimer);
      // If cross-channel routing delivered the reply elsewhere (e.g. CLI), confirm lightly unless telegram was still target
      const deliveredElsewhere = Boolean((result as any).routedTo && (result as any).routedTo !== 'telegram');
      if (deliveredElsewhere) {
        await ctx.reply(`↪️ Delivered response to ${(result as any).routedTo}.`);
      } else if (result.content) {
        await ctx.reply(result.content);
      }

      if (!deliveredElsewhere) {
        // Forward any captured screenshots/media files back directly in Telegram
        for (const tc of result.toolCallsExecuted || []) {
          const savedPath = tc.result?.savedPath;
          if (typeof savedPath === 'string' && fs.existsSync(savedPath)) {
            const lower = savedPath.toLowerCase();
            if (/\.(png|jpe?g|webp|gif)$/.test(lower)) {
              await ctx.replyWithPhoto(new InputFile(savedPath));
            } else {
              await ctx.replyWithDocument(new InputFile(savedPath));
            }
          }
        }
      }
    } finally {
      clearInterval(typingTimer);
    }
  }

  public async start(): Promise<boolean> {
    if (!this.token || this.token.includes('your_') || this.token.length < 20) {
      console.log('[TelegramGateway] No valid TELEGRAM_BOT_TOKEN found in .env; skipping Telegram gateway.');
      return false;
    }

    try {
      this.bot = new Bot(this.token);

      this.bot.catch((err) => {
        console.warn('[TelegramGateway] Error in Telegram handler:', err.message);
      });

      const me = await this.bot.api.getMe().catch((err) => {
        console.warn(`[TelegramGateway] Could not authenticate Telegram bot (${err.message}). Mobile gateway disabled.`);
        return null;
      });

      if (!me) {
        return false;
      }

      this.bot.command('start', async (ctx) => {
        this.rememberOwnerChat(ctx);
        await ctx.reply('Carbon Hub connected and ready, sir.');
      });

      this.unsubscribeRouter = this.router.subscribe('telegram', async (msg) => {
        const chatId = this.router.getTelegramOwnerChatId();
        if (!chatId || !this.bot) return;
        if (msg.text) {
          await this.bot.api.sendMessage(chatId, msg.text).catch(() => {});
        }
        if (msg.filePath && fs.existsSync(msg.filePath)) {
          const lower = msg.filePath.toLowerCase();
          if (/\.(png|jpe?g|webp|gif)$/.test(lower)) {
            await this.bot.api.sendPhoto(chatId, new InputFile(msg.filePath)).catch(() => {});
          } else {
            await this.bot.api.sendDocument(chatId, new InputFile(msg.filePath)).catch(() => {});
          }
        }
      });

      this.bot.on('message:text', async (ctx) => {
        const fromId = String(ctx.from?.id);
        this.rememberOwnerChat(ctx);
        if (this.allowedUserId && fromId !== this.allowedUserId) {
          await ctx.reply('Access denied. This Carbon node belongs exclusively to Othman.');
          return;
        }
        try {
          await this.handlePrompt(ctx, ctx.message.text);
        } catch (err: any) {
          await ctx.reply(`⚠️ Error: ${err.message}`);
        }
      });

      this.bot.on('message:voice', async (ctx) => {
        const fromId = String(ctx.from?.id);
        this.rememberOwnerChat(ctx);
        if (this.allowedUserId && fromId !== this.allowedUserId) {
          return;
        }
        try {
          await ctx.replyWithChatAction('typing');
          const file = await ctx.getFile();
          const url = `https://api.telegram.org/file/bot${this.token}/${file.file_path}`;
          const resp = await fetch(url);
          const buf = Buffer.from(await resp.arrayBuffer());
          const stt = await this.voice.transcribeAudioBuffer(buf);
          if (!stt.text?.trim()) {
            await ctx.reply('Could not hear clear speech in voice message.');
            return;
          }
          await this.handlePrompt(ctx, stt.text.trim());
        } catch (err: any) {
          await ctx.reply(`⚠️ Voice error: ${err.message}`);
        }
      });

      this.bot.start().catch((err: any) => {
        console.warn('[TelegramGateway] Bot polling stopped:', err?.message || err);
      });
      console.log(`[TelegramGateway] Telegram bot @${me.username} active and listening.`);
      return true;
    } catch (err: any) {
      console.warn('[TelegramGateway] Telegram bot failed to initialize:', err.message);
      return false;
    }
  }

  public async stop(): Promise<void> {
    this.unsubscribeRouter?.();
    if (this.bot) {
      await this.bot.stop().catch(() => {});
    }
  }
}

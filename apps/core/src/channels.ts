import type { Channel } from "@carbon/protocol";
import { Bot } from "grammy";
import type { Store } from "./db.js";
import type { RunEngine } from "./run-engine.js";

interface Handle {
  bot: Bot;
  channelId: string;
}

export class ChannelManager {
  private readonly handles = new Map<string, Handle>();

  constructor(
    private readonly store: Store,
    private readonly engine: RunEngine,
  ) {}

  async startAll(): Promise<void> {
    for (const channel of this.store.listChannels()) {
      if (channel.enabled) await this.start(channel.id);
    }
  }

  async restart(channelId: string): Promise<void> {
    await this.stop(channelId);
    const channel = this.store.getChannel(channelId);
    if (channel?.enabled) await this.start(channelId);
  }

  async stop(channelId: string): Promise<void> {
    const handle = this.handles.get(channelId);
    if (!handle) return;
    try {
      await handle.bot.stop();
    } catch {
      /* ignore */
    }
    this.handles.delete(channelId);
    this.store.setChannelStatus(channelId, "stopped");
  }

  async stopAll(): Promise<void> {
    for (const id of [...this.handles.keys()]) await this.stop(id);
  }

  async start(channelId: string): Promise<{ ok: boolean; status: string; message?: string }> {
    const channel = this.store.getChannel(channelId);
    if (!channel) return { ok: false, status: "missing", message: "Channel not found" };
    if (channel.kind !== "telegram") {
      this.store.setChannelStatus(channelId, "unsupported");
      return { ok: false, status: "unsupported", message: "This channel is not supported yet" };
    }
    const token = channel.config.token?.trim();
    if (!token) {
      this.store.setChannelStatus(channelId, "needs_token");
      return { ok: false, status: "needs_token", message: "Enter a Telegram bot token" };
    }

    const bot = new Bot(token);
    const handle: Handle = { bot, channelId };
    this.handles.set(channelId, handle);

    bot.catch((error) => {
      console.error("[telegram]", error.message);
    });

    bot.on("message:text", async (ctx) => {
      const text = ctx.message.text.trim();
      const chatId = String(ctx.chat.id);
      const fresh = this.store.getChannel(channelId);
      if (!fresh) return;
      const allowed = (fresh.config.allowedChatIds ?? "")
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);

      if (text.startsWith("/pair")) {
        const code = text.split(/\s+/)[1] ?? "";
        if (code && code === fresh.config.pairingCode) {
          const next = [...new Set([...allowed, chatId])].join(",");
          this.store.patchChannelConfig(channelId, { allowedChatIds: next });
          await ctx.reply("This chat is now paired with Carbon. Send your message.");
        } else {
          await ctx.reply("Incorrect pairing code. The code is shown in Carbon → Settings → Channels.");
        }
        return;
      }

      if (!allowed.includes(chatId)) {
        await ctx.reply(
          `This chat is not authorized. Open Carbon → Settings → Channels, then send:\n/pair ${fresh.config.pairingCode}`,
        );
        return;
      }

      const workspaceId =
        fresh.workspaceId || this.store.listWorkspaces()[0]?.id || "";
      const workspace = this.store.getWorkspace(workspaceId);
      if (!workspace) {
        await ctx.reply("No workspace is linked to this channel.");
        return;
      }

      await ctx.replyWithChatAction("typing");
      const thread = this.store.createThread({
        workspaceId,
        title: `Telegram · ${ctx.chat.first_name ?? chatId}`,
        mode: "chat",
        permission: fresh.permission,
      });
      this.store.addMessage({ threadId: thread.id, role: "user", content: text });

      const { runId, done } = this.engine.startRun({
        threadId: thread.id,
        text,
        mode: "chat",
        subMode: "build",
        permission: fresh.permission,
      });
      await done;
      const run = this.store.getRun(runId);
      const messages = this.store.listMessages(thread.id).filter((m) => m.role === "assistant");
      const reply = messages[messages.length - 1]?.content ?? "I could not produce a reply.";
      await ctx.reply(run?.status === "failed" ? `Run failed: ${run.error ?? "error"}` : reply);
      this.store.audit("channel:telegram", `chat ${chatId}`, runId);
    });

    try {
      await bot.init();
      void bot.start({
        onStart: () => {
          this.store.setChannelStatus(channelId, "running");
        },
      });
      this.store.setChannelStatus(channelId, "starting");
      return { ok: true, status: "starting" };
    } catch (error) {
      this.handles.delete(channelId);
      const message = error instanceof Error ? error.message : String(error);
      this.store.setChannelStatus(channelId, "error");
      return { ok: false, status: "error", message };
    }
  }

  async test(channelId: string): Promise<{ ok: boolean; message: string }> {
    const channel = this.store.getChannel(channelId);
    if (!channel) return { ok: false, message: "Channel not found" };
    if (channel.kind !== "telegram") return { ok: false, message: "Not supported yet" };
    const token = channel.config.token?.trim();
    if (!token) return { ok: false, message: "Token is empty" };
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
        signal: AbortSignal.timeout(8000),
      });
      const json = (await res.json()) as { ok?: boolean; result?: { username?: string }; description?: string };
      if (!json.ok) return { ok: false, message: json.description ?? "Invalid token" };
      this.store.setChannelStatus(channelId, channel.enabled ? "ready" : "configured");
      return { ok: true, message: `Connected to bot @${json.result?.username ?? "unknown"}` };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  statuses(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const channel of this.store.listChannels()) out[channel.id] = channel.status;
    return out;
  }
}

export type { Channel };

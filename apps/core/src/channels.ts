import type { Channel } from "@carbon/protocol";
import { Bot, InputFile, type Context } from "grammy";
import type { Store } from "./db.js";
import type { RunEngine } from "./run-engine.js";
import { synthesizeSpeech } from "./speech.js";
import { transcribeAudio } from "./transcribe.js";

interface TelegramHandle {
  kind: "telegram";
  bot: Bot;
  channelId: string;
}

interface DiscordHandle {
  kind: "discord";
  socket: WebSocket;
  channelId: string;
  heartbeat: ReturnType<typeof setInterval> | null;
  seq: number | null;
}

type Handle = TelegramHandle | DiscordHandle;

interface StartResult {
  ok: boolean;
  status: string;
  message?: string;
}

const DISCORD_API = "https://discord.com/api/v10";

/** Discord rejects messages above 2000 characters; leave room for the ellipsis marker. */
function chunkMessage(text: string, size = 1900): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > size) {
    const cut = rest.lastIndexOf("\n", size);
    const at = cut > size / 2 ? cut : size;
    chunks.push(rest.slice(0, at));
    rest = rest.slice(at).replace(/^\n+/, "");
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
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
    if (handle.kind === "telegram") {
      try {
        await handle.bot.stop();
      } catch {
        /* ignore */
      }
    } else if (handle.kind === "discord") {
      if (handle.heartbeat) clearInterval(handle.heartbeat);
      try {
        handle.socket.close(1000, "stopped");
      } catch {
        /* ignore */
      }
    }
    this.handles.delete(channelId);
    this.store.setChannelStatus(channelId, "stopped");
  }

  async stopAll(): Promise<void> {
    for (const id of [...this.handles.keys()]) await this.stop(id);
  }

  async start(channelId: string): Promise<StartResult> {
    const channel = this.store.getChannel(channelId);
    if (!channel) return { ok: false, status: "missing", message: "Channel not found" };
    if (channel.kind === "telegram") return this.startTelegram(channel);
    if (channel.kind === "discord") return this.startDiscord(channel);
    this.store.setChannelStatus(channelId, "unsupported");
    return { ok: false, status: "unsupported", message: "This channel is not supported yet" };
  }

  /* ------------------------------- telegram ------------------------------- */

  private async startTelegram(channel: Channel): Promise<StartResult> {
    const channelId = channel.id;
    const token = channel.config.token?.trim();
    if (!token) {
      this.store.setChannelStatus(channelId, "needs_token");
      return { ok: false, status: "needs_token", message: "Enter a Telegram bot token" };
    }

    const bot = new Bot(token);
    this.handles.set(channelId, { kind: "telegram", bot, channelId });

    bot.catch((error) => {
      console.error("[telegram]", error.message);
    });

    bot.on("message:text", async (ctx) => {
      const text = ctx.message.text.trim();
      const chatId = String(ctx.chat.id);
      const fresh = this.store.getChannel(channelId);
      if (!fresh) return;
      const allowed = list(fresh.config.allowedChatIds);

      if (text.startsWith("/pair")) {
        const code = text.split(/\s+/)[1] ?? "";
        if (code && code === fresh.config.pairingCode) {
          this.store.patchChannelConfig(channelId, { allowedChatIds: [...new Set([...allowed, chatId])].join(",") });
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

      await ctx.replyWithChatAction("typing");
      const reply = await this.run(fresh, text, `Telegram · ${ctx.chat.first_name ?? chatId}`, chatId);
      await ctx.reply(reply);
      await this.speakTelegram(ctx, bot, reply);
    });

    // A voice note is a normal message that has to be heard first: the local
    // Whisper server transcribes it, then the same run and thread as text.
    bot.on("message:voice", async (ctx) => {
      const fresh = this.store.getChannel(channelId);
      if (!fresh) return;
      const chatId = String(ctx.chat.id);
      if (!list(fresh.config.allowedChatIds).includes(chatId)) {
        await ctx.reply(
          `This chat is not authorized. Open Carbon → Settings → Channels, then send:\n/pair ${fresh.config.pairingCode}`,
        );
        return;
      }
      await ctx.replyWithChatAction("typing");
      try {
        const text = await this.hear(ctx.message.voice.file_id, token);
        if (!text) {
          await ctx.reply("I could not make out that voice note. Try again a little closer to the microphone.");
          return;
        }
        const reply = await this.run(fresh, text, `Telegram · ${ctx.chat.first_name ?? chatId}`, chatId);
        await ctx.reply(reply);
        await this.speakTelegram(ctx, bot, reply);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        await ctx.reply(`Could not hear that voice note: ${reason}`);
      }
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

  /* -------------------------------- discord -------------------------------- */

  private async startDiscord(channel: Channel): Promise<StartResult> {
    const channelId = channel.id;
    const token = channel.config.token?.trim();
    if (!token) {
      this.store.setChannelStatus(channelId, "needs_token");
      return { ok: false, status: "needs_token", message: "Enter a Discord bot token" };
    }

    let gatewayUrl: string;
    try {
      const response = await fetch(`${DISCORD_API}/gateway/bot`, {
        headers: { authorization: `Bot ${token}` },
        signal: AbortSignal.timeout(10_000),
      });
      const payload = (await response.json()) as { url?: string; message?: string };
      if (!response.ok || !payload.url) {
        this.store.setChannelStatus(channelId, "error");
        return { ok: false, status: "error", message: payload.message ?? `Discord ${response.status}` };
      }
      gatewayUrl = payload.url;
    } catch (error) {
      this.store.setChannelStatus(channelId, "error");
      return { ok: false, status: "error", message: error instanceof Error ? error.message : String(error) };
    }

    const socket = new WebSocket(`${gatewayUrl}?v=10&encoding=json`);
    const handle: DiscordHandle = { kind: "discord", socket, channelId, heartbeat: null, seq: null };
    this.handles.set(channelId, handle);
    this.store.setChannelStatus(channelId, "starting");

    let botUserId = "";
    const beat = (interval: number): void => {
      if (handle.heartbeat) clearInterval(handle.heartbeat);
      handle.heartbeat = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ op: 1, d: handle.seq }));
        }
      }, interval);
    };

    socket.addEventListener("message", (event) => {
      const payload = JSON.parse(String(event.data)) as {
        op: number;
        d?: unknown;
        s?: number | null;
        t?: string | null;
      };
      if (typeof payload.s === "number") handle.seq = payload.s;

      if (payload.op === 10) {
        const hello = payload.d as { heartbeat_interval: number };
        beat(hello.heartbeat_interval);
        socket.send(
          JSON.stringify({
            op: 2,
            d: {
              // GUILDS + DIRECT_MESSAGES + MESSAGE_CONTENT.
              intents: (1 << 0) | (1 << 12) | (1 << 15),
              properties: { os: "linux", browser: "carbon", device: "carbon" },
              token,
            },
          }),
        );
        return;
      }
      if (payload.op === 7) {
        socket.close(4000, "reconnect");
        return;
      }
      if (payload.t === "READY") {
        const ready = payload.d as { user?: { id?: string } };
        botUserId = ready.user?.id ?? "";
        this.store.setChannelStatus(channelId, "running");
        return;
      }
      if (payload.t !== "MESSAGE_CREATE") return;

      const message = payload.d as {
        channel_id: string;
        content: string;
        author?: { id?: string; bot?: boolean; username?: string };
        attachments?: Array<{ url?: string; filename?: string; content_type?: string; size?: number }>;
      };
      const text = (message.content ?? "").trim();
      const note = (message.attachments ?? []).find((item) => this.isVoiceNote(item));
      if ((!text && !note) || message.author?.bot || message.author?.id === botUserId) return;

      const fresh = this.store.getChannel(channelId);
      if (!fresh) return;
      const allowed = list(fresh.config.allowedChatIds);
      const where = message.channel_id;

      void (async () => {
        if (text.startsWith("/pair")) {
          const code = text.split(/\s+/)[1] ?? "";
          const reply =
            code && code === fresh.config.pairingCode
              ? "This channel is now paired with Carbon. Send your message."
              : "Incorrect pairing code. The code is shown in Carbon → Settings → Channels.";
          if (code && code === fresh.config.pairingCode) {
            this.store.patchChannelConfig(channelId, {
              allowedChatIds: [...new Set([...allowed, where])].join(","),
            });
          }
          await this.discordSend(token, where, reply);
          return;
        }
        if (!allowed.includes(where)) {
          await this.discordSend(
            token,
            where,
            `This channel is not authorized. Open Carbon → Settings → Channels, then send:\n/pair ${fresh.config.pairingCode}`,
          );
          return;
        }
        const spoken = text || (await this.hearDiscord(note!).catch(() => ""));
        if (!spoken) {
          await this.discordSend(token, where, "I could not make out that voice note.");
          return;
        }
        const reply = await this.run(fresh, spoken, `Discord · ${message.author?.username ?? where}`, where);
        await this.discordSend(token, where, reply);
        await this.speakDiscord(token, where, reply);
      })();
    });

    socket.addEventListener("close", () => {
      if (handle.heartbeat) clearInterval(handle.heartbeat);
      if (this.handles.get(channelId) === handle) {
        this.handles.delete(channelId);
        this.store.setChannelStatus(channelId, "stopped");
      }
    });

    socket.addEventListener("error", () => {
      this.store.setChannelStatus(channelId, "error");
    });

    return { ok: true, status: "starting" };
  }

  private async discordSend(token: string, channelId: string, content: string): Promise<void> {
    for (const chunk of chunkMessage(content)) {
      try {
        await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
          method: "POST",
          headers: { authorization: `Bot ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ content: chunk }),
        });
      } catch (error) {
        console.error("[discord]", error instanceof Error ? error.message : error);
      }
    }
  }

  /* -------------------------------- voice ---------------------------------- */

  /** The same spoken reply the window would play, sent as a Telegram audio note. */
  private async speakTelegram(ctx: Context, bot: Bot, text: string): Promise<void> {
    const settings = this.store.getSettings();
    if (!settings.voice.speakReplies || !ctx.chat) return;
    const audio = await synthesizeSpeech(text, settings);
    if (!audio) return;
    try {
      await ctx.replyWithChatAction("record_voice");
      await bot.api.sendAudio(ctx.chat.id, new InputFile(audio.buffer, `carbon.${audio.extension}`), {
        title: "Carbon",
      });
    } catch (error) {
      // A failed audio upload must not hide the text reply that already arrived.
      console.error("[telegram] voice reply", error instanceof Error ? error.message : error);
    }
  }

  private async speakDiscord(token: string, channelId: string, text: string): Promise<void> {
    const settings = this.store.getSettings();
    if (!settings.voice.speakReplies) return;
    const audio = await synthesizeSpeech(text, settings);
    if (!audio) return;
    try {
      const form = new FormData();
      form.append("payload_json", JSON.stringify({}));
      form.append("files[0]", new Blob([new Uint8Array(audio.buffer)], { type: audio.mime }), `carbon.${audio.extension}`);
      await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
        method: "POST",
        headers: { authorization: `Bot ${token}` },
        body: form,
      });
    } catch (error) {
      console.error("[discord] voice reply", error instanceof Error ? error.message : error);
    }
  }

  /* -------------------------------- shared --------------------------------- */

  /** Telegram keeps the note on its CDN; the note itself is OGG/Opus. */
  private async hear(fileId: string, token: string): Promise<string> {
    const lookup = await fetch(
      `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`,
      { signal: AbortSignal.timeout(10_000) },
    );
    const info = (await lookup.json()) as { ok?: boolean; result?: { file_path?: string } };
    if (!info.ok || !info.result?.file_path) throw new Error("Telegram could not find that file");
    const download = await fetch(`https://api.telegram.org/file/bot${token}/${info.result.file_path}`, {
      signal: AbortSignal.timeout(30_000),
    });
    if (!download.ok) throw new Error(`Telegram download ${download.status}`);
    return transcribeAudio(new Uint8Array(await download.arrayBuffer()), "voice.ogg", this.store.getSettings().voice);
  }

  /** Only recordings, not every file someone drops in a channel. */
  private isVoiceNote(item: { filename?: string; content_type?: string; size?: number }): boolean {
    if ((item.size ?? 0) > 25 * 1024 * 1024) return false;
    if ((item.content_type ?? "").startsWith("audio/")) return true;
    return /\.(ogg|opus|mp3|m4a|wav|webm|flac)$/i.test(item.filename ?? "");
  }

  private async hearDiscord(item: { url?: string }): Promise<string> {
    if (!item.url) throw new Error("That attachment has no download URL");
    const download = await fetch(item.url, { signal: AbortSignal.timeout(30_000) });
    if (!download.ok) throw new Error(`Discord download ${download.status}`);
    return transcribeAudio(new Uint8Array(await download.arrayBuffer()), "voice.ogg", this.store.getSettings().voice);
  }

  /**
   * One inbound message: one run, one reply, inside the thread that belongs to
   * that chat. A chat keeps its thread, so the app shows one conversation per
   * Telegram/Discord chat and follow-up messages still have their context.
   */
  private async run(channel: Channel, text: string, title: string, conversation?: string): Promise<string> {
    const workspaceId = channel.workspaceId || this.store.listWorkspaces()[0]?.id || "";
    const workspace = this.store.getWorkspace(workspaceId);
    if (!workspace) return "No workspace is linked to this channel.";

    const key = conversation ? `thread:${conversation}` : "";
    const saved = key ? channel.config[key] : undefined;
    // A thread deleted in the app is recreated rather than written into nowhere.
    let thread = saved ? this.store.getThread(saved) : undefined;
    if (!thread) {
      thread = this.store.createThread({
        workspaceId,
        title,
        mode: "chat",
        permission: channel.permission,
      });
      if (key) this.store.patchChannelConfig(channel.id, { [key]: thread.id });
    }
    this.store.addMessage({ threadId: thread.id, role: "user", content: text });

    const { runId, done } = this.engine.startRun({
      threadId: thread.id,
      text,
      mode: "chat",
      subMode: "build",
      permission: channel.permission,
    });
    await done;
    const run = this.store.getRun(runId);
    const messages = this.store.listMessages(thread.id).filter((message) => message.role === "assistant");
    const reply = messages[messages.length - 1]?.content ?? "I could not produce a reply.";
    this.store.audit(`channel:${channel.kind}`, title, runId);
    return run?.status === "failed" ? `Run failed: ${run.error ?? "error"}` : reply;
  }

  async test(channelId: string): Promise<{ ok: boolean; message: string }> {
    const channel = this.store.getChannel(channelId);
    if (!channel) return { ok: false, message: "Channel not found" };
    const token = channel.config.token?.trim();
    if (!token) return { ok: false, message: "Token is empty" };

    if (channel.kind === "telegram") {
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

    if (channel.kind === "discord") {
      try {
        const res = await fetch(`${DISCORD_API}/users/@me`, {
          headers: { authorization: `Bot ${token}` },
          signal: AbortSignal.timeout(8000),
        });
        const json = (await res.json()) as { username?: string; message?: string };
        if (!res.ok) return { ok: false, message: json.message ?? `Discord ${res.status}` };
        this.store.setChannelStatus(channelId, channel.enabled ? "ready" : "configured");
        return { ok: true, message: `Connected to bot ${json.username ?? "unknown"}` };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      }
    }

    return { ok: false, message: "Not supported yet" };
  }

  statuses(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const channel of this.store.listChannels()) out[channel.id] = channel.status;
    return out;
  }
}

export type { Channel };

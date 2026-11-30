import type { Channel } from "@carbon/protocol";
import { Bot } from "grammy";
import type { Store } from "./db.js";
import type { RunEngine } from "./run-engine.js";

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

interface SlackHandle {
  kind: "slack";
  socket: WebSocket;
  channelId: string;
  token: string;
  appToken: string;
  botUserId: string;
  retry: number;
  timer: ReturnType<typeof setTimeout> | null;
  disposed: boolean;
}

type Handle = TelegramHandle | DiscordHandle | SlackHandle;

interface StartResult {
  ok: boolean;
  status: string;
  message?: string;
}

const DISCORD_API = "https://discord.com/api/v10";
const SLACK_API = "https://slack.com/api";

interface SlackResponse {
  ok?: boolean;
  error?: string;
  url?: string;
  user_id?: string;
  user?: string;
  team?: string;
}

interface SlackEvent {
  type?: string;
  subtype?: string;
  bot_id?: string;
  user?: string;
  text?: string;
  channel?: string;
  channel_type?: string;
}

async function slackCall(
  method: string,
  token: string,
  body: Record<string, string> = {},
): Promise<SlackResponse> {
  const response = await fetch(`${SLACK_API}/${method}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  return (await response.json()) as SlackResponse;
}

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
    } else {
      handle.disposed = true;
      if (handle.timer) clearTimeout(handle.timer);
      handle.timer = null;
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
    if (channel.kind === "slack") return this.startSlack(channel);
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
      const reply = await this.run(fresh, text, `Telegram · ${ctx.chat.first_name ?? chatId}`);
      await ctx.reply(reply);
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
      };
      const text = (message.content ?? "").trim();
      if (!text || message.author?.bot || message.author?.id === botUserId) return;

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
        const reply = await this.run(fresh, text, `Discord · ${message.author?.username ?? where}`);
        await this.discordSend(token, where, reply);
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

  /* --------------------------------- slack --------------------------------- */

  /**
   * Slack over Socket Mode: the app-level token opens one WebSocket and every
   * events_api envelope is acknowledged, so no public request URL is needed.
   */
  private async startSlack(channel: Channel): Promise<StartResult> {
    const channelId = channel.id;
    const token = channel.config.token?.trim();
    const appToken = channel.config.appToken?.trim();
    if (!token) {
      this.store.setChannelStatus(channelId, "needs_token");
      return { ok: false, status: "needs_token", message: "Enter a Slack bot token" };
    }
    if (!appToken) {
      this.store.setChannelStatus(channelId, "needs_token");
      return { ok: false, status: "needs_token", message: "Enter a Slack app-level token (xapp-…)" };
    }

    try {
      const auth = await slackCall("auth.test", token);
      if (!auth.ok) {
        this.store.setChannelStatus(channelId, "error");
        return { ok: false, status: "error", message: auth.error ?? "Slack rejected the bot token" };
      }
      const opened = await slackCall("apps.connections.open", appToken);
      if (!opened.ok || !opened.url) {
        this.store.setChannelStatus(channelId, "error");
        return { ok: false, status: "error", message: opened.error ?? "Slack could not open a socket" };
      }
      this.connectSlack(channel, token, appToken, auth.user_id ?? "", opened.url, 0);
      return { ok: true, status: "starting" };
    } catch (error) {
      this.store.setChannelStatus(channelId, "error");
      return { ok: false, status: "error", message: error instanceof Error ? error.message : String(error) };
    }
  }

  private connectSlack(
    channel: Channel,
    token: string,
    appToken: string,
    botUserId: string,
    url: string,
    retry: number,
  ): void {
    const channelId = channel.id;
    const socket = new WebSocket(url);
    const handle: SlackHandle = {
      kind: "slack",
      socket,
      channelId,
      token,
      appToken,
      botUserId,
      retry,
      timer: null,
      disposed: false,
    };
    this.handles.set(channelId, handle);
    this.store.setChannelStatus(channelId, "starting");

    socket.addEventListener("message", (message) => {
      let payload: { type?: string; envelope_id?: string; payload?: { event?: SlackEvent } };
      try {
        payload = JSON.parse(String(message.data)) as typeof payload;
      } catch {
        return;
      }

      if (payload.type === "hello") {
        handle.retry = 0;
        this.store.setChannelStatus(channelId, "running");
        return;
      }
      if (payload.type === "disconnect") {
        // Slack rotates sockets; closing makes the reconnect path open a fresh one.
        try {
          socket.close(1000, "refresh");
        } catch {
          /* ignore */
        }
        return;
      }
      if (payload.type !== "events_api" || !payload.envelope_id) return;
      socket.send(JSON.stringify({ envelope_id: payload.envelope_id }));

      const incoming = payload.payload?.event;
      if (!incoming || (incoming.type !== "message" && incoming.type !== "app_mention")) return;
      if (incoming.bot_id || incoming.subtype) return;
      if (incoming.user && incoming.user === handle.botUserId) return;
      const text = (incoming.text ?? "").replace(/<@[^>]+>/g, "").trim();
      const where = incoming.channel ?? "";
      if (!text || !where) return;

      const fresh = this.store.getChannel(channelId);
      if (!fresh) return;

      void (async () => {
        const allowed = list(fresh.config.allowedChatIds);
        if (text.startsWith("/pair")) {
          const code = text.split(/\s+/)[1] ?? "";
          const paired = Boolean(code) && code === fresh.config.pairingCode;
          if (paired) {
            this.store.patchChannelConfig(channelId, {
              allowedChatIds: [...new Set([...allowed, where])].join(","),
            });
          }
          await this.slackSend(
            token,
            where,
            paired
              ? "This conversation is now paired with Carbon. Send your message."
              : "Incorrect pairing code. The code is shown in Carbon → Settings → Channels.",
          );
          return;
        }
        if (!allowed.includes(where)) {
          await this.slackSend(
            token,
            where,
            `This conversation is not authorized. Open Carbon → Settings → Channels, then send:\n/pair ${fresh.config.pairingCode}`,
          );
          return;
        }
        const reply = await this.run(fresh, text, `Slack · ${incoming.user ?? where}`);
        await this.slackSend(token, where, reply);
      })();
    });

    socket.addEventListener("close", () => this.scheduleSlackReconnect(handle));
    socket.addEventListener("error", () => {
      if (this.handles.get(channelId) === handle) this.store.setChannelStatus(channelId, "error");
    });
  }

  private scheduleSlackReconnect(handle: SlackHandle): void {
    // The handle stays in the map while waiting so stop() can cancel the retry.
    if (handle.disposed || this.handles.get(handle.channelId) !== handle) return;
    const delay = Math.min(30_000, 2_000 * 2 ** Math.min(handle.retry, 4));
    this.store.setChannelStatus(handle.channelId, "reconnecting");
    handle.timer = setTimeout(() => {
      handle.timer = null;
      if (handle.disposed || this.handles.get(handle.channelId) !== handle) return;
      void (async () => {
        const fresh = this.store.getChannel(handle.channelId);
        if (!fresh?.enabled) {
          this.store.setChannelStatus(handle.channelId, "stopped");
          return;
        }
        try {
          const opened = await slackCall("apps.connections.open", handle.appToken);
          if (!opened.ok || !opened.url) throw new Error(opened.error ?? "Slack could not open a socket");
          // A restart may have replaced this handle while the request was in flight.
          if (handle.disposed || this.handles.get(handle.channelId) !== handle) return;
          this.connectSlack(fresh, handle.token, handle.appToken, handle.botUserId, opened.url, handle.retry + 1);
        } catch (error) {
          this.store.setChannelStatus(handle.channelId, "error");
          console.error("[slack]", error instanceof Error ? error.message : error);
        }
      })();
    }, delay);
  }

  private async slackSend(token: string, channelId: string, content: string): Promise<void> {
    for (const chunk of chunkMessage(content, 3800)) {
      try {
        const result = await slackCall("chat.postMessage", token, { channel: channelId, text: chunk });
        if (!result.ok) console.error("[slack]", result.error ?? "chat.postMessage failed");
      } catch (error) {
        console.error("[slack]", error instanceof Error ? error.message : error);
      }
    }
  }

  /* -------------------------------- shared --------------------------------- */

  /** One inbound message: its own thread, one run, one reply. */
  private async run(channel: Channel, text: string, title: string): Promise<string> {
    const workspaceId = channel.workspaceId || this.store.listWorkspaces()[0]?.id || "";
    const workspace = this.store.getWorkspace(workspaceId);
    if (!workspace) return "No workspace is linked to this channel.";

    const thread = this.store.createThread({
      workspaceId,
      title,
      mode: "chat",
      permission: channel.permission,
    });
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

    if (channel.kind === "slack") {
      const appToken = channel.config.appToken?.trim();
      if (!appToken) return { ok: false, message: "App-level token is empty" };
      try {
        const auth = await slackCall("auth.test", token);
        if (!auth.ok) return { ok: false, message: auth.error ?? "Invalid bot token" };
        const opened = await slackCall("apps.connections.open", appToken);
        if (!opened.ok) return { ok: false, message: `App token: ${opened.error ?? "rejected"}` };
        this.store.setChannelStatus(channelId, channel.enabled ? "ready" : "configured");
        return {
          ok: true,
          message: `Connected to ${auth.team ?? "Slack"} as @${auth.user ?? "bot"}`,
        };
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

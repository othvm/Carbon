import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ToolSpec } from "./tools.js";
import { elevenLabsKeys, serviceField } from "./services.js";

/**
 * Real network tools for the APIs in the user's inventory. Every tool fails with
 * a precise message when its credential is missing instead of pretending to work.
 */

const str = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback);

async function request(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<{ ok: boolean; status: number; text: string }> {
  const { timeoutMs = 30_000, ...rest } = init;
  const response = await fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  return { ok: response.ok, status: response.status, text };
}

function jsonBody(result: { text: string }): unknown {
  try {
    return JSON.parse(result.text);
  } catch {
    return result.text.slice(0, 4000);
  }
}

function fail(url: string, result: { status: number; text: string }): never {
  throw new Error(`${url} → HTTP ${result.status}: ${result.text.slice(0, 300)}`);
}

const supabaseRef = (url: string): string => {
  try {
    return new URL(url).hostname.split(".")[0] ?? "";
  } catch {
    return "";
  }
};

const METHOD_WHITELIST = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);

/** `{{service:field}}` pulls a stored credential without it ever reaching the model. */
const resolveCredentials = (value: string): string =>
  value.replace(/\{\{\s*([\w.-]+)\s*:\s*([\w.-]+)\s*\}\}/g, (_all, id: string, field: string) => {
    const secret = serviceField(id.trim().toLowerCase(), field.trim());
    if (!secret) {
      throw new Error(`No credential ${id}.${field} — add it in Settings › Connections`);
    }
    return secret;
  });

export const INTEGRATION_TOOLS: ToolSpec[] = [
  {
    name: "http_request",
    description:
      "Call any HTTP API Carbon has no dedicated tool for (REST, GraphQL, webhooks). Put a stored credential in a header as {{service:field}}, e.g. {{github:token}}; it is injected server-side and never shown to the model.",
    risk: "write",
    parameters: {
      type: "object",
      properties: {
        method: { type: "string", description: "GET | POST | PUT | PATCH | DELETE | HEAD, default GET" },
        url: { type: "string", description: "Full http(s) URL" },
        headers: { type: "object", description: "Header name → value; {{service:field}} is resolved" },
        body: { type: "object", description: "JSON body for POST/PUT/PATCH" },
      },
      required: ["url"],
    },
    async execute(args) {
      const url = str(args.url).trim();
      if (!/^https?:\/\//i.test(url)) throw new Error("Only http(s) URLs can be requested");
      const method = str(args.method, "GET").toUpperCase();
      if (!METHOD_WHITELIST.has(method)) throw new Error(`Unsupported method: ${method}`);
      const headers: Record<string, string> = { accept: "application/json, text/plain;q=0.9" };
      let hasContentType = false;
      for (const [name, value] of Object.entries((args.headers as Record<string, unknown>) ?? {})) {
        if (typeof value !== "string" || !name.trim()) continue;
        if (name.toLowerCase() === "content-type") hasContentType = true;
        headers[name.trim()] = resolveCredentials(value);
      }
      const sendsBody = args.body !== undefined && args.body !== null && method !== "GET" && method !== "HEAD";
      if (sendsBody && !hasContentType) headers["content-type"] = "application/json";
      const result = await request(url, {
        method,
        headers,
        ...(sendsBody
          ? { body: typeof args.body === "string" ? args.body : JSON.stringify(args.body) }
          : {}),
        timeoutMs: 45_000,
      });
      if (!result.ok) fail(url, result);
      // Headers are useful when a tool needs a link rather than a payload.
      return result.text.slice(0, 12_000);
    },
  },
  {
    name: "linear_graphql",
    description: "Run a Linear GraphQL query or mutation with Carbon's Linear API key.",
    risk: "write",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "GraphQL document" },
        variables: { type: "object", description: "Variables object" },
      },
      required: ["query"],
    },
    async execute(args) {
      const key = serviceField("linear", "apiKey");
      if (!key) throw new Error("No Linear API key — add one in Settings › Connections");
      const result = await request("https://api.linear.app/graphql", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: key },
        body: JSON.stringify({ query: str(args.query), variables: (args.variables as object) ?? {} }),
      });
      if (!result.ok) fail("Linear", result);
      return JSON.stringify(jsonBody(result), null, 2).slice(0, 12_000);
    },
  },
  {
    name: "n8n_list_workflows",
    description: "List the workflows in the connected n8n instance.",
    risk: "read",
    parameters: { type: "object", properties: { limit: { type: "number" } } },
    async execute(args) {
      const key = serviceField("n8n", "apiKey");
      const base = serviceField("n8n", "baseUrl").replace(/\/$/, "");
      if (!key || !base) throw new Error("n8n is not configured — add a Base URL and API key");
      const limit = Math.min(Number(args.limit ?? 20) || 20, 100);
      const result = await request(`${base}/api/v1/workflows?limit=${limit}`, {
        headers: { "X-N8N-API-KEY": key, "ngrok-skip-browser-warning": "true", accept: "application/json" },
      });
      if (!result.ok) fail("n8n", result);
      const data = jsonBody(result) as { data?: Array<{ id?: string; name?: string; active?: boolean }> };
      const rows = data.data ?? [];
      if (rows.length === 0) return "No workflows";
      return rows.map((row) => `${row.active ? "●" : "○"} ${row.id}  ${row.name ?? ""}`).join("\n");
    },
  },
  {
    name: "n8n_call_webhook",
    description: "POST a JSON payload to an n8n webhook path (e.g. 'carbon/run') and return the response.",
    risk: "write",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Webhook path without leading slash" },
        payload: { type: "object" },
      },
      required: ["path"],
    },
    async execute(args) {
      const base = serviceField("n8n", "baseUrl").replace(/\/$/, "");
      if (!base) throw new Error("n8n is not configured — add a Base URL");
      const webhook = str(args.path).replace(/^\/+/, "");
      if (!webhook) throw new Error("path is required");
      const result = await request(`${base}/webhook/${webhook}`, {
        method: "POST",
        headers: { "content-type": "application/json", "ngrok-skip-browser-warning": "true" },
        body: JSON.stringify((args.payload as object) ?? {}),
      });
      if (!result.ok) fail("n8n webhook", result);
      return result.text.slice(0, 8000);
    },
  },
  {
    name: "supabase_sql",
    description: "Execute SQL on the Supabase project through the management API (full read/write).",
    risk: "write",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Single SQL statement" } },
      required: ["query"],
    },
    async execute(args) {
      const pat = serviceField("supabase", "pat");
      const url = serviceField("supabase", "url");
      const ref = supabaseRef(url);
      if (!pat || !ref) throw new Error("Supabase is not configured — add a Personal Access Token and Project URL");
      const sql = str(args.query).trim();
      if (!sql) throw new Error("query is required");
      const result = await request(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${pat}` },
        body: JSON.stringify({ query: sql }),
      });
      if (!result.ok) fail("Supabase SQL", result);
      return JSON.stringify(jsonBody(result), null, 2).slice(0, 12_000);
    },
  },
  {
    name: "github_api",
    description: "Call the GitHub REST API (repos, issues, pull requests, actions) with a personal token.",
    risk: "write",
    parameters: {
      type: "object",
      properties: {
        method: { type: "string", description: "GET | POST | PATCH | DELETE, default GET" },
        path: { type: "string", description: "e.g. /user/repos or /repos/owner/name/issues" },
        body: { type: "object" },
      },
      required: ["path"],
    },
    async execute(args) {
      const token = serviceField("github", "token");
      if (!token) throw new Error("No GitHub token — add one in Settings › Connections");
      const method = str(args.method, "GET").toUpperCase();
      const apiPath = str(args.path).startsWith("/") ? str(args.path) : `/${str(args.path)}`;
      const result = await request(`https://api.github.com${apiPath}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          ...(args.body ? { "content-type": "application/json" } : {}),
        },
        ...(args.body ? { body: JSON.stringify(args.body) } : {}),
      });
      if (!result.ok) fail("GitHub", result);
      return result.text.slice(0, 12_000);
    },
  },
  {
    name: "telegram_send",
    description: "Send a Telegram message through the configured bot.",
    risk: "write",
    parameters: {
      type: "object",
      properties: { text: { type: "string" }, chatId: { type: "string", description: "Defaults to the saved chat" } },
      required: ["text"],
    },
    async execute(args) {
      const token = serviceField("telegram", "botToken");
      const chatId = str(args.chatId) || serviceField("telegram", "chatId");
      if (!token) throw new Error("No Telegram bot token — add one in Settings › Connections");
      if (!chatId) throw new Error("No chat id");
      const text = str(args.text).slice(0, 4000);
      if (!text) throw new Error("text is required");
      const result = await request(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text }),
      });
      if (!result.ok) fail("Telegram", result);
      return `Message sent to ${chatId}`;
    },
  },
  {
    name: "elevenlabs_speak",
    description: "Render text to an MP3 inside the workspace with ElevenLabs and return its path.",
    risk: "write",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string" },
        voiceId: { type: "string", description: "Default Rachel (21m00Tcm4TlvDq8ikWAM)" },
        model: { type: "string", description: "Default eleven_multilingual_v2" },
      },
      required: ["text"],
    },
    async execute(args, root) {
      const keys = elevenLabsKeys();
      if (keys.length === 0) throw new Error("No ElevenLabs key — add one in Settings › Connections");
      const text = str(args.text).slice(0, 4800);
      if (!text.trim()) throw new Error("text is required");
      // Free ElevenLabs plans reject library voices; an account-specific voice id
      // can be saved in the services file and is used by default.
      const voice = str(args.voiceId) || serviceField("elevenlabs", "voiceId") || "21m00Tcm4TlvDq8ikWAM";
      const model = str(args.model, "eleven_multilingual_v2");
      let lastError = "";
      for (const key of keys) {
        const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}`, {
          method: "POST",
          headers: { "content-type": "application/json", "xi-api-key": key, accept: "audio/mpeg" },
          body: JSON.stringify({ text, model_id: model, voice_settings: { stability: 0.4, similarity_boost: 0.8 } }),
          signal: AbortSignal.timeout(60_000),
        });
        if (!response.ok) {
          const detail = (await response.text().catch(() => "")).slice(0, 240);
          if (/paid_plan_required|library voices/i.test(detail)) {
            throw new Error(
              `ElevenLabs: the current plan does not allow this voice (${voice}). Save a voiceId available to your account in Settings › Connections or use another voiceId.`,
            );
          }
          lastError = `${response.status} ${detail}`;
          continue;
        }
        const buffer = Buffer.from(await response.arrayBuffer());
        const folder = path.join(root, ".carbon", "audio");
        await mkdir(folder, { recursive: true });
        const file = path.join(folder, `carbon-${Date.now()}.mp3`);
        await writeFile(file, buffer);
        return `Audio ready: ${path.relative(root, file)} (${buffer.length} bytes)`;
      }
      throw new Error(`ElevenLabs: every key failed — ${lastError}`);
    },
  },
];

export async function probeService(id: string): Promise<{ ok: boolean; message: string }> {
  try {
    if (id === "linear") {
      const key = serviceField("linear", "apiKey");
      if (!key) return { ok: false, message: "No Linear key" };
      const result = await request("https://api.linear.app/graphql", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: key },
        body: JSON.stringify({ query: "{ viewer { id name email } }" }),
        timeoutMs: 15_000,
      });
      if (!result.ok) return { ok: false, message: `Linear HTTP ${result.status}` };
      const data = jsonBody(result) as { data?: { viewer?: { name?: string } }; errors?: unknown };
      return data.errors
        ? { ok: false, message: `Linear: ${JSON.stringify(data.errors).slice(0, 160)}` }
        : { ok: true, message: `Linear connected — ${data.data?.viewer?.name ?? "viewer"}` };
    }
    if (id === "n8n") {
      const key = serviceField("n8n", "apiKey");
      const base = serviceField("n8n", "baseUrl").replace(/\/$/, "");
      if (!key || !base) return { ok: false, message: "n8n needs a Base URL and API key" };
      const result = await request(`${base}/api/v1/workflows?limit=1`, {
        headers: { "X-N8N-API-KEY": key, "ngrok-skip-browser-warning": "true" },
        timeoutMs: 20_000,
      });
      return result.ok
        ? { ok: true, message: "n8n connected" }
        : { ok: false, message: `n8n HTTP ${result.status}: ${result.text.slice(0, 120)}` };
    }
    if (id === "supabase") {
      const pat = serviceField("supabase", "pat");
      const url = serviceField("supabase", "url");
      if (!pat) return { ok: false, message: "Supabase needs a Personal Access Token" };
      const result = await request("https://api.supabase.com/v1/projects", {
        headers: { authorization: `Bearer ${pat}` },
        timeoutMs: 20_000,
      });
      if (!result.ok) return { ok: false, message: `Supabase HTTP ${result.status}` };
      const list = jsonBody(result) as Array<{ id?: string; name?: string }>;
      const ref = supabaseRef(url);
      const match = Array.isArray(list) ? list.find((project) => project.id === ref) : undefined;
      return {
        ok: true,
        message: match ? `Supabase connected — ${match.name}` : `Supabase connected (${Array.isArray(list) ? list.length : 0} projects)`,
      };
    }
    if (id === "elevenlabs") {
      const keys = elevenLabsKeys();
      if (keys.length === 0) return { ok: false, message: "No ElevenLabs key" };
      for (const key of keys) {
        const result = await request("https://api.elevenlabs.io/v1/user", {
          headers: { "xi-api-key": key },
          timeoutMs: 15_000,
        });
        if (result.ok) {
          const data = jsonBody(result) as { subscription?: { character_count?: number; character_limit?: number } };
          const used = data.subscription?.character_count ?? 0;
          const limit = data.subscription?.character_limit ?? 0;
          return { ok: true, message: `ElevenLabs connected — ${used}/${limit} characters` };
        }
      }
      return { ok: false, message: "ElevenLabs: every key failed" };
    }
    if (id === "github") {
      const token = serviceField("github", "token");
      if (!token) {
        return {
          ok: Boolean(serviceField("github", "clientId")),
          message: serviceField("github", "clientId")
            ? "OAuth app registered — add a personal token to enable the GitHub API"
            : "No GitHub credentials",
        };
      }
      const result = await request("https://api.github.com/user", {
        headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
        timeoutMs: 15_000,
      });
      return result.ok
        ? { ok: true, message: `GitHub connected — ${(jsonBody(result) as { login?: string }).login ?? ""}` }
        : { ok: false, message: `GitHub HTTP ${result.status}` };
    }
    if (id === "telegram") {
      const token = serviceField("telegram", "botToken");
      if (!token) {
        const chatId = serviceField("telegram", "chatId");
        return {
          ok: false,
          message: chatId ? `chat id saved (${chatId}) — add a bot token` : "No bot token",
        };
      }
      const result = await request(`https://api.telegram.org/bot${token}/getMe`, { timeoutMs: 15_000 });
      return result.ok
        ? { ok: true, message: `Telegram connected — @${(jsonBody(result) as { result?: { username?: string } }).result?.username ?? ""}` }
        : { ok: false, message: `Telegram HTTP ${result.status}` };
    }
    if (id === "google") {
      const clientId = serviceField("google", "clientId");
      const clientSecret = serviceField("google", "clientSecret");
      const refreshToken = serviceField("google", "refreshToken");
      if (!clientId || !clientSecret) {
        return { ok: false, message: "Google needs an OAuth client id and secret" };
      }
      if (!refreshToken) {
        return { ok: false, message: "Google OAuth app registered — add a refresh token to finish the flow" };
      }
      const result = await request("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: "refresh_token",
        }),
        timeoutMs: 15_000,
      });
      if (!result.ok) return { ok: false, message: `Google OAuth HTTP ${result.status}` };
      const token = (jsonBody(result) as { access_token?: string }).access_token;
      if (!token) return { ok: false, message: "Google OAuth returned no access token" };
      const who = await request("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { authorization: `Bearer ${token}` },
        timeoutMs: 15_000,
      });
      const email = who.ok ? ((jsonBody(who) as { email?: string }).email ?? "") : "";
      return { ok: true, message: email ? `Google connected — ${email}` : "Google connected" };
    }
    return { ok: false, message: `No test for ${id}` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

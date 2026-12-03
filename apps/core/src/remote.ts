import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { config } from "./config.js";
import type { Store } from "./db.js";
import type { RunEngine } from "./run-engine.js";
import { REMOTE_PAGE } from "./remote-page.js";

/**
 * Remote control keeps its trust on this machine. The phone receives a single-use
 * pairing token, proves the password here, and gets a device secret that is stored
 * only as a hash. The remote server is a second listener so the local API stays
 * bound to loopback.
 */

interface Device {
  id: string;
  name: string;
  secretHash: string;
  createdAt: string;
  lastSeenAt: string;
}

interface RemoteState {
  password?: string;
  devices: Device[];
  pairing?: { token: string; expiresAt: number };
}

const stateFile = path.join(config.dataDir, "remote.json");

const readState = (): RemoteState => {
  try {
    const parsed = JSON.parse(readFileSync(stateFile, "utf8")) as Partial<RemoteState>;
    return {
      ...(typeof parsed.password === "string" ? { password: parsed.password } : {}),
      devices: Array.isArray(parsed.devices) ? parsed.devices : [],
      ...(parsed.pairing && typeof parsed.pairing.token === "string" ? { pairing: parsed.pairing } : {}),
    };
  } catch {
    return { devices: [] };
  }
};

const writeState = (state: RemoteState): void => {
  writeFileSync(stateFile, JSON.stringify(state, null, 2), "utf8");
};

const hashSecret = (value: string): string => createHash("sha256").update(value).digest("hex");

export function setRemotePassword(password: string): void {
  const state = readState();
  const value = password.trim();
  if (!value) {
    delete state.password;
    writeState(state);
    return;
  }
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(value, salt, 64).toString("hex");
  state.password = `${salt}:${hash}`;
  writeState(state);
}

const passwordMatches = (state: RemoteState, password: string): boolean => {
  if (!state.password) return false;
  const [salt, expected] = state.password.split(":");
  if (!salt || !expected) return false;
  const actual = scryptSync(password, salt, 64);
  const target = Buffer.from(expected, "hex");
  return actual.length === target.length && timingSafeEqual(actual, target);
};

/** The address a phone on the same network can actually reach. */
export function lanAddress(): string {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) return entry.address;
    }
  }
  return "127.0.0.1";
}

export function remoteStatus(): {
  enabled: boolean;
  port: number;
  passwordSet: boolean;
  url: string;
  lanUrl: string;
  devices: Array<{ id: string; name: string; createdAt: string; lastSeenAt: string }>;
  pairingExpiresAt?: number;
} {
  const state = readState();
  const settings = activeStore?.getSettings();
  const port = settings?.remote.port ?? 4320;
  const lan = lanAddress();
  return {
    enabled: settings?.remote.enabled ?? false,
    port,
    passwordSet: Boolean(state.password),
    url: `http://${lan}:${port}/`,
    lanUrl: lan,
    devices: state.devices.map((device) => ({
      id: device.id,
      name: device.name,
      createdAt: device.createdAt,
      lastSeenAt: device.lastSeenAt,
    })),
    ...(state.pairing ? { pairingExpiresAt: state.pairing.expiresAt } : {}),
  };
}

/** A single-use token, valid for one minute, carrying no secret of its own. */
export function createPairing(): { url: string; token: string; expiresAt: number } {
  const state = readState();
  if (!state.password) throw new Error("Set a remote password on this machine first");
  const token = randomBytes(18).toString("hex");
  const expiresAt = Date.now() + 60_000;
  state.pairing = { token, expiresAt };
  writeState(state);
  const port = activeStore?.getSettings().remote.port ?? 4320;
  return { url: `http://${lanAddress()}:${port}/?token=${token}`, token, expiresAt };
}

export function revokeDevices(): number {
  const state = readState();
  const count = state.devices.length;
  state.devices = [];
  writeState(state);
  return count;
}

export function revokeDevice(id: string): boolean {
  const state = readState();
  const before = state.devices.length;
  state.devices = state.devices.filter((device) => device.id !== id);
  writeState(state);
  return state.devices.length !== before;
}

function redeemPairing(token: string, name: string): { id: string; secret: string } {
  const state = readState();
  const pairing = state.pairing;
  if (!pairing || pairing.token !== token) throw new Error("This pairing link is not valid");
  if (Date.now() > pairing.expiresAt) {
    delete state.pairing;
    writeState(state);
    throw new Error("This pairing link has expired; show a new QR code");
  }
  delete state.pairing;
  const secret = randomBytes(24).toString("hex");
  const device: Device = {
    id: randomBytes(8).toString("hex"),
    name: name.trim().slice(0, 60) || "Phone",
    secretHash: hashSecret(secret),
    createdAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
  };
  state.devices.push(device);
  writeState(state);
  return { id: device.id, secret };
}

function authenticate(deviceId: string, secret: string): boolean {
  const state = readState();
  const device = state.devices.find((item) => item.id === deviceId);
  if (!device) return false;
  const actual = Buffer.from(hashSecret(secret));
  const expected = Buffer.from(device.secretHash);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
  device.lastSeenAt = new Date().toISOString();
  writeState(state);
  return true;
}

let activeStore: Store | null = null;
let remoteServer: Server | null = null;

const json = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};

const body = async (req: IncomingMessage): Promise<Record<string, unknown>> => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
};

setInterval(() => {
  const state = readState();
  if (state.pairing && Date.now() > state.pairing.expiresAt + 300_000) {
    delete state.pairing;
    writeState(state);
  }
}, 300_000).unref();

function remoteHandler(store: Store, engine: RunEngine) {
  const failures = new Map<string, { count: number; resetAt: number }>();
  const limited = (key: string): boolean => {
    const now = Date.now();
    const entry = failures.get(key);
    if (!entry || now > entry.resetAt) {
      failures.set(key, { count: 1, resetAt: now + 60_000 });
      return false;
    }
    entry.count += 1;
    return entry.count > 8;
  };

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
    const ip = req.socket.remoteAddress ?? "unknown";
    try {
      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(REMOTE_PAGE);
        return;
      }
      if (req.method === "GET" && url.pathname === "/health") {
        json(res, 200, { ok: true, service: "carbon-remote" });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/remote/pair") {
        if (limited(ip)) {
          json(res, 429, { error: "Too many attempts; wait a minute" });
          return;
        }
        const input = await body(req);
        const state = readState();
        if (!passwordMatches(state, String(input.password ?? ""))) {
          json(res, 401, { error: "Wrong password" });
          return;
        }
        const token = String(input.token ?? "");
        const result = redeemPairing(token, String(input.name ?? "Phone"));
        store.audit("remote:pair", `device ${result.id}`);
        json(res, 200, result);
        return;
      }

      const deviceId = String(req.headers["x-carbon-device"] ?? "");
      const secret = String(req.headers["x-carbon-secret"] ?? "");
      if (!authenticate(deviceId, secret)) {
        json(res, 401, { error: "This device is not paired any more" });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/remote/threads") {
        json(
          res,
          200,
          store.listThreads().slice(0, 20).map((thread) => ({
            id: thread.id,
            title: thread.title,
            updatedAt: thread.updatedAt,
            workspaceId: thread.workspaceId,
          })),
        );
        return;
      }
      const messagesMatch = url.pathname.match(/^\/api\/remote\/threads\/([^/]+)\/messages$/);
      if (req.method === "GET" && messagesMatch) {
        const thread = store.getThread(decodeURIComponent(messagesMatch[1]!));
        if (!thread) {
          json(res, 404, { error: "thread not found" });
          return;
        }
        const messages = store.listMessages(thread.id, 60).map((message) => ({
          id: message.id,
          role: message.role,
          content: message.content,
          createdAt: message.createdAt,
        }));
        const run = store
          .listRunsForThread(thread.id)
          .find((item) => ["queued", "running", "waiting_approval"].includes(item.status));
        json(res, 200, {
          thread: { id: thread.id, title: thread.title },
          messages,
          running: Boolean(run),
          runStatus: run?.status ?? null,
        });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/remote/send") {
        const input = await body(req);
        const text = String(input.text ?? "").trim();
        if (!text) throw new Error("Message is empty");
        const workspace = store.listWorkspaces()[0];
        if (!workspace) throw new Error("No workspace");
        let threadId = typeof input.threadId === "string" ? input.threadId : "";
        if (!threadId || !store.getThread(threadId)) {
          threadId = store.createThread({
            workspaceId: workspace.id,
            title: text.slice(0, 48),
            mode: "chat",
            permission: "read-only",
          }).id;
        }
        const active = store
          .listRunsForThread(threadId)
          .find((item) => ["queued", "running", "waiting_approval"].includes(item.status));
        if (active) {
          json(res, 409, { error: "Carbon is still answering; wait for this reply", threadId });
          return;
        }
        const { runId } = engine.startRun({
          threadId,
          text,
          mode: "chat",
          subMode: "build",
          permission: "read-only",
        });
        store.audit("remote:send", text.slice(0, 120), runId);
        json(res, 200, { threadId, runId });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/remote/cancel") {
        const input = await body(req);
        const runId = String(input.runId ?? "");
        json(res, 200, { ok: runId ? engine.cancel(runId) : false });
        return;
      }

      json(res, 404, { error: "not found" });
    } catch (error) {
      json(res, 400, { error: error instanceof Error ? error.message : String(error) });
    }
  };
}

/** Starts or stops the LAN listener to match the saved setting. */
export function applyRemoteServer(store: Store, engine: RunEngine): { running: boolean; port: number } {
  activeStore = store;
  const settings = store.getSettings();
  const wanted = settings.remote.enabled;
  const port = settings.remote.port;
  if (remoteServer && (!wanted || remoteServer.address()?.toString().endsWith(`:${port}`) === false)) {
    remoteServer.close();
    remoteServer = null;
  }
  if (wanted && !remoteServer) {
    const server = createServer((req, res) => void remoteHandler(store, engine)(req, res));
    server.on("error", (error) => console.error("[carbon-core] remote server", error));
    server.listen(port, "0.0.0.0", () => {
      console.log(`[carbon-core] remote control on http://${lanAddress()}:${port}/`);
    });
    remoteServer = server;
  }
  return { running: Boolean(remoteServer), port };
}

export function stopRemoteServer(): void {
  remoteServer?.close();
  remoteServer = null;
}

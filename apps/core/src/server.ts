import type { Dirent } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import {
  ApproveInput,
  CreateMemoryInput,
  CreateRoutineInput,
  CreateThreadInput,
  CreateWorkspaceInput,
  PatchThreadInput,
  PatchWorkspaceInput,
  PatchMemoryInput,
  SendMessageInput,
  UpsertChannelInput,
  type RunEvent,
} from "@carbon/protocol";
import { iso } from "@carbon/shared";
import type { ZodType } from "zod";
import {
  brainCandidates,
  brainPath,
  brainViews,
  loadBrain,
  probeProvider,
  saveBrain,
  syncProviderModels,
} from "./brain.js";
import type { Bus } from "./bus.js";
import { refreshCapabilities } from "./capabilities.js";
import type { ChannelManager } from "./channels.js";
import { config } from "./config.js";
import type { Store } from "./db.js";
import { ingestUrl } from "./knowledge.js";
import { rememberFact, retrieveMemories } from "./memory.js";
import {
  applyRemoteServer,
  createPairing,
  remoteStatus,
  revokeDevice,
  revokeDevices,
  setRemotePassword,
} from "./remote.js";
import { installSkill, listSkills, removeSkill, skillsRoot } from "./skills.js";
import {
  installAutostart,
  isAutostartInstalled,
  isBackgroundEnabled,
  removeAutostart,
  serviceStatus,
  setBackgroundEnabled,
} from "./service.js";
import { engineStatus, listCloudModels } from "./providers/index.js";
import type { RunEngine } from "./run-engine.js";
import { probeService } from "./integrations.js";
import { saveServices, serviceViews } from "./services.js";
import { linkCarbon, mcpManager, type LinkTarget } from "./mcp/manager.js";
import type { RoutineScheduler } from "./routines.js";
import { nextRun } from "./routines.js";
import type { TerminalManager } from "./terminal.js";
import type { Watcher } from "./watcher.js";
import { allTools, getTool } from "./tools.js";

function workspaceRootFor(store: Store, workspaceId: string | null): string {
  const workspace = workspaceId ? store.getWorkspace(workspaceId) : store.listWorkspaces()[0];
  return workspace?.path || config.workspaceRoot;
}

function resolveInside(root: string, target: string): string {
  const base = path.resolve(root);
  const resolved = path.resolve(base, target || ".");
  const rel = path.relative(base, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("Path is outside the workspace");
  return resolved;
}

export interface Deps {
  store: Store;
  bus: Bus;
  engine: RunEngine;
  channels: ChannelManager;
  routines: RoutineScheduler;
  terminals: TerminalManager;
  watcher: Watcher;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization,content-type",
    "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
  });
  res.end(payload);
}

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > 150_000_000) throw new Error("Request exceeds the allowed size (100MB)");
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

function validate<T>(schema: ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "));
  }
  return parsed.data;
}

export function createCarbonServer(deps: Deps): ReturnType<typeof createServer> {
  const { store, bus, engine, channels, routines, terminals, watcher } = deps;
  const startedAt = Date.now();

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
    const pathname = url.pathname;

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "authorization,content-type",
        "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
      });
      res.end();
      return;
    }

    if (pathname === "/health") {
      json(res, 200, {
        ok: true,
        version: config.version,
        pid: process.pid,
        uptime: Math.round((Date.now() - startedAt) / 1000),
      });
      return;
    }

    const token = req.headers.authorization?.replace(/^Bearer\s+/i, "") ?? url.searchParams.get("token");
    if (token !== config.token) {
      json(res, 401, { error: "unauthorized" });
      return;
    }

    try {
      /* ------------------------- bootstrap ------------------------- */
      if (req.method === "GET" && pathname === "/api/bootstrap") {
        const settings = store.getSettings();
        json(res, 200, {
          version: config.version,
          engineMode: settings.engine.mode,
          workspaces: store.listWorkspaces(),
          threads: store.listThreads(),
          runs: store.listRuns(20),
          channels: store.listChannels(),
          settings,
          stats: store.stats(),
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/system/status") {
        json(res, 200, {
          version: config.version,
          pid: process.pid,
          platform: process.platform,
          arch: process.arch,
          node: process.version,
          port: config.port,
          dataDir: config.dataDir,
          workspaceRoot: config.workspaceRoot,
          uptime: Math.round((Date.now() - startedAt) / 1000),
          stats: store.stats(),
          channels: channels.statuses(),
          engine: store.getSettings().engine.mode,
        });
        return;
      }

      /* ------------------------- workspaces ------------------------- */
      if (pathname === "/api/workspaces" && req.method === "GET") {
        json(res, 200, store.listWorkspaces());
        return;
      }
      if (pathname === "/api/workspaces" && req.method === "POST") {
        const input = validate(CreateWorkspaceInput, await body(req));
        json(res, 201, store.createWorkspace(input));
        return;
      }
      const workspaceMatch = pathname.match(/^\/api\/workspaces\/([^/]+)$/);
      if (workspaceMatch && req.method === "PATCH") {
        const input = validate(PatchWorkspaceInput, await body(req));
        const workspace = store.patchWorkspace(workspaceMatch[1]!, input);
        if (!workspace) {
          json(res, 404, { error: "workspace not found" });
          return;
        }
        json(res, 200, workspace);
        return;
      }

      /* ------------------------- threads ------------------------- */
      if (pathname === "/api/threads" && req.method === "GET") {
        json(res, 200, store.listThreads(url.searchParams.get("workspaceId") ?? undefined));
        return;
      }
      if (pathname === "/api/threads" && req.method === "POST") {
        const input = validate(CreateThreadInput, await body(req));
        const workspace = store.getWorkspace(input.workspaceId);
        if (!workspace) {
          json(res, 404, { error: "workspace not found" });
          return;
        }
        json(
          res,
          201,
          store.createThread({
            ...input,
            permission: input.permission ?? workspace.permission,
          }),
        );
        return;
      }

      const threadMatch = pathname.match(/^\/api\/threads\/([^/]+)$/);
      if (threadMatch) {
        const threadId = threadMatch[1]!;
        const thread = store.getThread(threadId);
        if (!thread) {
          json(res, 404, { error: "thread not found" });
          return;
        }
        if (req.method === "GET") {
          json(res, 200, {
            thread,
            messages: store.listMessages(threadId),
            runs: store.listRunsForThread(threadId),
          });
          return;
        }
        if (req.method === "PATCH") {
          const input = validate(PatchThreadInput, await body(req));
          json(res, 200, store.patchThread(threadId, input));
          return;
        }
        if (req.method === "DELETE") {
          store.deleteThread(threadId);
          json(res, 200, { ok: true });
          return;
        }
      }

      const steerMatch = pathname.match(/^\/api\/threads\/([^/]+)\/steer$/);
      if (steerMatch && req.method === "POST") {
        const input = (await body(req)) as { text?: string };
        const ok = engine.steer(steerMatch[1]!, input.text ?? "");
        json(res, ok ? 200 : 409, { ok });
        return;
      }

      const replayMatch = pathname.match(/^\/api\/runs\/([^/]+)\/replay$/);
      if (replayMatch && req.method === "GET") {
        const run = store.getRun(replayMatch[1]!);
        if (!run) {
          json(res, 404, { error: "run not found" });
          return;
        }
        json(res, 200, { run, steps: store.listSteps(run.id), events: store.listEvents(run.id) });
        return;
      }

      if (req.method === "GET" && pathname === "/api/checkpoints") {
        const workspaceId = url.searchParams.get("workspaceId") ?? store.listWorkspaces()[0]?.id ?? "";
        const filePath = url.searchParams.get("path") ?? "";
        json(res, 200, { checkpoints: store.listCheckpoints(workspaceId, filePath) });
        return;
      }

      const restoreMatch = pathname.match(/^\/api\/checkpoints\/([^/]+)\/restore$/);
      if (restoreMatch && req.method === "POST") {
        const checkpoint = store.getCheckpoint(restoreMatch[1]!);
        if (!checkpoint) {
          json(res, 404, { error: "checkpoint not found" });
          return;
        }
        const root = workspaceRootFor(store, checkpoint.workspaceId);
        const file = resolveInside(root, checkpoint.path);
        try {
          const existing = await readFile(file, "utf8");
          store.saveCheckpoint({
            workspaceId: checkpoint.workspaceId,
            path: checkpoint.path,
            content: existing,
          });
        } catch {
          // Nothing at the path yet: the restore creates it.
        }
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, checkpoint.content, "utf8");
        store.audit("checkpoint:restore", checkpoint.path);
        json(res, 200, { path: checkpoint.path, bytes: Buffer.byteLength(checkpoint.content) });
        return;
      }

      const streamMatch = pathname.match(/^\/api\/threads\/([^/]+)\/stream$/);
      if (streamMatch && req.method === "GET") {
        const threadId = streamMatch[1]!;
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
          "access-control-allow-origin": "*",
        });
        res.write(`event: ready\ndata: ${JSON.stringify({ threadId, at: iso() })}\n\n`);
        const send = (event: RunEvent): void => {
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        };
        const unsubscribe = bus.subscribe(threadId, send);
        const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000);
        req.on("close", () => {
          clearInterval(heartbeat);
          unsubscribe();
        });
        return;
      }

      const messagesMatch = pathname.match(/^\/api\/threads\/([^/]+)\/messages$/);
      if (messagesMatch && req.method === "POST") {
        const threadId = messagesMatch[1]!;
        const thread = store.getThread(threadId);
        if (!thread) {
          json(res, 404, { error: "thread not found" });
          return;
        }
        const input = validate(SendMessageInput, await body(req));
        const mode = input.mode ?? thread.mode;
        const subMode = input.subMode ?? thread.subMode;
        const permission = input.permission ?? thread.permission;
        if (input.mode || input.subMode || input.permission) {
          store.patchThread(threadId, { mode, subMode, permission });
        }
        const { runId, done } = engine.startRun({
          threadId,
          text: input.text,
          attachments: input.attachments,
          skills: input.skills,
          voice: input.voice,
          mode,
          subMode,
          permission,
        });
        void done;
        json(res, 202, { runId, threadId });
        return;
      }

      /* Edit a user message or retry: remove it and everything after it, then run again. */
      const rewindMatch = pathname.match(/^\/api\/threads\/([^/]+)\/messages\/([^/]+)\/rewind$/);
      if (rewindMatch && req.method === "POST") {
        const threadId = rewindMatch[1]!;
        const thread = store.getThread(threadId);
        if (!thread) {
          json(res, 404, { error: "thread not found" });
          return;
        }
        const input = (await body(req)) as { text?: string };
        const text = (input.text ?? "").trim();
        if (!text) throw new Error("Text is empty");
        if (!store.deleteMessagesFrom(threadId, rewindMatch[2]!)) {
          json(res, 404, { error: "message not found" });
          return;
        }
        const { runId } = engine.startRun({
          threadId,
          text,
          attachments: [],
          mode: thread.mode,
          subMode: thread.subMode,
          permission: thread.permission,
        });
        json(res, 202, { runId, threadId });
        return;
      }

      /* A folder is attached as one folder itself — its contents are not enumerated,
         only counted, and the model receives the real path. */
      if (pathname === "/api/attachments/folder" && req.method === "POST") {
        const input = (await body(req)) as { workspaceId?: string; path?: string };
        const raw = (input.path ?? "").trim();
        if (!raw) throw new Error("Folder path is empty");
        const info = await stat(raw);
        if (!info.isDirectory()) throw new Error("Path is not a folder");
        const root = workspaceRootFor(store, input.workspaceId ?? null);
        const relative = path.relative(root, raw);
        const inside = relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
        let files = 0;
        const queue = [raw];
        while (queue.length > 0 && files < 5000) {
          const dir = queue.shift()!;
          let entries: Dirent[] = [];
          try {
            entries = await readdir(dir, { withFileTypes: true });
          } catch {
            continue;
          }
          for (const entry of entries) {
            if (entry.name.startsWith(".")) continue;
            if (entry.isDirectory()) queue.push(path.join(dir, entry.name));
            else files += 1;
          }
        }
        json(res, 201, {
          name: path.basename(raw),
          kind: "folder",
          path: inside ? relative : raw,
          files,
          size: files,
        });
        return;
      }

      /* Real local attachment upload: keeps all types/sizes up to the request cap. */
      if (pathname === "/api/attachments" && req.method === "POST") {
        const input = (await body(req)) as {
          workspaceId?: string;
          name?: string;
          kind?: string;
          data?: string;
        };
        const root = workspaceRootFor(store, input.workspaceId ?? null);
        const folder = path.join(root, ".carbon", "attachments");
        await mkdir(folder, { recursive: true });
        const safe = (input.name ?? "file")
          .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
          .slice(-180);
        const file = path.join(folder, `${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${safe}`);
        const buffer = Buffer.from((input.data ?? "").replace(/^data:[^;]+;base64,/, ""), "base64");
        await writeFile(file, buffer);
        json(res, 201, {
          name: input.name ?? safe,
          kind: input.kind ?? "file",
          size: buffer.length,
          path: path.relative(root, file),
        });
        return;
      }

      /* ------------------------- runs ------------------------- */
      const runMatch = pathname.match(/^\/api\/runs\/([^/]+)$/);
      if (runMatch && req.method === "GET") {
        const run = store.getRun(runMatch[1]!);
        if (!run) {
          json(res, 404, { error: "run not found" });
          return;
        }
        json(res, 200, { run, steps: store.listSteps(run.id), events: store.listEvents(run.id) });
        return;
      }

      const cancelMatch = pathname.match(/^\/api\/runs\/([^/]+)\/cancel$/);
      if (cancelMatch && req.method === "POST") {
        const ok = engine.cancel(cancelMatch[1]!);
        json(res, ok ? 200 : 404, { ok });
        return;
      }

      const approvalMatch = pathname.match(/^\/api\/runs\/([^/]+)\/approvals\/([^/]+)$/);
      if (approvalMatch && req.method === "POST") {
        const input = validate(ApproveInput, await body(req));
        const ok = engine.resolveApproval(approvalMatch[2]!, input.approved);
        json(res, ok ? 200 : 404, { ok });
        return;
      }

      /* ------------------------- search ------------------------- */
      if (req.method === "GET" && pathname === "/api/search") {
        const q = (url.searchParams.get("q") ?? "").trim();
        json(res, 200, q ? store.search(q) : []);
        return;
      }

      /* ------------------------- engine ------------------------- */
      if (pathname === "/api/engine" && req.method === "GET") {
        json(res, 200, await engineStatus(store.getSettings()));
        return;
      }
      if (pathname === "/api/engine/models" && req.method === "POST") {
        const candidate = store.previewSettings(await body(req));
        json(res, 200, { models: await listCloudModels(candidate) });
        return;
      }

      /* ------------------------- settings ------------------------- */
      if (pathname === "/api/settings" && req.method === "GET") {
        json(res, 200, store.getSettings());
        return;
      }
      if (pathname === "/api/settings" && req.method === "PATCH") {
        const settings = store.patchSettings(await body(req));
        // Turning remote control on or off moves the LAN listener with it.
        applyRemoteServer(store, engine);
        json(res, 200, settings);
        return;
      }

      if (req.method === "GET" && pathname === "/api/watcher") {
        json(res, 200, watcher.status());
        return;
      }

      /* ---------------------------- skills ---------------------------- */
      if (pathname === "/api/skills" && req.method === "GET") {
        json(res, 200, { skills: await listSkills(), root: skillsRoot() });
        return;
      }
      if (pathname === "/api/skills" && req.method === "POST") {
        const input = (await body(req)) as { source?: string };
        const skill = await installSkill(String(input.source ?? ""));
        store.audit("skills:install", skill.name);
        json(res, 201, skill);
        return;
      }
      const skillMatch = pathname.match(/^\/api\/skills\/([^/]+)$/);
      if (skillMatch && req.method === "DELETE") {
        const name = decodeURIComponent(skillMatch[1]!);
        const removed = await removeSkill(name);
        store.audit("skills:remove", name);
        json(res, removed ? 200 : 404, removed ? { ok: true } : { error: "skill not found" });
        return;
      }

      /* ------------------------- remote control ------------------------- */
      if (pathname === "/api/remote" && req.method === "GET") {
        json(res, 200, remoteStatus());
        return;
      }
      if (pathname === "/api/remote/password" && req.method === "POST") {
        const input = (await body(req)) as { password?: string };
        setRemotePassword(String(input.password ?? ""));
        store.audit("remote:password", input.password ? "set" : "cleared");
        json(res, 200, remoteStatus());
        return;
      }
      if (pathname === "/api/remote/pairing" && req.method === "POST") {
        const pairing = createPairing();
        store.audit("remote:pairing", "created");
        json(res, 200, pairing);
        return;
      }
      if (pathname === "/api/remote/devices" && req.method === "DELETE") {
        json(res, 200, { ok: true, revoked: revokeDevices() });
        return;
      }
      const remoteDeviceMatch = pathname.match(/^\/api\/remote\/devices\/([^/]+)$/);
      if (remoteDeviceMatch && req.method === "DELETE") {
        json(res, 200, { ok: revokeDevice(decodeURIComponent(remoteDeviceMatch[1]!)) });
        return;
      }

      /* ------------------------- channels ------------------------- */
      if (pathname === "/api/channels" && req.method === "GET") {
        json(res, 200, store.listChannels());
        return;
      }
      if (pathname === "/api/channels" && req.method === "POST") {
        const input = validate(UpsertChannelInput, await body(req));
        const channel = store.upsertChannel({
          ...input,
          workspaceId: input.workspaceId || store.listWorkspaces()[0]?.id || "",
        });
        await channels.restart(channel.id);
        json(res, 200, store.getChannel(channel.id));
        return;
      }
      const channelTest = pathname.match(/^\/api\/channels\/([^/]+)\/test$/);
      if (channelTest && req.method === "POST") {
        json(res, 200, await channels.test(channelTest[1]!));
        return;
      }
      const channelMatch = pathname.match(/^\/api\/channels\/([^/]+)$/);
      if (channelMatch && req.method === "DELETE") {
        await channels.stop(channelMatch[1]!);
        store.removeChannel(channelMatch[1]!);
        json(res, 200, { ok: true });
        return;
      }

      /* ------------------------- routines ------------------------- */
      if (pathname === "/api/routines" && req.method === "GET") {
        json(res, 200, store.listRoutines());
        return;
      }
      if (pathname === "/api/routines" && req.method === "POST") {
        const input = validate(CreateRoutineInput, await body(req));
        const routine = store.createRoutine({
          ...input,
          nextRunAt: nextRun(input.schedule).toISOString(),
        });
        json(res, 201, routine);
        return;
      }
      const routineRun = pathname.match(/^\/api\/routines\/([^/]+)\/run$/);
      if (routineRun && req.method === "POST") {
        const routine = store.getRoutine(routineRun[1]!);
        if (!routine) {
          json(res, 404, { error: "routine not found" });
          return;
        }
        const runId = await routines.execute(routine);
        json(res, 200, { ok: Boolean(runId), runId });
        return;
      }
      const routineMatch = pathname.match(/^\/api\/routines\/([^/]+)$/);
      if (routineMatch && req.method === "DELETE") {
        store.removeRoutine(routineMatch[1]!);
        json(res, 200, { ok: true });
        return;
      }

      /* ------------------------- misc ------------------------- */
      if (req.method === "GET" && pathname === "/api/tools") {
        json(
          res,
          200,
          allTools().map((tool) => ({ name: tool.name, description: tool.description, risk: tool.risk })),
        );
        return;
      }

      /* ------------------------- brain (LLM providers) ------------------------- */
      if (req.method === "GET" && pathname === "/api/brain") {
        const brain = loadBrain();
        json(res, 200, {
          file: brainPath(),
          providers: brainViews(brain),
          chain: brainCandidates(brain).map((item) => `${item.provider.label} · ${item.model}`),
        });
        return;
      }
      if (req.method === "PATCH" && pathname === "/api/brain") {
        const input = (await body(req)) as {
          providers?: Array<{
            id?: string;
            enabled?: boolean;
            baseUrl?: string;
            api?: "openai" | "anthropic";
            models?: string[];
            keys?: string[];
            priority?: number;
            /** Key priority edits: one of these per request. */
            keyMove?: { from: number; to: number };
            keyRemove?: number;
            keyAdd?: string;
          }>;
        };
        const brain = loadBrain();
        for (const patch of input.providers ?? []) {
          const target = brain.providers.find((provider) => provider.id === patch.id);
          if (!target) continue;
          if (typeof patch.enabled === "boolean") target.enabled = patch.enabled;
          if (typeof patch.baseUrl === "string") target.baseUrl = patch.baseUrl.trim().replace(/\/$/, "");
          if (patch.api === "openai" || patch.api === "anthropic") target.api = patch.api;
          if (typeof patch.priority === "number") target.priority = patch.priority;
          if (Array.isArray(patch.models)) {
            target.models = patch.models.map((model) => String(model).trim()).filter(Boolean);
          }
          if (Array.isArray(patch.keys)) {
            target.keys = patch.keys.map((key) => String(key).trim()).filter(Boolean);
          }
          if (patch.keyAdd) {
            const added = String(patch.keyAdd).trim();
            if (added && !target.keys.includes(added)) target.keys.push(added);
          }
          if (patch.keyMove) {
            const from = Math.max(0, Math.min(patch.keyMove.from, target.keys.length - 1));
            const to = Math.max(0, Math.min(patch.keyMove.to, target.keys.length - 1));
            const [moved] = target.keys.splice(from, 1);
            if (moved) target.keys.splice(to, 0, moved);
          }
          if (typeof patch.keyRemove === "number" && patch.keyRemove >= 0) {
            target.keys.splice(patch.keyRemove, 1);
          }
        }
        const saved = saveBrain({ providers: brain.providers });
        json(res, 200, { providers: brainViews(saved), chain: brainCandidates(saved).map((item) => `${item.provider.label} · ${item.model}`) });
        return;
      }
      if (req.method === "POST" && pathname === "/api/brain/test") {
        const input = (await body(req)) as { id?: string; model?: string };
        if (input.id) {
          json(res, 200, await probeProvider(input.id, input.model));
          return;
        }
        const brain = loadBrain();
        const ready = brain.providers.filter((provider) => provider.enabled && provider.baseUrl && provider.keys.length > 0);
        const results = await Promise.all(ready.map((provider) => probeProvider(provider.id)));
        json(res, 200, { results });
        return;
      }
      if (req.method === "POST" && pathname === "/api/brain/sync") {
        const input = (await body(req)) as { id?: string };
        const brain = loadBrain();
        const targets = input.id
          ? brain.providers.filter((provider) => provider.id === input.id)
          : brain.providers.filter((provider) => provider.enabled && provider.baseUrl && provider.keys.length > 0);
        const results: Array<{ id: string; ok: boolean; count?: number; error?: string }> = [];
        for (const provider of targets) {
          try {
            const models = await syncProviderModels(provider.id);
            results.push({ id: provider.id, ok: true, count: models.length });
          } catch (error) {
            results.push({ id: provider.id, ok: false, error: error instanceof Error ? error.message : String(error) });
          }
        }
        json(res, 200, { results, providers: brainViews() });
        return;
      }

      /* ------------------------- API services ------------------------- */
      if (req.method === "GET" && pathname === "/api/services") {
        json(res, 200, { services: serviceViews() });
        return;
      }
      if (req.method === "PATCH" && pathname === "/api/services") {
        const input = (await body(req)) as { services?: Record<string, Record<string, string>> };
        saveServices(input.services ?? {});
        json(res, 200, { services: serviceViews() });
        return;
      }
      if (req.method === "POST" && pathname === "/api/services/test") {
        const input = (await body(req)) as { id?: string };
        if (!input.id) throw new Error("id is required");
        json(res, 200, await probeService(input.id));
        return;
      }

      /* ------------------------- MCP ------------------------- */
      if (req.method === "GET" && pathname === "/api/mcp") {
        const counts = refreshCapabilities();
        json(res, 200, { servers: mcpManager.status(), tools: counts.mcp, initialized: mcpManager.initialized });
        return;
      }
      if (req.method === "POST" && pathname === "/api/mcp/connect") {
        const input = (await body(req)) as { name?: string };
        if (!input.name) throw new Error("name is required");
        try {
          await mcpManager.connect(input.name);
        } catch (error) {
          refreshCapabilities();
          json(res, 400, { error: error instanceof Error ? error.message : String(error), servers: mcpManager.status() });
          return;
        }
        const counts = refreshCapabilities();
        json(res, 200, { servers: mcpManager.status(), tools: counts.mcp });
        return;
      }
      if (req.method === "POST" && pathname === "/api/mcp/disconnect") {
        const input = (await body(req)) as { name?: string };
        if (!input.name) throw new Error("name is required");
        mcpManager.disconnect(input.name);
        const counts = refreshCapabilities();
        json(res, 200, { servers: mcpManager.status(), tools: counts.mcp });
        return;
      }
      if (req.method === "POST" && pathname === "/api/mcp/call") {
        const input = (await body(req)) as { server?: string; tool?: string; args?: Record<string, unknown> };
        if (!input.server || !input.tool) throw new Error("server and tool are required");
        const output = await mcpManager.call(input.server, input.tool, input.args ?? {});
        json(res, 200, { output });
        return;
      }
      if (req.method === "POST" && pathname === "/api/mcp/link") {
        const input = (await body(req)) as { target?: LinkTarget };
        if (!input.target) throw new Error("target is required");
        json(res, 200, linkCarbon(input.target));
        return;
      }
      if (req.method === "GET" && pathname === "/api/library") {
        json(res, 200, store.listArtifacts());
        return;
      }

      if (req.method === "GET" && pathname === "/api/fs/list") {
        const root = workspaceRootFor(store, url.searchParams.get("workspaceId"));
        const dir = resolveInside(root, url.searchParams.get("path") ?? ".");
        const entries = await readdir(dir, { withFileTypes: true });
        const rows = await Promise.all(
          entries.slice(0, 500).map(async (entry) => {
            let size = 0;
            try {
              size = (await stat(path.join(dir, entry.name))).size;
            } catch {
              size = 0;
            }
            return { name: entry.name, dir: entry.isDirectory(), size };
          }),
        );
        rows.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
        json(res, 200, { path: path.relative(root, dir) || ".", entries: rows });
        return;
      }

      if (req.method === "POST" && pathname === "/api/fs/write") {
        const input = (await body(req)) as { workspaceId?: string; path?: string; content?: string };
        const root = workspaceRootFor(store, input.workspaceId ?? null);
        const file = resolveInside(root, String(input.path ?? ""));
        const content = String(input.content ?? "");
        const relative = path.relative(root, file).split(path.sep).join("/");
        const workspaceId = input.workspaceId || store.listWorkspaces()[0]?.id || "";
        try {
          const existing = await readFile(file, "utf8");
          store.saveCheckpoint({ workspaceId, path: relative, content: existing });
        } catch {
          // New file: nothing to snapshot.
        }
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, content, "utf8");
        json(res, 200, { path: relative, bytes: Buffer.byteLength(content) });
        return;
      }

      /* ------------------------------ terminals ------------------------------ */
      if (pathname === "/api/terminals" && req.method === "POST") {
        const input = (await body(req)) as { workspaceId?: string; shell?: string; cols?: number; rows?: number };
        json(
          res,
          201,
          terminals.open({
            cwd: workspaceRootFor(store, input.workspaceId ?? null),
            ...(input.shell ? { shell: input.shell } : {}),
            ...(input.cols ? { cols: input.cols } : {}),
            ...(input.rows ? { rows: input.rows } : {}),
          }),
        );
        return;
      }
      if (pathname === "/api/terminals" && req.method === "GET") {
        json(res, 200, { terminals: terminals.list() });
        return;
      }
      const terminalMatch = pathname.match(/^\/api\/terminals\/([^/]+)$/);
      if (terminalMatch && req.method === "GET") {
        const view = terminals.read(terminalMatch[1]!, Number(url.searchParams.get("since") ?? 0));
        if (!view) {
          json(res, 404, { error: "terminal not found" });
          return;
        }
        json(res, 200, view);
        return;
      }
      if (terminalMatch && req.method === "DELETE") {
        json(res, 200, { ok: terminals.close(terminalMatch[1]!) });
        return;
      }
      const terminalAction = pathname.match(/^\/api\/terminals\/([^/]+)\/(write|resize)$/);
      if (terminalAction && req.method === "POST") {
        const input = (await body(req)) as { data?: string; cols?: number; rows?: number };
        const id = terminalAction[1]!;
        const ok =
          terminalAction[2] === "write"
            ? terminals.write(id, String(input.data ?? ""))
            : terminals.resize(id, Number(input.cols ?? 100), Number(input.rows ?? 30));
        json(res, ok ? 200 : 404, ok ? { ok } : { error: "terminal not found or closed" });
        return;
      }

      if (req.method === "GET" && pathname === "/api/fs/read") {
        const root = workspaceRootFor(store, url.searchParams.get("workspaceId"));
        const file = resolveInside(root, url.searchParams.get("path") ?? "");
        const info = await stat(file);
        if (info.isDirectory()) throw new Error("Path is a folder");
        if (info.size > 2_000_000) throw new Error("File is larger than 2MB for preview");
        json(res, 200, { path: path.relative(root, file), content: await readFile(file, "utf8") });
        return;
      }

      if (req.method === "POST" && pathname === "/api/terminal/exec") {
        const input = (await body(req)) as { workspaceId?: string; command?: string };
        const command = (input.command ?? "").trim();
        if (!command) throw new Error("Command is empty");
        const root = workspaceRootFor(store, input.workspaceId ?? null);
        const tool = getTool("shell_run");
        if (!tool) throw new Error("shell is unavailable");
        const output = await tool.execute({ command }, root);
        store.audit("workbench:exec", command.slice(0, 300));
        json(res, 200, { output });
        return;
      }
      if (pathname === "/api/knowledge") {
        const workspaceId = url.searchParams.get("workspaceId") ?? store.listWorkspaces()[0]?.id ?? "";
        if (req.method === "GET") {
          json(res, 200, { workspaceId, docs: store.listKnowledgeDocs(workspaceId) });
          return;
        }
        if (req.method === "DELETE") {
          json(res, 200, { ok: true, removed: store.clearKnowledge(workspaceId) });
          return;
        }
        if (req.method === "POST") {
          const input = (await body(req)) as { workspaceId?: string; url?: string };
          const target = input.workspaceId || workspaceId;
          const result = await ingestUrl(store, target, input.url ?? "");
          store.audit("knowledge:crawl", result.source);
          json(res, 201, result);
          return;
        }
      }
      if (req.method === "DELETE" && pathname.startsWith("/api/knowledge/")) {
        const workspaceId = url.searchParams.get("workspaceId") ?? store.listWorkspaces()[0]?.id ?? "";
        const source = decodeURIComponent(pathname.slice("/api/knowledge/".length));
        json(res, 200, { ok: true, removed: store.removeKnowledgeDoc(workspaceId, source) });
        return;
      }

      if (req.method === "GET" && pathname === "/api/service") {
        json(res, 200, { ...serviceStatus(), backgroundFlag: isBackgroundEnabled() });
        return;
      }
      if (req.method === "POST" && pathname === "/api/service/background") {
        const input = (await body(req)) as { enabled?: boolean };
        const enabled = input.enabled !== false;
        setBackgroundEnabled(enabled);
        const result = enabled ? installAutostart() : removeAutostart();
        store.audit("service:background", `${enabled ? "enabled" : "disabled"} — ${result.message}`);
        json(res, result.ok ? 200 : 500, {
          ...serviceStatus(),
          backgroundFlag: enabled,
          installed: isAutostartInstalled(),
          message: result.message,
        });
        return;
      }

      if (pathname === "/api/memories") {
        const workspaceId = url.searchParams.get("workspaceId") || store.listWorkspaces()[0]?.id || "";
        if (req.method === "GET") {
          const query = (url.searchParams.get("q") ?? "").trim();
          if (query) {
            const hits = retrieveMemories(store, workspaceId, query, Number(url.searchParams.get("limit") ?? 8));
            json(res, 200, hits.map((hit) => ({ ...hit.row, score: hit.score })));
            return;
          }
          json(res, 200, store.listMemoryRowsForWorkspace(workspaceId, 500));
          return;
        }
        if (req.method === "POST") {
          const parsed = CreateMemoryInput.safeParse(await body(req));
          if (!parsed.success) throw new Error("A memory needs content of at least one character");
          const input = parsed.data;
          const result = rememberFact(store, {
            ...input,
            workspaceId: input.workspaceId || workspaceId,
            why: input.why || "Added by the user",
          });
          store.audit("memory:write", result.row?.title ?? input.content.slice(0, 120));
          json(res, 201, result.row ?? { ok: false });
          return;
        }
        if (req.method === "DELETE") {
          json(res, 200, { ok: true, removed: store.clearMemoryRows(workspaceId) });
          return;
        }
      }
      const memoryMatch = pathname.match(/^\/api\/memories\/([^/]+)$/);
      if (memoryMatch) {
        const id = decodeURIComponent(memoryMatch[1]!);
        if (req.method === "PATCH") {
          const parsed = PatchMemoryInput.safeParse(await body(req));
          if (!parsed.success) throw new Error("Nothing valid to update");
          const row = store.updateMemoryRow(id, parsed.data);
          if (!row) {
            json(res, 404, { error: "memory not found" });
            return;
          }
          store.audit("memory:update", row.title);
          json(res, 200, row);
          return;
        }
        if (req.method === "DELETE") {
          json(res, 200, { ok: store.deleteMemoryRow(id) });
          return;
        }
      }

      json(res, 404, { error: "not found" });
    } catch (error) {
      json(res, 400, { error: error instanceof Error ? error.message : String(error) });
    }
  });
}

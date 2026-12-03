import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { Bus } from "./bus.js";
import { refreshCapabilities } from "./capabilities.js";
import { ChannelManager } from "./channels.js";
import { config, runtimeFile, writeRuntime } from "./config.js";
import { Store } from "./db.js";
import { RunEngine } from "./run-engine.js";
import { mcpManager } from "./mcp/manager.js";
import { ensureOllama } from "./ollama-runtime.js";
import { memorySearchText, rememberFact } from "./memory.js";
import { RoutineScheduler } from "./routines.js";
import { applyRemoteServer, stopRemoteServer } from "./remote.js";
import { acquireLock, releaseLock } from "./service.js";
import { createCarbonServer } from "./server.js";
import { configureSkills } from "./skills.js";
import { setMemoryBridge } from "./tools.js";
import { TerminalManager } from "./terminal.js";
import { Watcher } from "./watcher.js";
import { ensureVoiceServer } from "./voice-server.js";

// A login-started core owns the data directory; a second one exits without noise so
// the desktop can simply adopt the running service.
if (config.background) {
  const lock = acquireLock();
  if (!lock.ok) {
    console.log(
      JSON.stringify({ type: "already-running", pid: lock.lock.pid, port: lock.lock.port }),
    );
    process.exit(0);
  }
}

const store = new Store(config.dbFile);
// Skill folders come from Settings, so the scan follows the saved value.\nconfigureSkills(() => store.getSettings());\n\n// Memory tools read and write the database directly; the bridge keeps tools.ts free
// of a Store reference and of the module cycle that would come with one.
setMemoryBridge({
  resolveWorkspace(root) {
    const target = path.resolve(root);
    const match = store
      .listWorkspaces()
      .find((workspace) => path.resolve(workspace.path) === target);
    return match?.id ?? store.listWorkspaces()[0]?.id ?? "";
  },
  write(input) {
    const result = rememberFact(store, input);
    if (!result.row) return "Nothing to remember: the content was empty.";
    return result.created
      ? `Remembered "${result.row.title}" (${result.row.id}).`
      : `Already remembered as "${result.row.title}" (${result.row.id}); nothing was added.`;
  },
  search(query, limit) {
    const workspaceId = store.listWorkspaces()[0]?.id ?? "";
    return memorySearchText(store, workspaceId, query, limit);
  },
  read(id) {
    const row = store.getMemoryRow(id);
    if (!row) return `No memory with id ${id}.`;
    return `[${row.id}] ${row.title}\n${row.content}\n(tags: ${row.tags.join(", ") || "none"}; why: ${row.why || "unknown"})`;
  },
  update(id, patch) {
    const row = store.updateMemoryRow(id, patch);
    return row ? `Updated "${row.title}" (${row.id}).` : `No memory with id ${id}.`;
  },
  forget(id) {
    return store.deleteMemoryRow(id) ? `Forgot memory ${id}.` : `No memory with id ${id}.`;
  },
});
// Nothing is streaming yet, so any live run in the database belongs to a dead process.
const interrupted = store.failInterruptedRuns();
if (interrupted > 0) console.log(`[carbon-core] closed ${interrupted} run(s) interrupted by a restart`);
const bus = new Bus();
const engine = new RunEngine(store, bus);
const channels = new ChannelManager(store, engine);
const routines = new RoutineScheduler(store, engine);
const terminals = new TerminalManager();
const watcher = new Watcher(store);

const server = createCarbonServer({ store, bus, engine, channels, routines, terminals, watcher });

server.listen(config.port, config.host, () => {
  writeRuntime({ port: config.port, token: config.token, pid: process.pid });
  console.log(
    JSON.stringify({
      type: "ready",
      service: "carbon-core",
      version: config.version,
      port: config.port,
      host: config.host,
      pid: process.pid,
      dataDir: config.dataDir,
    }),
  );
});

routines.start();
watcher.start();
void channels.startAll();
// The phone listener is a separate server, on only while the setting is on.
applyRemoteServer(store, engine);
const settings = store.getSettings();
// Kokoro/Whisper: reuse the running local server or start it in the background,
// on the devices the user picked (CPU by default).
void ensureVoiceServer(settings.voice);
// Ollama only when the user asked for it, and never over a server already running.
if (settings.runtime.startOllama) void ensureOllama(settings.engine.local.url);

// Load API tools first so a run can use them immediately, then attach MCP servers
// in the background (spawning them must not delay the HTTP port).
refreshCapabilities();
void (async () => {
  try {
    await mcpManager.init(store.listWorkspaces()[0]?.path);
  } catch (error) {
    console.error("[carbon-core] mcp init", error);
  }
  const counts = refreshCapabilities();
  console.log(`[carbon-core] tools ready — integrations:${counts.integrations} mcp:${counts.mcp}`);
})();

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[carbon-core] shutting down (${signal})`);
  routines.stop();
  watcher.stop();
  stopRemoteServer();
  releaseLock();
  terminals.closeAll();
  await channels.stopAll();
  try {
    const current = JSON.parse(readFileSync(runtimeFile, "utf8")) as { pid?: number };
    if (current.pid === process.pid) rmSync(runtimeFile, { force: true });
  } catch {
    /* ignore */
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2500).unref();
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

process.on("uncaughtException", (error) => {
  console.error("[carbon-core] uncaught", error);
});
process.on("unhandledRejection", (reason) => {
  console.error("[carbon-core] unhandled rejection", reason);
});

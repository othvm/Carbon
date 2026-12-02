import { readFileSync, rmSync } from "node:fs";
import { Bus } from "./bus.js";
import { refreshCapabilities } from "./capabilities.js";
import { ChannelManager } from "./channels.js";
import { config, runtimeFile, writeRuntime } from "./config.js";
import { Store } from "./db.js";
import { RunEngine } from "./run-engine.js";
import { mcpManager } from "./mcp/manager.js";
import { ensureOllama } from "./ollama-runtime.js";
import { RoutineScheduler } from "./routines.js";
import { createCarbonServer } from "./server.js";
import { TerminalManager } from "./terminal.js";
import { ensureVoiceServer } from "./voice-server.js";

const store = new Store(config.dbFile);
// Nothing is streaming yet, so any live run in the database belongs to a dead process.
const interrupted = store.failInterruptedRuns();
if (interrupted > 0) console.log(`[carbon-core] closed ${interrupted} run(s) interrupted by a restart`);
const bus = new Bus();
const engine = new RunEngine(store, bus);
const channels = new ChannelManager(store, engine);
const routines = new RoutineScheduler(store, engine);
const terminals = new TerminalManager();

const server = createCarbonServer({ store, bus, engine, channels, routines, terminals });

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
void channels.startAll();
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

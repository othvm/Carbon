import * as path from 'node:path';
import * as fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { CARBON_ROOT, storagePath, ensureDir } from './core/config/paths.js';
import { MemoryDatabase } from './core/memory/database.js';
import { OllamaClient } from './core/llm/ollama-client.js';
import { SkillLoader } from './core/skills-engine/skill-loader.js';
import { McpManager } from './core/mcp/mcp-manager.js';
import { TelegramGateway } from './interfaces/telegram/bot.js';
import { DesktopOverlayManager } from './interfaces/floating-bar/hotkey-listener.js';
import { VoiceService } from './interfaces/voice-hud/voice-service.js';
import { WakeWordManager } from './interfaces/voice-hud/wake-service.js';
import { ProactiveScheduler } from './core/automation/proactive-scheduler.js';
import { DeliveryRouter } from './core/orchestrator/delivery-router.js';
import { createServer, getHubToken } from './server.js';
import { HUB_HOST, HUB_PORT } from './core/config/hub.js';
import { ApprovalBroker } from './core/security/approvals.js';

const PORT = HUB_PORT;
const LOCK_FILE = storagePath('carbon.lock');

// Load .env from the installation, not from the caller's directory. ESM hoists
// imports, so the old `import 'dotenv/config'` ran before the chdir below and
// resolved against the wrong folder.
dotenv.config({ path: path.join(CARBON_ROOT, '.env') });

process.env.CARBON_ROOT = CARBON_ROOT;
try {
  process.env.CARBON_ORIGINAL_CWD = process.cwd();
  process.chdir(CARBON_ROOT);
} catch (err: any) {
  console.warn(`[Carbon] Could not enter ${CARBON_ROOT}: ${err.message}`);
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * One daemon per installation. Two hubs on the same SQLite file, bot token and
 * microphone is what produced the doubled boot blocks in carbon-service.log.
 */
function acquireSingleInstanceLock(): void {
  ensureDir(path.dirname(LOCK_FILE));
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(LOCK_FILE, 'wx');
      fs.writeFileSync(fd, String(process.pid));
      fs.closeSync(fd);
      return;
    } catch (err: any) {
      if (err.code !== 'EEXIST') throw err;
      const raw = fs.existsSync(LOCK_FILE) ? fs.readFileSync(LOCK_FILE, 'utf-8').trim() : '';
      const pid = Number(raw);
      if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && isProcessAlive(pid)) {
        console.error(
          `[Carbon] Another Carbon instance is already running (pid ${pid}). ` +
            `Use "carbon off" first, or open the Control Center.`
        );
        process.exit(0);
      }
      fs.rmSync(LOCK_FILE, { force: true });
    }
  }
  throw new Error('Could not acquire the Carbon instance lock.');
}

function releaseLock(): void {
  try {
    const pid = Number(fs.readFileSync(LOCK_FILE, 'utf-8').trim());
    if (pid === process.pid) fs.rmSync(LOCK_FILE, { force: true });
  } catch {
    /* nothing to release */
  }
}

export async function startDaemon(options?: {
  overlayMode?: 'bar' | 'voice' | 'hidden' | 'none';
  wakeWord?: boolean;
  warmModelOnBoot?: boolean;
}) {
  acquireSingleInstanceLock();

  const memDb = MemoryDatabase.getInstance();
  const skillLoader = new SkillLoader();
  const loadedSkillsCount = await skillLoader.loadAllSkills();

  const mcpManager = McpManager.getInstance();
  const mcpToolsCount = await mcpManager.initializeAll();

  // Create the local hub token before listening; the UI receives it as a cookie.
  getHubToken();

  const app = createServer();
  await app.listen({ port: PORT, host: HUB_HOST });
  console.log(
    `[Carbon] Hub online at http://127.0.0.1:${PORT} | Memory: ${path.basename(memDb.getPath())} | Skills: ${loadedSkillsCount} | MCP tools: ${mcpToolsCount} | GPU: on-demand`
  );

  const mode =
    options?.overlayMode ??
    (process.argv.includes('--voice')
      ? 'voice'
      : process.argv.includes('--service') || process.argv.includes('--hidden')
        ? 'hidden'
        : process.argv.includes('--no-overlay')
          ? 'none'
          : 'bar');

  if (mode !== 'none') {
    DesktopOverlayManager.start(mode === 'hidden' ? undefined : mode);
    VoiceService.getInstance().ensureStarted().catch(() => {});
  }

  const enableWake =
    options?.wakeWord ?? (process.argv.includes('--service') || process.argv.includes('--wake'));
  if (enableWake) {
    WakeWordManager.start();
  }

  if (options?.warmModelOnBoot) {
    new OllamaClient()
      .ensureRunning(15000, true)
      .then((ok) => {
        if (ok) console.log('[Ollama] On-demand model ready (keep_alive=5m)');
      })
      .catch(() => {});
  }

  const telegram = new TelegramGateway();
  telegram.start().catch((err) => {
    console.warn('[TelegramGateway] Async start warning:', err.message);
  });

  const scheduler = ProactiveScheduler.getInstance();
  scheduler.start();

  let shuttingDown = false;
  const cleanup = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    ApprovalBroker.getInstance().denyAll('Carbon is shutting down');
    scheduler.stop();
    WakeWordManager.stop();
    DesktopOverlayManager.stop();
    VoiceService.getInstance().stop();
    telegram.stop().catch(() => {});
    mcpManager.shutdownAll();
    await new OllamaClient().unload().catch(() => {});
    await app.close().catch(() => {});
    releaseLock();
    process.exit(0);
  };

  DeliveryRouter.getInstance().registerShutdownHandler(cleanup);
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  process.on('exit', releaseLock);
}

const isMain = process.argv[1]
  ? path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
  : false;

if (isMain) {
  startDaemon().catch((err) => {
    console.error('[Carbon] Fatal Boot Error:', err);
    releaseLock();
    process.exit(1);
  });
}

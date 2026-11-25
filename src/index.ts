import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const carbonRoot = path.resolve(currentDir, '../');
process.env.CARBON_ORIGINAL_CWD = process.cwd();
process.chdir(carbonRoot);

import 'dotenv/config';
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
import { createServer } from './server.js';
import { HUB_HOST, HUB_PORT } from './core/config/hub.js';

const PORT = HUB_PORT;

export async function startDaemon(options?: {
  overlayMode?: 'bar' | 'voice' | 'hidden' | 'none';
  wakeWord?: boolean;
  warmModelOnBoot?: boolean;
}) {
  const memDb = MemoryDatabase.getInstance();
  const skillLoader = new SkillLoader();
  const loadedSkillsCount = await skillLoader.loadAllSkills();

  const mcpManager = McpManager.getInstance();
  const mcpToolsCount = await mcpManager.initializeAll();

  const app = createServer();
  await app.listen({ port: PORT, host: HUB_HOST });
  console.log(
    `[Carbon] Hub online at http://127.0.0.1:${PORT} | Memory: ${path.basename(memDb.getPath())} | Skills: ${loadedSkillsCount} | MCP tools: ${mcpToolsCount} | GPU: on-demand`
  );

  // Desktop overlay + lightweight CPU Voice worker
  const mode = options?.overlayMode ?? (process.argv.includes('--voice')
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

  // Wake Word runs in background during 24/7 service or whenever explicitly enabled
  const enableWake = options?.wakeWord ?? (process.argv.includes('--service') || process.argv.includes('--wake'));
  if (enableWake) {
    WakeWordManager.start();
  }

  // Keep GPU VRAM at 0 MB while 24/7 service is idle; only warm if explicitly requested for interactive launch
  if (options?.warmModelOnBoot) {
    new OllamaClient().ensureRunning(15000, true).then((ok) => {
      if (ok) console.log('[Ollama] On-demand model ready (keep_alive=5m)');
    }).catch(() => {});
  }

  const telegram = new TelegramGateway();
  telegram.start().catch((err) => {
    console.warn('[TelegramGateway] Async start warning:', err.message);
  });

  // Start deterministic Zero-LLM Cron Engine (0 MB GPU VRAM while monitoring)
  const scheduler = ProactiveScheduler.getInstance();
  scheduler.start();

  const cleanup = async () => {
    scheduler.stop();
    WakeWordManager.stop();
    DesktopOverlayManager.stop();
    VoiceService.getInstance().stop();
    telegram.stop().catch(() => {});
    mcpManager.shutdownAll();
    await new OllamaClient().unload().catch(() => {});
    process.exit(0);
  };

  DeliveryRouter.getInstance().registerShutdownHandler(cleanup);
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startDaemon().catch((err) => {
    console.error('[Carbon] Fatal Boot Error:', err);
    process.exit(1);
  });
}

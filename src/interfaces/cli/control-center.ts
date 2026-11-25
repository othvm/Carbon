import * as readline from 'node:readline';
import { execSync } from 'node:child_process';
import { OllamaClient } from '../../core/llm/ollama-client.js';
import { HUB_HTTP, HUB_PORT } from '../../core/config/hub.js';
import { CarbonServiceManager } from '../../core/runtime/service-manager.js';

const CYAN = '\x1b[36m';
const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const GRAY = '\x1b[90m';
const BOLD = '\x1b[1m';
const RESET = '\x1b[0m';

export class CarbonControlCenter {
  private manager: CarbonServiceManager;

  constructor(carbonRoot = process.cwd()) {
    this.manager = new CarbonServiceManager(carbonRoot);
  }

  private async getLiveStatus(): Promise<{
    hubOnline: boolean;
    skillsCount: number;
    watchesCount: number;
    ollamaConnected: boolean;
    vramLoaded: boolean;
  }> {
    try {
      const h = await fetch(`${HUB_HTTP}/api/health`, { signal: AbortSignal.timeout(900) });
      if (h.ok) {
        const hj = (await h.json()) as any;
        let watchesCount = 0;
        try {
          const cr = await fetch(`${HUB_HTTP}/api/cron`, { signal: AbortSignal.timeout(900) });
          if (cr.ok) {
            const cj = (await cr.json()) as any;
            watchesCount = (cj.watches || []).filter((w: any) => w.enabled === 1).length;
          }
        } catch {}
        let vramLoaded = false;
        try {
          const ps = await fetch('http://127.0.0.1:11434/api/ps', { signal: AbortSignal.timeout(600) });
          if (ps.ok) {
            const pj = (await ps.json()) as any;
            vramLoaded = Array.isArray(pj.models) && pj.models.length > 0;
          }
        } catch {}
        return {
          hubOnline: true,
          skillsCount: Number(hj.skillsCount || 0),
          watchesCount,
          ollamaConnected: Boolean(hj.ollamaConnected),
          vramLoaded,
        };
      }
    } catch {}
    return {
      hubOnline: false,
      skillsCount: 0,
      watchesCount: 0,
      ollamaConnected: false,
      vramLoaded: false,
    };
  }

  public async startBackgroundService(): Promise<boolean> {
    if (await this.manager.ping()) return true;

    const result = await this.manager.start();
    if (!result.ok) {
      console.error(`${RED}${result.message}${RESET}`);
      if (this.manager.getLogFile()) {
        console.error(`${GRAY}Log: ${this.manager.getLogFile()}${RESET}`);
      }
    }
    return result.ok;
  }

  public async stopAllCarbonProcesses(): Promise<void> {
    const result = await this.manager.stop();
    if (!result.ok) {
      console.error(`${YELLOW}${result.message}${RESET}`);
    }

    // Unload Ollama GPU model VRAM cleanly (best effort, keep service semantics separate).
    await new OllamaClient().unload().catch(() => {});
  }

  private renderDashboard(status: Awaited<ReturnType<CarbonControlCenter['getLiveStatus']>>): void {
    console.clear();
    const hubBadge = status.hubOnline ? `${GREEN}● ONLINE (24/7 Hub + Telegram + Wake Word)${RESET}` : `${RED}○ OFFLINE (All Interfaces Stopped)${RESET}`;
    const vramBadge = status.vramLoaded ? `${YELLOW}● LOADED IN GPU${RESET}` : `${GREEN}○ 0 MB (Idle / Unloaded)${RESET}`;

    console.log(`${BOLD}${CYAN}═══════════════════════════════════════════════════════════${RESET}`);
    console.log(`${BOLD}   CARBON CONTROL CENTER ${GRAY}— Master Operations & Kill Switch${RESET}`);
    console.log(`${BOLD}${CYAN}═══════════════════════════════════════════════════════════${RESET}`);
    console.log(`  Service & Hub (:${HUB_PORT}) : ${hubBadge}`);
    console.log(`  GPU Model VRAM          : ${vramBadge}`);
    if (status.hubOnline) {
      console.log(`  Loaded Skills / Cron    : ${CYAN}${status.skillsCount} skills${RESET} | ${CYAN}${status.watchesCount} active Zero-LLM watches${RESET}`);
      console.log(`  Live Canvas URL         : ${GRAY}${HUB_HTTP}/canvas${RESET}`);
    }
    console.log(`${CYAN}───────────────────────────────────────────────────────────${RESET}`);
    console.log(`  ${GREEN}[1]${RESET} Turn Carbon Service ${BOLD}ON${RESET}  (Start 24/7 Hidden Hub + Telegram + Wake Word + Cron)`);
    console.log(`  ${RED}[2]${RESET} Turn Carbon Service ${BOLD}OFF${RESET} (Complete Kill Switch — Stops Everything)`);
    console.log(`  ${CYAN}[3]${RESET} Open Carbon Interactive CLI Chat`);
    console.log(`  ${CYAN}[4]${RESET} Show Floating Bar Overlay`);
    console.log(`  ${CYAN}[5]${RESET} Open Live Canvas in Browser`);
    console.log(`  ${YELLOW}[6]${RESET} Sleep GPU VRAM Only (Keep Service Online)`);
    console.log(`  ${GRAY}[7]${RESET} Refresh Status`);
    console.log(`  ${GRAY}[0]${RESET} Exit Control Center`);
    console.log(`${CYAN}───────────────────────────────────────────────────────────${RESET}`);
  }

  public async startInteractive(): Promise<void> {
    let status = await this.getLiveStatus();
    this.renderDashboard(status);

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: `${CYAN}control > ${RESET}`,
    });
    rl.prompt();

    rl.on('line', async (line) => {
      const choice = line.trim();
      if (choice === '0' || choice.toLowerCase() === 'exit' || choice.toLowerCase() === 'q') {
        rl.close();
        process.exit(0);
      }

      if (choice === '1' || choice.toLowerCase() === 'on' || choice.toLowerCase() === 'start') {
        console.log(`${GRAY}Starting Carbon 24/7 silent service...${RESET}`);
        const ok = await this.startBackgroundService();
        console.log(ok ? `${GREEN}Carbon Hub is now ONLINE (Telegram + Wake Word + Cron active).${RESET}` : `${YELLOW}Launch triggered; waiting a few seconds to warm up...${RESET}`);
        await new Promise((r) => setTimeout(r, 900));
      } else if (choice === '2' || choice.toLowerCase() === 'off' || choice.toLowerCase() === 'stop') {
        console.log(`${YELLOW}Shutting down ALL Carbon services (Hub, Telegram, Wake Word, Overlays, VRAM)...${RESET}`);
        await this.stopAllCarbonProcesses();
        console.log(`${RED}Carbon is completely OFF across all interfaces.${RESET}`);
        await new Promise((r) => setTimeout(r, 900));
      } else if (choice === '3') {
        rl.close();
        const { CarbonCLI } = await import('./repl.js');
        await new CarbonCLI().start();
        return;
      } else if (choice === '4') {
        try {
          const response = await fetch(`${HUB_HTTP}/api/overlay/show`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: 'bar' }),
            signal: AbortSignal.timeout(3000),
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          console.log(`${GREEN}Floating Bar triggered.${RESET}`);
        } catch (error) {
          console.log(`${RED}Floating Bar failed: ${error instanceof Error ? error.message : String(error)}${RESET}`);
        }
        await new Promise((r) => setTimeout(r, 600));
      } else if (choice === '5') {
        if (!(await this.getLiveStatus()).hubOnline) {
          console.log(`${RED}Canvas unavailable: Carbon Hub is offline.${RESET}`);
        } else {
          execSync(`cmd.exe /c start "" "${HUB_HTTP}/canvas"`, { stdio: 'ignore', windowsHide: true });
          console.log(`${GREEN}Live Canvas opened.${RESET}`);
        }
      } else if (choice === '6') {
        try {
          const response = await fetch(`${HUB_HTTP}/api/model/unload`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
            signal: AbortSignal.timeout(3000),
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
        } catch (error) {
          console.log(`${YELLOW}Hub unload request unavailable (${error instanceof Error ? error.message : String(error)}); clearing local model state.${RESET}`);
        }
        await new OllamaClient().unload().catch(() => {});
        console.log(`${GREEN}GPU VRAM cleared cleanly.${RESET}`);
        await new Promise((r) => setTimeout(r, 600));
      }

      status = await this.getLiveStatus();
      this.renderDashboard(status);
      rl.prompt();
    });
  }
}

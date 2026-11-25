import * as readline from 'node:readline';
import { AutonomousReActLoop } from '../../core/orchestrator/react-loop.js';
import { OllamaClient } from '../../core/llm/ollama-client.js';
import { SkillLoader } from '../../core/skills-engine/skill-loader.js';
import { BidiFormatter } from './bidi-formatter.js';
import { HUB_HTTP, HUB_PORT } from '../../core/config/hub.js';

const CYAN = '\x1b[36m';
const RED = '\x1b[31m';
const GRAY = '\x1b[90m';
const BOLD = '\x1b[1m';
const RESET = '\x1b[0m';

const HUB_WS = `ws://127.0.0.1:${HUB_PORT}/ws`;

export class CarbonCLI {
  private orchestrator = AutonomousReActLoop.getInstance();
  private ollama = new OllamaClient();

  private async isHubOnline(): Promise<boolean> {
    try {
      const res = await fetch(`${HUB_HTTP}/api/health`, {
        signal: AbortSignal.timeout(700),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private runViaHub(prompt: string): Promise<{ latencyMs: number }> {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const ws = new WebSocket(HUB_WS);
      let lineBuffer = '';
      let streamedAny = false;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'chat', prompt, interface: 'cli' }));
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.type === 'tool_start') {
            console.log(`${GRAY}[tool: ${msg.tool}]${RESET}`);
          } else if (msg.type === 'token') {
            streamedAny = true;
            if (!BidiFormatter.isEnabled()) {
              process.stdout.write(msg.token);
              return;
            }
            lineBuffer += msg.token;
            while (lineBuffer.includes('\n')) {
              const nlIdx = lineBuffer.indexOf('\n');
              const completed = lineBuffer.slice(0, nlIdx);
              lineBuffer = lineBuffer.slice(nlIdx + 1);
              console.log(BidiFormatter.format(completed));
            }
          } else if (msg.type === 'done') {
            if (BidiFormatter.isEnabled()) {
              if (lineBuffer.length > 0) console.log(BidiFormatter.format(lineBuffer));
            } else if (streamedAny) {
              console.log();
            }
            if (msg.routedTo) {
              console.log(`${GRAY}[Reply routed -> ${msg.routedTo}]${RESET}`);
            }
            ws.close();
            resolve({ latencyMs: Date.now() - start });
          } else if (msg.type === 'error') {
            ws.close();
            reject(new Error(msg.error || 'Hub error'));
          }
        } catch {}
      };

      ws.onerror = () => {
        reject(new Error('Failed to reach Carbon Hub WebSocket'));
      };
    });
  }

  public async start(): Promise<void> {
    const hubOnline = await this.isHubOnline();
    if (!hubOnline) {
      const loader = new SkillLoader();
      await loader.loadAllSkills();
    }

    BidiFormatter.setEnabled(true);

    // Subscribe ambient CLI WebSocket when Hub is online so cross-channel/Cron alerts to 'cli' appear live
    if (hubOnline) {
      try {
        const liveWs = new WebSocket(HUB_WS);
        liveWs.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data));
            if (msg.type === 'routed_message' && msg.channel === 'cli' && msg.text) {
              const out = BidiFormatter.isEnabled() ? BidiFormatter.format(msg.text) : msg.text;
              console.log(`\n${CYAN}[carbon @ ${msg.source || 'hub'}]${RESET} ${out}\n`);
            }
          } catch {}
        };
        liveWs.onerror = () => {};
      } catch {}
    }

    console.log(
      `${BOLD}Carbon${RESET} ${GRAY}v1.0.0 (${hubOnline ? 'Hub connected • ' : 'local • '}on-demand ${this.ollama.getModel()})${RESET}`
    );
    console.log(`${GRAY}Commands: "exit", "clear", "/rtl", "/sleep"${RESET}\n`);

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: `${CYAN}carbon > ${RESET}`,
    });

    rl.prompt();

    rl.on('line', async (line) => {
      const input = line.trim();
      if (!input) {
        rl.prompt();
        return;
      }

      if (input.toLowerCase() === 'exit' || input.toLowerCase() === 'quit') {
        process.exit(0);
      }

      if (input.toLowerCase() === 'clear') {
        console.clear();
        rl.prompt();
        return;
      }

      if (input.toLowerCase() === '/rtl' || input.toLowerCase() === 'rtl') {
        const state = BidiFormatter.toggle();
        console.log(`${GRAY}[RTL shaping: ${state ? 'ON' : 'OFF'}]${RESET}\n`);
        rl.prompt();
        return;
      }

      if (input.toLowerCase() === '/sleep') {
        if (await this.isHubOnline()) {
          await fetch(`${HUB_HTTP}/api/model/unload`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
          }).catch(() => {});
        } else {
          await this.ollama.unload().catch(() => {});
        }
        console.log(`${GRAY}[Model unloaded from GPU VRAM; Carbon Hub stays online]${RESET}\n`);
        rl.prompt();
        return;
      }

      try {
        if (await this.isHubOnline()) {
          const { latencyMs } = await this.runViaHub(input);
          console.log(`${GRAY}[${latencyMs}ms | hub]${RESET}\n`);
        } else {
          let lineBuffer = '';
          let streamedAny = false;

          const result = await this.orchestrator.run(input, {
            interfaceSource: 'cli',
            onToolCall: (name) => {
              console.log(`${GRAY}[tool: ${name}]${RESET}`);
            },
            onToken: (token) => {
              streamedAny = true;
              if (!BidiFormatter.isEnabled()) {
                process.stdout.write(token);
                return;
              }
              lineBuffer += token;
              while (lineBuffer.includes('\n')) {
                const nlIdx = lineBuffer.indexOf('\n');
                const completedLine = lineBuffer.slice(0, nlIdx);
                lineBuffer = lineBuffer.slice(nlIdx + 1);
                console.log(BidiFormatter.format(completedLine));
              }
            },
          });

          if (BidiFormatter.isEnabled()) {
            if (lineBuffer.length > 0) {
              console.log(BidiFormatter.format(lineBuffer));
            } else if (!streamedAny && result.content) {
              console.log(BidiFormatter.format(result.content));
            }
          } else {
            if (!streamedAny && result.content) {
              console.log(result.content);
            } else {
              console.log();
            }
          }

          console.log(`${GRAY}[${result.totalLatencyMs}ms | ${result.totalTurns} turn${result.totalTurns > 1 ? 's' : ''}]${RESET}\n`);
        }
      } catch (err: any) {
        console.log(`${RED}Error: ${err.message}${RESET}\n`);
      }

      rl.prompt();
    });
  }
}

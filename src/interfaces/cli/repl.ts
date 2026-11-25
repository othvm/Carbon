import * as readline from 'node:readline';
import * as fs from 'node:fs';
import { AutonomousReActLoop } from '../../core/orchestrator/react-loop.js';
import { OllamaClient } from '../../core/llm/ollama-client.js';
import { SkillLoader } from '../../core/skills-engine/skill-loader.js';
import { BidiFormatter } from './bidi-formatter.js';
import { HUB_HTTP, HUB_PORT } from '../../core/config/hub.js';
import { storagePath } from '../../core/config/paths.js';
import { ApprovalBroker } from '../../core/security/approvals.js';

const CYAN = '\x1b[36m';
const RED = '\x1b[31m';
const GRAY = '\x1b[90m';
const BOLD = '\x1b[1m';
const RESET = '\x1b[0m';

function readHubToken(): string | null {
  try {
    const token = fs.readFileSync(storagePath('hub.token'), 'utf-8').trim();
    return token || null;
  } catch {
    return null;
  }
}

export class CarbonCLI {
  private orchestrator = AutonomousReActLoop.getInstance();
  private ollama = new OllamaClient();
  private hubToken = readHubToken();
  private busy = false;
  private shownApprovals = new Set<string>();

  /** A single approval is broadcast to both hub sockets; print it once. */
  private shouldAnnounceApproval(id: string): boolean {
    if (!id || this.shownApprovals.has(id)) return false;
    this.shownApprovals.add(id);
    return true;
  }

  private wsUrl(): string {
    const base = `ws://127.0.0.1:${HUB_PORT}/ws`;
    return this.hubToken ? `${base}?token=${encodeURIComponent(this.hubToken)}` : base;
  }

  private hubHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return {
      ...(this.hubToken ? { 'x-carbon-token': this.hubToken } : {}),
      ...extra,
    };
  }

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
      const ws = new WebSocket(this.wsUrl());
      let lineBuffer = '';
      let streamedAny = false;
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        fn();
      };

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
          } else if (msg.type === 'token_reset') {
            if (!BidiFormatter.isEnabled()) process.stdout.write('\r\x1b[K');
            lineBuffer = '';
            streamedAny = false;
          } else if (msg.type === 'approval_required' && msg.approval) {
            if (this.shouldAnnounceApproval(msg.approval.id)) {
              console.log(
                `\n${CYAN}🔐 Approval needed (${msg.approval.risk}):${RESET} ${msg.approval.reason}\n` +
                  `${GRAY}   Approve with: /approve ${msg.approval.id}   Deny with: /deny ${msg.approval.id}${RESET}`
              );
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
            finish(() => resolve({ latencyMs: Date.now() - start }));
          } else if (msg.type === 'error') {
            ws.close();
            finish(() => reject(new Error(msg.error || 'Hub error')));
          }
        } catch {}
      };

      ws.onerror = () => {
        finish(() => reject(new Error('Failed to reach Carbon Hub WebSocket')));
      };

      ws.onclose = () => {
        finish(() => reject(new Error('Carbon Hub closed the connection before the reply finished')));
      };
    });
  }

  public async start(): Promise<void> {
    this.hubToken = this.hubToken || readHubToken();
    const hubOnline = await this.isHubOnline();
    if (!hubOnline) {
      const loader = new SkillLoader();
      await loader.loadAllSkills();
    }

    BidiFormatter.setEnabled(true);

    if (hubOnline) {
      try {
        const liveWs = new WebSocket(this.wsUrl());
        liveWs.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data));
            if (msg.type === 'routed_message' && msg.channel === 'cli' && msg.text) {
              const out = BidiFormatter.isEnabled() ? BidiFormatter.format(msg.text) : msg.text;
              console.log(`\n${CYAN}[carbon @ ${msg.source || 'hub'}]${RESET} ${out}\n`);
            } else if (msg.type === 'approval_required' && msg.approval) {
              if (this.shouldAnnounceApproval(msg.approval.id)) {
                console.log(
                  `\n${CYAN}🔐 Approval needed (${msg.approval.risk}):${RESET} ${msg.approval.reason}\n` +
                    `${GRAY}   /approve ${msg.approval.id}  |  /deny ${msg.approval.id}${RESET}\n`
                );
              }
            }
          } catch {}
        };
        liveWs.onerror = () => {};
      } catch {}
    }

    console.log(
      `${BOLD}Carbon${RESET} ${GRAY}v1.0.0 (${hubOnline ? 'Hub connected • ' : 'local • '}on-demand ${this.ollama.getModel()})${RESET}`
    );
    console.log(
      `${GRAY}Commands: "exit", "clear", /rtl, /sleep, /approve <id>, /deny <id>, /mode <request|auto|full>${RESET}\n`
    );

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      prompt: `${CYAN}carbon > ${RESET}`,
    });

    rl.prompt();

    // While a turn is streaming, asking for input again would interleave the
    // prompt with the live output; the prompt is restored when the turn ends.
    const prompt = () => {
      if (!this.busy) rl.prompt();
    };

    rl.on('line', async (line) => {
      const input = line.trim();
      if (!input) {
        prompt();
        return;
      }

      if (input.toLowerCase() === 'exit' || input.toLowerCase() === 'quit') {
        process.exit(0);
      }

      if (input.toLowerCase() === 'clear') {
        console.clear();
        prompt();
        return;
      }

      if (input.toLowerCase() === '/rtl' || input.toLowerCase() === 'rtl') {
        const state = BidiFormatter.toggle();
        console.log(`${GRAY}[RTL shaping: ${state ? 'ON' : 'OFF'}]${RESET}\n`);
        prompt();
        return;
      }

      if (input.toLowerCase() === '/sleep') {
        if (await this.isHubOnline()) {
          await fetch(`${HUB_HTTP}/api/model/unload`, {
            method: 'POST',
            headers: this.hubHeaders({ 'Content-Type': 'application/json' }),
            body: '{}',
          }).catch(() => {});
        } else {
          await this.ollama.unload().catch(() => {});
        }
        console.log(`${GRAY}[Model unloaded from GPU VRAM; Carbon Hub stays online]${RESET}\n`);
        prompt();
        return;
      }

      const approveMatch = /^\/(approve|deny)\s+(\S+)$/i.exec(input);
      if (approveMatch) {
        const approved = approveMatch[1].toLowerCase() === 'approve';
        const id = approveMatch[2];
        if (await this.isHubOnline()) {
          const resp = await fetch(`${HUB_HTTP}/api/approvals/resolve`, {
            method: 'POST',
            headers: this.hubHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ id, approved }),
          }).catch(() => null);
          const data = resp ? await resp.json().catch(() => null) : null;
          console.log(
            data?.resolved
              ? `${GRAY}[${approved ? 'approved' : 'denied'} ${id}]${RESET}\n`
              : `${RED}[approval ${id} not found or expired]${RESET}\n`
          );
        } else {
          const resolved = ApprovalBroker.getInstance().resolve(id, approved);
          console.log(
            resolved
              ? `${GRAY}[${approved ? 'approved' : 'denied'} ${id}]${RESET}\n`
              : `${RED}[approval ${id} not found or expired]${RESET}\n`
          );
        }
        prompt();
        return;
      }

      const modeMatch = /^\/mode\s+(request|auto|full)$/i.exec(input);
      if (modeMatch) {
        const mode = modeMatch[1].toLowerCase();
        if (await this.isHubOnline()) {
          await fetch(`${HUB_HTTP}/api/security/mode`, {
            method: 'POST',
            headers: this.hubHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ mode }),
          }).catch(() => {});
        } else {
          const { PermissionGatekeeper } = await import('../../core/security/permissions.js');
          PermissionGatekeeper.getInstance().setMode(mode as any);
        }
        console.log(`${GRAY}[security mode: ${mode}]${RESET}\n`);
        prompt();
        return;
      }

      this.busy = true;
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
            onTokenReset: () => {
              if (!BidiFormatter.isEnabled()) process.stdout.write('\r\x1b[K');
              lineBuffer = '';
              streamedAny = false;
            },
            onApprovalRequired: (pending) => {
              console.log(
                `\n${CYAN}🔐 Approval needed (${pending.risk}):${RESET} ${pending.reason}\n` +
                  `${GRAY}   /approve ${pending.id}  |  /deny ${pending.id}${RESET}`
              );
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
      } finally {
        this.busy = false;
      }

      rl.prompt();
    });
  }
}

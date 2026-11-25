import fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { spawn } from 'node:child_process';
import { AutonomousReActLoop } from './core/orchestrator/react-loop.js';
import { CognitiveEngine } from './core/memory/cognitive-engine.js';
import { SkillRegistry } from './core/skills-engine/skill-registry.js';
import { OllamaClient } from './core/llm/ollama-client.js';
import { WorkspaceManager } from './core/runtime/workspace-manager.js';
import { VoiceService } from './interfaces/voice-hud/voice-service.js';
import { DesktopOverlayManager } from './interfaces/floating-bar/hotkey-listener.js';
import { CarbonMcpServer } from './core/mcp/mcp-server.js';
import { LiveCanvas } from './interfaces/floating-bar/live-canvas.js';
import { ProactiveScheduler } from './core/automation/proactive-scheduler.js';
import { RulesEngine } from './core/security/rules-engine.js';
import { DeliveryRouter } from './core/orchestrator/delivery-router.js';

const MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
};

function sendLocalFile(reply: any, filePath: string) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return reply.status(404).send({ error: 'File not found' });
  }
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_MAP[ext] || 'application/octet-stream';
  reply.type(mime);
  return reply.send(fs.createReadStream(filePath));
}

export function createServer(): FastifyInstance {
  const app = fastify({ logger: false, bodyLimit: 25 * 1024 * 1024 });
  const orchestrator = AutonomousReActLoop.getInstance();
  const memory = CognitiveEngine.getInstance();
  const skills = SkillRegistry.getInstance();
  const ollama = new OllamaClient();
  const workspace = WorkspaceManager.getInstance();
  const voice = VoiceService.getInstance();
  let overlayState: { visible: boolean; mode: string } = { visible: false, mode: 'bar' };

  // This daemon is intentionally local-only. Do not allow arbitrary web pages to
  // drive a privileged desktop agent through the browser.
  app.register(cors, { origin: false });
  app.register(websocket);

  // Reject DNS-rebinding / non-loopback Host headers and cross-site browser requests
  app.addHook('onRequest', async (req, reply) => {
    const host = String(req.headers.host || '').toLowerCase();
    if (host && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) {
      return reply.status(403).send({ error: 'Forbidden Host header' });
    }
    const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (secFetchSite === 'cross-site') {
      return reply.status(403).send({ error: 'Cross-site requests are blocked' });
    }
  });

  // Support raw WAV uploads for Voice HUD
  app.addContentTypeParser('audio/wav', { parseAs: 'buffer' }, (_req, payload, done) => {
    done(null, payload);
  });

  const coreIdentityDir = path.resolve(process.cwd(), 'src', 'core', 'identity');
  const barDir = path.resolve(process.cwd(), 'src', 'interfaces', 'floating-bar', 'ui');
  const voiceDir = path.resolve(process.cwd(), 'src', 'interfaces', 'voice-hud', 'ui');

  // Shared Core Identity Assets
  app.get('/favicon.ico', async (_req, reply) => {
    reply.code(204).send();
  });
  app.get('/core/theme.css', async (_req, reply) => {
    reply.type('text/css').send(fs.readFileSync(path.join(coreIdentityDir, 'theme.css'), 'utf-8'));
  });
  app.get('/core/orb-engine.js', async (_req, reply) => {
    reply.type('application/javascript').send(fs.readFileSync(path.join(coreIdentityDir, 'orb-engine.js'), 'utf-8'));
  });

  // Floating Bar UI
  app.get('/bar', async (_req, reply) => {
    reply.type('text/html').send(fs.readFileSync(path.join(barDir, 'index.html'), 'utf-8'));
  });
  app.get('/bar/style.css', async (_req, reply) => {
    reply.type('text/css').send(fs.readFileSync(path.join(barDir, 'style.css'), 'utf-8'));
  });
  app.get('/bar/app.js', async (_req, reply) => {
    reply.type('application/javascript').send(fs.readFileSync(path.join(barDir, 'app.js'), 'utf-8'));
  });

  // Voice HUD UI
  app.get('/voice', async (_req, reply) => {
    reply.type('text/html').send(fs.readFileSync(path.join(voiceDir, 'index.html'), 'utf-8'));
  });
  app.get('/voice/style.css', async (_req, reply) => {
    reply.type('text/css').send(fs.readFileSync(path.join(voiceDir, 'style.css'), 'utf-8'));
  });
  app.get('/voice/visualizer.js', async (_req, reply) => {
    reply.type('application/javascript').send(fs.readFileSync(path.join(voiceDir, 'visualizer.js'), 'utf-8'));
  });

  // Workspace Artifacts & Scratch Media Serving
  app.get('/artifacts/:filename', async (req, reply) => {
    const filename = decodeURIComponent((req.params as any).filename || '');
    const safePath = workspace.resolvePath(filename, true);
    return sendLocalFile(reply, safePath);
  });

  app.get('/scratch/:filename', async (req, reply) => {
    const filename = decodeURIComponent((req.params as any).filename || '');
    const safePath = workspace.resolvePath(filename, false);
    return sendLocalFile(reply, safePath);
  });

  app.get('/api/local-file', async (req, reply) => {
    const rawPath = String((req.query as any)?.path || '').replace(/^file:\/\/\//i, '');
    if (!rawPath) return reply.status(400).send({ error: 'Missing path' });
    const candidate = path.resolve(rawPath);
    const approvedRoots = [workspace.getScratchDir(), workspace.getArtifactsDir()].map((dir) => path.resolve(dir) + path.sep);
    if (!approvedRoots.some((root) => candidate.startsWith(root))) {
      return reply.status(403).send({ error: 'Only Carbon workspace files can be served.' });
    }
    return sendLocalFile(reply, candidate);
  });

  app.post('/api/open-file', async (req, reply) => {
    const raw = String((req.body as any)?.path || '').replace(/^file:\/\/\//i, '');
    if (!raw) return reply.status(400).send({ error: 'Missing path' });

    let resolved = raw;
    if (raw.startsWith('/artifacts/')) {
      resolved = workspace.resolvePath(decodeURIComponent(raw.replace('/artifacts/', '')), true);
    } else if (raw.startsWith('/scratch/')) {
      resolved = workspace.resolvePath(decodeURIComponent(raw.replace('/scratch/', '')), false);
    } else {
      return reply.status(403).send({ error: 'Only workspace artifacts and scratch files can be opened.' });
    }

    if (!fs.existsSync(resolved)) {
      return reply.status(404).send({ error: 'File not found' });
    }

    if (process.platform === 'win32') {
      const p = resolved.replace(/'/g, "''");
      spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', `Invoke-Item -LiteralPath '${p}'`], {
        detached: false,
        stdio: 'ignore',
        windowsHide: true,
      });
    } else {
      spawn('xdg-open', [resolved], { detached: true, stdio: 'ignore' });
    }
    return { success: true, opened: resolved };
  });

  // REST API Routes
  app.get('/api/health', async () => {
    const ping = await ollama.ping();
    return {
      status: 'online',
      name: 'Project Carbon',
      ollamaConnected: ping,
      model: ollama.getModel(),
      skillsCount: skills.getAllSkills().length,
      timestamp: Date.now(),
    };
  });

  app.post('/api/chat', async (req, reply) => {
    const body = req.body as { prompt?: string; interface?: any };
    if (!body?.prompt) {
      return reply.status(400).send({ error: 'Missing prompt' });
    }

    try {
      const result = await orchestrator.run(body.prompt, {
        interfaceSource: body.interface || 'floating_bar',
      });
      return result;
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });

  // Fast standalone STT endpoint for parallel streaming voice
  app.post('/api/voice/stt', async (req, reply) => {
    try {
      const wavBuffer = req.body as Buffer;
      if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length < 100) {
        return reply.status(400).send({ error: 'Invalid WAV audio buffer' });
      }
      const stt = await voice.transcribeAudioBuffer(wavBuffer);
      return stt;
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });

  // Local Offline Whisper STT -> Carbon ReAct -> Neural TTS
  app.post('/api/voice/ask', async (req, reply) => {
    try {
      const wavBuffer = req.body as Buffer;
      if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length < 100) {
        return reply.status(400).send({ error: 'Invalid WAV audio buffer' });
      }

      const stt = await voice.transcribeAudioBuffer(wavBuffer);
      if (!stt.text || !stt.text.trim()) {
        return { transcript: '', reply: '', audioUrl: null };
      }

      const res = await orchestrator.run(stt.text, {
        interfaceSource: 'voice_hud',
      });

      const tts = await voice.synthesizeSpeech(res.content);
      return {
        transcript: stt.text,
        language: stt.language,
        reply: res.content,
        audioUrl: tts.audioUrl,
        latencyMs: res.totalLatencyMs,
      };
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });

  app.post('/api/launch-cli', async () => {
    const cwd = process.cwd();
    const psCmd = [
      `Set-Location '${cwd.replace(/'/g, "''")}';`,
      `if (Get-Command carbon -ErrorAction SilentlyContinue) { carbon } else { npx tsx src/interfaces/cli/bin.ts }`,
    ].join(' ');
    const child = spawn(
      'cmd.exe',
      ['/c', 'start', '""', 'pwsh.exe', '-NoExit', '-Command', psCmd],
      { detached: true, stdio: 'ignore', windowsHide: false }
    );
    child.unref();
    return { success: true, message: 'Launched Carbon CLI' };
  });

  app.get('/api/memory', async (req) => {
    const query = (req.query as any)?.q || '';
    return memory.searchAllMemory(query);
  });

  app.get('/api/overlay/state', async () => overlayState);

  app.post('/api/overlay/state', async (req) => {
    const body = (req.body as any) || {};
    overlayState = {
      visible: Boolean(body.visible),
      mode: typeof body.mode === 'string' ? body.mode : overlayState.mode,
    };
    return overlayState;
  });

  app.post('/api/overlay/show', async (req) => {
    const body = (req.body as any) || {};
    const mode: 'bar' | 'voice' = body.mode === 'voice' ? 'voice' : 'bar';
    const ok = DesktopOverlayManager.showMode(mode);
    overlayState = { visible: true, mode };
    // Pre-warm Qwen in GPU VRAM asynchronously ONLY when user opens overlay
    ollama.ensureRunning(15000, true).catch(() => {});
    return { success: ok, ...overlayState };
  });

  app.post('/api/model/warm', async () => {
    ollama.ensureRunning(15000, true).catch(() => {});
    return { success: true, warming: true };
  });

  app.post('/api/model/unload', async () => {
    const ok = await ollama.unload();
    return { success: ok, unloaded: true };
  });

  // Live Browser Mirror & Workspace Canvas Routes (Stage 09)
  app.get('/canvas', async (_req, reply) => {
    reply.type('text/html').send(LiveCanvas.getInstance().getViewerHtml());
  });
  app.get('/api/canvas', async () => LiveCanvas.getInstance().getSnapshot());
  app.post('/api/canvas/export', async (req) => {
    const body = (req.body as any) || {};
    const outPath = LiveCanvas.getInstance().exportHtmlReport(
      String(body.title || 'Carbon Canvas Report'),
      String(body.content || JSON.stringify(LiveCanvas.getInstance().getSnapshot(), null, 2)),
      body.filename
    );
    return { success: true, savedPath: outPath, previewUrl: `/artifacts/${encodeURIComponent(path.basename(outPath))}` };
  });

  // Zero-LLM Cron Watches, Custom Rules, and Graceful Shutdown Control (Stage 08)
  app.get('/api/cron', async () => ({
    watches: ProactiveScheduler.getInstance().listWatches(),
    route: DeliveryRouter.getInstance().getRouteStatus(),
  }));
  app.get('/api/rules', async () => ({
    rules: RulesEngine.getInstance().listRules(),
    pending: RulesEngine.getInstance().listPendingApprovals(),
  }));
  app.post('/api/rules/approve', async (req) => {
    const body = (req.body as any) || {};
    return {
      resolved: RulesEngine.getInstance().resolveApproval(String(body.id || ''), body.approved !== false),
    };
  });
  app.post('/api/service/shutdown', async () => {
    const scheduled = await DeliveryRouter.getInstance().requestServiceShutdown('Shutdown via Control Center API');
    return { success: true, shuttingDown: scheduled };
  });

  // Bidirectional MCP JSON-RPC 2.0 HTTP Endpoint (for Cursor, Claude, VS Code, Antigravity, n8n, etc.)
  app.post('/mcp', async (req, reply) => {
    const body = req.body as any;
    if (!body || !body.method) {
      return reply.status(400).send({ error: 'Invalid JSON-RPC 2.0 payload' });
    }
    const resp = await CarbonMcpServer.getInstance().handleJsonRpc(body);
    return resp ?? { ok: true };
  });

  // Shared Speak-First Streaming Sentence-Level TTS Voice Pipeline (Stage 09)
  const executeVoiceTurn = async (
    prompt: string,
    emit: (payload: Record<string, any>) => void
  ) => {
    const cleanedCall = String(prompt)
      .trim()
      .replace(/[.!?؟،]+$/g, '')
      .trim()
      .toLowerCase();

    const isPureCall =
      /^(كربون|يا\s*كربون|كاربون|ألو\s*كربون|كربون\s*سامعني|سامعني\s*يا\s*كربون|carbon|hey\s+carbon|hi\s+carbon|ok\s+carbon|carbon\s+do\s+you\s+hear\s+me)$/i.test(
        cleanedCall
      );
    if (isPureCall) {
      ollama.ensureRunning(15000, true).catch(() => {});
      emit({
        type: 'voice_done',
        reply: 'Yes, sir. Listening.',
        audioUrl: voice.getListeningAckAudioUrl(),
        latencyMs: 5,
      });
      return;
    }

    let ackSent = false;
    let tokenBuffer = '';
    let spokenChars = 0;
    let ttsChain: Promise<void> = Promise.resolve();

    const enqueueSentenceSpeech = (sentence: string, isFinal = false) => {
      const clean = sentence.trim();
      if (!clean) return;
      ttsChain = ttsChain.then(async () => {
        try {
          const tts = await voice.synthesizeSpeech(clean);
          if (!isFinal) {
            emit({ type: 'voice_chunk', audioUrl: tts.audioUrl });
          }
        } catch {}
      });
    };

    const res = await orchestrator.run(prompt, {
      interfaceSource: 'voice_hud',
      onToolCall: (tool) => {
        if (!ackSent && spokenChars === 0) {
          ackSent = true;
          const ackUrl = voice.getAckAudioUrl();
          if (ackUrl) emit({ type: 'voice_ack', audioUrl: ackUrl, tool });
        }
        tokenBuffer = '';
      },
      onToolResult: (_tool, result) => {
        if (result?.previewUrl) {
          emit({ type: 'voice_media', previewUrl: result.previewUrl, savedPath: result.savedPath });
        }
      },
      onToken: (token) => {
        tokenBuffer += token;
        // Stream every complete sentence to Kokoro TTS as soon as punctuation lands
        while (true) {
          const match = tokenBuffer.match(/^([\s\S]{14,}?[.,;!?\n])(?:\s+|$)/);
          if (!match) break;
          const sentence = match[1].trim();
          tokenBuffer = tokenBuffer.slice(match[0].length);
          if (sentence && !sentence.includes('`') && !sentence.includes('http')) {
            spokenChars += sentence.length;
            enqueueSentenceSpeech(sentence, false);
          }
        }
      },
    });

    await ttsChain;

    const fullReply = (res.content || '').trim();
    const unspooledRemainder = tokenBuffer.trim();
    let doneAudioUrl: string | null = null;
    if (spokenChars === 0 && fullReply.length > 0) {
      const tts = await voice.synthesizeSpeech(fullReply);
      doneAudioUrl = tts.audioUrl;
    } else if (unspooledRemainder.length > 2) {
      const tts = await voice.synthesizeSpeech(unspooledRemainder);
      doneAudioUrl = tts.audioUrl;
    }

    emit({
      type: 'voice_done',
      reply: fullReply,
      audioUrl: doneAudioUrl,
      latencyMs: res.totalLatencyMs,
    });
  };

  app.post('/api/voice/stream', async (req, reply) => {
    const prompt = String((req.body as any)?.prompt || '').trim();
    if (!prompt) return reply.status(400).send({ error: 'Missing prompt' });

    reply.raw.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    try {
      await executeVoiceTurn(prompt, (ev) => {
        reply.raw.write(JSON.stringify(ev) + '\n');
      });
    } catch (err: any) {
      reply.raw.write(JSON.stringify({ type: 'error', error: err.message }) + '\n');
    } finally {
      reply.raw.end();
    }
    return reply;
  });

  // WebSocket for Real-time Streaming + Cross-Interface Push
  app.register(async function (fastifyInstance) {
    fastifyInstance.get('/ws', { websocket: true }, (socket, _req) => {
      const unsubCli = DeliveryRouter.getInstance().subscribe('cli', (out) => {
        try {
          socket.send(JSON.stringify({ type: 'routed_message', channel: 'cli', text: out.text, source: out.source }));
        } catch {}
      });
      const unsubBar = DeliveryRouter.getInstance().subscribe('floating_bar', (out) => {
        try {
          socket.send(JSON.stringify({ type: 'routed_message', channel: 'floating_bar', text: out.text, source: out.source }));
        } catch {}
      });

      socket.on('close', () => {
        unsubCli();
        unsubBar();
      });

      socket.on('message', async (raw: any) => {
        try {
          const msg = JSON.parse(raw.toString('utf-8'));
          if (msg.type === 'chat' && msg.prompt) {
            const res = await orchestrator.run(msg.prompt, {
              interfaceSource: msg.interface || 'floating_bar',
              onToolCall: (tool, args) => {
                socket.send(JSON.stringify({ type: 'tool_start', tool, args }));
              },
              onToolResult: (tool, result) => {
                socket.send(JSON.stringify({ type: 'tool_result', tool, result }));
              },
              onToken: (token) => {
                socket.send(JSON.stringify({ type: 'token', token }));
              },
            });

            socket.send(JSON.stringify({ type: 'done', routedTo: res.routedTo }));
          } else if (msg.type === 'voice_chat' && msg.prompt) {
            await executeVoiceTurn(msg.prompt, (ev) => {
              socket.send(JSON.stringify(ev));
            });
          }
        } catch (err: any) {
          socket.send(JSON.stringify({ type: 'error', error: err.message }));
        }
      });
    });
  });

  return app;
}

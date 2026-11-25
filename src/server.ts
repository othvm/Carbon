import fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import * as path from 'node:path';
import * as fs from 'node:fs';
import * as crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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
import { ApprovalBroker } from './core/security/approvals.js';
import { PermissionGatekeeper, type SecurityMode } from './core/security/permissions.js';
import { ensureDir, isPathInside, storagePath, writeFileAtomic } from './core/config/paths.js';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));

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

const PAGE_PATHS = new Set(['/', '/bar', '/voice', '/canvas']);

function sendLocalFile(reply: FastifyReply, filePath: string) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return reply.status(404).send({ error: 'File not found' });
  }
  const mime = MIME_MAP[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
  reply.type(mime);
  return reply.send(fs.createReadStream(filePath));
}

/**
 * Per-install Hub token.
 *
 * The daemon has no authentication at all beyond a loopback Host check, so any
 * local process (or a stray browser tab on the same machine) could drive a
 * privileged desktop agent. Every state-changing route now needs this token:
 * pages receive it as an HttpOnly SameSite=Strict cookie, CLI/scripts read
 * storage/hub.token and send `x-carbon-token`.
 */
export function getHubToken(): string {
  const file = storagePath('hub.token');
  try {
    const existing = fs.readFileSync(file, 'utf-8').trim();
    if (existing.length >= 32) return existing;
  } catch {
    /* create below */
  }
  const token = crypto.randomBytes(32).toString('hex');
  ensureDir(path.dirname(file));
  writeFileAtomic(file, token + '\n', 0o600);
  return token;
}

function timingSafeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function readCookie(req: FastifyRequest, name: string): string | null {
  const raw = String(req.headers.cookie || '');
  for (const part of raw.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

function isAuthorized(req: FastifyRequest, token: string): boolean {
  const header = String(req.headers['x-carbon-token'] || '');
  if (header && timingSafeEqual(header, token)) return true;
  const cookie = readCookie(req, 'carbon_hub');
  if (cookie && timingSafeEqual(cookie, token)) return true;
  return false;
}

function isLoopbackOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // same-origin XHR/WS from WebView2 may omit it
  try {
    const host = new URL(origin).hostname;
    return host === '127.0.0.1' || host === 'localhost' || host === '::1';
  } catch {
    return false;
  }
}

export function createServer(): FastifyInstance {
  const app = fastify({ logger: false, bodyLimit: 25 * 1024 * 1024 });
  const orchestrator = AutonomousReActLoop.getInstance();
  const memory = CognitiveEngine.getInstance();
  const skills = SkillRegistry.getInstance();
  const ollama = new OllamaClient();
  const workspace = WorkspaceManager.getInstance();
  const voice = VoiceService.getInstance();
  const approvals = ApprovalBroker.getInstance();
  const gatekeeper = PermissionGatekeeper.getInstance();
  const hubToken = getHubToken();
  const sockets = new Set<any>();
  let overlayState: { visible: boolean; mode: string } = { visible: false, mode: 'bar' };

  const broadcast = (payload: unknown) => {
    const text = JSON.stringify(payload);
    for (const socket of sockets) {
      try {
        socket.send(text);
      } catch {
        /* dropped socket */
      }
    }
  };

  // Push approval questions to every connected UI (floating bar, canvas, CLI).
  const unsubscribeApprovals = approvals.onRequest((pending) => {
    broadcast({ type: 'approval_required', approval: pending });
  });

  app.register(cors, { origin: false });
  app.register(websocket);

  // Reject DNS-rebinding / non-loopback Host headers and cross-site requests.
  app.addHook('onRequest', async (req, reply) => {
    const host = String(req.headers.host || '').toLowerCase();
    if (host && !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)) {
      return reply.status(403).send({ error: 'Forbidden Host header' });
    }
    const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (secFetchSite === 'cross-site') {
      return reply.status(403).send({ error: 'Cross-site requests are blocked' });
    }
  });

  // Authentication gate. Pages are the only routes allowed to fetch a token;
  // they receive it as an HttpOnly cookie and every API call after that is
  // same-origin and authenticated automatically.
  app.addHook('onRequest', async (req, reply) => {
    const pathname = String(req.url || '').split('?')[0];
    if (pathname === '/favicon.ico') return;
    if (PAGE_PATHS.has(pathname) || pathname.startsWith('/bar/') || pathname.startsWith('/voice/') || pathname.startsWith('/core/')) {
      reply.header(
        'Set-Cookie',
        `carbon_hub=${hubToken}; Path=/; HttpOnly; SameSite=Strict`
      );
      return;
    }
    if (pathname === '/api/health') return;
    // The WebSocket route authenticates itself (cookie or ?token=) and is
    // reached by the CLI, which cannot send custom headers on an upgrade.
    if (pathname === '/ws') return;
    if (!isAuthorized(req, hubToken)) {
      return reply.status(401).send({ error: 'Unauthorised. Send x-carbon-token or open the Hub UI first.' });
    }
  });

  app.addContentTypeParser('audio/wav', { parseAs: 'buffer' }, (_req, payload, done) => {
    done(null, payload);
  });

  // Assets resolve relative to this module, so src/ (tsx) and dist/ (built) both work.
  const coreIdentityDir = path.join(moduleDir, 'core', 'identity');
  const barDir = path.join(moduleDir, 'interfaces', 'floating-bar', 'ui');
  const voiceDir = path.join(moduleDir, 'interfaces', 'voice-hud', 'ui');

  const sendText = (reply: FastifyReply, file: string, type: string) => {
    if (!fs.existsSync(file)) return reply.status(404).send({ error: 'Asset missing' });
    return reply.type(type).send(fs.readFileSync(file, 'utf-8'));
  };

  app.get('/favicon.ico', async (_req, reply) => {
    reply.code(204).send();
  });
  app.get('/core/theme.css', async (_req, reply) =>
    sendText(reply, path.join(coreIdentityDir, 'theme.css'), 'text/css')
  );
  app.get('/core/orb-engine.js', async (_req, reply) =>
    sendText(reply, path.join(coreIdentityDir, 'orb-engine.js'), 'application/javascript')
  );

  app.get('/', async (_req, reply) => sendText(reply, path.join(barDir, 'index.html'), 'text/html'));
  app.get('/bar', async (_req, reply) => sendText(reply, path.join(barDir, 'index.html'), 'text/html'));
  app.get('/bar/style.css', async (_req, reply) =>
    sendText(reply, path.join(barDir, 'style.css'), 'text/css')
  );
  app.get('/bar/app.js', async (_req, reply) =>
    sendText(reply, path.join(barDir, 'app.js'), 'application/javascript')
  );

  app.get('/voice', async (_req, reply) => sendText(reply, path.join(voiceDir, 'index.html'), 'text/html'));
  app.get('/voice/style.css', async (_req, reply) =>
    sendText(reply, path.join(voiceDir, 'style.css'), 'text/css')
  );
  app.get('/voice/visualizer.js', async (_req, reply) =>
    sendText(reply, path.join(voiceDir, 'visualizer.js'), 'application/javascript')
  );

  app.get('/artifacts/:filename', async (req, reply) => {
    const filename = decodeURIComponent((req.params as any).filename || '');
    return sendLocalFile(reply, workspace.resolvePath(filename, true));
  });

  app.get('/scratch/:filename', async (req, reply) => {
    const filename = decodeURIComponent((req.params as any).filename || '');
    return sendLocalFile(reply, workspace.resolvePath(filename, false));
  });

  app.get('/api/local-file', async (req, reply) => {
    const rawPath = String((req.query as any)?.path || '').replace(/^file:\/\/\//i, '');
    if (!rawPath) return reply.status(400).send({ error: 'Missing path' });
    let candidate = path.resolve(rawPath);
    const approvedRoots = [workspace.getScratchDir(), workspace.getArtifactsDir()];
    // Resolve symlinks before containment, otherwise a link inside the
    // workspace could serve any file on the machine.
    try {
      candidate = fs.realpathSync(candidate);
    } catch {
      return reply.status(404).send({ error: 'File not found' });
    }
    if (!approvedRoots.some((root) => isPathInside(fs.realpathSync(root), candidate))) {
      return reply.status(403).send({ error: 'Only Carbon workspace files can be served.' });
    }
    return sendLocalFile(reply, candidate);
  });

  app.post('/api/open-file', async (req, reply) => {
    const raw = String((req.body as any)?.path || '').replace(/^file:\/\/\//i, '');
    if (!raw) return reply.status(400).send({ error: 'Missing path' });

    let resolved: string;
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

  app.get('/api/health', async () => {
    const ping = await ollama.ping();
    return {
      status: 'online',
      name: 'Project Carbon',
      ollamaConnected: ping,
      model: ollama.getModel(),
      skillsCount: skills.getAllSkills().length,
      securityMode: gatekeeper.getMode(),
      pendingApprovals: approvals.listPending().length,
      timestamp: Date.now(),
    };
  });

  app.get('/api/security', async () => ({
    mode: gatekeeper.getMode(),
    modes: ['request', 'auto', 'full'],
    pending: approvals.listPending(),
    recent: approvals.recent(10),
    rules: RulesEngine.getInstance().listRules(),
    rulesLoadError: RulesEngine.getInstance().getLoadError(),
  }));

  app.post('/api/security/mode', async (req, reply) => {
    const mode = String((req.body as any)?.mode || '') as SecurityMode;
    if (!['request', 'auto', 'full'].includes(mode)) {
      return reply.status(400).send({ error: 'mode must be request, auto or full' });
    }
    gatekeeper.setMode(mode);
    return { success: true, mode };
  });

  app.get('/api/approvals', async () => ({
    pending: approvals.listPending(),
    recent: approvals.recent(20),
  }));

  app.post('/api/approvals/resolve', async (req, reply) => {
    const body = (req.body as any) || {};
    const id = String(body.id || '');
    if (!id) return reply.status(400).send({ error: 'Missing approval id' });
    const resolved = approvals.resolve(id, body.approved !== false);
    // Every interface must learn about a decision taken somewhere else, so the
    // other UIs drop their now-stale Approve/Deny buttons.
    if (resolved) broadcast({ type: 'approval_resolved', approval: resolved });
    return { resolved };
  });

  app.get('/api/rules', async () => ({
    rules: RulesEngine.getInstance().listRules(),
    pending: approvals.listPending(),
    loadError: RulesEngine.getInstance().getLoadError(),
  }));

  app.post('/api/rules', async (req, reply) => {
    const body = (req.body as any) || {};
    try {
      const rule = RulesEngine.getInstance().addRule(
        String(body.pattern || ''),
        body.mode === 'deny' || body.mode === 'ask' ? body.mode : 'allow',
        String(body.description || '')
      );
      return { success: true, rule };
    } catch (err: any) {
      return reply.status(400).send({ error: err.message });
    }
  });

  app.delete('/api/rules/:id', async (req) => ({
    removed: RulesEngine.getInstance().removeRule(String((req.params as any).id || '')),
  }));

  app.post('/api/rules/approve', async (req) => {
    const body = (req.body as any) || {};
    return { resolved: approvals.resolve(String(body.id || ''), body.approved !== false) };
  });

  app.post('/api/chat', async (req, reply) => {
    const body = req.body as { prompt?: string; interface?: any };
    if (!body?.prompt) {
      return reply.status(400).send({ error: 'Missing prompt' });
    }

    try {
      return await orchestrator.run(body.prompt, {
        interfaceSource: body.interface || 'floating_bar',
      });
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });

  app.post('/api/voice/stt', async (req, reply) => {
    try {
      const wavBuffer = req.body as Buffer;
      if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length < 100) {
        return reply.status(400).send({ error: 'Invalid WAV audio buffer' });
      }
      return await voice.transcribeAudioBuffer(wavBuffer);
    } catch (err: any) {
      return reply.status(500).send({ error: err.message });
    }
  });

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

      const res = await orchestrator.run(stt.text, { interfaceSource: 'voice_hud' });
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
    const cwd = path.dirname(moduleDir);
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
    ollama.ensureRunning(15000, true).catch(() => {});
    return { success: ok, ...overlayState };
  });

  app.post('/api/overlay/hide', async () => {
    DesktopOverlayManager.hide();
    overlayState = { ...overlayState, visible: false };
    return { success: true, ...overlayState };
  });

  app.post('/api/model/warm', async () => {
    ollama.ensureRunning(15000, true).catch(() => {});
    return { success: true, warming: true };
  });

  app.post('/api/model/unload', async () => {
    const ok = await ollama.unload();
    return { success: ok, unloaded: true };
  });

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
    return {
      success: true,
      savedPath: outPath,
      previewUrl: `/artifacts/${encodeURIComponent(path.basename(outPath))}`,
    };
  });

  app.get('/api/cron', async () => ({
    watches: ProactiveScheduler.getInstance().listWatches(),
    route: DeliveryRouter.getInstance().getRouteStatus(),
  }));

  app.post('/api/cron/tick', async (req) => {
    const id = (req.body as any)?.id;
    return { outcomes: await ProactiveScheduler.getInstance().tick(id ? String(id) : undefined) };
  });

  app.post('/api/service/shutdown', async () => {
    const scheduled = await DeliveryRouter.getInstance().requestServiceShutdown(
      'Shutdown via Control Center API'
    );
    return { success: true, shuttingDown: scheduled };
  });

  app.post('/mcp', async (req, reply) => {
    const body = req.body as any;
    if (!body || !body.method) {
      return reply.status(400).send({ error: 'Invalid JSON-RPC 2.0 payload' });
    }
    const resp = await CarbonMcpServer.getInstance().handleJsonRpc(body);
    return resp ?? { ok: true };
  });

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
          if (!isFinal) emit({ type: 'voice_chunk', audioUrl: tts.audioUrl });
        } catch {
          /* a failed chunk must not abort the spoken reply */
        }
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
      onTokenReset: () => {
        tokenBuffer = '';
      },
      onToolResult: (_tool, result) => {
        if (result?.previewUrl) {
          emit({ type: 'voice_media', previewUrl: result.previewUrl, savedPath: result.savedPath });
        }
      },
      onApprovalRequired: (pending) => {
        emit({
          type: 'voice_approval',
          approvalId: pending.id,
          text: `${pending.toolName} needs your approval.`,
        });
        // Speak the question too: the wave HUD has no buttons, so silence here
        // would leave a voice-only user waiting for an expiry.
        enqueueSentenceSpeech('I need your approval before I continue, sir.');
      },
      onToken: (token) => {
        tokenBuffer += token;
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

  app.register(async function (fastifyInstance) {
    fastifyInstance.get('/ws', { websocket: true }, (socket, req) => {
      const url = new URL(req.url || '/ws', 'http://127.0.0.1');
      const queryToken = url.searchParams.get('token') || '';
      const cookieToken = readCookie(req, 'carbon_hub') || '';
      const authorized =
        (queryToken && timingSafeEqual(queryToken, hubToken)) ||
        (cookieToken && timingSafeEqual(cookieToken, hubToken));
      if (!authorized || !isLoopbackOrigin(String(req.headers.origin || ''))) {
        try {
          socket.close(1008, 'Unauthorised');
        } catch {
          /* already closed */
        }
        return;
      }

      sockets.add(socket);

      const unsubCli = DeliveryRouter.getInstance().subscribe('cli', (out) => {
        try {
          socket.send(JSON.stringify({ type: 'routed_message', channel: 'cli', text: out.text, source: out.source }));
        } catch {
          /* dropped */
        }
      });
      const unsubBar = DeliveryRouter.getInstance().subscribe('floating_bar', (out) => {
        try {
          socket.send(
            JSON.stringify({ type: 'routed_message', channel: 'floating_bar', text: out.text, source: out.source })
          );
        } catch {
          /* dropped */
        }
      });

      // Surface questions that are already waiting for an answer.
      for (const pending of approvals.listPending()) {
        try {
          socket.send(JSON.stringify({ type: 'approval_required', approval: pending }));
        } catch {
          /* dropped */
        }
      }

      socket.on('close', () => {
        sockets.delete(socket);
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
              onTokenReset: () => {
                socket.send(JSON.stringify({ type: 'token_reset' }));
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
          } else if (msg.type === 'approval_resolve' && msg.id) {
            const resolved = approvals.resolve(String(msg.id), msg.approved !== false);
            broadcast({ type: 'approval_resolved', approval: resolved });
          }
        } catch (err: any) {
          socket.send(JSON.stringify({ type: 'error', error: err.message }));
        }
      });
    });
  });

  app.addHook('onClose', async () => {
    unsubscribeApprovals();
    approvals.denyAll('Hub closed');
  });

  return app;
}

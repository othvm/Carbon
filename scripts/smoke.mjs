#!/usr/bin/env node
/**
 * Headless verification against the built dist/ output.
 * Run: node scripts/smoke.mjs
 *
 * It never starts the full daemon (no microphone, overlays or Telegram), it
 * starts the HTTP hub on an ephemeral port and restores your security mode.
 */
import assert from 'node:assert/strict';
import { SkillLoader } from '../dist/core/skills-engine/skill-loader.js';
import { RulesEngine } from '../dist/core/security/rules-engine.js';
import { PermissionGatekeeper } from '../dist/core/security/permissions.js';
import { ApprovalBroker } from '../dist/core/security/approvals.js';
import { assertSafeFetchUrl, assertGoogleApiUrl } from '../dist/core/security/url-guard.js';
import { sanitizedChildEnv } from '../dist/core/security/env.js';
import { createServer, getHubToken } from '../dist/server.js';
import { storagePath } from '../dist/core/config/paths.js';
import * as fs from 'node:fs';

const results = [];
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => results.push(`  ok   ${name}`))
    .catch((err) => {
      results.push(`  FAIL ${name}: ${err.message}`);
      throw err;
    });
}

const skills = await new SkillLoader().loadAllSkills();
await check('all 10 skills load from dist', () => assert.equal(skills, 10));

const gatekeeper = PermissionGatekeeper.getInstance();
const originalMode = gatekeeper.getMode();
const broker = ApprovalBroker.getInstance();

try {
  await check('auto: read-only tool runs silently', () => {
    gatekeeper.setMode('auto');
    assert.equal(gatekeeper.evaluate('memory_query', {}).decision, 'allow');
  });

  await check('auto: shell execution asks', () => {
    gatekeeper.setMode('auto');
    const decision = gatekeeper.evaluate('workspace_run_command', { command: 'dir' });
    assert.equal(decision.decision, 'ask');
    assert.match(decision.approvalId || '', /^apr_/);
  });

  await check('request: ordinary write asks, safe read allowed', () => {
    gatekeeper.setMode('request');
    assert.equal(gatekeeper.evaluate('workspace_write_file', { filename: 'a.txt' }).decision, 'ask');
    assert.equal(gatekeeper.evaluate('workspace_read_file', { filename: 'a.txt' }).decision, 'allow');
  });

  await check('full: critical tool allowed without asking', () => {
    gatekeeper.setMode('full');
    assert.equal(gatekeeper.evaluate('workspace_run_command', { command: 'dir' }).decision, 'allow');
  });

  await check('model can never grant itself rules, even in full mode', () => {
    gatekeeper.setMode('full');
    assert.equal(
      gatekeeper.evaluate('rules_manage', { action: 'add' }, { origin: 'agent' }).decision,
      'deny'
    );
    assert.equal(gatekeeper.evaluate('rules_manage', { action: 'list' }).risk, 'safe');
  });

  await check('rules match on tool:action, never on argument text', () => {
    const rules = RulesEngine.getInstance();
    assert.equal(rules.match('carbon_control', { action: 'shutdown_service' })?.mode, 'allow');
    assert.equal(rules.match('google_gmail', { action: 'list', body: 'carbon_control:shutdown_service' }), undefined);
  });

  await check('approval broker resolves a waiting run', async () => {
    gatekeeper.setMode('request');
    const decision = gatekeeper.evaluate('workspace_run_command', { command: 'echo hi' });
    assert.equal(decision.decision, 'ask');
    const waiter = broker.waitFor(decision.approvalId);
    broker.resolve(decision.approvalId, true);
    assert.equal(await waiter, true);
  });

  await check('a rejected approval denies the run', async () => {
    const decision = gatekeeper.evaluate('workspace_run_command', { command: 'echo no' });
    const waiter = broker.waitFor(decision.approvalId);
    broker.resolve(decision.approvalId, false);
    assert.equal(await waiter, false);
  });

  await check('an unanswered approval expires to denied', async () => {
    process.env.CARBON_APPROVAL_TIMEOUT_SEC = '6';
    // The expiry timer is unref'd so a long approval never keeps Node alive;
    // the smoke test needs its own keep-alive while it waits.
    const keepAlive = setInterval(() => {}, 250);
    try {
      const decision = gatekeeper.evaluate('workspace_run_command', { command: 'echo late' });
      assert.equal(await broker.waitFor(decision.approvalId), false);
    } finally {
      clearInterval(keepAlive);
      delete process.env.CARBON_APPROVAL_TIMEOUT_SEC;
    }
  });

  await check('an unknown approval id is denied', async () => {
    assert.equal(await broker.waitFor('apr_does_not_exist'), false);
  });

  await check('private/metadata URLs are refused', () => {
    assert.throws(() => assertSafeFetchUrl('http://169.254.169.254/latest/meta-data'));
    assert.throws(() => assertSafeFetchUrl('http://localhost:8080/x'));
    assert.equal(assertSafeFetchUrl('http://localhost:5678/api/v1', ['localhost']).hostname, 'localhost');
  });

  await check('Google token host is pinned', () => {
    assert.throws(() => assertGoogleApiUrl('https://evil.example.com/x'));
    assert.equal(
      assertGoogleApiUrl('https://gmail.googleapis.com/gmail/v1/users/me').hostname,
      'gmail.googleapis.com'
    );
  });

  await check('child env is scrubbed of secrets', () => {
    process.env.SMOKE_FAKE_API_KEY = 'sk-secret';
    assert.equal(sanitizedChildEnv().SMOKE_FAKE_API_KEY, undefined);
    assert.ok(sanitizedChildEnv().PATH);
    delete process.env.SMOKE_FAKE_API_KEY;
  });

  const app = createServer();
  const token = getHubToken();
  assert.equal(fs.readFileSync(storagePath('hub.token'), 'utf-8').trim(), token);
  await app.listen({ port: 0, host: '127.0.0.1' });
  const base = `http://127.0.0.1:${app.server.address().port}`;

  try {
    await check('hub: health is public', async () => {
      const res = await fetch(`${base}/api/health`);
      assert.equal(res.status, 200);
    });

    await check('hub: private routes reject unauthenticated callers', async () => {
      const res = await fetch(`${base}/api/security`);
      assert.equal(res.status, 401);
    });

    await check('hub: token unlocks private routes', async () => {
      const res = await fetch(`${base}/api/security`, { headers: { 'x-carbon-token': token } });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.ok(Array.isArray(body.modes));
    });

    await check('hub: UI page sets the auth cookie', async () => {
      const res = await fetch(`${base}/bar`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('set-cookie') || '', /carbon_hub=.*HttpOnly/);
      const html = await res.text();
      assert.ok(html.length > 100);
    });

    await check('hub: security mode can be changed and restored', async () => {
      const res = await fetch(`${base}/api/security/mode`, {
        method: 'POST',
        headers: { 'x-carbon-token': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'auto' }),
      });
      assert.equal(res.status, 200);
      assert.equal((await res.json()).mode, 'auto');
      gatekeeper.setMode(originalMode);
    });

    await check('hub: assets are served from the build output', async () => {
      const css = await fetch(`${base}/bar/style.css`);
      assert.equal(css.status, 200);
      assert.match(css.headers.get('content-type') || '', /text\/css/);
    });

    const wsUrl = base.replace('http://', 'ws://');
    // The HTTP upgrade completes before the route handler runs, so an
    // unauthorised socket is closed immediately after opening. "Accepted"
    // therefore means: still open shortly afterwards.
    const canConnect = (url) =>
      new Promise((resolve) => {
        let settled = false;
        const socket = new WebSocket(url);
        const finish = (value) => {
          if (settled) return;
          settled = true;
          try {
            socket.close();
          } catch {}
          resolve(value);
        };
        socket.onopen = () => setTimeout(() => finish(socket.readyState === 1), 500);
        socket.onerror = () => finish(false);
        socket.onclose = () => finish(false);
        setTimeout(() => finish(false), 3000);
      });

    await check('ws: rejects a connection without a token', async () => {
      assert.equal(await canConnect(`${wsUrl}/ws`), false);
    });

    await check('ws: accepts the CLI query token', async () => {
      assert.equal(await canConnect(`${wsUrl}/ws?token=${encodeURIComponent(token)}`), true);
    });
  } finally {
    await app.close();
  }
} finally {
  gatekeeper.setMode(originalMode);
  broker.denyAll('smoke test finished');
}

console.log(results.join('\n'));
console.log(`\n${results.length} checks passed.`);

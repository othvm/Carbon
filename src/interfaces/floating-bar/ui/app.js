const hudContainer = document.getElementById('hudContainer');
const promptInput = document.getElementById('promptInput');
const btnSend = document.getElementById('btnSend');
const btnVoice = document.getElementById('btnVoice');
const btnCli = document.getElementById('btnCli');
const btnHide = document.getElementById('btnHide');
const chatPane = document.getElementById('chatPane');
const messagesList = document.getElementById('messagesList');
const statusIndicator = document.getElementById('statusIndicator');
const statusText = document.getElementById('statusText');
const barOrbCanvas = document.getElementById('barOrbCanvas');
const barOrb = (barOrbCanvas && window.CarbonOrbRenderer) ? new window.CarbonOrbRenderer(barOrbCanvas) : null;

function setBarOrb(state, energy = 0) {
  if (!barOrb) return;
  barOrb.setState(state);
  barOrb.setEnergy(energy);
}

let ws = null;
let currentAssistantMsgEl = null;
let currentAssistantRawText = '';

const shownApprovalIds = new Set();

function connectWs() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws`;

  ws = new WebSocket(wsUrl);

  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      handleWsMessage(data);
    } catch (e) {
      console.error('WS Parse Error:', e);
    }
  };

  ws.onclose = () => {
    setTimeout(connectWs, 2000);
  };
}

function escapeHtml(value) {
  const str = String(value == null ? '' : value);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(value) {
  return escapeHtml(value);
}

function toServeUrl(rawRef) {
  const clean = String(rawRef || '').trim().replace(/^file:\/\/\//i, '');
  if (clean.startsWith('artifacts/') || clean.startsWith('scratch/')) {
    return { url: '/' + clean, rawPath: '/' + clean };
  }
  if (clean.startsWith('/artifacts/') || clean.startsWith('/scratch/') || /^https?:\/\//i.test(clean)) {
    return { url: clean, rawPath: clean };
  }
  return {
    url: `/api/local-file?path=${encodeURIComponent(clean)}`,
    rawPath: clean,
  };
}

window.openLocalFile = function (filePath) {
  fetch('/api/open-file', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: filePath }),
  }).catch(() => {});
};

// Event delegation: file names never reach an inline handler, so a crafted name
// such as  x');fetch('https://evil')//  is inert text instead of script.
document.addEventListener('click', (event) => {
  const target = event.target.closest ? event.target.closest('[data-carbon-file]') : null;
  if (!target) return;
  event.preventDefault();
  window.openLocalFile(target.getAttribute('data-carbon-file'));
});

let renderedToolUrls = new Set();

function buildMediaHtml(rawRef, label, fromText = false) {
  const { url, rawPath } = toServeUrl(rawRef);
  if (fromText && renderedToolUrls.has(url)) {
    return '';
  }
  const safeUrl = escapeAttr(url);
  const safeRaw = escapeAttr(rawPath);
  const lower = String(rawPath).toLowerCase().split('?')[0];
  const fileName = escapeHtml(label || String(rawPath).split(/[\\/]/).pop() || 'file');

  if (/\.(png|jpe?g|gif|webp|svg)$/.test(lower)) {
    return `<img class="media-preview" src="${safeUrl}" alt="${fileName}" title="Click to open full size" data-carbon-file="${safeRaw}" />`;
  }
  if (/\.(mp4|webm|mov)$/.test(lower)) {
    return `<video class="video-preview" controls src="${safeUrl}"></video>`;
  }
  if (/\.(mp3|wav|ogg)$/.test(lower)) {
    return `<audio class="audio-preview" controls src="${safeUrl}"></audio>`;
  }
  const ext = (lower.split('.').pop() || 'FILE').toUpperCase();
  return `<div class="file-card" data-carbon-file="${safeRaw}"><span class="file-card-name">📄 ${fileName}</span><span class="file-card-badge">${escapeHtml(ext)} • OPEN</span></div>`;
}

function renderRichMessage(rawText) {
  let html = escapeHtml(rawText);
  const placeholders = [];
  const stash = (fragment) => {
    const token = `__CARBON_MEDIA_${placeholders.length}__`;
    placeholders.push(fragment);
    return token;
  };

  // 1. Markdown images: ![alt](src)
  html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt, src) => stash(buildMediaHtml(src, alt, true)));

  // 2. Markdown links: [text](url)
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, text, href) => {
    const clean = href.trim();
    if (/^(file:\/\/|[a-zA-Z]:\\|\/?(artifacts|scratch)\/)/.test(clean)) {
      return stash(buildMediaHtml(clean, text, true));
    }
    if (!/^https?:\/\//i.test(clean)) {
      return stash(escapeHtml(text));
    }
    return stash(
      `<a href="${escapeAttr(clean)}" target="_blank" rel="noopener noreferrer" style="color:#00f0ff">${text}</a>`
    );
  });

  // 3. Raw artifact paths or Windows media/file paths
  html = html.replace(
    /(^|[\s(>])((\/?(artifacts|scratch)\/)[^\s<)"]+|(file:\/\/\/|[A-Za-z]:\\)[^\s<)"]+\.(png|jpe?g|gif|webp|mp4|webm|mov|mp3|wav|pdf|txt|md|py|json|csv|zip))/gi,
    (_m, prefix, pathRef) => `${prefix}${stash(buildMediaHtml(pathRef, undefined, true))}`
  );

  // 4. Inline code and bold (input is already escaped)
  html = html.replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  // Restore placeholders with a function so `$` in a filename stays literal.
  placeholders.forEach((frag, idx) => {
    html = html.replace(`__CARBON_MEDIA_${idx}__`, () => frag);
  });

  return html;
}

function resetAssistantBubble() {
  currentAssistantMsgEl = null;
  currentAssistantRawText = '';
}

function appendApprovalCard(approval) {
  if (!approval || !approval.id || shownApprovalIds.has(approval.id)) return;
  shownApprovalIds.add(approval.id);
  // A pending approval must not stay hidden behind a collapsed bar.
  expandNativeOverlay();
  setBarOrb('thinking', 0.5);
  statusIndicator.classList.add('active');
  statusText.innerText = 'Approval needed';
  const el = document.createElement('div');
  el.className = 'msg msg-carbon';
  el.setAttribute('dir', 'auto');
  el.dataset.approvalId = approval.id;
  el.innerHTML =
    `<strong>🔐 Approval needed</strong><br>` +
    `<span>${escapeHtml(approval.reason || approval.toolName)}</span><br>` +
    `<span class="approval-meta">risk: ${escapeHtml(approval.risk || 'unknown')} · id: ${escapeHtml(approval.id || '')}</span>`;
  const actions = document.createElement('div');
  actions.className = 'approval-actions';
  const approve = document.createElement('button');
  approve.textContent = '✅ Approve';
  const deny = document.createElement('button');
  deny.textContent = '⛔ Deny';
  const send = (approved) => {
    fetch('/api/approvals/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: approval.id, approved }),
    }).catch(() => {});
    actions.remove();
  };
  approve.addEventListener('click', () => send(true));
  deny.addEventListener('click', () => send(false));
  actions.appendChild(approve);
  actions.appendChild(deny);
  el.appendChild(actions);
  messagesList.appendChild(el);
  chatPane.scrollTop = chatPane.scrollHeight;
}

function handleWsMessage(data) {
  if (data.type === 'tool_start') {
    setBarOrb('tool', 0.85);
    statusIndicator.classList.add('active');
    statusText.innerText = `Running tool: ${data.tool}`;
    appendToolBadge(data.tool, data.args);
  } else if (data.type === 'tool_result') {
    const res = data.result || {};
    if (res.previewUrl && !renderedToolUrls.has(res.previewUrl)) {
      renderedToolUrls.add(res.previewUrl);
      const mediaEl = document.createElement('div');
      mediaEl.className = 'msg msg-carbon';
      mediaEl.innerHTML = buildMediaHtml(res.previewUrl, res.savedPath);
      messagesList.appendChild(mediaEl);
      chatPane.scrollTop = chatPane.scrollHeight;
    }
  } else if (data.type === 'token') {
    setBarOrb('speaking', 0.65);
    statusIndicator.classList.remove('active');
    if (!currentAssistantMsgEl) {
      currentAssistantMsgEl = appendMessage('carbon', '');
      currentAssistantRawText = '';
    }
    currentAssistantRawText += data.token;
    currentAssistantMsgEl.innerHTML = renderRichMessage(currentAssistantRawText);
    chatPane.scrollTop = chatPane.scrollHeight;
  } else if (data.type === 'token_reset') {
    if (currentAssistantMsgEl) currentAssistantMsgEl.innerHTML = '';
    currentAssistantRawText = '';
  } else if (data.type === 'approval_required' && data.approval) {
    appendApprovalCard(data.approval);
  } else if (data.type === 'approval_resolved' && data.approval) {
    statusText.innerText = data.approval.status === 'approved' ? 'Approved.' : 'Denied.';
    // Resolved from another interface (CLI, Telegram, Hub): drop the buttons so
    // the user cannot click a request that no longer exists.
    const card = messagesList.querySelector(`[data-approval-id="${String(data.approval.id).replace(/"/g, '')}"]`);
    if (card) {
      card.querySelector('.approval-actions')?.remove();
      card.style.opacity = '0.6';
    }
  } else if (data.type === 'done') {
    setBarOrb('idle', 0);
    statusIndicator.classList.remove('active');
    resetAssistantBubble();
    renderedToolUrls.clear();
    promptInput.disabled = false;
    promptInput.focus();
  } else if (data.type === 'error') {
    setBarOrb('idle', 0);
    statusIndicator.classList.remove('active');
    appendMessage('carbon', `Error: ${data.error}`);
    resetAssistantBubble();
    renderedToolUrls.clear();
    promptInput.disabled = false;
    promptInput.focus();
  }
}

function appendMessage(role, text) {
  const el = document.createElement('div');
  el.className = `msg msg-${role}`;
  el.setAttribute('dir', 'auto');
  el.innerHTML = renderRichMessage(text);
  messagesList.appendChild(el);
  chatPane.scrollTop = chatPane.scrollHeight;
  return el;
}

function appendToolBadge(name, args) {
  const el = document.createElement('div');
  el.className = 'msg-tool';
  el.innerText = `[tool: ${name}] ${JSON.stringify(args).substring(0, 60)}`;
  messagesList.appendChild(el);
  chatPane.scrollTop = chatPane.scrollHeight;
}

function expandNativeOverlay() {
  hudContainer.classList.add('expanded');
  if (window.pywebview?.api?.resize) {
    window.pywebview.api.resize(696, 500);
  }
}

function sendPrompt() {
  const text = promptInput.value.trim();
  if (!text) return;

  expandNativeOverlay();
  appendMessage('user', text);
  promptInput.value = '';
  promptInput.disabled = true;

  setBarOrb('thinking', 0.5);
  statusIndicator.classList.add('active');
  statusText.innerText = 'Thinking...';

  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({
      type: 'chat',
      prompt: text,
      interface: 'floating_bar',
    }));
  } else {
    fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: text, interface: 'floating_bar' }),
    })
      .then((r) => r.json())
      .then((res) => {
        setBarOrb('idle', 0);
        statusIndicator.classList.remove('active');
        promptInput.disabled = false;
        promptInput.focus();
        appendMessage('carbon', res.content || 'Done.');
      })
      .catch((err) => {
        setBarOrb('idle', 0);
        statusIndicator.classList.remove('active');
        promptInput.disabled = false;
        appendMessage('carbon', `Error: ${err.message}`);
      });
  }
}

promptInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    sendPrompt();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (window.pywebview?.api?.hide) {
      window.pywebview.api.hide();
    }
  }
});

btnSend.addEventListener('click', sendPrompt);

btnVoice.addEventListener('click', () => {
  if (window.pywebview?.api?.switch_mode) {
    window.pywebview.api.switch_mode('voice');
  } else {
    window.location.href = '/voice';
  }
});

btnCli.addEventListener('click', async () => {
  try {
    await fetch('/api/launch-cli', { method: 'POST' });
  } catch {}
  if (window.pywebview?.api?.hide) {
    window.pywebview.api.hide();
  }
});

btnHide.addEventListener('click', () => {
  if (window.pywebview?.api?.hide) {
    window.pywebview.api.hide();
  }
});

connectWs();

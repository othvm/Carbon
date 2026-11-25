import * as fs from 'node:fs';
import * as path from 'node:path';
import { WorkspaceManager } from '../../core/runtime/workspace-manager.js';

export interface CanvasEvent {
  id: number;
  timestamp: number;
  type: 'prompt' | 'tool_start' | 'tool_result' | 'browser_frame' | 'reply' | 'alert';
  title: string;
  detail?: string;
  previewUrl?: string;
}

export class LiveCanvas {
  private static instance: LiveCanvas;
  private events: CanvasEvent[] = [];
  private seq = 0;
  private latestBrowserFrame: { url?: string; title?: string; previewUrl?: string; updatedAt: number } | null = null;
  private workspace = WorkspaceManager.getInstance();

  public static getInstance(): LiveCanvas {
    if (!LiveCanvas.instance) {
      LiveCanvas.instance = new LiveCanvas();
    }
    return LiveCanvas.instance;
  }

  public pushEvent(ev: Omit<CanvasEvent, 'id' | 'timestamp'>): CanvasEvent {
    const item: CanvasEvent = {
      id: ++this.seq,
      timestamp: Date.now(),
      ...ev,
    };
    this.events.push(item);
    if (this.events.length > 80) {
      this.events = this.events.slice(-80);
    }
    if (ev.previewUrl || ev.type === 'browser_frame') {
      this.latestBrowserFrame = {
        title: ev.title,
        url: ev.detail,
        previewUrl: ev.previewUrl || this.latestBrowserFrame?.previewUrl,
        updatedAt: item.timestamp,
      };
    }
    return item;
  }

  public getSnapshot() {
    return {
      latestBrowserFrame: this.latestBrowserFrame,
      events: [...this.events].reverse().slice(0, 30),
    };
  }

  public exportHtmlReport(title: string, markdownOrBody: string, filenameBase?: string): string {
    const safeBase = (filenameBase || `canvas_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_');
    const escapedBody = markdownOrBody
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/^### (.+)$/gm, '<h3>$1</h3>')
      .replace(/^## (.+)$/gm, '<h2>$1</h2>')
      .replace(/^# (.+)$/gm, '<h1>$1</h1>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\n/g, '<br/>\n');

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${title.replace(/</g, '&lt;')}</title>
<style>
  body { background: #050608; color: #f1f5f9; font-family: "Segoe UI", system-ui, sans-serif; margin: 0; padding: 36px; line-height: 1.65; }
  .card { max-width: 900px; margin: 0 auto; background: #0d1017; border: 1px solid rgba(147,197,253,0.22); border-radius: 16px; padding: 32px; box-shadow: 0 24px 60px rgba(0,0,0,0.6); }
  h1, h2, h3 { color: #f8fafc; margin-top: 20px; }
  .meta { color: #8a96aa; font-size: 13px; margin-bottom: 24px; border-bottom: 1px solid rgba(255,255,255,0.08); padding-bottom: 12px; }
  @media print { body { background: #fff; color: #111; } .card { border: none; box-shadow: none; background: #fff; } h1, h2, h3 { color: #000; } }
</style>
</head>
<body>
  <div class="card">
    <div class="meta">Carbon Workspace Canvas &bull; Generated ${new Date().toISOString()}</div>
    <h1>${title.replace(/</g, '&lt;')}</h1>
    <div>${escapedBody}</div>
  </div>
</body>
</html>`;

    const outPath = this.workspace.resolvePath(`${safeBase}.html`, true);
    fs.writeFileSync(outPath, html, 'utf-8');
    return outPath;
  }

  public getViewerHtml(): string {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Carbon Live Canvas</title>
<link rel="stylesheet" href="/core/theme.css" />
<style>
  body { margin: 0; padding: 20px; background: #050608; color: #f1f5f9; font-family: "Segoe UI", system-ui, sans-serif; }
  .grid { display: grid; grid-template-columns: 1.2fr 1fr; gap: 18px; max-width: 1320px; margin: 0 auto; }
  .panel { background: rgba(13,16,23,0.92); border: 1px solid rgba(147,197,253,0.2); border-radius: 14px; padding: 16px; }
  h2 { margin: 0 0 12px 0; font-size: 15px; color: #93c5fd; letter-spacing: 0.4px; }
  .frame img { width: 100%; border-radius: 10px; border: 1px solid rgba(255,255,255,0.1); }
  .feed { display: flex; flex-direction: column; gap: 8px; max-height: 75vh; overflow-y: auto; }
  .ev { padding: 10px 12px; border-radius: 10px; background: rgba(255,255,255,0.03); border-left: 3px solid #3b82f6; font-size: 13px; }
  .ev.tool_start { border-left-color: #ffd28a; }
  .ev.alert { border-left-color: #f87171; }
  .ev small { color: #8a96aa; display: block; margin-top: 3px; word-break: break-word; }
</style>
</head>
<body>
  <div class="grid">
    <div class="panel frame">
      <h2>LIVE BROWSER MIRROR & ARTIFACT VIEW</h2>
      <div id="browserBox" style="color:#8a96aa;font-size:13px;">Waiting for browser or screenshot activity...</div>
    </div>
    <div class="panel">
      <h2>CARBON EXECUTION FEED</h2>
      <div class="feed" id="feed"></div>
    </div>
  </div>
<script>
function escHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
async function refresh() {
  try {
    const r = await fetch('/api/canvas');
    const data = await r.json();
    const bb = document.getElementById('browserBox');
    if (data.latestBrowserFrame && data.latestBrowserFrame.previewUrl) {
      bb.innerHTML = '<div style="margin-bottom:8px;color:#f8fafc;">' + escHtml(data.latestBrowserFrame.title) + '</div><img src="' + escHtml(data.latestBrowserFrame.previewUrl) + '?t=' + encodeURIComponent(data.latestBrowserFrame.updatedAt || '') + '" />';
    } else if (data.latestBrowserFrame) {
      bb.textContent = (data.latestBrowserFrame.title || '') + ' ' + (data.latestBrowserFrame.url || '');
    }
    const feed = document.getElementById('feed');
    feed.innerHTML = (data.events || []).map(ev =>
      '<div class="ev ' + ev.type + '"><strong>[' + ev.type + '] ' + (ev.title || '').replace(/</g,'&lt;') + '</strong>' +
      (ev.detail ? '<small>' + ev.detail.slice(0, 240).replace(/</g,'&lt;') + '</small>' : '') + '</div>'
    ).join('');
  } catch {}
}
refresh();
setInterval(refresh, 1200);
</script>
</body>
</html>`;
  }
}

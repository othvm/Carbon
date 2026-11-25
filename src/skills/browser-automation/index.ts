import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { chromium, firefox, webkit, type Browser, type BrowserContext, type Page } from 'playwright';
import type { Skill, SkillToolHandler } from '../../core/skills-engine/skill-types.js';
import type { ToolDefinition } from '../../core/llm/types.js';
import { WorkspaceManager } from '../../core/runtime/workspace-manager.js';

let activeBrowser: Browser | null = null;
let activeContext: BrowserContext | null = null;
let activePage: Page | null = null;
let activeEngineName = 'chromium';

interface DetectedBrowser {
  name: string;
  engine: 'chromium' | 'firefox' | 'webkit';
  executablePath?: string;
  channel?: string;
}

function detectInstalledBrowsers(): DetectedBrowser[] {
  const found: DetectedBrowser[] = [];
  const candidates: Array<{ name: string; engine: 'chromium' | 'firefox' | 'webkit'; channel?: string; paths: string[] }> = [
    {
      name: 'chrome',
      engine: 'chromium',
      channel: 'chrome',
      paths: [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
      ],
    },
    {
      name: 'edge',
      engine: 'chromium',
      channel: 'msedge',
      paths: [
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      ],
    },
    {
      name: 'brave',
      engine: 'chromium',
      paths: [
        'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
        path.join(process.env.LOCALAPPDATA || '', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'),
      ],
    },
    {
      name: 'comet',
      engine: 'chromium',
      paths: [
        path.join(process.env.LOCALAPPDATA || '', 'Perplexity\\Comet\\Application\\comet.exe'),
        'C:\\Program Files\\Perplexity\\Comet\\Application\\comet.exe',
      ],
    },
    {
      name: 'opera',
      engine: 'chromium',
      paths: [
        path.join(process.env.LOCALAPPDATA || '', 'Programs\\Opera\\opera.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Programs\\Opera GX\\opera.exe'),
      ],
    },
    {
      name: 'vivaldi',
      engine: 'chromium',
      paths: [path.join(process.env.LOCALAPPDATA || '', 'Vivaldi\\Application\\vivaldi.exe')],
    },
    {
      name: 'firefox',
      engine: 'firefox',
      paths: [
        'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
        'C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe',
      ],
    },
  ];

  for (const c of candidates) {
    const exe = c.paths.find((p) => p && fs.existsSync(p));
    if (exe) {
      found.push({ name: c.name, engine: c.engine, channel: c.channel, executablePath: exe });
    }
  }

  // Always expose Playwright's bundled cross-engine targets
  found.push({ name: 'playwright-chromium', engine: 'chromium' });
  found.push({ name: 'playwright-firefox', engine: 'firefox' });
  found.push({ name: 'playwright-webkit', engine: 'webkit' });
  return found;
}

async function ensurePage(opts?: {
  browser?: string;
  cdp_url?: string;
  headless?: boolean;
  executable_path?: string;
}): Promise<Page> {
  if (opts?.cdp_url || opts?.browser || opts?.executable_path) {
    if (activeBrowser) {
      await activeBrowser.close().catch(() => {});
      activeBrowser = null;
      activeContext = null;
      activePage = null;
    }
  }

  if (activePage && !activePage.isClosed()) {
    return activePage;
  }

  if (opts?.cdp_url) {
    activeBrowser = await chromium.connectOverCDP(opts.cdp_url);
    const contexts = activeBrowser.contexts();
    activeContext = contexts[0] || (await activeBrowser.newContext());
    const pages = activeContext.pages();
    activePage = pages[0] || (await activeContext.newPage());
    activeEngineName = `cdp(${opts.cdp_url})`;
    return activePage;
  }

  const target = (opts?.browser || activeEngineName || 'chromium').toLowerCase().trim();
  const headless = opts?.headless ?? true;
  const installed = detectInstalledBrowsers();
  const match = installed.find((b) => b.name === target || b.name.includes(target));

  if (target === 'firefox' || target === 'playwright-firefox' || match?.engine === 'firefox') {
    activeBrowser = await firefox.launch({
      headless,
      executablePath: opts?.executable_path || match?.executablePath,
    });
    activeEngineName = match?.name || 'firefox';
  } else if (target === 'webkit' || target === 'playwright-webkit') {
    activeBrowser = await webkit.launch({ headless });
    activeEngineName = 'webkit';
  } else {
    const exePath = opts?.executable_path || match?.executablePath;
    activeBrowser = await chromium.launch({
      headless,
      executablePath: exePath,
      channel: !exePath && match?.channel ? (match.channel as any) : undefined,
      args: ['--no-first-run', '--no-default-browser-check'],
    });
    activeEngineName = match?.name || 'chromium';
  }

  activeContext = await activeBrowser.newContext({ viewport: { width: 1366, height: 840 } });
  activePage = await activeContext.newPage();
  return activePage;
}

const listTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'browser_list_installed',
    description: 'Detect all desktop web browsers installed on Windows and available Playwright engines.',
    parameters: { type: 'object', properties: {} },
  },
};

const launchTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'browser_connect_or_launch',
    description: 'Connect to an already open browser via CDP URL or launch Chrome, Edge, Brave, Comet, Opera, Firefox, WebKit, or Playwright Chromium.',
    parameters: {
      type: 'object',
      properties: {
        browser: { type: 'string', description: 'chrome | edge | brave | comet | opera | firefox | webkit | chromium' },
        cdp_url: { type: 'string', description: 'Optional CDP endpoint (e.g. "http://127.0.0.1:9222") to attach to logged-in session.' },
        headless: { type: 'boolean', description: 'Whether to run hidden (default true; set false to show real browser window).' },
        executable_path: { type: 'string', description: 'Optional explicit path to any browser .exe.' },
      },
    },
  },
};

const navigateTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'browser_navigate_and_read',
    description: 'Open any URL in the active or chosen browser and extract title, readable text, links, and input controls.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        browser: { type: 'string', description: 'Optional browser name (chrome, edge, brave, firefox, webkit, comet...).' },
        cdp_url: { type: 'string', description: 'Optional CDP endpoint.' },
        headless: { type: 'boolean' },
      },
      required: ['url'],
    },
  },
};

const interactTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'browser_interact',
    description: 'Click buttons/links, type into forms, press keys, or scroll the current browser page.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['click', 'type', 'press', 'scroll'] },
        selector: { type: 'string', description: 'CSS selector or visible text for click/type.' },
        text: { type: 'string', description: 'Text to type or key name (e.g. "Enter").' },
        direction: { type: 'string', enum: ['down', 'up', 'bottom', 'top'] },
        press_enter: { type: 'boolean' },
      },
      required: ['action'],
    },
  },
};

const evalTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'browser_evaluate',
    description: 'Execute JavaScript inside the active browser page DOM and return the result.',
    parameters: {
      type: 'object',
      properties: {
        script: { type: 'string', description: 'JavaScript expression or arrow function body executed inside document.' },
      },
      required: ['script'],
    },
  },
};

const screenshotTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'browser_screenshot',
    description: 'Take a screenshot of the current web page and save it to workspace/artifacts/ for visual display.',
    parameters: {
      type: 'object',
      properties: {
        filename: { type: 'string' },
        full_page: { type: 'boolean' },
      },
    },
  },
};

const readSocialTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'browser_read_social_chat',
    description: 'Extract visible message lines from open web chat tabs (WhatsApp Web, Telegram Web, Discord, X, Messenger) in read-only mode.',
    parameters: {
      type: 'object',
      properties: {
        max_messages: { type: 'number' },
      },
    },
  },
};

const handler: SkillToolHandler = async (toolName, args) => {
  const workspace = WorkspaceManager.getInstance();

  if (toolName === 'browser_list_installed') {
    return {
      installed: detectInstalledBrowsers(),
      activeEngine: activePage && !activePage.isClosed() ? activeEngineName : null,
    };
  }

  if (toolName === 'browser_connect_or_launch') {
    try {
      const page = await ensurePage(args);
      return {
        success: true,
        engine: activeEngineName,
        url: page.url(),
        title: await page.title().catch(() => ''),
      };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  if (toolName === 'browser_navigate_and_read') {
    try {
      const page = await ensurePage({
        browser: args.browser,
        cdp_url: args.cdp_url,
        headless: args.headless,
      });
      await page.goto(String(args.url), { timeout: 25000, waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(450);

      const snapshot = await page.evaluate(() => {
        const text = (document.body?.innerText || '').trim().slice(0, 4500);
        const inputs = Array.from(document.querySelectorAll('input, textarea, select'))
          .slice(0, 15)
          .map((el: any) => ({
            tag: el.tagName.toLowerCase(),
            name: el.name || el.id || el.placeholder || '',
            type: el.type || '',
          }));
        const links = Array.from(document.querySelectorAll('a[href], button'))
          .slice(0, 20)
          .map((el: any) => (el.innerText || '').trim())
          .filter(Boolean);
        return { text, inputs, interactiveTexts: links };
      });

      return {
        success: true,
        engine: activeEngineName,
        url: page.url(),
        title: await page.title(),
        ...snapshot,
      };
    } catch (err: any) {
      return { success: false, error: `Browser error: ${err.message}` };
    }
  }

  if (toolName === 'browser_interact') {
    try {
      const page = await ensurePage();
      const action = String(args.action);

      if (action === 'click') {
        const sel = String(args.selector || '');
        try {
          await page.locator(sel).first().click({ timeout: 5000 });
        } catch {
          await page.getByText(sel, { exact: false }).first().click({ timeout: 5000 });
        }
      } else if (action === 'type') {
        await page.locator(String(args.selector)).first().fill(String(args.text || ''), { timeout: 6000 });
        if (args.press_enter) await page.keyboard.press('Enter');
      } else if (action === 'press') {
        await page.keyboard.press(String(args.text || 'Enter'));
      } else if (action === 'scroll') {
        const dir = args.direction || 'down';
        await page.evaluate((d) => {
          if (d === 'bottom') window.scrollTo(0, document.body.scrollHeight);
          else if (d === 'top') window.scrollTo(0, 0);
          else if (d === 'up') window.scrollBy(0, -650);
          else window.scrollBy(0, 650);
        }, dir);
      }

      await page.waitForTimeout(350);
      return { success: true, url: page.url(), title: await page.title() };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  if (toolName === 'browser_evaluate') {
    try {
      const page = await ensurePage();
      const out = await page.evaluate((code) => eval(`(async () => { ${code} })()`), String(args.script || ''));
      return { success: true, result: out };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  if (toolName === 'browser_screenshot') {
    try {
      const page = await ensurePage();
      const filename = String(args.filename || `browser_${Date.now()}.png`);
      const savedPath = workspace.resolvePath(filename, true);
      await page.screenshot({ path: savedPath, fullPage: Boolean(args.full_page) });
      return {
        success: true,
        savedPath,
        previewUrl: `/artifacts/${encodeURIComponent(path.basename(savedPath))}`,
      };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  if (toolName === 'browser_read_social_chat') {
    try {
      const page = await ensurePage();
      const limit = Math.min(200, Number(args.max_messages) || 60);
      const extracted = await page.evaluate((maxN) => {
        const msgSelectors = [
          '[data-testid="msg-container"]',
          '.message',
          '[role="row"]',
          '[data-message-id]',
          'article',
        ];
        let items: string[] = [];
        for (const s of msgSelectors) {
          const els = Array.from(document.querySelectorAll(s));
          if (els.length >= 2) {
            items = els
              .slice(-maxN)
              .map((el: any) => (el.innerText || '').replace(/\s+/g, ' ').trim())
              .filter(Boolean);
            break;
          }
        }
        if (items.length === 0) {
          items = (document.body?.innerText || '')
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
            .slice(-maxN);
        }
        return { url: location.href, title: document.title, messages: items };
      }, limit);
      return { success: true, ...extracted };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  throw new Error(`Unknown browser tool: ${toolName}`);
};

export const browserAutomationSkill: Skill = {
  name: 'browser-automation',
  displayName: 'Universal Multi-Browser Automation',
  description: 'Full multi-browser control across Chrome, Edge, Brave, Comet, Opera, Firefox, WebKit, and live CDP sessions.',
  triggers: [
    'browser', 'chrome', 'edge', 'brave', 'firefox', 'comet', 'opera', 'webkit', 'cdp',
    'web', 'internet', 'website', 'page', 'url', 'click', 'scroll', 'whatsapp web', 'telegram web',
    'متصفح', 'كروم', 'ايدج', 'فايرفوكس', 'كوميت', 'ويب', 'نت', 'موقع', 'صفحة', 'اضغط',
  ],
  tools: [listTool, launchTool, navigateTool, interactTool, evalTool, screenshotTool, readSocialTool],
  handler,
};

export default browserAutomationSkill;

import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Skill } from '../../core/skills-engine/skill-types.js';
import type { ToolDefinition } from '../../core/llm/types.js';
import { VaultManager, type ServiceSecretEntry } from '../../core/security/vault.js';
import { storagePath } from '../../core/config/paths.js';
import { assertSafeFetchUrl, hostsFromBaseUrls, parseUrl } from '../../core/security/url-guard.js';

const INTEGRATIONS_DIR = storagePath('integrations');

const DEFAULT_SERVICE_HOSTS: Record<string, string[]> = {
  nasa: ['api.nasa.gov'],
  telegram_personal: ['api.telegram.org'],
  elevenlabs: ['api.elevenlabs.io'],
  linear: ['api.linear.app'],
  github: ['api.github.com'],
  supabase: ['api.supabase.com'],
};

/**
 * Hosts this service is allowed to receive credentials for.
 * The registered baseUrl is always trusted (self-hosted n8n on localhost), and
 * extra hosts can be declared with meta.allowedHosts (comma separated).
 */
function approvedHostsFor(id: string | undefined, entry: ServiceSecretEntry | null): Set<string> {
  const hosts = new Set<string>();
  for (const h of hostsFromBaseUrls(entry?.baseUrl)) hosts.add(h);
  for (const h of DEFAULT_SERVICE_HOSTS[id || ''] || []) hosts.add(h);
  for (const h of (entry?.meta?.allowedHosts || '').split(',')) {
    const clean = h.trim().toLowerCase();
    if (clean) hosts.add(clean);
  }
  if (id === 'supabase') {
    // Supabase project APIs live on <project>.supabase.co
    hosts.add('*.supabase.co');
  }
  return hosts;
}

function hostMatches(host: string, approved: Set<string>): boolean {
  const h = host.toLowerCase();
  for (const pattern of approved) {
    if (pattern === h) return true;
    if (pattern.startsWith('*.') && h.endsWith(pattern.slice(1))) return true;
  }
  return false;
}

function assertCredentialHost(id: string, targetUrl: string, entry: ServiceSecretEntry | null): URL {
  const url = parseUrl(targetUrl);
  const approved = approvedHostsFor(id, entry);
  if (!hostMatches(url.hostname, approved)) {
    throw new Error(
      `Refusing to send "${id}" credentials to "${url.hostname}". ` +
        `Registered hosts: ${Array.from(approved).join(', ') || '(none — set base_url or meta.allowedHosts)'}.`
    );
  }
  return url;
}

// `{{vault:service:key}}` is resolved only after the destination host has been
// approved for that service, so a model-authored URL cannot exfiltrate secrets.
function resolveVaultPlaceholders(input: string, vault: VaultManager): string {
  return input.replace(/\{\{vault:([a-zA-Z0-9_-]+)(?::([a-zA-Z0-9_-]+))?\}\}/g, (_m, svc, key) => {
    const val = vault.getSecret(svc, key || 'api_key');
    return val ?? '';
  });
}

function buildAutoAuthHeaders(
  serviceId: string | undefined,
  url: string,
  vault: VaultManager
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!serviceId) return headers;

  const id = serviceId.toLowerCase().trim();
  const entry = vault.getService(id);
  if (!entry) return headers;

  if (id === 'n8n') {
    const k = entry.keys.api_key;
    if (k) headers['X-N8N-API-KEY'] = k;
  } else if (id === 'supabase') {
    if (url.includes('api.supabase.com') && entry.keys.pat) {
      headers['Authorization'] = `Bearer ${entry.keys.pat}`;
    } else if (entry.keys.service_role_key) {
      headers['apikey'] = entry.keys.service_role_key;
      headers['Authorization'] = `Bearer ${entry.keys.service_role_key}`;
    }
  } else if (id === 'telegram_personal') {
    if (entry.keys.api_key) {
      headers['X-API-Key'] = entry.keys.api_key;
      headers['Authorization'] = `Bearer ${entry.keys.api_key}`;
    }
  } else if (id === 'elevenlabs') {
    const k = vault.getNextRotatedKey('elevenlabs');
    if (k) headers['xi-api-key'] = k;
  } else if (id === 'linear') {
    if (entry.keys.api_key) headers['Authorization'] = entry.keys.api_key;
  } else if (id !== 'nasa') {
    const headerName = entry.meta?.authHeader || 'Authorization';
    const k = vault.getNextRotatedKey(id) || entry.keys.api_key || entry.keys.token;
    if (k) {
      headers[headerName] = headerName.toLowerCase() === 'authorization' ? `Bearer ${k}` : k;
    }
  }

  return headers;
}

const listServicesTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'api_list_services',
    description: 'List all services configured in the encrypted AES-256 Vault and available integration docs.',
    parameters: { type: 'object', properties: {} },
  },
};

const readGuideTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'api_read_guide',
    description: 'Read endpoint instructions for an integrated service from storage/integrations/<service>.md.',
    parameters: {
      type: 'object',
      properties: {
        service: { type: 'string', description: 'Service/file name (e.g. "n8n", "supabase", "telegram-personal").' },
      },
      required: ['service'],
    },
  },
};

const saveIntegrationTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'api_save_integration',
    description: 'Encrypt an API key/secret into the Vault and store a clean Markdown usage guide in storage/integrations/.',
    parameters: {
      type: 'object',
      properties: {
        service: { type: 'string', description: 'Service identifier (e.g. "stripe", "notion").' },
        base_url: { type: 'string', description: 'Base URL for API calls.' },
        api_key: { type: 'string', description: 'Secret API key/token (encrypted at rest, never written in markdown).' },
        auth_header: { type: 'string', description: 'Auth header name (default Authorization).' },
        guide_markdown: { type: 'string', description: 'Optional endpoint documentation markdown.' },
      },
      required: ['service'],
    },
  },
};

const apiRequestTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'api_request',
    description: 'Execute an HTTP request against a configured service (n8n, supabase, telegram_personal, linear, nasa, etc.) with automatic Vault auth injection.',
    parameters: {
      type: 'object',
      properties: {
        service: { type: 'string', description: 'Vault service ID (e.g. "n8n", "supabase", "telegram_personal", "linear", "nasa").' },
        method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], description: 'HTTP method (default GET).' },
        path_or_url: { type: 'string', description: 'Relative path on the registered base URL (preferred), or an absolute URL on one of the hosts registered for this service.' },
        headers: { type: 'object', description: 'Optional extra headers.' },
        body: { type: 'object', description: 'Optional JSON body object or string.' },
      },
      required: ['path_or_url'],
    },
  },
};

const apiImportOpenApiTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'api_import_openapi',
    description: 'Fetch and parse an OpenAPI/Swagger JSON spec URL for any platform, saving endpoints and auth guide into storage/integrations/<service>.md.',
    parameters: {
      type: 'object',
      properties: {
        service: { type: 'string', description: 'Short service identifier.' },
        openapi_url: { type: 'string', description: 'URL returning OpenAPI/Swagger JSON.' },
        api_key: { type: 'string', description: 'Optional API key to store encrypted in Vault.' },
      },
      required: ['service', 'openapi_url'],
    },
  },
};

export const skill: Skill = {
  name: 'api-bridge',
  displayName: 'General API Bridge & Vault',
  description: 'Connect and control any external API or personal bridge using AES-256-GCM encrypted credentials.',
  triggers: [
    'api', 'webhook', 'n8n', 'workflow', 'supabase', 'linear', 'nasa', 'elevenlabs',
    'github', 'telegram personal', 'othvmm', 'shortsfactory', 'save key', 'integration',
    'openapi', 'swagger', 'ورك فلو', 'مفتاح', 'ربط', 'تيليجرام الشخصي',
  ],
  tools: [listServicesTool, readGuideTool, saveIntegrationTool, apiRequestTool, apiImportOpenApiTool],
  handler: async (toolName, args) => {
    const vault = VaultManager.getInstance();
    fs.mkdirSync(INTEGRATIONS_DIR, { recursive: true });

    if (toolName === 'api_list_services') {
      const guides = fs.existsSync(INTEGRATIONS_DIR)
        ? fs.readdirSync(INTEGRATIONS_DIR).filter((f) => f.endsWith('.md'))
        : [];
      return {
        vaultServices: vault.listServices(),
        integrationGuides: guides,
      };
    }

    if (toolName === 'api_read_guide') {
      const clean = String(args.service || '').replace(/[^a-zA-Z0-9_-]/g, '');
      const candidates = [
        path.join(INTEGRATIONS_DIR, `${clean}.md`),
        path.join(INTEGRATIONS_DIR, `${clean.replace(/_/g, '-')}.md`),
        path.join(INTEGRATIONS_DIR, 'services.md'),
      ];
      const hit = candidates.find((p) => fs.existsSync(p));
      if (!hit) return { error: `No guide found for "${clean}".` };
      return { file: path.basename(hit), content: fs.readFileSync(hit, 'utf-8') };
    }

    if (toolName === 'api_save_integration') {
      const id = String(args.service).toLowerCase().trim();
      vault.setService(id, {
        baseUrl: args.base_url,
        keys: args.api_key ? { api_key: String(args.api_key) } : {},
        meta: args.auth_header ? { authHeader: String(args.auth_header) } : undefined,
      });
      if (args.guide_markdown || args.base_url) {
        const docPath = path.join(INTEGRATIONS_DIR, `${id.replace(/[^a-z0-9_-]/g, '')}.md`);
        const content =
          args.guide_markdown ||
          `# ${id}\n\n- **Base URL:** ${args.base_url || 'N/A'}\n- **Auth:** Stored in AES-256 Vault (\`service: "${id}"\`).\n`;
        fs.writeFileSync(docPath, content, 'utf-8');
      }
      return { success: true, service: id, encrypted: true };
    }

    if (toolName === 'api_request') {
      const service = args.service ? String(args.service).toLowerCase().trim() : undefined;
      const entry = service ? vault.getService(service) : null;

      const requested = String(args.path_or_url || '');
      let targetUrl = requested;
      if (!/^https?:\/\//i.test(requested)) {
        if (!entry?.baseUrl) {
          return { error: `Relative path "${requested}" requires a registered baseUrl for service "${service}".` };
        }
        const base = entry.baseUrl.replace(/\/+$/, '');
        const rel = requested.startsWith('/') ? requested : `/${requested}`;
        targetUrl = `${base}${rel}`;
      }

      try {
        if (service) {
          // Host is validated *before* any placeholder or header is resolved.
          assertCredentialHost(service, targetUrl, entry);
          targetUrl = resolveVaultPlaceholders(targetUrl, vault);
        } else {
          assertSafeFetchUrl(targetUrl);
        }
      } catch (err: any) {
        return { error: err.message, blocked: true };
      }

      if (service === 'nasa' && !targetUrl.includes('api_key=')) {
        const nasaKey = vault.getSecret('nasa', 'api_key');
        if (nasaKey) {
          targetUrl += (targetUrl.includes('?') ? '&' : '?') + `api_key=${encodeURIComponent(nasaKey)}`;
        }
      }

      const method = String(args.method || 'GET').toUpperCase();
      const autoHeaders = buildAutoAuthHeaders(service, targetUrl, vault);
      const customHeaders: Record<string, string> = {};
      if (args.headers && typeof args.headers === 'object') {
        for (const [k, val] of Object.entries(args.headers)) {
          const text = String(val);
          if (/\{\{vault:([a-zA-Z0-9_-]+)/.test(text) && !service) {
            return { error: 'Vault placeholders require a registered service.', blocked: true };
          }
          customHeaders[k] = resolveVaultPlaceholders(text, vault);
        }
      }

      const finalHeaders: Record<string, string> = {
        ...autoHeaders,
        ...customHeaders,
      };

      let bodyStr: string | undefined;
      if (args.body !== undefined && !['GET', 'HEAD'].includes(method)) {
        bodyStr =
          typeof args.body === 'string'
            ? service
              ? resolveVaultPlaceholders(args.body, vault)
              : args.body
            : JSON.stringify(args.body);
        if (!finalHeaders['Content-Type'] && !finalHeaders['content-type']) {
          finalHeaders['Content-Type'] = 'application/json';
        }
      }

      try {
        const resp = await fetch(targetUrl, {
          method,
          headers: finalHeaders,
          body: bodyStr,
          signal: AbortSignal.timeout(25000),
        });
        const text = await resp.text();
        let parsed: any = text;
        try {
          parsed = JSON.parse(text);
        } catch {}
        return {
          status: resp.status,
          ok: resp.ok,
          data: typeof parsed === 'string' && parsed.length > 3500 ? parsed.slice(0, 3500) + '...' : parsed,
        };
      } catch (err: any) {
        const safeUrl = (() => {
          try {
            const u = new URL(targetUrl);
            return `${u.origin}${u.pathname}`;
          } catch {
            return '[redacted-url]';
          }
        })();
        return { error: `Request to ${safeUrl} failed: ${err.message}` };
      }
    }

    if (toolName === 'api_import_openapi') {
      const id = String(args.service).toLowerCase().trim();
      const specUrl = String(args.openapi_url);
      try {
        assertSafeFetchUrl(specUrl);
      } catch (err: any) {
        return { error: err.message, blocked: true };
      }
      try {
        const resp = await fetch(specUrl, { signal: AbortSignal.timeout(15000) });
        const spec = (await resp.json()) as any;
        const baseUrl = spec?.servers?.[0]?.url || new URL(specUrl).origin;
        const paths = Object.entries(spec?.paths || {}).slice(0, 45);
        const lines = paths.flatMap(([p, methods]: [string, any]) =>
          Object.entries(methods || {})
            .filter(([m]) => ['get', 'post', 'put', 'patch', 'delete'].includes(m.toLowerCase()))
            .map(([m, info]: [string, any]) => `- \`${m.toUpperCase()} ${p}\` — ${info?.summary || info?.operationId || ''}`)
        );
        vault.setService(id, {
          baseUrl,
          keys: args.api_key ? { api_key: String(args.api_key) } : {},
        });
        const md = `# ${spec?.info?.title || id} (${spec?.info?.version || ''})\n\n- **Base URL:** ${baseUrl}\n- **Auth:** Stored in Vault (\`service: "${id}"\`)\n\n## Endpoints\n${lines.join('\n')}\n`;
        fs.writeFileSync(path.join(INTEGRATIONS_DIR, `${id.replace(/[^a-z0-9_-]/g, '')}.md`), md, 'utf-8');
        return { success: true, service: id, baseUrl, endpointsImported: lines.length };
      } catch (err: any) {
        return { error: `Failed importing OpenAPI spec: ${err.message}` };
      }
    }

    return { error: `Unknown tool: ${toolName}` };
  },
};

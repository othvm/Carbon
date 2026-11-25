import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import type { Skill } from '../../core/skills-engine/skill-types.js';
import type { ToolDefinition } from '../../core/llm/types.js';
import { VaultManager } from '../../core/security/vault.js';
import { assertGoogleApiUrl } from '../../core/security/url-guard.js';

const ALL_FREE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/presentations',
  'https://www.googleapis.com/auth/forms.body',
  'https://www.googleapis.com/auth/forms.responses.readonly',
  'https://www.googleapis.com/auth/contacts',
  'https://www.googleapis.com/auth/youtube',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

let cachedToken: { accessToken: string; expiresAt: number; scope: string } | null = null;

function getOAuthCredentials(): { clientId: string; clientSecret: string; refreshToken: string } {
  const vault = VaultManager.getInstance();
  const vEntry = vault.getService('google_workspace') || vault.getService('google');
  const k = vEntry?.keys || {};
  const clientId = process.env.GOOGLE_CLIENT_ID || k.client_id || k.clientId || k.apiKey || '';
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || k.client_secret || k.clientSecret || '';
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN || k.refresh_token || k.refreshToken || '';
  return { clientId, clientSecret, refreshToken };
}

async function getAccessToken(forceRefresh = false): Promise<{ token: string; scope: string }> {
  if (!forceRefresh && cachedToken && Date.now() < cachedToken.expiresAt - 30000) {
    return { token: cachedToken.accessToken, scope: cachedToken.scope };
  }

  const { clientId, clientSecret, refreshToken } = getOAuthCredentials();
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Missing Google OAuth credentials. Run google_oauth_setup to authorize.');
  }

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  const data = (await resp.json()) as any;
  if (!resp.ok || !data.access_token) {
    throw new Error(`Google OAuth refresh failed: ${JSON.stringify(data)}`);
  }

  cachedToken = {
    accessToken: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in) || 3500) * 1000,
    scope: String(data.scope || ''),
  };
  return { token: cachedToken.accessToken, scope: cachedToken.scope };
}

async function googleFetch(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; scope: string; data: any }> {
  const { token, scope } = await getAccessToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...((init?.headers as Record<string, string>) || {}),
  };
  if (init?.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const resp = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(25000) });
  const text = await resp.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {}

  if (!resp.ok) {
    const msg = typeof data === 'object' ? JSON.stringify(data.error || data) : String(data);
    if (resp.status === 403 && msg.toLowerCase().includes('scope')) {
      return {
        ok: false,
        status: resp.status,
        scope,
        data: {
          error: 'Current OAuth refresh token lacks scope for this Google service.',
          activeScopes: scope,
          fix: 'Call google_oauth_setup({ action: "start_consent" }) to authorize all free Google Workspace services cleanly.',
          details: data,
        },
      };
    }
  }

  return { ok: resp.ok, status: resp.status, scope, data };
}

const gmailTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'google_gmail',
    description: 'Read, search, draft, or send emails via Gmail API.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'read', 'send', 'draft', 'trash'] },
        query: { type: 'string', description: 'Gmail search query (e.g. "is:unread", "from:someone").' },
        max_results: { type: 'number' },
        message_id: { type: 'string' },
        to: { type: 'string' },
        subject: { type: 'string' },
        body: { type: 'string' },
      },
      required: ['action'],
    },
  },
};

const calendarTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'google_calendar',
    description: 'List calendars, query events, create, update, or delete events via Google Calendar API.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list_calendars', 'list_events', 'create_event', 'delete_event'] },
        calendar_id: { type: 'string', description: 'Default "primary".' },
        time_min: { type: 'string', description: 'ISO timestamp filter.' },
        time_max: { type: 'string', description: 'ISO timestamp filter.' },
        max_results: { type: 'number' },
        summary: { type: 'string' },
        description: { type: 'string' },
        start_iso: { type: 'string' },
        end_iso: { type: 'string' },
        event_id: { type: 'string' },
      },
      required: ['action'],
    },
  },
};

const tasksTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'google_tasks',
    description: 'Manage Google Tasks lists and items (list, create, complete, delete).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list_lists', 'list_tasks', 'create_task', 'complete_task', 'delete_task'] },
        tasklist_id: { type: 'string', description: 'Default "@default".' },
        task_id: { type: 'string' },
        title: { type: 'string' },
        notes: { type: 'string' },
        due_iso: { type: 'string' },
      },
      required: ['action'],
    },
  },
};

const driveTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'google_drive',
    description: 'Search, list, read/export, create folders, or delete files in Google Drive.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'read_text', 'create_folder', 'delete'] },
        query: { type: 'string', description: 'Drive query e.g. "name contains \'report\'".' },
        file_id: { type: 'string' },
        name: { type: 'string' },
        page_size: { type: 'number' },
      },
      required: ['action'],
    },
  },
};

const docsSheetsSlidesTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'google_docs_sheets_slides',
    description: 'Create, read, or update Google Docs, Google Sheets, or Google Slides.',
    parameters: {
      type: 'object',
      properties: {
        service: { type: 'string', enum: ['docs', 'sheets', 'slides'] },
        action: { type: 'string', enum: ['get', 'create', 'append_sheet_row', 'batch_update'] },
        id: { type: 'string', description: 'Document, Spreadsheet, or Presentation ID.' },
        title: { type: 'string' },
        range: { type: 'string', description: 'Sheets A1 notation (e.g. "Sheet1!A1:D10").' },
        values: { type: 'array', description: 'Row arrays for append_sheet_row.' },
        requests: { type: 'array', description: 'batchUpdate requests payload.' },
      },
      required: ['service', 'action'],
    },
  },
};

const extraGoogleTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'google_contacts_forms_youtube',
    description: 'Access Google Contacts/People, Google Forms & responses, and YouTube Data API v3.',
    parameters: {
      type: 'object',
      properties: {
        service: { type: 'string', enum: ['contacts', 'forms', 'youtube'] },
        action: { type: 'string', description: 'contacts: list|search|create; forms: get|responses; youtube: search|playlists|liked' },
        query: { type: 'string' },
        id: { type: 'string' },
        name: { type: 'string' },
        email: { type: 'string' },
        phone: { type: 'string' },
      },
      required: ['service', 'action'],
    },
  },
};

const genericGoogleTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'google_api_request',
    description: 'Call ANY Google API REST URL (https://*.googleapis.com/...) with automatic OAuth2 token injection—no service limits.',
    parameters: {
      type: 'object',
      properties: {
        method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
        url: { type: 'string', description: 'Full https://*.googleapis.com/... URL.' },
        body: { type: 'object' },
      },
      required: ['url'],
    },
  },
};

const oauthSetupTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'google_oauth_setup',
    description: 'Check active Google OAuth scopes or launch one-click local consent flow to grant all free Google Workspace services.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['check_scopes', 'start_consent'] },
      },
      required: ['action'],
    },
  },
};

function encodeRawEmail(to: string, subject: string, body: string): string {
  const mime = [
    `To: ${to}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject, 'utf-8').toString('base64')}?=`,
    'Content-Type: text/plain; charset="UTF-8"',
    'MIME-Version: 1.0',
    '',
    body,
  ].join('\r\n');
  return Buffer.from(mime, 'utf-8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const skill: Skill = {
  name: 'google-workspace',
  displayName: 'Google Workspace & All Google APIs',
  description: 'Complete access to Gmail, Calendar, Tasks, Drive, Docs, Sheets, Slides, Contacts, Forms, YouTube & any Google API.',
  triggers: [
    'google', 'gmail', 'mail', 'email', 'inbox', 'calendar', 'schedule', 'event',
    'drive', 'docs', 'sheets', 'slides', 'tasks', 'todo', 'contacts', 'forms', 'youtube',
    'جوجل', 'ايميل', 'جيميل', 'تقويم', 'موعد', 'درايف', 'شيت', 'مهام', 'جهات الاتصال', 'يوتيوب',
  ],
  tools: [
    gmailTool,
    calendarTool,
    tasksTool,
    driveTool,
    docsSheetsSlidesTool,
    extraGoogleTool,
    genericGoogleTool,
    oauthSetupTool,
  ],
  handler: async (toolName, args) => {
    if (toolName === 'google_oauth_setup') {
      if (args.action === 'check_scopes') {
        try {
          const { scope } = await getAccessToken(true);
          return { connected: true, activeScopes: scope.split(' ') };
        } catch (err: any) {
          return { connected: false, error: err.message };
        }
      }

      if (args.action === 'start_consent') {
        const { clientId, clientSecret } = getOAuthCredentials();
        if (!clientId || !clientSecret) return { error: 'Missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET.' };
        const redirectUri = 'http://127.0.0.1:4199/oauth2callback';
        // CSRF guard: the callback must echo the state we generated, otherwise a
        // page could hand Carbon an attacker's authorization code.
        const oauthState = crypto.randomBytes(16).toString('hex');
        const authUrl =
          `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(clientId)}` +
          `&redirect_uri=${encodeURIComponent(redirectUri)}` +
          `&response_type=code&access_type=offline&prompt=consent` +
          `&state=${oauthState}` +
          `&scope=${encodeURIComponent(ALL_FREE_SCOPES)}`;

        const srv = http.createServer(async (req, res) => {
          if (!req.url?.startsWith('/oauth2callback')) {
            res.end('Waiting for Google callback...');
            return;
          }
          const u = new URL(req.url, 'http://127.0.0.1:4199');
          if (u.searchParams.get('state') !== oauthState) {
            res.statusCode = 400;
            res.end('Authorization failed: state mismatch.');
            srv.close();
            return;
          }
          const code = u.searchParams.get('code');
          if (!code) {
            res.end('Authorization failed: missing code.');
            srv.close();
            return;
          }
          const tokResp = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              code,
              client_id: clientId,
              client_secret: clientSecret,
              redirect_uri: redirectUri,
              grant_type: 'authorization_code',
            }),
          });
          const tokData = (await tokResp.json()) as any;
          if (tokData.refresh_token) {
            VaultManager.getInstance().setService('google_workspace', {
              keys: { client_id: clientId, client_secret: clientSecret, refresh_token: tokData.refresh_token },
              meta: { scope: String(tokData.scope || '') },
            });
            cachedToken = null;
            res.end('Carbon Google Workspace authorization complete! You can close this tab.');
          } else {
            res.end(`Token exchange failed: ${JSON.stringify(tokData)}`);
          }
          srv.close();
        });

        const timeout = setTimeout(() => { try { srv.close(); } catch {} }, 180_000);
        srv.on('error', (err) => {
          clearTimeout(timeout);
          console.warn('[GoogleOAuth] Local callback server error:', err.message);
        });
        srv.on('close', () => clearTimeout(timeout));
        srv.listen(4199, '127.0.0.1');
        if (process.platform === 'win32') {
          spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', `Start-Process '${authUrl}'`], {
            stdio: 'ignore',
            windowsHide: true,
          });
        }
        return { success: true, message: 'Opened Google OAuth consent screen for all free Workspace services.', authUrl };
      }
    }

    if (toolName === 'google_gmail') {
      const action = String(args.action);
      if (action === 'list') {
        const q = encodeURIComponent(String(args.query || ''));
        const max = Number(args.max_results) || 10;
        const listRes = await googleFetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${max}&q=${q}`);
        if (!listRes.ok) return listRes;
        const msgs = (listRes.data.messages || []).slice(0, 8);
        const summaries = await Promise.all(
          msgs.map(async (m: any) => {
            const detail = await googleFetch(
              `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`
            );
            const headers: Record<string, string> = {};
            for (const h of detail.data?.payload?.headers || []) headers[h.name] = h.value;
            return { id: m.id, snippet: detail.data?.snippet, ...headers };
          })
        );
        return { ok: true, count: summaries.length, messages: summaries };
      }
      if (action === 'read') {
        return await googleFetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${args.message_id}?format=full`);
      }
      if (action === 'send') {
        const raw = encodeRawEmail(String(args.to || ''), String(args.subject || ''), String(args.body || ''));
        return await googleFetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
          method: 'POST',
          body: JSON.stringify({ raw }),
        });
      }
      if (action === 'draft') {
        const raw = encodeRawEmail(String(args.to || ''), String(args.subject || ''), String(args.body || ''));
        return await googleFetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
          method: 'POST',
          body: JSON.stringify({ message: { raw } }),
        });
      }
      if (action === 'trash') {
        return await googleFetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${args.message_id}/trash`, {
          method: 'POST',
        });
      }
    }

    if (toolName === 'google_calendar') {
      const calId = encodeURIComponent(String(args.calendar_id || 'primary'));
      const action = String(args.action);
      if (action === 'list_calendars') {
        return await googleFetch('https://www.googleapis.com/calendar/v3/users/me/calendarList');
      }
      if (action === 'list_events') {
        const tMin = encodeURIComponent(String(args.time_min || new Date().toISOString()));
        const max = Number(args.max_results) || 15;
        const extra = args.time_max ? `&timeMax=${encodeURIComponent(String(args.time_max))}` : '';
        return await googleFetch(
          `https://www.googleapis.com/calendar/v3/calendars/${calId}/events?singleEvents=true&orderBy=startTime&timeMin=${tMin}&maxResults=${max}${extra}`
        );
      }
      if (action === 'create_event') {
        return await googleFetch(`https://www.googleapis.com/calendar/v3/calendars/${calId}/events`, {
          method: 'POST',
          body: JSON.stringify({
            summary: args.summary,
            description: args.description,
            start: { dateTime: args.start_iso },
            end: { dateTime: args.end_iso },
          }),
        });
      }
      if (action === 'delete_event') {
        return await googleFetch(`https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${args.event_id}`, {
          method: 'DELETE',
        });
      }
    }

    if (toolName === 'google_tasks') {
      const listId = encodeURIComponent(String(args.tasklist_id || '@default'));
      const action = String(args.action);
      if (action === 'list_lists') {
        return await googleFetch('https://tasks.googleapis.com/tasks/v1/users/@me/lists');
      }
      if (action === 'list_tasks') {
        return await googleFetch(`https://tasks.googleapis.com/tasks/v1/lists/${listId}/tasks?showCompleted=true&maxResults=40`);
      }
      if (action === 'create_task') {
        return await googleFetch(`https://tasks.googleapis.com/tasks/v1/lists/${listId}/tasks`, {
          method: 'POST',
          body: JSON.stringify({ title: args.title, notes: args.notes, due: args.due_iso }),
        });
      }
      if (action === 'complete_task') {
        return await googleFetch(`https://tasks.googleapis.com/tasks/v1/lists/${listId}/tasks/${args.task_id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'completed' }),
        });
      }
      if (action === 'delete_task') {
        return await googleFetch(`https://tasks.googleapis.com/tasks/v1/lists/${listId}/tasks/${args.task_id}`, {
          method: 'DELETE',
        });
      }
    }

    if (toolName === 'google_drive') {
      const action = String(args.action);
      if (action === 'list') {
        const q = args.query ? `&q=${encodeURIComponent(String(args.query))}` : '';
        const sz = Number(args.page_size) || 20;
        return await googleFetch(
          `https://www.googleapis.com/drive/v3/files?pageSize=${sz}&fields=files(id,name,mimeType,modifiedTime,webViewLink)${q}`
        );
      }
      if (action === 'read_text') {
        return await googleFetch(`https://www.googleapis.com/drive/v3/files/${args.file_id}/export?mimeType=text/plain`);
      }
      if (action === 'create_folder') {
        return await googleFetch('https://www.googleapis.com/drive/v3/files', {
          method: 'POST',
          body: JSON.stringify({ name: args.name || 'Carbon Folder', mimeType: 'application/vnd.google-apps.folder' }),
        });
      }
      if (action === 'delete') {
        return await googleFetch(`https://www.googleapis.com/drive/v3/files/${args.file_id}`, { method: 'DELETE' });
      }
    }

    if (toolName === 'google_docs_sheets_slides') {
      const svc = String(args.service);
      const act = String(args.action);
      if (svc === 'docs') {
        if (act === 'get') return await googleFetch(`https://docs.googleapis.com/v1/documents/${args.id}`);
        if (act === 'create') {
          return await googleFetch('https://docs.googleapis.com/v1/documents', {
            method: 'POST',
            body: JSON.stringify({ title: args.title || 'Untitled Carbon Doc' }),
          });
        }
        if (act === 'batch_update') {
          return await googleFetch(`https://docs.googleapis.com/v1/documents/${args.id}:batchUpdate`, {
            method: 'POST',
            body: JSON.stringify({ requests: args.requests || [] }),
          });
        }
      }
      if (svc === 'sheets') {
        if (act === 'get') {
          const r = args.range ? `/values/${encodeURIComponent(String(args.range))}` : '';
          return await googleFetch(`https://sheets.googleapis.com/v4/spreadsheets/${args.id}${r}`);
        }
        if (act === 'create') {
          return await googleFetch('https://sheets.googleapis.com/v4/spreadsheets', {
            method: 'POST',
            body: JSON.stringify({ properties: { title: args.title || 'Carbon Sheet' } }),
          });
        }
        if (act === 'append_sheet_row') {
          const range = encodeURIComponent(String(args.range || 'Sheet1!A1'));
          return await googleFetch(
            `https://sheets.googleapis.com/v4/spreadsheets/${args.id}/values/${range}:append?valueInputOption=USER_ENTERED`,
            { method: 'POST', body: JSON.stringify({ values: args.values || [] }) }
          );
        }
      }
      if (svc === 'slides') {
        if (act === 'get') return await googleFetch(`https://slides.googleapis.com/v1/presentations/${args.id}`);
        if (act === 'create') {
          return await googleFetch('https://slides.googleapis.com/v1/presentations', {
            method: 'POST',
            body: JSON.stringify({ title: args.title || 'Carbon Deck' }),
          });
        }
        if (act === 'batch_update') {
          return await googleFetch(`https://slides.googleapis.com/v1/presentations/${args.id}:batchUpdate`, {
            method: 'POST',
            body: JSON.stringify({ requests: args.requests || [] }),
          });
        }
      }
    }

    if (toolName === 'google_contacts_forms_youtube') {
      const svc = String(args.service);
      const act = String(args.action);
      if (svc === 'contacts') {
        if (act === 'list') {
          return await googleFetch('https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers&pageSize=30');
        }
        if (act === 'search') {
          return await googleFetch(`https://people.googleapis.com/v1/people:searchContacts?query=${encodeURIComponent(String(args.query || ''))}&readMask=names,emailAddresses,phoneNumbers`);
        }
        if (act === 'create') {
          return await googleFetch('https://people.googleapis.com/v1/people:createContact', {
            method: 'POST',
            body: JSON.stringify({
              names: [{ givenName: args.name || '' }],
              emailAddresses: args.email ? [{ value: args.email }] : [],
              phoneNumbers: args.phone ? [{ value: args.phone }] : [],
            }),
          });
        }
      }
      if (svc === 'forms') {
        if (act === 'get') return await googleFetch(`https://forms.googleapis.com/v1/forms/${args.id}`);
        if (act === 'responses') return await googleFetch(`https://forms.googleapis.com/v1/forms/${args.id}/responses`);
      }
      if (svc === 'youtube') {
        if (act === 'search') {
          return await googleFetch(`https://youtube.googleapis.com/youtube/v3/search?part=snippet&maxResults=10&q=${encodeURIComponent(String(args.query || ''))}`);
        }
        if (act === 'playlists') {
          return await googleFetch('https://youtube.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&mine=true&maxResults=25');
        }
        if (act === 'liked') {
          return await googleFetch('https://youtube.googleapis.com/youtube/v3/videos?part=snippet&myRating=like&maxResults=20');
        }
      }
    }

    if (toolName === 'google_api_request') {
      let url: URL;
      try {
        // The OAuth bearer token is injected below, so the host is pinned to Google.
        url = assertGoogleApiUrl(String(args.url || ''));
      } catch (err: any) {
        return { error: err.message, blocked: true };
      }
      return await googleFetch(url.toString(), {
        method: String(args.method || 'GET').toUpperCase(),
        body: args.body ? JSON.stringify(args.body) : undefined,
      });
    }

    return { error: `Unknown Google tool: ${toolName}` };
  },
};

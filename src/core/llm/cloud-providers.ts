import { VaultManager } from '../security/vault.js';

export interface CloudChatRequest {
  provider: string;
  prompt: string;
  model?: string;
  systemPrompt?: string;
  temperature?: number;
  useGoogleSearch?: boolean;
  messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
}

export interface CloudChatResponse {
  ok: boolean;
  provider: string;
  model: string;
  content: string;
  latencyMs: number;
  error?: string;
}

const DEFAULT_MODELS: Record<string, string> = {
  groq: 'openai/gpt-oss-120b',
  openrouter: 'openrouter/free',
  google_ai_studio: 'gemini-flash-lite-latest',
  nvidia_nim: 'mistralai/mistral-large-4-1t-a52b',
  llm7: 'default',
  agens: 'gpt-4o-mini',
  xkiro: 'gpt-4o-mini',
  freellm: 'default',
  apinex: 'default',
};

function normalizeProvider(name: string): string {
  const n = name.toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (n === 'gemini' || n === 'google' || n === 'aistudio') return 'google_ai_studio';
  if (n === 'nvidia' || n === 'nim') return 'nvidia_nim';
  return n;
}

/**
 * Multi-Provider Cloud LLM Router backed by AES-256 Vault key rotation & failover.
 */
export class CloudLLMRouter {
  private static instance: CloudLLMRouter;
  private vault = VaultManager.getInstance();

  public static getInstance(): CloudLLMRouter {
    if (!CloudLLMRouter.instance) {
      CloudLLMRouter.instance = new CloudLLMRouter();
    }
    return CloudLLMRouter.instance;
  }

  public listAvailableProviders(): Array<{ provider: string; accounts: number; defaultModel: string }> {
    const known = Object.keys(DEFAULT_MODELS);
    return known
      .map((p) => ({
        provider: p,
        accounts: this.vault.getAllAccounts(p).length,
        defaultModel: DEFAULT_MODELS[p],
      }))
      .filter((x) => x.accounts > 0);
  }

  public async chat(req: CloudChatRequest): Promise<CloudChatResponse> {
    const start = Date.now();
    const provider = normalizeProvider(req.provider);
    const model = req.model || DEFAULT_MODELS[provider] || 'default';
    const keys = this.vault.getAllAccounts(provider);

    if (keys.length === 0) {
      return {
        ok: false,
        provider,
        model,
        content: '',
        latencyMs: Date.now() - start,
        error: `No credentials stored in Vault for provider "${provider}".`,
      };
    }

    // Start from rotated index and fail over across up to 3 accounts on transient/rate-limit errors
    const firstKey = this.vault.getNextRotatedKey(provider) || keys[0];
    const startIdx = Math.max(0, keys.indexOf(firstKey));
    const maxTries = Math.min(3, keys.length);
    let lastError = 'Unknown error';

    for (let attempt = 0; attempt < maxTries; attempt++) {
      const apiKey = keys[(startIdx + attempt) % keys.length];
      try {
        const content =
          provider === 'google_ai_studio'
            ? await this.callGemini(apiKey, model, req)
            : await this.callOpenAICompat(provider, apiKey, model, req);

        return {
          ok: true,
          provider,
          model,
          content,
          latencyMs: Date.now() - start,
        };
      } catch (err: any) {
        lastError = err.message || String(err);
        // Fail over on auth/rate-limit errors; stop immediately only on clear client schema error
        if (lastError.includes('(400)') && !lastError.toLowerCase().includes('key')) {
          break;
        }
      }
    }

    return {
      ok: false,
      provider,
      model,
      content: '',
      latencyMs: Date.now() - start,
      error: lastError,
    };
  }

  private async callGemini(apiKey: string, model: string, req: CloudChatRequest): Promise<string> {
    const base =
      this.vault.getService('google_ai_studio')?.baseUrl ||
      'https://generativelanguage.googleapis.com/v1beta';
    const url = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const contents = req.messages
      ? req.messages
          .filter((m) => m.role !== 'system')
          .map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          }))
      : [{ role: 'user', parts: [{ text: req.prompt }] }];

    const body: Record<string, any> = {
      contents,
      generationConfig: {
        temperature: req.temperature ?? 0.4,
      },
    };

    const sysMsg = req.systemPrompt || req.messages?.find((m) => m.role === 'system')?.content;
    if (sysMsg) {
      body.systemInstruction = { parts: [{ text: sysMsg }] };
    }
    if (req.useGoogleSearch) {
      body.tools = [{ google_search: {} }];
    }

    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });

    const data = (await resp.json().catch(() => ({}))) as any;
    if (!resp.ok) {
      throw new Error(`Gemini HTTP (${resp.status}): ${JSON.stringify(data.error || data)}`);
    }
    const parts = data?.candidates?.[0]?.content?.parts || [];
    return parts.map((p: any) => p.text || '').join('').trim();
  }

  private async callOpenAICompat(
    provider: string,
    apiKey: string,
    model: string,
    req: CloudChatRequest
  ): Promise<string> {
    const entry = this.vault.getService(provider);
    const base = (entry?.baseUrl || '').replace(/\/+$/, '');
    if (!base) {
      throw new Error(`No baseUrl registered for provider "${provider}".`);
    }

    const messages: Array<{ role: string; content: string }> = req.messages
      ? [...req.messages]
      : [
          ...(req.systemPrompt ? [{ role: 'system', content: req.systemPrompt }] : []),
          { role: 'user', content: req.prompt },
        ];

    const resp = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: req.temperature ?? 0.4,
      }),
      signal: AbortSignal.timeout(30000),
    });

    const text = await resp.text();
    let data: any = {};
    try {
      data = JSON.parse(text);
    } catch {}
    if (!resp.ok) {
      throw new Error(`${provider} HTTP (${resp.status}): ${data?.error?.message || text.slice(0, 220)}`);
    }
    return String(data?.choices?.[0]?.message?.content || '').trim();
  }
}

import { useCallback, useEffect, useState } from "react";
import { Badge, GlassButton, Icon, ToggleSwitch } from "@carbon/ui";
import { KeyRows } from "./KeyRows";
import {
  apiClient,
  type BrainProviderView,
  type BrainTestResult,
  type McpServerView,
  type ServiceView,
} from "../api";
import { useApp } from "../store";
import { useI18n } from "../i18n";

const isSecret = (name: string): boolean => /key|token|secret|password/i.test(name);

/** "1 keys" reads like a bug; the singular nouns are not worth a key per locale. */
const countLabel = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

/**
 * Brain panel: every LLM provider Carbon can think through, its key pool, its
 * live model catalog and a real "test" button that performs a completion.
 */
export function BrainPanel() {
  const { t } = useI18n();
  const setToast = useApp((s) => s.setToast);
  const [providers, setProviders] = useState<BrainProviderView[]>([]);
  const [chain, setChain] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, { baseUrl?: string; models?: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string }>>({});

  const load = useCallback(async () => {
    const data = await apiClient.brain();
    setProviders(data.providers);
    setChain(data.chain);
  }, []);

  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  const toggle = async (provider: BrainProviderView, enabled: boolean): Promise<void> => {
    try {
      const data = await apiClient.patchBrain([{ id: provider.id, enabled }]);
      setProviders(data.providers);
      setChain(data.chain);
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    }
  };

  /** Providers run in priority order; the arrows rewrite the whole priority list. */
  const ordered = [...providers].sort((a, b) => a.priority - b.priority);
  const providerIndex = (id: string): number => ordered.findIndex((provider) => provider.id === id);

  const moveProvider = async (provider: BrainProviderView, direction: -1 | 1): Promise<void> => {
    const from = providerIndex(provider.id);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= ordered.length) return;
    const next = [...ordered];
    const [moved] = next.splice(from, 1);
    if (!moved) return;
    next.splice(to, 0, moved);
    setBusy(provider.id);
    try {
      const data = await apiClient.patchBrain(next.map((item, index) => ({ id: item.id, priority: (index + 1) * 10 })));
      setProviders(data.providers);
      setChain(data.chain);
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  /** One key edit at a time; the array order is the priority Carbon tries. */
  const editKeys = async (
    provider: BrainProviderView,
    change: { keyMove?: { from: number; to: number }; keyRemove?: number; keyAdd?: string },
  ): Promise<void> => {
    setBusy(provider.id);
    try {
      const data = await apiClient.patchBrain([{ id: provider.id, ...change }]);
      setProviders(data.providers);
      setChain(data.chain);
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const save = async (provider: BrainProviderView): Promise<void> => {
    const entry = draft[provider.id] ?? {};
    const patch: { id: string; baseUrl?: string; models?: string[] } = { id: provider.id };
    if (entry.baseUrl !== undefined) patch.baseUrl = entry.baseUrl.trim();
    if (entry.models !== undefined) {
      patch.models = entry.models
        .split(/[,\n]/)
        .map((model) => model.trim())
        .filter(Boolean);
    }
    try {
      const data = await apiClient.patchBrain([patch]);
      setProviders(data.providers);
      setChain(data.chain);
      setDraft((current) => ({ ...current, [provider.id]: {} }));
      setOpen(null);
      setToast(t("saved"));
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    }
  };

  const test = async (provider: BrainProviderView): Promise<void> => {
    setBusy(provider.id);
    try {
      const result = (await apiClient.testBrain(provider.id)) as BrainTestResult;
      setResults((current) => ({
        ...current,
        [provider.id]: {
          ok: result.ok,
          text: result.ok
            ? `${t("brainTestOk")} · ${result.model} · ${result.latencyMs}ms`
            : `${t("brainTestFail")} · ${result.error ?? ""}`,
        },
      }));
    } catch (error) {
      setResults((current) => ({
        ...current,
        [provider.id]: { ok: false, text: error instanceof Error ? error.message : String(error) },
      }));
    } finally {
      setBusy(null);
    }
  };

  const testAll = async (): Promise<void> => {
    setBusy("all");
    try {
      const response = (await apiClient.testBrain()) as { results?: BrainTestResult[] };
      const next: Record<string, { ok: boolean; text: string }> = {};
      for (const result of response.results ?? []) {
        const key = result.provider;
        next[key] = {
          ok: result.ok,
          text: result.ok
            ? `${t("brainTestOk")} · ${result.model} · ${result.latencyMs}ms`
            : `${t("brainTestFail")} · ${(result.error ?? "").slice(0, 100)}`,
        };
      }
      const byLabel: Record<string, { ok: boolean; text: string }> = {};
      for (const provider of providers) {
        if (next[provider.label]) byLabel[provider.id] = next[provider.label]!;
      }
      setResults(byLabel);
    } finally {
      setBusy(null);
    }
  };

  const sync = async (): Promise<void> => {
    setBusy("sync");
    try {
      const response = await apiClient.syncBrain();
      setProviders(response.providers);
      const ok = response.results.filter((item) => item.ok).length;
      setToast(`${ok}/${response.results.length} ${t("providerModels")}`);
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="conn-panel">
      <div className="conn-toolbar">
        <span className="hint">
          {t("chainLabel")}: {chain.length > 0 ? chain.join(" → ") : t("noProviders")}
        </span>
        <span className="spacer" />
        <GlassButton onClick={() => void testAll()} disabled={busy !== null}>
          {busy === "all" ? t("loading") : t("testAll")}
        </GlassButton>
        <GlassButton onClick={() => void sync()} disabled={busy !== null}>
          {busy === "sync" ? t("loading") : t("syncModels")}
        </GlassButton>
      </div>

      {providers.map((provider) => (
        <div className="conn-row" key={provider.id}>
          <div className="conn-head">
            <strong>{provider.label}</strong>
            <Badge tone={provider.ready ? "ok" : provider.enabled ? "warn" : "neutral"}>
              {provider.ready ? t("configured") : provider.problem || t("notConfigured")}
            </Badge>
            <span className="hint">
              {countLabel(provider.keyCount, "key", t("providerKeys"))} ·{" "}
              {countLabel(provider.models.length, "model", t("providerModels"))}
            </span>
            <span className="spacer" />
            <button
              type="button"
              className="icon-button"
              disabled={busy !== null || providerIndex(provider.id) <= 0}
              onClick={() => void moveProvider(provider, -1)}
              aria-label={`${provider.label} ↑`}
            >
              ↑
            </button>
            <button
              type="button"
              className="icon-button"
              disabled={busy !== null || providerIndex(provider.id) >= providers.length - 1}
              onClick={() => void moveProvider(provider, 1)}
              aria-label={`${provider.label} ↓`}
            >
              ↓
            </button>
            <GlassButton onClick={() => void test(provider)} disabled={busy !== null || !provider.keyCount}>
              {busy === provider.id ? "…" : t("test")}
            </GlassButton>
            <ToggleSwitch
              label={provider.label}
              checked={provider.enabled}
              onChange={(enabled) => void toggle(provider, enabled)}
            />
            <button
              type="button"
              className="icon-button"
              onClick={() => setOpen(open === provider.id ? null : provider.id)}
              aria-label={t("edit")}
            >
              <Icon name="pencil" size={12} />
            </button>
          </div>
          {results[provider.id] ? (
            <p className={`tiny conn-result ${results[provider.id]!.ok ? "is-ok" : "is-bad"}`}>
              {results[provider.id]!.text}
            </p>
          ) : null}
          {open === provider.id ? (
            <div className="conn-fields">
              <div className="field">
                <label>{t("baseUrl")}</label>
                <input
                  className="text-input"
                  defaultValue={provider.baseUrl}
                  placeholder="https://api.example.com/v1"
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      [provider.id]: { ...current[provider.id], baseUrl: event.target.value },
                    }))
                  }
                />
              </div>
              <div className="field">
                <label>{t("models")}</label>
                <input
                  className="text-input"
                  defaultValue={provider.models.join(", ")}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      [provider.id]: { ...current[provider.id], models: event.target.value },
                    }))
                  }
                />
              </div>
              <div className="field">
                <label>{t("apiKey")}</label>
                <KeyRows
                  items={provider.maskedKeys ?? []}
                  onMove={(from, to) => void editKeys(provider, { keyMove: { from, to } })}
                  onRemove={(index) => void editKeys(provider, { keyRemove: index })}
                  onAdd={(key) => void editKeys(provider, { keyAdd: key })}
                />
                <span className="hint">{t("keysOrderHint")}</span>
              </div>
              <div className="row-inline">
                <GlassButton variant="primary" onClick={() => void save(provider)}>
                  {t("save")}
                </GlassButton>
              </div>
            </div>
          ) : null}
        </div>
      ))}
      {providers.length === 0 ? <p className="hint">{t("noProviders")}</p> : null}
    </div>
  );
}

/** MCP panel: servers discovered from Claude Code / Codex / Antigravity, plus the
 *  button that registers Carbon inside each of those apps. */
export function McpPanel() {
  const { t } = useI18n();
  const setToast = useApp((s) => s.setToast);
  const [servers, setServers] = useState<McpServerView[]>([]);
  const [tools, setTools] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const data = await apiClient.mcp();
    setServers(data.servers);
    setTools(data.tools);
  }, []);

  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  const link = async (target: "claude" | "codex" | "antigravity"): Promise<void> => {
    setBusy(target);
    try {
      const result = await apiClient.linkMcp(target);
      setToast(result.message);
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (server: McpServerView): Promise<void> => {
    setBusy(server.name);
    try {
      const data = server.connected
        ? await apiClient.disconnectMcp(server.name)
        : await apiClient.connectMcp(server.name);
      setServers(data.servers);
      setTools(data.tools);
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
      await load().catch(() => undefined);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="conn-panel">
      <div className="conn-toolbar">
        <span className="hint">
          {servers.length} MCP · {tools} {t("toolsCount")}
        </span>
        <span className="spacer" />
        <GlassButton onClick={() => void link("claude")} disabled={busy !== null}>
          {busy === "claude" ? "…" : t("linkClaude")}
        </GlassButton>
        <GlassButton onClick={() => void link("codex")} disabled={busy !== null}>
          {busy === "codex" ? "…" : t("linkCodex")}
        </GlassButton>
        <GlassButton onClick={() => void link("antigravity")} disabled={busy !== null}>
          {busy === "antigravity" ? "…" : t("linkAntigravity")}
        </GlassButton>
      </div>

      {servers.map((server) => (
        <div className="conn-row" key={server.name}>
          <div className="conn-head">
            <strong>{server.name}</strong>
            <Badge tone={server.connected ? "ok" : "neutral"}>{server.source}</Badge>
            <span className="hint">
              {server.connected ? `${server.tools.length} ${t("toolsCount")}` : server.transport}
            </span>
            <span className="spacer" />
            <GlassButton onClick={() => void toggle(server)} disabled={busy !== null}>
              {server.connected ? t("disconnect") : t("connect")}
            </GlassButton>
          </div>
          {server.error ? <p className="tiny conn-result is-bad">{server.error}</p> : null}
          {server.connected && server.tools.length > 0 ? (
            <p className="tiny hint mono">{server.tools.join(" · ")}</p>
          ) : null}
        </div>
      ))}
      {servers.length === 0 ? <p className="hint">{t("noMcpServers")}</p> : null}
    </div>
  );
}

/** Services panel: real keys for n8n, Supabase, Linear, GitHub, Telegram, ElevenLabs. */
export function ServicesPanel() {
  const { t } = useI18n();
  const setToast = useApp((s) => s.setToast);
  const [services, setServices] = useState<ServiceView[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, Record<string, string>>>({});
  const [results, setResults] = useState<Record<string, { ok: boolean; message: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const data = await apiClient.services();
    setServices(data.services);
  }, []);

  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  const save = async (service: ServiceView): Promise<void> => {
    const fields = edits[service.id] ?? {};
    if (Object.keys(fields).length === 0) {
      setOpen(null);
      return;
    }
    setBusy(service.id);
    try {
      const data = await apiClient.patchServices({ [service.id]: fields });
      setServices(data.services);
      setEdits((current) => ({ ...current, [service.id]: {} }));
      setOpen(null);
      setToast(t("saved"));
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const test = async (service: ServiceView): Promise<void> => {
    setBusy(service.id);
    try {
      const result = await apiClient.testService(service.id);
      setResults((current) => ({ ...current, [service.id]: result }));
    } catch (error) {
      setResults((current) => ({
        ...current,
        [service.id]: { ok: false, message: error instanceof Error ? error.message : String(error) },
      }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="conn-panel">
      {services.map((service) => (
        <div className="conn-row" key={service.id}>
          <div className="conn-head">
            <strong>{service.label}</strong>
            <Badge tone={service.configured ? "ok" : "warn"}>
              {service.configured ? t("configured") : t("notConfigured")}
            </Badge>
            <span className="hint">{service.hint}</span>
            <span className="spacer" />
            <GlassButton onClick={() => void test(service)} disabled={busy !== null}>
              {busy === service.id ? "…" : t("test")}
            </GlassButton>
            <button
              type="button"
              className="icon-button"
              onClick={() => setOpen(open === service.id ? null : service.id)}
              aria-label={t("edit")}
            >
              <Icon name="pencil" size={12} />
            </button>
          </div>
          {results[service.id] ? (
            <p className={`tiny conn-result ${results[service.id]!.ok ? "is-ok" : "is-bad"}`}>
              {results[service.id]!.message}
            </p>
          ) : null}
          {open === service.id ? (
            <div className="conn-fields">
              {service.fields.map((field) => (
                <div className="field" key={field.name}>
                  <label>
                    {field.name}
                    {field.set ? <span className="hint"> · {t("configured")}</span> : null}
                  </label>
                  <input
                    className="text-input"
                    type={isSecret(field.name) ? "password" : "text"}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={field.set ? "•••" : ""}
                    onChange={(event) =>
                      setEdits((current) => ({
                        ...current,
                        [service.id]: { ...current[service.id], [field.name]: event.target.value },
                      }))
                    }
                  />
                </div>
              ))}
              <div className="row-inline">
                <GlassButton variant="primary" onClick={() => void save(service)}>
                  {t("save")}
                </GlassButton>
              </div>
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

import { useEffect, useState, type ReactNode } from "react";
import { CLOUD_PRESETS, LOCALES, cloudPreset, type Locale, type PermissionMode, type Theme } from "@carbon/protocol";
import {
  GlassButton,
  Group,
  GroupedList,
  Icon,
  PrismSelect,
  RangeInput,
  Row,
  SegmentedControl,
  ToggleSwitch,
} from "@carbon/ui";
import QRCode from "qrcode";
import { apiClient, type RemoteStatus, type ServiceStatus, type SignalView } from "../api";
import { BrainPanel, McpPanel, ServicesPanel } from "../components/Connections";
import { KeyRows } from "../components/KeyRows";
import { useApp } from "../store";
import { useI18n } from "../i18n";
import { speechVoice, type ReplyLanguage, type VoicePreset } from "../voices";

/** `gsk_53K1…OUZ` — keys stay readable enough to tell apart, never whole. */
const maskKey = (key: string): string =>
  key.length <= 10 ? `…${key.slice(-3)}` : `${key.slice(0, 6)}…${key.slice(-4)}`;

const gb = (bytes: number): string => `${(bytes / 1024 ** 3).toFixed(1)} GB`;

/** `needs_token` reads like a machine enum; the row should read like a status. */
const statusLabel = (status?: string): string =>
  status ? `${status.charAt(0).toUpperCase()}${status.slice(1).replace(/_/g, " ")}` : "Stopped";

function KnowledgePanel() {
  const { t } = useI18n();
  const workspaceId = useApp((s) => s.workspaces[0]?.id);
  const [docs, setDocs] = useState<Array<{ source: string; chunks: number }>>([]);
  const [busy, setBusy] = useState(false);
  const [pageUrl, setPageUrl] = useState("");
  const [status, setStatus] = useState("");

  const load = (): void => {
    if (!workspaceId) return;
    void apiClient
      .knowledge(workspaceId)
      .then((data) => setDocs(data.docs))
      .catch(() => setDocs([]));
  };

  useEffect(load, [workspaceId]);

  const clear = async (): Promise<void> => {
    if (!workspaceId) return;
    setBusy(true);
    try {
      await apiClient.clearKnowledge(workspaceId);
      load();
    } finally {
      setBusy(false);
    }
  };

  const addPage = async (): Promise<void> => {
    const url = pageUrl.trim();
    if (!workspaceId || !url || busy) return;
    setBusy(true);
    setStatus("");
    try {
      const result = await apiClient.ingestUrl(workspaceId, url);
      setPageUrl("");
      setStatus(`${result.title || result.source} · ${result.chunks}`);
      load();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (source: string): Promise<void> => {
    if (!workspaceId) return;
    await apiClient.removeKnowledgeDoc(workspaceId, source).catch(() => undefined);
    // The last ingest message describes a row that is now gone.
    setStatus("");
    load();
  };

  return (
    <>
      {docs.length === 0 ? <p className="hint">{t("noKnowledge")}</p> : null}
      {docs.map((doc) => (
        <Row key={doc.source} label={doc.source} detail={`${doc.chunks} ${doc.chunks === 1 ? "chunk" : t("chunks")}`} icon="book">
          <button type="button" className="icon-button" onClick={() => void remove(doc.source)} aria-label={t("remove")}>
            <Icon name="close" size={12} />
          </button>
        </Row>
      ))}
      <div className="row-inline">
        <input
          className="text-input"
          value={pageUrl}
          placeholder="https://example.com/article"
          onChange={(event) => setPageUrl(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void addPage();
          }}
          aria-label={t("indexPage")}
        />
        <GlassButton variant="primary" onClick={() => void addPage()} disabled={busy || !pageUrl.trim()}>
          {busy ? "…" : t("indexPage")}
        </GlassButton>
        <GlassButton variant="ghost" onClick={() => void clear()} disabled={busy || docs.length === 0}>
          {t("clear")}
        </GlassButton>
      </div>
      {status ? <p className="tiny muted">{status}</p> : null}
    </>
  );
}

/**
 * A channel is a closed row until you open it: name, status and its switch stay
 * visible, its token fields and actions appear on demand.
 */
function ChannelBlock({
  title,
  status,
  enabled,
  onEnabled,
  children,
}: {
  title: string;
  status: string;
  enabled: boolean;
  onEnabled: (enabled: boolean) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className={`channel ${open ? "is-open" : ""}`}>
      <div className="channel-head">
        <button
          type="button"
          className="channel-toggle"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <span className="row-icon">
            <Icon name="globe" size={17} />
          </span>
          <span className="row-text">
            <span className="row-label">{title}</span>
            <span className="row-detail">{status}</span>
          </span>
          <Icon name="chevronDown" size={15} className="group-chevron" />
        </button>
        <ToggleSwitch label={title} checked={enabled} onChange={onEnabled} />
      </div>
      {open ? <div className="channel-body">{children}</div> : null}
    </div>
  );
}

/** What the watcher recorded, plus the two switches that decide whether it runs
 *  and whether it may speak first. */
function WatcherPanel() {
  const { t } = useI18n();
  const settings = useApp((s) => s.settings);
  const patchSettings = useApp((s) => s.patchSettings);
  const [signals, setSignals] = useState<SignalView[]>([]);

  useEffect(() => {
    void apiClient.watcher().then((result) => setSignals(result.signals)).catch(() => setSignals([]));
  }, [settings?.watcher.enabled]);

  return (
    <>
      <Row label={t("watcherEnable")} detail={t("watcherEnableHint")}>
        <ToggleSwitch
          label={t("watcherEnable")}
          checked={settings?.watcher.enabled ?? false}
          onChange={(enabled) => void patchSettings({ watcher: { enabled } })}
        />
      </Row>
      <Row label={t("watcherSpeak")} detail={t("watcherSpeakHint")}>
        <ToggleSwitch
          label={t("watcherSpeak")}
          checked={settings?.watcher.speak ?? false}
          onChange={(speak) => void patchSettings({ watcher: { speak } })}
        />
      </Row>
      {signals.length === 0 ? <p className="hint">{t("watcherEmpty")}</p> : null}
      {signals.slice(0, 8).map((signal) => (
        <p key={signal.id} className="hint">
          <span className="badge">{signal.severity}</span> {signal.note || signal.key} ·{" "}
          {signal.createdAt.slice(5, 16).replace("T", " ")}
        </p>
      ))}
    </>
  );
}

/** Remote control pairs a phone over the local network. The password is verified
 *  by the core and the device secret is only ever stored as a hash there. */
function RemotePanel() {
  const { t } = useI18n();
  const settings = useApp((s) => s.settings);
  const patchSettings = useApp((s) => s.patchSettings);
  const setToast = useApp((s) => s.setToast);
  const [status, setStatus] = useState<RemoteStatus | null>(null);
  const [password, setPassword] = useState("");
  const [qr, setQr] = useState("");
  const [pairUrl, setPairUrl] = useState("");
  const [busy, setBusy] = useState(false);

  const load = (): void => {
    void apiClient.remote().then(setStatus).catch(() => setStatus(null));
  };

  useEffect(load, []);

  const savePassword = async (): Promise<void> => {
    const value = password.trim();
    if (!value || busy) return;
    setBusy(true);
    try {
      setStatus(await apiClient.setRemotePassword(value));
      setPassword("");
      setToast(t("remotePasswordSaved"));
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const showQr = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const pairing = await apiClient.createPairing();
      setPairUrl(pairing.url);
      setQr(await QRCode.toDataURL(pairing.url, { margin: 1, width: 240, color: { dark: "#08111a", light: "#ffffff" } }));
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (): Promise<void> => {
    try {
      const result = await apiClient.revokeDevices();
      load();
      setToast(`${t("remoteRevoked")} (${result.revoked})`);
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <>
      <Row label={t("remoteEnable")} detail={t("remoteEnableHint")}>
        <ToggleSwitch
          label={t("remoteEnable")}
          checked={settings?.remote.enabled ?? false}
          onChange={async (enabled) => {
            await patchSettings({ remote: { enabled } });
            load();
          }}
        />
      </Row>
      <Row label={t("remoteAddress")} detail={status?.url ?? "—"}>
        <span className={`badge ${status?.enabled ? "is-live" : ""}`}>
          {status?.enabled ? t("serviceOnline") : t("serviceOffline")}
        </span>
      </Row>
      <div className="field">
        <label>{t("remotePassword")}</label>
        <div className="project-memory-add">
          <input
            className="text-input"
            type="password"
            value={password}
            placeholder={status?.passwordSet ? t("remotePasswordSet") : t("remotePasswordPlaceholder")}
            onChange={(event) => setPassword(event.target.value)}
          />
          <GlassButton onClick={() => void savePassword()} disabled={busy || !password.trim()}>
            {t("save")}
          </GlassButton>
        </div>
      </div>
      <div className="form-actions">
        <GlassButton variant="primary" onClick={() => void showQr()} disabled={busy || !status?.passwordSet}>
          {t("remoteShowQr")}
        </GlassButton>
        <GlassButton onClick={() => void revoke()} disabled={busy || (status?.devices.length ?? 0) === 0}>
          {t("remoteRevoke")}
        </GlassButton>
      </div>
      {qr ? (
        <div className="remote-pair">
          <img src={qr} alt={t("remoteQrAlt")} width={220} height={220} />
          <div>
            <p className="hint">{t("remoteQrHint")}</p>
            <code dir="ltr">{pairUrl}</code>
          </div>
        </div>
      ) : null}
      {status && status.devices.length > 0 ? (
        <div className="field">
          <label>{t("remoteDevices")}</label>
          {status.devices.map((device) => (
            <p key={device.id} className="hint">
              {device.name} · {device.lastSeenAt.slice(0, 16).replace("T", " ")}
            </p>
          ))}
        </div>
      ) : null}
    </>
  );
}

/** The core is its own process; this shows whether it is reachable and lets the
 *  user keep it alive after the window closes. */
function ServicePanel() {
  const { t } = useI18n();
  const setToast = useApp((s) => s.setToast);
  const [status, setStatus] = useState<ServiceStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void apiClient.service().then(setStatus).catch(() => setStatus(null));
  }, []);

  const toggle = async (enabled: boolean): Promise<void> => {
    setBusy(true);
    try {
      const next = await apiClient.setBackgroundService(enabled);
      setStatus(next);
      setToast(next.message ?? t(enabled ? "serviceBackgroundOn" : "serviceBackgroundOff"));
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Row label={t("serviceRunning")} detail={status ? `pid ${status.pid} · 127.0.0.1:${status.port}` : "—"}>
        <span className={`badge ${status?.running ? "is-live" : ""}`}>
          {status?.running ? t("serviceOnline") : t("serviceOffline")}
        </span>
      </Row>
      <Row label={t("serviceBackground")} detail={t("serviceBackgroundHint")}>
        <ToggleSwitch
          label={t("serviceBackground")}
          checked={status?.background ?? false}
          onChange={(enabled) => void toggle(enabled)}
          disabled={busy}
        />
      </Row>
      <Row label={t("serviceAutostart")} detail={t("serviceAutostartHint")}>
        <span className="badge">{status?.installed ? t("serviceInstalled") : t("serviceNotInstalled")}</span>
      </Row>
    </>
  );
}

/** Memory is an index plus retrieval, so this panel shows what Carbon knows and lets
 *  the user add or delete a fact without going through a conversation. */
function MemoryPanel() {
  const { t } = useI18n();
  const workspaceId = useApp((s) => s.workspaces[0]?.id);
  const settings = useApp((s) => s.settings);
  const patchSettings = useApp((s) => s.patchSettings);
  const setToast = useApp((s) => s.setToast);
  const [rows, setRows] = useState<Array<{ id: string; title: string; content: string }>>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [retrieve, setRetrieve] = useState(settings?.memory.retrieve ?? 5);

  useEffect(() => {
    if (settings) setRetrieve(settings.memory.retrieve);
  }, [settings?.memory.retrieve]);

  const load = (): void => {
    void apiClient
      .memories(workspaceId)
      .then((items) => setRows(items))
      .catch(() => setRows([]));
  };

  useEffect(load, [workspaceId]);

  const add = async (): Promise<void> => {
    const content = draft.trim();
    if (!content || busy) return;
    setBusy(true);
    try {
      await apiClient.addMemory({ workspaceId, content });
      setDraft("");
      load();
      setToast(t("memorySaved"));
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string): Promise<void> => {
    try {
      await apiClient.deleteMemory(id);
      load();
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <>
      <Row label={t("memoryAutoLearn")} detail={t("memoryAutoLearnHint")}>
        <ToggleSwitch
          label={t("memoryAutoLearn")}
          checked={settings?.memory.autoLearn ?? true}
          onChange={(autoLearn) => void patchSettings({ memory: { autoLearn } })}
        />
      </Row>
      <Row label={t("memoryRetrieve")} detail={t("memoryRetrieveHint")}>
        <RangeInput
          value={retrieve}
          min={0}
          max={12}
          step={1}
          onChange={setRetrieve}
          onCommit={() => void patchSettings({ memory: { retrieve } })}
        />
      </Row>
      <div className="field">
        <label>{t("memoryTitle")}</label>
        <div className="project-memory-add">
          <input
            className="text-input"
            value={draft}
            placeholder={t("memoryPlaceholder")}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void add();
              }
            }}
          />
          <GlassButton variant="primary" onClick={() => void add()} disabled={busy || !draft.trim()}>
            {t("add")}
          </GlassButton>
        </div>
      </div>
      {rows.length === 0 ? <p className="hint">{t("memoryEmptyAll")}</p> : null}
      {rows.map((row) => (
        <div className="row" key={row.id}>
          <span className="row-main">
            <span className="row-label">{row.title}</span>
            <span className="row-detail">{row.content}</span>
          </span>
          <button
            type="button"
            className="icon-button"
            onClick={() => void remove(row.id)}
            title={t("delete")}
            aria-label={t("delete")}
          >
            <Icon name="trash" size={14} />
          </button>
        </div>
      ))}
    </>
  );
}

export function Settings() {
  const { t } = useI18n();
  const settings = useApp((s) => s.settings);
  const engineStatus = useApp((s) => s.engineStatus);
  const channels = useApp((s) => s.channels);
  const workspaces = useApp((s) => s.workspaces);
  const patchSettings = useApp((s) => s.patchSettings);
  const refreshEngine = useApp((s) => s.refreshEngine);
  const saveChannel = useApp((s) => s.saveChannel);
  const testChannel = useApp((s) => s.testChannel);
  const setToast = useApp((s) => s.setToast);
  const refresh = useApp((s) => s.refresh);

  const telegram = channels.find((channel) => channel.kind === "telegram");
  const discord = channels.find((channel) => channel.kind === "discord");
  const [mode, setMode] = useState(settings?.engine.mode ?? "auto");
  const [localUrl, setLocalUrl] = useState(settings?.engine.local.url ?? "http://127.0.0.1:11434");
  const [localModel, setLocalModel] = useState(settings?.engine.local.model ?? "");
  const [localGpu, setLocalGpu] = useState<"auto" | "cpu" | "gpu">(settings?.engine.local.gpu ?? "auto");
  const [preset, setPreset] = useState(settings?.engine.cloud.preset ?? "openai");
  const [baseUrl, setBaseUrl] = useState(settings?.engine.cloud.baseUrl ?? "");
  const [cloudModel, setCloudModel] = useState(settings?.engine.cloud.model ?? "");
  const [keysText, setKeysText] = useState((settings?.engine.cloud.keys ?? []).join("\n"));
  const engineKeys = keysText
    .split("\n")
    .map((key) => key.trim())
    .filter(Boolean);
  const [cloudModels, setCloudModels] = useState<string[]>([]);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [temperature, setTemperature] = useState(settings?.engine.temperature ?? 0.4);
  const [glass, setGlass] = useState(settings?.appearance.glass ?? 64);
  const [token, setToken] = useState("");
  const [allowed, setAllowed] = useState("");
  const [channelPermission, setChannelPermission] = useState<PermissionMode>("read-only");
  const [channelWorkspace, setChannelWorkspace] = useState("");
  const [discordToken, setDiscordToken] = useState("");
  const [discordAllowed, setDiscordAllowed] = useState("");
  const [discordPermission, setDiscordPermission] = useState<PermissionMode>("read-only");
  const [discordWorkspace, setDiscordWorkspace] = useState("");
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);

  /** One sample line, so the two personas can be compared before choosing. */
  const playVoice = async (persona: VoicePreset): Promise<void> => {
    if (!settings) return;
    const arabic = settings.voice.replyLanguage === "ar";
    const voice = speechVoice(persona, settings.voice.replyLanguage);
    setPreviewing(true);
    try {
      const response = await fetch(`${settings.voice.kokoroUrl.replace(/\/+$/, "")}/v1/audio/speech`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: "kokoro",
          input: arabic ? t("voicePreviewLine") : "Good evening. I am Carbon, at your service.",
          voice: voice.voice,
          arabic_voice: voice.arabicVoice,
          speed: voice.speed,
          response_format: "mp3",
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`speech ${response.status}`);
      const url = URL.createObjectURL(await response.blob());
      const player = new Audio(url);
      player.onended = () => URL.revokeObjectURL(url);
      await player.play();
    } catch {
      setToast(t("voicePreviewFailed"));
    } finally {
      setPreviewing(false);
    }
  };

  useEffect(() => {
    if (!settings) return;
    setMode(settings.engine.mode);
    setLocalUrl(settings.engine.local.url);
    setLocalModel(settings.engine.local.model);
    setLocalGpu(settings.engine.local.gpu);
    setPreset(settings.engine.cloud.preset);
    setBaseUrl(settings.engine.cloud.baseUrl);
    setCloudModel(settings.engine.cloud.model);
    setKeysText(settings.engine.cloud.keys.join("\n"));
    setTemperature(settings.engine.temperature);
    setGlass(settings.appearance.glass);
  }, [settings]);

  useEffect(() => {
    if (!telegram) return;
    setToken(telegram.config.token ?? "");
    setAllowed(telegram.config.allowedChatIds ?? "");
    setChannelPermission(telegram.permission);
    setChannelWorkspace(telegram.workspaceId || workspaces[0]?.id || "");
  }, [telegram?.id]);

  useEffect(() => {
    if (!discord) return;
    setDiscordToken(discord.config.token ?? "");
    setDiscordAllowed(discord.config.allowedChatIds ?? "");
    setDiscordPermission(discord.permission);
    setDiscordWorkspace(discord.workspaceId || workspaces[0]?.id || "");
  }, [discord?.id]);

  if (!settings) return null;

  const keys = keysText.split("\n").map((key) => key.trim()).filter(Boolean);
  const presets = CLOUD_PRESETS.map((item) => ({ value: item.id, label: item.label }));
  const installed = engineStatus?.local.models ?? [];
  const recommended = engineStatus?.local.recommended;
  const suggestions = cloudModels.length > 0 ? cloudModels : cloudPreset(preset).models;
  const voiceSupported = Boolean(window.SpeechRecognition ?? window.webkitSpeechRecognition);

  const saveEngine = async (): Promise<void> => {
    await patchSettings({
      engine: {
        mode,
        temperature,
        local: { url: localUrl.trim(), model: localModel, gpu: localGpu },
        cloud: { preset, baseUrl: baseUrl.trim(), model: cloudModel.trim(), keys },
      },
    });
    await refreshEngine();
    setToast(t("engineSaved"));
  };

  const detectLocal = async (): Promise<void> => {
    await patchSettings({ engine: { local: { url: localUrl.trim() } } });
    await refreshEngine();
  };

  const fetchCloudModels = async (): Promise<void> => {
    setCloudBusy(true);
    try {
      const result = await apiClient.cloudModels({
        engine: { cloud: { preset, baseUrl: baseUrl.trim(), model: cloudModel.trim(), keys } },
      });
      setCloudModels(result.models);
      setToast(result.models.length > 0 ? `${result.models.length} ${t("models")}` : t("noModels"));
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setCloudBusy(false);
    }
  };

  const saveTelegram = async (enabled = telegram?.enabled ?? false): Promise<void> => {
    setBusy(true);
    try {
      await saveChannel({
        id: telegram?.id,
        kind: "telegram",
        name: "Telegram",
        enabled,
        workspaceId: channelWorkspace || workspaces[0]?.id || "",
        permission: channelPermission,
        config: { token: token.trim(), allowedChatIds: allowed.trim() },
      });
      setToast(t(enabled ? "telegramEnabled" : "telegramSaved"));
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const saveDiscord = async (enabled = discord?.enabled ?? false): Promise<void> => {
    setBusy(true);
    try {
      await saveChannel({
        id: discord?.id,
        kind: "discord",
        name: "Discord",
        enabled,
        workspaceId: discordWorkspace || workspaces[0]?.id || "",
        permission: discordPermission,
        config: { token: discordToken.trim(), allowedChatIds: discordAllowed.trim() },
      });
      setToast(t(enabled ? "discordEnabled" : "telegramSaved"));
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="main-inner">
      <GroupedList>
        <Group collapsible title={t("appearance")}>
          <Row label={t("theme")}>
            <SegmentedControl<Theme>
              value={settings.appearance.theme}
              size="sm"
              onChange={(theme) => void patchSettings({ appearance: { theme } })}
              options={[
                { value: "system", label: t("themeSystem") },
                { value: "light", label: t("themeLight") },
                { value: "dark", label: t("themeDark") },
              ]}
            />
          </Row>
          <Row label={t("language")}>
            <PrismSelect<Locale>
              value={settings.appearance.language}
              onChange={(language) => void patchSettings({ appearance: { language } })}
              options={LOCALES.map((locale) => ({ value: locale.id, label: locale.label }))}
              compact
            />
          </Row>
          <Row label={t("motion")}>
            <ToggleSwitch
              label={t("motion")}
              checked={settings.appearance.motion === "full"}
              onChange={(on) => void patchSettings({ appearance: { motion: on ? "full" : "reduced" } })}
            />
          </Row>
          <div className="field">
            <label>
              {t("motionSpeed")} · {settings.appearance.motionSpeed.toFixed(2)}×
            </label>
            <RangeInput
              label={t("motionSpeed")}
              min={0.5}
              max={2}
              step={0.25}
              value={settings.appearance.motionSpeed}
              disabled={settings.appearance.motion !== "full"}
              onChange={(motionSpeed) => void patchSettings({ appearance: { motionSpeed } })}
            />
          </div>
          <Row label={t("showSidebar")}>
            <ToggleSwitch
              label={t("showSidebar")}
              checked={settings.appearance.sidebarOpen}
              onChange={(sidebarOpen) => void patchSettings({ appearance: { sidebarOpen } })}
            />
          </Row>
          <div className="field">
            <label>
              {t("glass")} · {glass}%
            </label>
            <RangeInput
              label={t("glass")}
              min={20}
              max={94}
              value={glass}
              onChange={setGlass}
              onCommit={() => void patchSettings({ appearance: { glass } })}
            />
          </div>
        </Group>

        <Group collapsible title={t("startupTitle")} footer={t("startupHint")}>
          <Row label={t("launchAtLogin")}>
            <ToggleSwitch
              label={t("launchAtLogin")}
              checked={settings.runtime.launchAtLogin}
              onChange={(launchAtLogin) => void patchSettings({ runtime: { launchAtLogin } })}
            />
          </Row>
          <Row label={t("startOllama")}>
            <ToggleSwitch
              label={t("startOllama")}
              checked={settings.runtime.startOllama}
              onChange={(startOllama) => void patchSettings({ runtime: { startOllama } })}
            />
          </Row>
        </Group>

        <Group collapsible title={t("engine")}>
          <Row label={t("engineMode")} detail={engineStatus ? engineStatus.active.model : undefined}>
            <SegmentedControl<"auto" | "local" | "cloud" | "echo">
              value={settings.engine.mode}
              size="sm"
              onChange={(next) => void patchSettings({ engine: { mode: next } })}
              options={[
                { value: "auto", label: t("engineAuto") },
                { value: "local", label: t("engineLocal") },
                { value: "cloud", label: t("engineCloud") },
                { value: "echo", label: t("engineEcho") },
              ]}
            />
          </Row>

          {settings.engine.mode !== "cloud" && settings.engine.mode !== "echo" ? (
            <>
              <div className="settings-subhead">{t("localTitle")}</div>
              <div className="field">
                <label>{t("localUrl")}</label>
                <div className="row-inline">
                  <input
                    className="text-input"
                    value={localUrl}
                    onChange={(event) => setLocalUrl(event.target.value)}
                  />
                  <GlassButton onClick={() => void detectLocal()}>{t("detect")}</GlassButton>
                </div>
              </div>
              <div className="field">
                <label>{t("model")}</label>
                {installed.length > 0 ? (
                  <PrismSelect<string>
                    value={localModel || recommended || installed[0]!.name}
                    onChange={setLocalModel}
                    options={installed.map((model) => ({
                      value: model.name,
                      label: `${model.name}${model.sizeBytes ? ` · ${gb(model.sizeBytes)}` : ""}${
                        model.name === recommended ? ` · ${t("recommended")}` : ""
                      }`,
                    }))}
                  />
                ) : (
                  <input
                    className="text-input"
                    value={localModel}
                    onChange={(event) => setLocalModel(event.target.value)}
                    placeholder="qwen2.5-coder:7b"
                  />
                )}
                <span className="hint">{t("localHint")}</span>
                {engineStatus && !engineStatus.local.reachable ? (
                  <span className="hint">{t("ollamaOffline")}</span>
                ) : null}
                {installed.length === 0 && engineStatus?.local.reachable !== false ? (
                  <span className="hint">{t("noModels")}</span>
                ) : null}
              </div>
              <Row label={t("localGpu")} detail={t("gpuHint")}>
                <SegmentedControl<"auto" | "cpu" | "gpu">
                  size="sm"
                  value={localGpu}
                  onChange={setLocalGpu}
                  options={[
                    { value: "auto", label: t("gpuAuto") },
                    { value: "gpu", label: t("gpuGpu") },
                    { value: "cpu", label: t("gpuCpu") },
                  ]}
                />
              </Row>
            </>
          ) : null}

          {settings.engine.mode !== "local" && settings.engine.mode !== "echo" ? (
            <>
              <div className="settings-subhead">{t("cloudTitle")}</div>
              <div className="field">
                <label>{t("provider")}</label>
                <PrismSelect<string>
                  value={preset}
                  onChange={(id) => {
                    const next = cloudPreset(id);
                    setPreset(id);
                    setBaseUrl(next.baseUrl);
                    if (next.models[0]) setCloudModel(next.models[0]);
                    setCloudModels([]);
                  }}
                  options={presets}
                />
              </div>
              <div className="field">
                <label>{t("baseUrl")}</label>
                <input className="text-input" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} />
              </div>
              <div className="field">
                <label>{t("model")}</label>
                <input
                  className="text-input"
                  list="carbon-cloud-models"
                  value={cloudModel}
                  onChange={(event) => setCloudModel(event.target.value)}
                />
                <datalist id="carbon-cloud-models">
                  {suggestions.map((model) => (
                    <option key={model} value={model} />
                  ))}
                </datalist>
                <GlassButton onClick={() => void fetchCloudModels()} disabled={cloudBusy || keys.length === 0}>
                  {cloudBusy ? t("loading") : t("discover")}
                </GlassButton>
              </div>
              <div className="field">
                <label>{t("apiKey")}</label>
                <KeyRows
                  items={engineKeys.map(maskKey)}
                  onMove={(from, to) => {
                    const next = [...engineKeys];
                    const [moved] = next.splice(from, 1);
                    if (!moved) return;
                    next.splice(to, 0, moved);
                    setKeysText(next.join("\n"));
                  }}
                  onRemove={(index) => setKeysText(engineKeys.filter((_, at) => at !== index).join("\n"))}
                  onAdd={(key) => setKeysText([...engineKeys, key].join("\n"))}
                />
                <span className="hint">{t("keysOrderHint")}</span>
              </div>
            </>
          ) : null}

          <div className="field">
            <label>
              {t("temperature")} · {temperature.toFixed(1)}
            </label>
            <RangeInput
              label={t("temperature")}
              min={0}
              max={1.5}
              step={0.1}
              value={temperature}
              onChange={setTemperature}
            />
          </div>
          <div className="form-actions">
            <GlassButton variant="primary" onClick={() => void saveEngine()}>
              {t("saveEngine")}
            </GlassButton>
            {engineStatus ? (
              <span className="badge">
                {engineStatus.active.label} · {engineStatus.active.model}
              </span>
            ) : null}
          </div>
        </Group>

        <Group collapsible title={t("brainGroup")} footer={t("brainHint")}>
          <BrainPanel />
        </Group>

        <Group collapsible title={t("mcpGroup")} footer={t("mcpHint")}>
          <McpPanel />
        </Group>

        <Group collapsible title={t("apisGroup")} footer={t("servicesHint")}>
          <ServicesPanel />
        </Group>

        <Group collapsible title={t("knowledgeGroup")} footer={t("knowledgeHint")}>
          <KnowledgePanel />
        </Group>

        <Group collapsible title={t("permissionsTitle")}>
          <Row label={t("defaultMode")}>
            <PrismSelect<PermissionMode>
              value={settings.permissions.defaultMode}
              onChange={(defaultMode) => void patchSettings({ permissions: { defaultMode } })}
              options={[
                { value: "read-only", label: t("readOnly") },
                { value: "ask", label: t("ask") },
                { value: "auto", label: t("auto") },
                { value: "full", label: t("full") },
              ]}
              compact
            />
          </Row>
        </Group>

        <Group collapsible title={t("voiceTitle")}>
          {/* With "Button only" the waveform button is the switch, so a separate
              Voice toggle would show a state that changes nothing. */}
          {settings.voice.wakeScope === "manual" ? null : (
            <Row label={t("navVoice")}>
              <ToggleSwitch
                label={t("navVoice")}
                checked={settings.voice.enabled}
                onChange={(enabled) => void patchSettings({ voice: { enabled } })}
              />
            </Row>
          )}
          <Row label={t("wakeScope")}>
            <PrismSelect<"manual" | "app" | "system">
              value={settings.voice.wakeScope}
              onChange={(wakeScope) => void patchSettings({ voice: { wakeScope } })}
              options={[
                { value: "manual", label: t("wakeManual") },
                { value: "app", label: t("wakeApp") },
                { value: "system", label: t("wakeSystem") },
              ]}
              compact
            />
          </Row>
          <div className="field">
            <label>{t("wakeWord")}</label>
            <input
              className="text-input"
              value={settings.voice.wakeWord}
              onChange={(event) => void patchSettings({ voice: { wakeWord: event.target.value } })}
            />
          </div>
          <div className="field">
            <label>{t("listenLanguage")}</label>
            <input
              className="text-input"
              value={settings.voice.language}
              onChange={(event) => void patchSettings({ voice: { language: event.target.value } })}
            />
          </div>
          <Row label={t("speakReplies")}>
            <ToggleSwitch
              label={t("speakReplies")}
              checked={settings.voice.speakReplies}
              onChange={(speakReplies) => void patchSettings({ voice: { speakReplies } })}
            />
          </Row>
          <Row
            label={t("voicePersona")}
            detail={settings.voice.preset === "maryam" ? t("voiceMaryamHint") : t("voiceJarvisHint")}
          >
            <SegmentedControl<VoicePreset>
              size="sm"
              value={settings.voice.preset}
              onChange={(next) => void patchSettings({ voice: { preset: next } })}
              options={[
                { value: "jarvis", label: t("voiceJarvis") },
                { value: "maryam", label: t("voiceMaryam") },
              ]}
            />
            <GlassButton
              variant="ghost"
              disabled={previewing}
              onClick={() => void playVoice(settings.voice.preset)}
            >
              {previewing ? t("voicePreviewing") : t("voicePlay")}
            </GlassButton>
          </Row>
          <Row label={t("voiceReplyLanguage")} detail={t("voiceReplyHint")}>
            <SegmentedControl<ReplyLanguage>
              size="sm"
              value={settings.voice.replyLanguage}
              onChange={(replyLanguage) => void patchSettings({ voice: { replyLanguage } })}
              options={[
                { value: "en", label: t("voiceReplyEnglish") },
                { value: "ar", label: t("voiceReplyArabic") },
              ]}
            />
          </Row>
          <Row label={t("ttsDevice")} detail={t("deviceHint")}>
            <PrismSelect<"cpu" | "cuda">
              value={settings.voice.ttsDevice}
              onChange={(ttsDevice) => void patchSettings({ voice: { ttsDevice } })}
              options={[
                { value: "cpu", label: t("deviceCpu") },
                { value: "cuda", label: t("deviceGpu") },
              ]}
              compact
            />
          </Row>
          <Row label={t("sttDevice")}>
            <PrismSelect<"cpu" | "cuda" | "auto">
              value={settings.voice.sttDevice}
              onChange={(sttDevice) => void patchSettings({ voice: { sttDevice } })}
              options={[
                { value: "cpu", label: t("deviceCpu") },
                { value: "cuda", label: t("deviceGpu") },
                { value: "auto", label: t("deviceAuto") },
              ]}
              compact
            />
          </Row>
          <div className="field">
            <label>{t("kokoroUrl")}</label>
            <input
              className="text-input"
              value={settings.voice.kokoroUrl}
              onChange={(event) => void patchSettings({ voice: { kokoroUrl: event.target.value } })}
            />
          </div>
          <div className="field">
            <label>{t("sttUrl")}</label>
            <input
              className="text-input"
              placeholder="http://127.0.0.1:8000"
              value={settings.voice.sttUrl}
              onChange={(event) => void patchSettings({ voice: { sttUrl: event.target.value } })}
            />
          </div>
          <p className="hint">{t("voiceLocalHint")}</p>
          <p className="hint">{voiceSupported ? t("voiceFooter") : t("voiceUnsupported")}</p>
        </Group>

        <Group collapsible title={t("channels")}>
          <ChannelBlock
            title={t("telegramEnable")}
            status={statusLabel(telegram?.status)}
            enabled={telegram?.enabled ?? false}
            onEnabled={(enabled) => void saveTelegram(enabled)}
          >
            <div className="field">
              <label>{t("botToken")}</label>
              <input
                className="text-input"
                type="password"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder="123456:ABC…"
                autoComplete="off"
              />
              <span className="hint">{t("tokenHint")}</span>
            </div>
            <Row label={t("permissionCap")}>
              <PrismSelect<PermissionMode>
                value={channelPermission}
                onChange={setChannelPermission}
                options={[
                  { value: "read-only", label: t("readOnly") },
                  { value: "ask", label: t("ask") },
                  { value: "auto", label: t("auto") },
                  { value: "full", label: t("full") },
                ]}
                compact
              />
            </Row>
            <div className="field">
              <label>{t("defaultWorkspace")}</label>
              <PrismSelect<string>
                value={channelWorkspace || workspaces[0]?.id || ""}
                onChange={setChannelWorkspace}
                options={workspaces.map((workspace) => ({ value: workspace.id, label: workspace.name }))}
              />
            </div>
            <div className="field">
              <label>{t("allowedChats")}</label>
              <input className="text-input" value={allowed} onChange={(event) => setAllowed(event.target.value)} />
            </div>
            <Row label={t("pairingCode")} detail={t("pairingHint")}>
              <span className="mono">{telegram?.config.pairingCode ?? "—"}</span>
            </Row>
            <div className="form-actions">
              <GlassButton variant="primary" onClick={() => void saveTelegram()} disabled={busy}>
                {t("saveConnect")}
              </GlassButton>
              <GlassButton
                onClick={() => {
                  if (!telegram) return;
                  void testChannel(telegram.id).then((message) => setToast(message));
                }}
              >
                {t("testConnection")}
              </GlassButton>
            </div>
          </ChannelBlock>

          <ChannelBlock
            title={t("discordEnable")}
            status={statusLabel(discord?.status)}
            enabled={discord?.enabled ?? false}
            onEnabled={(enabled) => void saveDiscord(enabled)}
          >
            <div className="field">
              <label>{t("botToken")}</label>
              <input
                className="text-input"
                type="password"
                value={discordToken}
                onChange={(event) => setDiscordToken(event.target.value)}
                placeholder="MTIz…"
                autoComplete="off"
              />
              <span className="hint">{t("discordTokenHint")}</span>
            </div>
            <Row label={t("permissionCap")}>
              <PrismSelect<PermissionMode>
                value={discordPermission}
                onChange={setDiscordPermission}
                options={[
                  { value: "read-only", label: t("readOnly") },
                  { value: "ask", label: t("ask") },
                  { value: "auto", label: t("auto") },
                  { value: "full", label: t("full") },
                ]}
                compact
              />
            </Row>
            <div className="field">
              <label>{t("defaultWorkspace")}</label>
              <PrismSelect<string>
                value={discordWorkspace || workspaces[0]?.id || ""}
                onChange={setDiscordWorkspace}
                options={workspaces.map((workspace) => ({ value: workspace.id, label: workspace.name }))}
              />
            </div>
            <div className="field">
              <label>{t("allowedChats")}</label>
              <input
                className="text-input"
                value={discordAllowed}
                onChange={(event) => setDiscordAllowed(event.target.value)}
                placeholder="123456789012345678"
              />
            </div>
            <Row label={t("pairingCode")} detail={t("pairingHint")}>
              <span className="mono">{discord?.config.pairingCode ?? "—"}</span>
            </Row>
            <div className="form-actions">
              <GlassButton variant="primary" onClick={() => void saveDiscord()} disabled={busy}>
                {t("saveConnect")}
              </GlassButton>
              <GlassButton
                onClick={() => {
                  if (!discord) return;
                  void testChannel(discord.id).then((message) => setToast(message));
                }}
              >
                {t("testConnection")}
              </GlassButton>
            </div>
          </ChannelBlock>
        </Group>

        <Group collapsible title={t("watcherSection")}>
          <WatcherPanel />
        </Group>

        <Group collapsible title={t("remoteSection")}>
          <RemotePanel />
        </Group>

        <Group collapsible title={t("serviceSection")}>
          <ServicePanel />
        </Group>

        <Group collapsible title={t("memorySection")}>
          <MemoryPanel />
        </Group>
      </GroupedList>
    </div>
  );
}
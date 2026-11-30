import { useEffect, useState } from "react";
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
import { apiClient } from "../api";
import { BrainPanel, McpPanel, ServicesPanel } from "../components/Connections";
import { useApp } from "../store";
import { useI18n } from "../i18n";

const gb = (bytes: number): string => `${(bytes / 1024 ** 3).toFixed(1)} GB`;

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
    load();
  };

  return (
    <>
      {docs.length === 0 ? <p className="hint">{t("noKnowledge")}</p> : null}
      {docs.map((doc) => (
        <Row key={doc.source} label={doc.source} detail={`${doc.chunks} ${t("chunks")}`} icon="book">
          <button type="button" className="icon-button" onClick={() => void remove(doc.source)} aria-label={t("remove")}>
            <Icon name="close" size={12} />
          </button>
        </Row>
      ))}
      <div className="row-inline" style={{ marginTop: 8 }}>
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
        <GlassButton onClick={() => void addPage()} disabled={busy || !pageUrl.trim()}>
          {busy ? "…" : t("indexPage")}
        </GlassButton>
        <GlassButton onClick={() => void clear()} disabled={busy || docs.length === 0}>
          {t("clear")}
        </GlassButton>
      </div>
      {status ? <p className="tiny muted">{status}</p> : null}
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
  const slack = channels.find((channel) => channel.kind === "slack");
  const [mode, setMode] = useState(settings?.engine.mode ?? "auto");
  const [localUrl, setLocalUrl] = useState(settings?.engine.local.url ?? "http://127.0.0.1:11434");
  const [localModel, setLocalModel] = useState(settings?.engine.local.model ?? "");
  const [preset, setPreset] = useState(settings?.engine.cloud.preset ?? "openai");
  const [baseUrl, setBaseUrl] = useState(settings?.engine.cloud.baseUrl ?? "");
  const [cloudModel, setCloudModel] = useState(settings?.engine.cloud.model ?? "");
  const [keysText, setKeysText] = useState((settings?.engine.cloud.keys ?? []).join("\n"));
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
  const [slackToken, setSlackToken] = useState("");
  const [slackAppToken, setSlackAppToken] = useState("");
  const [slackAllowed, setSlackAllowed] = useState("");
  const [slackPermission, setSlackPermission] = useState<PermissionMode>("read-only");
  const [slackWorkspace, setSlackWorkspace] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setMode(settings.engine.mode);
    setLocalUrl(settings.engine.local.url);
    setLocalModel(settings.engine.local.model);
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

  useEffect(() => {
    if (!slack) return;
    setSlackToken(slack.config.token ?? "");
    setSlackAppToken(slack.config.appToken ?? "");
    setSlackAllowed(slack.config.allowedChatIds ?? "");
    setSlackPermission(slack.permission);
    setSlackWorkspace(slack.workspaceId || workspaces[0]?.id || "");
  }, [slack?.id]);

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
        local: { url: localUrl.trim(), model: localModel },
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

  const saveSlack = async (enabled = slack?.enabled ?? false): Promise<void> => {
    setBusy(true);
    try {
      await saveChannel({
        id: slack?.id,
        kind: "slack",
        name: "Slack",
        enabled,
        workspaceId: slackWorkspace || workspaces[0]?.id || "",
        permission: slackPermission,
        config: {
          token: slackToken.trim(),
          appToken: slackAppToken.trim(),
          allowedChatIds: slackAllowed.trim(),
        },
      });
      setToast(t(enabled ? "slackEnabled" : "telegramSaved"));
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="main-inner">
      <GroupedList>
        <Group title={t("appearance")}>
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

        <Group title={t("engine")}>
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
                <textarea
                  className="text-input settings-textarea"
                  rows={3}
                  value={keysText}
                  onChange={(event) => setKeysText(event.target.value)}
                  placeholder="sk-…"
                  spellCheck={false}
                />
                <span className="hint">{t("keysHint")}</span>
              </div>
            </>
          ) : null}

          <Row label={t("temperature")}>
            <span className="mono muted">{temperature.toFixed(1)}</span>
            <div style={{ width: 110 }}>
              <RangeInput
                label={t("temperature")}
                min={0}
                max={1.5}
                step={0.1}
                value={temperature}
                onChange={setTemperature}
              />
            </div>
          </Row>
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

        <Group title={t("brainGroup")} footer={t("brainHint")}>
          <BrainPanel />
        </Group>

        <Group title={t("mcpGroup")} footer={t("mcpHint")}>
          <McpPanel />
        </Group>

        <Group title={t("apisGroup")} footer={t("servicesHint")}>
          <ServicesPanel />
        </Group>

        <Group title={t("knowledgeGroup")} footer={t("knowledgeHint")}>
          <KnowledgePanel />
        </Group>

        <Group title={t("permissionsTitle")}>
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

        <Group title={t("voiceTitle")}>
          <Row label={t("navVoice")}>
            <ToggleSwitch
              label={t("navVoice")}
              checked={settings.voice.enabled}
              onChange={(enabled) => void patchSettings({ voice: { enabled } })}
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
          <div className="field">
            <label>{t("ttsEngine")}</label>
            <select
              className="text-input"
              value={settings.voice.tts}
              onChange={(event) =>
                void patchSettings({ voice: { tts: event.target.value as "system" | "kokoro" } })
              }
            >
              <option value="system">{t("ttsSystem")}</option>
              <option value="kokoro">Kokoro</option>
            </select>
          </div>
          {settings.voice.tts === "kokoro" ? (
            <>
              <div className="field">
                <label>{t("kokoroUrl")}</label>
                <input
                  className="text-input"
                  value={settings.voice.kokoroUrl}
                  onChange={(event) => void patchSettings({ voice: { kokoroUrl: event.target.value } })}
                />
              </div>
              <div className="field">
                <label>{t("kokoroVoice")}</label>
                <input
                  className="text-input"
                  value={settings.voice.kokoroVoice}
                  onChange={(event) => void patchSettings({ voice: { kokoroVoice: event.target.value } })}
                />
              </div>
            </>
          ) : null}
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

        <Group title={t("channels")}>
          <Row label={t("telegramEnable")} detail={telegram?.status ?? "stopped"} icon="globe">
            <ToggleSwitch
              label="Telegram"
              checked={telegram?.enabled ?? false}
              onChange={(enabled) => void saveTelegram(enabled)}
            />
          </Row>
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
        </Group>

        <Group title="Discord">
          <Row label={t("discordEnable")} detail={discord?.status ?? "stopped"} icon="globe">
            <ToggleSwitch
              label="Discord"
              checked={discord?.enabled ?? false}
              onChange={(enabled) => void saveDiscord(enabled)}
            />
          </Row>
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
        </Group>

        <Group title="Slack">
          <Row label={t("slackEnable")} detail={slack?.status ?? "stopped"} icon="globe">
            <ToggleSwitch
              label="Slack"
              checked={slack?.enabled ?? false}
              onChange={(enabled) => void saveSlack(enabled)}
            />
          </Row>
          <div className="field">
            <label>{t("botToken")}</label>
            <input
              className="text-input"
              type="password"
              value={slackToken}
              onChange={(event) => setSlackToken(event.target.value)}
              placeholder="xoxb-…"
              autoComplete="off"
            />
            <span className="hint">{t("slackBotTokenHint")}</span>
          </div>
          <div className="field">
            <label>{t("slackAppToken")}</label>
            <input
              className="text-input"
              type="password"
              value={slackAppToken}
              onChange={(event) => setSlackAppToken(event.target.value)}
              placeholder="xapp-…"
              autoComplete="off"
            />
            <span className="hint">{t("slackAppTokenHint")}</span>
          </div>
          <Row label={t("permissionCap")}>
            <PrismSelect<PermissionMode>
              value={slackPermission}
              onChange={setSlackPermission}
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
              value={slackWorkspace || workspaces[0]?.id || ""}
              onChange={setSlackWorkspace}
              options={workspaces.map((workspace) => ({ value: workspace.id, label: workspace.name }))}
            />
          </div>
          <div className="field">
            <label>{t("allowedChats")}</label>
            <input
              className="text-input"
              value={slackAllowed}
              onChange={(event) => setSlackAllowed(event.target.value)}
              placeholder="D0123456789"
            />
          </div>
          <Row label={t("pairingCode")} detail={t("pairingHint")}>
            <span className="mono">{slack?.config.pairingCode ?? "—"}</span>
          </Row>
          <div className="form-actions">
            <GlassButton variant="primary" onClick={() => void saveSlack()} disabled={busy}>
              {t("saveConnect")}
            </GlassButton>
            <GlassButton
              onClick={() => {
                if (!slack) return;
                void testChannel(slack.id).then((message) => setToast(message));
              }}
            >
              {t("testConnection")}
            </GlassButton>
          </div>
        </Group>
      </GroupedList>
    </div>
  );
}
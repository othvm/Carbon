import { useEffect, useMemo, useRef, useState } from "react";
import { Icon, SegmentedControl } from "@carbon/ui";
import { useApp, type Page } from "./store";
import { useI18n } from "./i18n";
import { applyAppearance } from "./appearance";
import { useVoice } from "./voice";
import { speechVoice } from "./voices";
import { TitleBar } from "./components/TitleBar";
import { Rail, Sidebar } from "./components/Sidebar";
import { Composer } from "./components/Composer";
import { ThreadView } from "./components/ThreadView";
import { VoiceDock } from "./components/VoiceDock";
import { Workbench } from "./components/Workbench";
import { Home } from "./pages/Home";
import { Library } from "./pages/Library";
import { Routines } from "./pages/Routines";
import { Tracking } from "./pages/Tracking";
import { Skills } from "./pages/Skills";
import { Projects } from "./pages/Projects";
import { Settings } from "./pages/Settings";

export default function App() {
  const { t, dir } = useI18n();
  const {
    ready,
    error,
    page,
    sidebarOpen,
    thread,
    draftMode,
    setDraftMode,
    setMode,
    voiceMode,
    setVoiceMode,
    messages,
    liveText,
    runStatus,
    settings,
    workspaces,
    init,
    setPage,
    newThread,
    renameThread,
    send,
    toast,
    setToast,
    patchSettings,
  } = useApp();

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    if (!settings) return;
    return applyAppearance(settings);
  }, [settings]);

  // The login item is an OS setting owned by the main process; the renderer only
  // forwards the switch whenever it changes.
  useEffect(() => {
    if (!settings) return;
    void window.carbon?.launchAtLogin(settings.runtime.launchAtLogin);
  }, [settings?.runtime.launchAtLogin]);

  // "Manual" never holds the microphone open (the waveform button does). "In
  // Carbon" releases it when another app takes the focus, "Anywhere" keeps the
  // wake word live in the background.
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const onFocus = (): void => setFocused(true);
    const onBlur = (): void => setFocused(false);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  // One persona, one reply language: English runs on Kokoro (local and instant),
  // Arabic on the Arabic neural voice. Switching the language never changes who
  // Carbon sounds like.
  const speech = speechVoice(settings?.voice.preset, settings?.voice.replyLanguage);

  const wakeScope = settings?.voice.wakeScope ?? "app";
  const listening =
    wakeScope === "manual"
      ? voiceMode
      : (settings?.voice.enabled ?? false) && (wakeScope === "system" || focused);

  const voice = useVoice({
    enabled: listening,
    wakeWord: settings?.voice.wakeWord ?? "carbon",
    language: settings?.voice.language ?? "en-US",
    speakReplies: settings?.voice.speakReplies ?? false,
    voice: speech.voice,
    arabicVoice: speech.arabicVoice,
    speed: speech.speed,
    kokoroUrl: settings?.voice.kokoroUrl ?? "http://127.0.0.1:8880",
    sttUrl: settings?.voice.sttUrl ?? "",
    sttModel: settings?.voice.sttModel ?? "whisper-1",
    detectLanguage: voiceMode,
    requireWake: !voiceMode,
    onCommand: (text) => void send(text, [], { voice: voiceMode }),
  });

  const lastAssistant = useMemo(() => {
    const reversed = [...messages].reverse();
    return reversed.find((message) => message.role === "assistant");
  }, [messages]);

  // Speak the reply as it streams: the first complete sentence goes to Kokoro
  // while the rest is still being generated.
  const spokenCharsRef = useRef(0);
  const streamedRef = useRef(false);
  useEffect(() => {
    if (!settings?.voice.speakReplies) return;
    if (!liveText) {
      if (spokenCharsRef.current > 0) {
        spokenCharsRef.current = 0;
        voice.endStream();
      }
      return;
    }
    if (liveText.length <= spokenCharsRef.current) {
      // A new message resets the stream instead of replaying an old prefix.
      spokenCharsRef.current = liveText.length;
      return;
    }
    const delta = liveText.slice(spokenCharsRef.current);
    spokenCharsRef.current = liveText.length;
    if (!streamedRef.current) {
      streamedRef.current = true;
      voice.beginStream();
    }
    voice.appendStream(delta);
  }, [liveText, settings?.voice.speakReplies, voice]);

  useEffect(() => {
    if (!lastAssistant || !settings?.voice.speakReplies) return;
    const key = `spoken:${lastAssistant.id}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    // The stream already spoke it; only the tail may be missing.
    if (streamedRef.current) {
      streamedRef.current = false;
      voice.endStream(lastAssistant.content);
      return;
    }
    voice.speak(lastAssistant.content);
  }, [lastAssistant, settings?.voice.speakReplies, voice]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.ctrlKey && event.key.toLowerCase() === "n") {
        event.preventDefault();
        void newThread(draftMode);
      }
      if (event.ctrlKey && event.key === ",") {
        event.preventDefault();
        setPage("settings");
      }
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "e") {
        event.preventDefault();
        setPage("tracking");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [newThread, setPage]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timer);
  }, [toast, setToast]);

  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  if (!ready) {
    return (
      <div className="boot-screen">
        <span>{t("loading")}</span>
      </div>
    );
  }

  const titles: Record<Page, string> = {
    home: t("navHome"),
    thread: t("carbon"),
    workspaces: t("navProjects"),
    library: t("navLibrary"),
    routines: t("navRoutines"),
    tracking: t("navTracking"),
    skills: t("navSkills"),
    settings: t("navSettings"),
  };

  const showComposer = page === "home" || page === "thread";
  const showWorkbench = page === "thread" && thread?.mode === "forge";
  const workspace = workspaces.find((item) => item.id === thread?.workspaceId);
  const busy = runStatus === "running" || runStatus === "waiting_approval";
  const activeTool = useApp.getState().liveTools.find((tool) => tool.running);

  const startTitleRename = (): void => {
    if (!thread) return;
    setTitleDraft(thread.title);
    setRenaming(true);
  };

  const saveTitle = (): void => {
    if (thread && titleDraft.trim() && titleDraft.trim() !== thread.title) {
      void renameThread(thread.id, titleDraft);
    }
    setRenaming(false);
  };

  return (
    <div className={`app-shell ${sidebarOpen ? "" : "sidebar-collapsed"}`}>
      <TitleBar />
      <Rail />
      {sidebarOpen ? <Sidebar /> : <div />}
      <main className="main">
        <header className="main-header">
          {page === "thread" ? (
            <button type="button" className="icon-button" onClick={() => setPage("home")} aria-label={t("back")}>
              <Icon name="chevron" size={15} style={{ transform: dir === "rtl" ? undefined : "rotate(180deg)" }} />
            </button>
          ) : null}
          {page === "home" ? null : (
          <div className="main-title">
            {page === "thread" && renaming ? (
              <input
                className="title-rename"
                dir="auto"
                value={titleDraft}
                autoFocus
                onChange={(event) => setTitleDraft(event.target.value)}
                onBlur={saveTitle}
                onKeyDown={(event) => {
                  if (event.key === "Enter") saveTitle();
                  if (event.key === "Escape") setRenaming(false);
                }}
                aria-label={t("rename")}
              />
            ) : (
              <h1 onDoubleClick={startTitleRename}>
                {page === "thread" ? thread?.title ?? t("navHome") : titles[page]}
                {page === "thread" ? (
                  <button
                    type="button"
                    className="title-edit"
                    onClick={startTitleRename}
                    aria-label={t("rename")}
                    title={t("rename")}
                  >
                    <Icon name="pencil" size={12} />
                  </button>
                ) : null}
              </h1>
            )}
            <p>
              {page === "thread"
                ? `${workspace?.name ?? "Personal"} · ${thread?.mode === "forge" ? `Forge · ${thread?.subMode}` : "Chat"}`
                : page === "settings"
                    ? t("settingsSubtitle")
                    : page === "workspaces"
                      ? t("workspacesSubtitle")
                      : page === "routines"
                        ? t("routinesSubtitle")
                        : page === "tracking"
                          ? t("trackingSubtitle")
                          : page === "library"
                            ? t("librarySubtitle")
                            : page === "skills"
                              ? t("skillsSubtitle")
                              : "Carbon"}
            </p>
          </div>
          )}
          {page === "home" || page === "thread" ? (
            <div className="header-modes">
              <SegmentedControl<"chat" | "forge">
                value={thread?.mode ?? draftMode}
                onChange={(mode) => (thread ? void setMode(mode) : setDraftMode(mode))}
                size="sm"
                options={[
                  { value: "chat", label: t("chatTitle") },
                  { value: "forge", label: "Forge" },
                ]}
              />
            </div>
          ) : null}
          {page === "thread" && busy ? (
            <span className="badge is-live">
              {runStatus === "waiting_approval" ? t("waitingApproval") : t("working")}
            </span>
          ) : null}
          {page === "home" || page === "thread" ? (
            <button type="button" className="icon-button" onClick={() => void newThread(draftMode)} aria-label={t("newChat")}>
              <Icon name="plus" size={16} />
            </button>
          ) : null}
        </header>

        {error ? (
          <div className="offline-banner">
            <Icon name="shield" size={14} />
            <span>{t("offline")} ({error}). {t("offlineHint")}</span>
          </div>
        ) : null}

        <div className="workbench-split">
          <div className="chat-column">
            <div className="main-scroll">
              {page === "home" ? <Home /> : null}
              {page === "thread" ? <ThreadView /> : null}
              {page === "workspaces" ? <Projects /> : null}
              {page === "library" ? <Library /> : null}
              {page === "routines" ? <Routines /> : null}
              {page === "tracking" ? <Tracking /> : null}
              {page === "skills" ? <Skills /> : null}
              {page === "settings" ? <Settings /> : null}
            </div>

            {page === "thread" && messages.length === 0 && thread ? (
              <div className="thread-hint">
                <span className="quick-chip">
                  {t("threadNew")}
                </span>
              </div>
            ) : null}

            {showComposer ? <Composer voice={voice} /> : null}
            {voiceMode ? (
              <VoiceDock
                voice={voice}
                busy={busy}
                wakeRequired={false}
                onClose={() => {
                  setVoiceMode(false);
                  voice.stop();
                  if (settings?.voice.enabled) {
                    void patchSettings({ voice: { ...settings.voice, enabled: false } });
                  }
                }}
                label={
                  activeTool
                    ? `${t("working")} ${activeTool.name}…`
                    : runStatus === "waiting_approval"
                      ? t("waitingTool")
                      : t("workingOn")
                }
              />
            ) : null}
          </div>
          {showWorkbench ? <Workbench /> : null}
        </div>
      </main>

      {toast ? (
        <button type="button" className="toast" onClick={() => setToast(null)}>
          <span className="tb-dot" />
          <span>{toast}</span>
        </button>
      ) : null}
    </div>
  );
}

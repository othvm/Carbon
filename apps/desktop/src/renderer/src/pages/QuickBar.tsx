import { useEffect, useRef, useState } from "react";
import { Icon, Waveform } from "@carbon/ui";
import { apiClient } from "../api";
import { useVoice } from "../voice";
import { useApp } from "../store";
import { useI18n } from "../i18n";
import { applyAppearance } from "../appearance";

export default function QuickBar() {
  const { t } = useI18n();
  const settings = useApp((s) => s.settings);
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const voice = useVoice({
    enabled: false,
    wakeWord: "carbon",
    language: "ar-EG",
    speakReplies: false,
    onCommand: (spoken) => {
      setText(spoken);
      void submit(spoken);
    },
  });

  useEffect(() => {
    document.body.classList.add("bar-body");
    inputRef.current?.focus();
    if (!settings) {
      void apiClient.bootstrap().then((boot) => useApp.setState({ settings: boot.settings })).catch(() => undefined);
    }
    return () => document.body.classList.remove("bar-body");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!settings) return;
    return applyAppearance(settings);
  }, [settings]);

  const submit = async (value = text): Promise<void> => {
    const prompt = value.trim();
    if (!prompt || busy) return;
    setBusy(true);
    setAnswer("");
    setStatus(t("answerPending"));
    try {
      const bootstrap = await apiClient.bootstrap();
      const workspace = bootstrap.workspaces[0];
      if (!workspace) throw new Error(t("noWorkspace"));
      const thread = await apiClient.createThread({
        workspaceId: workspace.id,
        title: prompt.slice(0, 40),
        mode: "chat",
        subMode: "build",
        permission: workspace.permission,
        incognito: false,
      });
      await apiClient.send(thread.id, { text: prompt, attachments: [], skills: [] });
      setStatus(t("working"));
      for (let attempt = 0; attempt < 120; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const detail = await apiClient.thread(thread.id);
        const run = detail.runs[0];
        if (run && ["succeeded", "failed", "cancelled"].includes(run.status)) {
          const reply = [...detail.messages].reverse().find((message) => message.role === "assistant");
          setAnswer(reply?.content ?? run.error ?? t("answerPending"));
          setStatus(run.status === "succeeded" ? t("done") : t("failed"));
          setText("");
          break;
        }
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="quickbar">
      <div className="quickbar-inner">
        <Icon name="sparkles" size={16} />
        {voice.phase === "listening" ? (
          <Waveform state="listening" level={voice.level} width={90} height={22} bars={18} />
        ) : (
          <input
            ref={inputRef}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void submit();
              if (event.key === "Escape") (document.activeElement as HTMLElement | null)?.blur();
            }}
            placeholder={answer || status || t("quickPlaceholder")}
            aria-label={t("navQuickBar")}
          />
        )}
        <button
          type="button"
          className={`composer-icon ${voice.phase === "listening" ? "is-on" : ""}`}
          onClick={() => (voice.phase === "off" ? void voice.start() : voice.stop())}
          aria-label={t("voice")}
        >
          <Icon name="mic" size={15} />
        </button>
        <button
          type="button"
          className="send-button"
          onClick={() => void submit()}
          disabled={busy || !text.trim()}
          aria-label={t("send")}
        >
          <Icon name={busy ? "activity" : "send"} size={14} />
        </button>
      </div>
    </div>
  );
}

import { createPortal } from "react-dom";
import { Icon, Waveform } from "@carbon/ui";
import type { VoiceApi } from "../voice";
import { useI18n } from "../i18n";

export function VoiceDock({
  voice,
  busy,
  label,
  wakeRequired = true,
  onClose,
}: {
  voice: VoiceApi;
  busy: boolean;
  label: string;
  wakeRequired?: boolean;
  onClose?: () => void;
}) {
  const { t } = useI18n();
  const enabled = voice.phase !== "off";
  const working = busy && voice.phase !== "listening" && voice.phase !== "speaking";

  const state = working
    ? "working"
    : voice.phase === "speaking"
      ? "speaking"
      : voice.phase === "thinking"
        ? "thinking"
        : voice.phase === "listening"
          ? "listening"
          : "idle";

  const meta = working
    ? label || t("voiceWorking")
    : voice.phase === "listening"
      ? voice.transcript || t("voiceListening")
      : voice.phase === "speaking"
        ? t("voiceSpeaking")
        : voice.phase === "thinking"
          ? t("voiceThinking")
          : "";

  // Portalled to <body>: the dock lives above the app shell, so no page
  // scroll box or stacking context can clip or cover the floating bars.
  return createPortal(
    <div className="voice-overlay" onClick={onClose}>
      <div
        className={`voice-dock is-mode ${working ? "is-working" : ""}`}
        aria-live="polite"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="voice-mode-head">
          <span>{t("navVoice")}</span>
          <div className="row-inline">
            <button
              type="button"
              className={`icon-button ${enabled ? "is-on" : ""}`}
              onClick={() => (enabled ? voice.stop() : void voice.start())}
              aria-label={enabled ? t("stop") : t("voice")}
            >
              <Icon name={enabled ? "stop" : "mic"} size={14} />
            </button>
            <button type="button" className="icon-button" onClick={onClose} aria-label={t("closeVoice")}>
              <Icon name="close" size={15} />
            </button>
          </div>
        </div>
        <Waveform
          state={state}
          level={voice.level}
          width={working ? 148 : state === "listening" ? 380 : 250}
          height={working ? 34 : 88}
          bars={working ? 26 : 56}
        />
        <span className="voice-meta">
          {voice.error ? "" : meta || (wakeRequired ? t("voiceModeHint") : t("liveVoiceHint"))}
        </span>
        {voice.error ? (
          <span className="voice-label">{t(voice.error === "mic-denied" ? "micDenied" : "micFailed")}</span>
        ) : voice.phase === "listening" && !voice.transcript ? (
          <span className="voice-label">{wakeRequired ? t("wakeHint") : t("liveVoiceHint")}</span>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

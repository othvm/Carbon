import type { Settings } from "@carbon/protocol";

const DEFAULT_TTS = "http://127.0.0.1:8880";
const DEFAULT_STT = "http://127.0.0.1:8000";
const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])([:/]|$)/i;

/**
 * Where Whisper really listens. The local voice server moves to the next free
 * port when something already owns 8000 and reports the port it chose, so the
 * configured URL alone is not enough.
 */
async function sttBase(voice: Settings["voice"]): Promise<string> {
  const configured = (voice.sttUrl ?? "").trim().replace(/\/+$/, "") || DEFAULT_STT;
  if (!LOOPBACK.test(configured)) return configured;
  const tts = (voice.kokoroUrl ?? DEFAULT_TTS).replace(/\/+$/, "");
  try {
    const response = await fetch(`${tts}/health`, { signal: AbortSignal.timeout(1500) });
    const health = (await response.json()) as { stt_port?: number };
    if (typeof health.stt_port === "number" && health.stt_port > 0) {
      return `http://127.0.0.1:${health.stt_port}`;
    }
  } catch {
    // Server still starting: the configured port is the next best guess.
  }
  return configured;
}

/**
 * One voice note in, its words out. The same local Whisper server the desktop
 * app uses also serves the bots, so Telegram and Discord hear Arabic and English
 * without any cloud key.
 */
export async function transcribeAudio(
  audio: Uint8Array,
  filename: string,
  voice: Settings["voice"],
): Promise<string> {
  if (audio.byteLength === 0) return "";
  const base = await sttBase(voice);
  const form = new FormData();
  form.append("file", new Blob([audio], { type: "audio/ogg" }), filename);
  form.append("model", "whisper-1");
  const language = (voice.language ?? "").trim();
  if (language) form.append("language", language);
  const response = await fetch(`${base}/v1/audio/transcriptions`, {
    method: "POST",
    body: form,
    // A long voice note on CPU Whisper needs room; a short one returns in ~1s.
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`Transcription ${response.status}`);
  const payload = (await response.json()) as { text?: string };
  return (payload.text ?? "").trim();
}

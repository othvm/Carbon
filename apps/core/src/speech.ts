import type { Settings } from "@carbon/protocol";

/**
 * Channels send the same voice the window speaks with: Kokoro on the local
 * server, one persona for both scripts, and the same routing by reply language.
 */

const PRESETS: Record<"jarvis" | "maryam", { english: string; arabic: string; speed: number }> = {
  jarvis: { english: "bm_george", arabic: "ar-EG-ShakirNeural", speed: 0.94 },
  maryam: { english: "af_heart", arabic: "ar-EG-SalmaNeural", speed: 1 },
};

export interface SpeechAudio {
  buffer: Buffer;
  mime: string;
  extension: string;
}

/** Returns null instead of throwing: a silent reply is better than no reply. */
export async function synthesizeSpeech(
  text: string,
  settings: Settings,
): Promise<SpeechAudio | null> {
  const spoken = text.replace(/```[\s\S]*?```/g, " ").replace(/[*_#`>]/g, "").trim();
  if (!spoken) return null;
  const voice = PRESETS[settings.voice.preset] ?? PRESETS.jarvis;
  const arabic = settings.voice.replyLanguage === "ar";
  const base = (settings.voice.kokoroUrl || "http://127.0.0.1:8880").replace(/\/+$/, "");
  try {
    const response = await fetch(`${base}/v1/audio/speech`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "kokoro",
        input: spoken.slice(0, 3000),
        voice: arabic ? voice.arabic : voice.english,
        arabic_voice: voice.arabic,
        speed: voice.speed,
        response_format: "mp3",
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!response.ok) return null;
    return { buffer: Buffer.from(await response.arrayBuffer()), mime: "audio/mpeg", extension: "mp3" };
  } catch {
    return null;
  }
}

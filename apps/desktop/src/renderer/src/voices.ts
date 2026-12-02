/**
 * The two voices Carbon speaks with.
 *
 * English is the spoken default: Kokoro renders it locally in a fraction of a
 * second and needs no network. Arabic has no Kokoro voice, so it goes to Edge
 * neural voices — the best Arabic available — and the local server keeps a
 * system voice as the offline fallback.
 *
 * "Jarvis" is the closest available to the film butler — a measured British
 * male — not a clone of it: the original is a licensed performance.
 */

export type VoicePreset = "jarvis" | "maryam";
export type ReplyLanguage = "en" | "ar";

export interface PresetVoices {
  /** Kokoro voice for Latin-script replies. */
  english: string;
  /** Edge neural voice for Arabic replies. */
  arabic: string;
  /** Slower reads statelier; 1 is the model's own pace. */
  speed: number;
}

export const VOICE_PRESETS: Record<VoicePreset, PresetVoices> = {
  jarvis: { english: "bm_george", arabic: "ar-EG-ShakirNeural", speed: 0.94 },
  maryam: { english: "af_heart", arabic: "ar-EG-SalmaNeural", speed: 1 },
};

/** An unknown or missing preset falls back to the default rather than silence. */
export function presetVoices(preset?: string): PresetVoices {
  return preset === "maryam" ? VOICE_PRESETS.maryam : VOICE_PRESETS.jarvis;
}

/**
 * The exact voice pair a request asks for. Choosing Arabic sends the Arabic
 * voice as the primary one, so the reply is Arabic even when the model slips in
 * a Latin word; English keeps Kokoro primary and the Arabic voice only as the
 * script fallback for words that cannot be read in English.
 */
export function speechVoice(
  preset: string | undefined,
  language: ReplyLanguage | undefined,
): { voice: string; arabicVoice: string; speed: number } {
  const voices = presetVoices(preset);
  if (language === "ar") {
    return { voice: voices.arabic, arabicVoice: voices.arabic, speed: voices.speed };
  }
  return { voice: voices.english, arabicVoice: voices.arabic, speed: voices.speed };
}

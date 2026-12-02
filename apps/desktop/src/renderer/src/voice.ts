import { useCallback, useEffect, useRef, useState } from "react";
import { findWake } from "./wake";

export type VoicePhase = "off" | "idle" | "listening" | "thinking" | "speaking" | "working";

export interface VoiceOptions {
  enabled: boolean;
  wakeWord: string;
  language: string;
  speakReplies: boolean;
  /** "kokoro" speaks through a local OpenAI-compatible server, "system" uses the browser. */
  tts?: "system" | "kokoro";
  kokoroUrl?: string;
  kokoroVoice?: string;
  /** Empty means browser recognition; a URL switches to a local Whisper server. */
  sttUrl?: string;
  sttModel?: string;
  /** Let Whisper detect the spoken language instead of forcing `language`. */
  detectLanguage?: boolean;
  /** Live conversation mode accepts speech without waiting for the wake word. */
  requireWake?: boolean;
  onCommand: (text: string) => void;
}

export interface VoiceApi {
  phase: VoicePhase;
  level: number;
  transcript: string;
  /** "mic-denied" when the browser refused the microphone. */
  error: "mic-denied" | "mic-failed" | null;
  supported: boolean;
  start: () => Promise<void>;
  stop: () => void;
  speak: (text: string) => void;
  cancelSpeech: () => void;
}

/** A local recorder stops this long after the user stops talking. */
const VAD_SILENCE_MS = 650;
/** Ignore blips shorter than this so a cough is not sent to Whisper. */
const VAD_MIN_SPEECH_MS = 250;
/** Hard cap so one long monologue still produces a transcript. */
const VAD_MAX_UTTERANCE_MS = 12_000;
/** Lower bound for speech; the live gate rises above measured room noise. */
const VAD_START_FLOOR = 0.018;
const VAD_SILENCE_FLOOR = 0.009;

/** Split a reply at sentence boundaries so the first words can play while the rest renders. */
function splitSpeech(text: string): string[] {
  const parts = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?؟…؛:])\s+/).filter(Boolean);
  if (parts.length <= 1) return parts;
  // The opening sentence goes out alone so its audio starts as soon as possible;
  // the rest is batched to keep the request count low.
  const chunks: string[] = [parts[0]!];
  let current = "";
  for (const part of parts.slice(1)) {
    if (!current) current = part;
    else if (current.length < 160) current += ` ${part}`;
    else {
      chunks.push(current);
      current = part;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function useVoice(options: VoiceOptions): VoiceApi {
  const [phase, setPhase] = useState<VoicePhase>("off");
  const [level, setLevel] = useState(0);
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState<VoiceApi["error"]>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const playbackRef = useRef<HTMLAudioElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const sttStreamRef = useRef<MediaStream | null>(null);
  const sttContextRef = useRef<AudioContext | null>(null);
  const rafRef = useRef(0);
  const localTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const speechRunRef = useRef(0);
  /** Invalidates an in-flight start when listening is stopped or restarted. */
  const lifecycleRef = useRef(0);
  const awakeRef = useRef(false);
  const speakingRef = useRef(false);
  const phaseRef = useRef<VoicePhase>("off");
  const optionsRef = useRef(options);
  optionsRef.current = options;

  // A local Whisper server needs a recorder; without one, browser recognition must exist.
  const localCapture =
    (options.sttUrl ?? "").trim().length > 0 && typeof MediaRecorder !== "undefined";
  const supported =
    typeof window !== "undefined" &&
    (Boolean(window.SpeechRecognition || window.webkitSpeechRecognition) || localCapture) &&
    Boolean(navigator.mediaDevices);

  const stopMeter = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    void audioRef.current?.close();
    audioRef.current = null;
    setLevel(0);
  }, []);

  const startMeter = useCallback(async (token: number) => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (token !== lifecycleRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const context = new AudioContext();
      audioRef.current = context;
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = (): void => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const sample of data) {
          const value = (sample - 128) / 128;
          sum += value * value;
        }
        const rms = Math.sqrt(sum / data.length);
        setLevel(Math.min(1, rms * 4.5));
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      setLevel(0);
    }
  }, []);

  const setPhaseBoth = useCallback((next: VoicePhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const cancelSpeech = useCallback(() => {
    speechRunRef.current += 1;
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    const player = playbackRef.current;
    if (player) {
      player.onended = null;
      player.onerror = null;
      player.pause();
      player.removeAttribute("src");
      player.load();
      playbackRef.current = null;
    }
    speakingRef.current = false;
    if (phaseRef.current === "speaking") setPhaseBoth("listening");
  }, [setPhaseBoth]);

  const speakSystem = useCallback(
    (text: string) => {
      if (typeof speechSynthesis === "undefined") return;
      speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text.slice(0, 4000));
      utterance.lang = optionsRef.current.language;
      utterance.rate = 1.02;
      utterance.pitch = 0.95;
      speakingRef.current = true;
      setPhaseBoth("speaking");
      const done = () => {
        speakingRef.current = false;
        if (phaseRef.current === "speaking") setPhaseBoth("listening");
      };
      utterance.onend = done;
      utterance.onerror = done;
      speechSynthesis.speak(utterance);
    },
    [setPhaseBoth],
  );

  const fetchSpeech = useCallback(async (text: string): Promise<string> => {
    const options = optionsRef.current;
    const base = (options.kokoroUrl || "http://127.0.0.1:8880").replace(/\/+$/, "");
    const response = await fetch(`${base}/v1/audio/speech`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "kokoro",
        input: text,
        voice: options.kokoroVoice || "af_heart",
        response_format: "mp3",
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Kokoro ${response.status}`);
    return URL.createObjectURL(await response.blob());
  }, []);

  const playUrl = useCallback(
    (url: string): Promise<boolean> =>
      new Promise((resolve) => {
        const player = new Audio(url);
        playbackRef.current = player;
        let settled = false;
        const finish = (ok: boolean): void => {
          if (settled) return;
          settled = true;
          URL.revokeObjectURL(url);
          if (playbackRef.current === player) playbackRef.current = null;
          resolve(ok);
        };
        player.onended = () => finish(true);
        player.onerror = () => finish(false);
        void player.play().catch(() => finish(false));
      }),
    [],
  );

  const speak = useCallback(
    (text: string) => {
      const options = optionsRef.current;
      if (!options.speakReplies || !text.trim()) return;
      if ((options.tts ?? "system") !== "kokoro") {
        speakSystem(text);
        return;
      }
      cancelSpeech();
      speakingRef.current = true;
      setPhaseBoth("speaking");
      const run = speechRunRef.current;
      const chunks = splitSpeech(text.slice(0, 4000));
      void (async () => {
        try {
          let pending: Promise<string> | null = fetchSpeech(chunks[0]!);
          let index = 0;
          while (pending) {
            const url = await pending;
            if (run !== speechRunRef.current) {
              if (url) URL.revokeObjectURL(url);
              return;
            }
            if (!url) break;
            index += 1;
            // Start the next sentence while this one plays: the gap between
            // sentences stays near zero instead of a full synthesis round-trip.
            pending = index < chunks.length ? fetchSpeech(chunks[index]!).catch(() => "") : null;
            const played = await playUrl(url);
            if (run !== speechRunRef.current) return;
            if (!played) throw new Error("audio playback failed");
          }
          speakingRef.current = false;
          if (phaseRef.current === "speaking") setPhaseBoth("listening");
        } catch {
          // Server down or bad audio: fall back to the system voice.
          speakingRef.current = false;
          if (run === speechRunRef.current) speakSystem(text);
        }
      })();
    },
    [cancelSpeech, fetchSpeech, playUrl, setPhaseBoth, speakSystem],
  );

  const handleFinal = useCallback(
    (clean: string) => {
      if (!clean) return;
      if (speakingRef.current) cancelSpeech();

      if (optionsRef.current.requireWake === false) {
        // A live conversation does not need a wake word: the user already
        // pressed the voice button.
        optionsRef.current.onCommand(clean);
        setPhaseBoth("thinking");
        return;
      }
      if (!awakeRef.current) {
        // Matched by sound, not spelling: «كربون», «كربان», «سربون» or "carbon" all wake it.
        const hit = findWake(clean, optionsRef.current.wakeWord);
        if (hit) {
          awakeRef.current = true;
          const stripped = clean.slice(hit.end).replace(/^[\s,.،؛:!?…]+/, "");
          setPhaseBoth("listening");
          if (stripped) {
            optionsRef.current.onCommand(stripped);
            setPhaseBoth("thinking");
          }
        }
        return;
      }
      optionsRef.current.onCommand(clean);
      setPhaseBoth("thinking");
      awakeRef.current = false;
    },
    [cancelSpeech, setPhaseBoth],
  );

  /**
   * Where Whisper really listens. The local voice server moves to the next free
   * port when another app owns 8000, and reports the port it chose in /health.
   */
  const sttBaseRef = useRef<{ key: string; url: string } | null>(null);
  const resolveSttBase = useCallback(async (): Promise<string> => {
    const settings = optionsRef.current;
    const configured = (settings.sttUrl ?? "").replace(/\/+$/, "");
    // A remote endpoint is used as given; only loopback is ours to resolve.
    if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])([:/]|$)/i.test(configured)) return configured;
    const ttsBase = (settings.kokoroUrl || "http://127.0.0.1:8880").replace(/\/+$/, "");
    const key = `${ttsBase}|${configured}`;
    if (sttBaseRef.current?.key === key) return sttBaseRef.current.url;
    let url = configured;
    try {
      const response = await fetch(`${ttsBase}/health`, { signal: AbortSignal.timeout(1200) });
      const info = (await response.json()) as { stt_port?: number };
      if (typeof info.stt_port === "number" && info.stt_port > 0) url = `http://127.0.0.1:${info.stt_port}`;
    } catch {
      // Server still starting: try the configured URL and ask again next time.
      return configured;
    }
    sttBaseRef.current = { key, url };
    return url;
  }, []);

  const transcribe = useCallback(async (blob: Blob): Promise<string> => {
    const url = await resolveSttBase();
    const form = new FormData();
    form.append("file", blob, "speech.webm");
    form.append("model", optionsRef.current.sttModel || "whisper-1");
    const language = optionsRef.current.detectLanguage
      ? ""
      : (optionsRef.current.language ?? "").trim();
    if (language) form.append("language", language);
    // Bias the recogniser toward the wake word: without this Whisper tends to
    // drop a short first word and the command is then never accepted.
    const wake = (optionsRef.current.wakeWord ?? "").trim();
    if (wake) form.append("hotwords", wake);
    const response = await fetch(`${url}/v1/audio/transcriptions`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`STT ${response.status}`);
    const payload = (await response.json()) as { text?: string };
    return (payload.text ?? "").trim();
  }, [resolveSttBase]);

  /** Local Whisper path: capture one utterance, cut it on silence, transcribe immediately. */
  const startLocalListening = useCallback(async (token: number) => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (token !== lifecycleRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    sttStreamRef.current = stream;
    const context = new AudioContext();
    sttContextRef.current = context;
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : "";
    let chunks: Blob[] = [];
    let startedAt = 0;
    let lastVoiceAt = 0;
    // Follow the room instead of a fixed threshold: a fan or a quiet laptop mic
    // would otherwise keep the recorder open or never open it at all. The first
    // ~700ms only observe the room so the gate starts above its noise, not below.
    let noise = 0.004;
    let calibrating = 12;
    let noisePeak = 0;
    const startThreshold = (): number => Math.max(VAD_START_FLOOR, noise * 2.5);
    const silenceThreshold = (): number => Math.max(VAD_SILENCE_FLOOR, noise * 1.5);

    const beginUtterance = (): void => {
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;
      chunks = [];
      startedAt = performance.now();
      lastVoiceAt = startedAt;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        chunks = [];
        if (recorderRef.current === recorder) recorderRef.current = null;
        if (blob.size < 4000 || phaseRef.current === "off") return;
        void transcribe(blob)
          .then((text) => {
            if (!text || phaseRef.current === "off") return;
            setTranscript(text);
            handleFinal(text);
          })
          .catch(() => {
            // Keep listening quietly; a missing server should not spam the user.
          });
      };
      recorder.start();
    };

    const finishUtterance = (): void => {
      const recorder = recorderRef.current;
      if (recorder && recorder.state === "recording") recorder.stop();
    };

    // A timer, not requestAnimationFrame: capture must keep working when the
    // window is occluded or in the background.
    const tick = (): void => {
      if (!sttStreamRef.current) return;
      if (phaseRef.current !== "listening") {
        finishUtterance();
        return;
      }
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) {
        const value = (sample - 128) / 128;
        sum += value * value;
      }
      const rms = Math.sqrt(sum / samples.length);
      const now = performance.now();
      if (calibrating > 0) {
        noisePeak = Math.max(noisePeak, rms);
        calibrating -= 1;
        if (calibrating === 0) noise = Math.max(0.003, noisePeak);
        return;
      }
      const recorder = recorderRef.current;
      if (rms > startThreshold()) {
        lastVoiceAt = now;
        if (!recorder) beginUtterance();
        return;
      }
      if (!recorder) {
        // Between utterances, learn the ambient floor (door, fans, street).
        noise = noise * 0.95 + rms * 0.05;
        return;
      }
      if (now - startedAt > VAD_MAX_UTTERANCE_MS) {
        finishUtterance();
        return;
      }
      const quiet = rms < silenceThreshold() && now - lastVoiceAt > VAD_SILENCE_MS;
      const long = now - startedAt > VAD_MIN_SPEECH_MS;
      if (quiet && long) finishUtterance();
    };
    tick();
    localTimerRef.current = setInterval(tick, 60);
  }, [handleFinal, transcribe]);

  const stopLocalListening = useCallback(() => {
    if (localTimerRef.current) clearInterval(localTimerRef.current);
    localTimerRef.current = null;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state === "recording") recorder.stop();
    void sttContextRef.current?.close();
    sttContextRef.current = null;
    sttStreamRef.current?.getTracks().forEach((track) => track.stop());
    sttStreamRef.current = null;
  }, []);

  const ensureRecognition = useCallback((): SpeechRecognitionLike | null => {
    if (recognitionRef.current) return recognitionRef.current;
    const Ctor = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Ctor) return null;
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = optionsRef.current.language;

    recognition.onresult = (event) => {
      let interim = "";
      let final = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]!;
        const text = result[0]?.transcript ?? "";
        if (result.isFinal) final += text;
        else interim += text;
      }
      if (interim && speakingRef.current) cancelSpeech();
      if (interim) setTranscript(interim);
      if (final) {
        const clean = final.trim();
        setTranscript(clean);
        handleFinal(clean);
      }
    };
    recognition.onend = () => {
      if (phaseRef.current !== "off" && phaseRef.current !== "speaking") {
        try {
          recognition.start();
        } catch {
          /* already started */
        }
      }
    };
    recognition.onerror = () => {
      /* keep quiet; browser reports aborted frequently */
    };
    recognitionRef.current = recognition;
    return recognition;
  }, [cancelSpeech, handleFinal]);

  const start = useCallback(async () => {
    if (!supported || phaseRef.current !== "off") return;
    const token = ++lifecycleRef.current;
    const local = Boolean((optionsRef.current.sttUrl ?? "").trim());
    awakeRef.current = false;
    setError(null);
    if (local) {
      // A blocked microphone should say so instead of showing "listening" and
      // capturing nothing.
      const state = await navigator.permissions
        ?.query({ name: "microphone" as PermissionName })
        .then((status) => status.state)
        .catch(() => "granted" as PermissionState);
      if (state === "denied") {
        setError("mic-denied");
        stopMeter();
        setPhaseBoth("off");
        return;
      }
    }
    await startMeter(token);
    if (token !== lifecycleRef.current) return;
    // The local recorder only captures while the phase is listening.
    setPhaseBoth("listening");
    if (local) {
      await startLocalListening(token).catch((failure: unknown) => {
        if (token !== lifecycleRef.current) return;
        // Microphone refused: do not report a listening state that captures nothing.
        const name = (failure as { name?: string } | null)?.name;
        setError(name === "NotAllowedError" || name === "SecurityError" ? "mic-denied" : "mic-failed");
        stopMeter();
        setPhaseBoth("off");
      });
      return;
    }
    const recognition = ensureRecognition();
    if (recognition) {
      try {
        recognition.start();
      } catch {
        /* already running */
      }
    }
  }, [ensureRecognition, setPhaseBoth, startLocalListening, startMeter, supported]);

  const stop = useCallback(() => {
    // The local recorder restarts itself unless the phase is already off.
    lifecycleRef.current += 1;
    setPhaseBoth("off");
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    stopLocalListening();
    stopMeter();
    cancelSpeech();
    awakeRef.current = false;
    setTranscript("");
  }, [cancelSpeech, setPhaseBoth, stopLocalListening, stopMeter]);

  useEffect(() => {
    if (!options.enabled) {
      stop();
      return;
    }
    // A different transcription server means a different capture session, so
    // tear the old one down before starting: otherwise `start` bails out while
    // the previous session still owns the microphone.
    stop();
    void start();
    return () => {
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.enabled, options.sttUrl]);

  useEffect(() => {
    if (options.language && recognitionRef.current) recognitionRef.current.lang = options.language;
  }, [options.language]);

  return { phase, level, transcript, error, supported, start, stop, speak, cancelSpeech };
}

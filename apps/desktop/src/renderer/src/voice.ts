import { useCallback, useEffect, useRef, useState } from "react";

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
  onCommand: (text: string) => void;
}

export interface VoiceApi {
  phase: VoicePhase;
  level: number;
  transcript: string;
  supported: boolean;
  start: () => Promise<void>;
  stop: () => void;
  speak: (text: string) => void;
  cancelSpeech: () => void;
}

/** Seconds of audio each local transcription request covers. */
const STT_SEGMENT_MS = 5000;

export function useVoice(options: VoiceOptions): VoiceApi {
  const [phase, setPhase] = useState<VoicePhase>("off");
  const [level, setLevel] = useState(0);
  const [transcript, setTranscript] = useState("");
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const playbackRef = useRef<HTMLAudioElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const sttStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const segmentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef(0);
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

  const startMeter = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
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
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    const player = playbackRef.current;
    if (player) {
      player.pause();
      player.src = "";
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
      const base = (options.kokoroUrl || "http://127.0.0.1:8880").replace(/\/+$/, "");
      void (async () => {
        try {
          const response = await fetch(`${base}/v1/audio/speech`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              model: "kokoro",
              input: text.slice(0, 4000),
              voice: options.kokoroVoice || "af_heart",
              response_format: "mp3",
            }),
            signal: AbortSignal.timeout(30_000),
          });
          if (!response.ok) throw new Error(`Kokoro ${response.status}`);
          const url = URL.createObjectURL(await response.blob());
          const player = new Audio(url);
          playbackRef.current = player;
          const finish = (fallback: boolean): void => {
            URL.revokeObjectURL(url);
            if (playbackRef.current === player) playbackRef.current = null;
            if (fallback) {
              // A silent failure would leave the user thinking the assistant is mute.
              speakSystem(text);
              return;
            }
            speakingRef.current = false;
            if (phaseRef.current === "speaking") setPhaseBoth("listening");
          };
          player.onended = () => finish(false);
          player.onerror = () => finish(true);
          await player.play();
        } catch {
          // Server down or misconfigured: fall back to the system voice.
          speakingRef.current = false;
          speakSystem(text);
        }
      })();
    },
    [cancelSpeech, setPhaseBoth, speakSystem],
  );

  const handleFinal = useCallback(
    (clean: string) => {
      if (!clean) return;
      if (speakingRef.current) cancelSpeech();
      const wake = optionsRef.current.wakeWord.toLowerCase();
      const lower = clean.toLowerCase();
      if (!awakeRef.current) {
        if (wake && lower.includes(wake)) {
          awakeRef.current = true;
          const stripped = clean.slice(lower.indexOf(wake) + wake.length).replace(/^[\s,.]+/, "");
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

  const transcribe = useCallback(async (blob: Blob): Promise<string> => {
    const url = (optionsRef.current.sttUrl ?? "").replace(/\/+$/, "");
    const form = new FormData();
    form.append("file", blob, "speech.webm");
    form.append("model", optionsRef.current.sttModel || "whisper-1");
    const response = await fetch(`${url}/v1/audio/transcriptions`, { method: "POST", body: form });
    if (!response.ok) throw new Error(`STT ${response.status}`);
    const payload = (await response.json()) as { text?: string };
    return (payload.text ?? "").trim();
  }, []);

  /** Local Whisper path: record fixed segments and send each one for transcription. */
  const startLocalListening = useCallback(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    sttStreamRef.current = stream;
    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "";
    const record = (): void => {
      if (phaseRef.current === "off") return;
      if (phaseRef.current === "speaking") {
        // Never record the assistant's own voice; resume once it stops talking.
        segmentTimer.current = setTimeout(record, 400);
        return;
      }
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        chunksRef.current = [];
        if (blob.size > 4000 && phaseRef.current !== "off") {
          void transcribe(blob)
            .then((text) => {
              if (!text) return;
              setTranscript(text);
              handleFinal(text);
            })
            .catch(() => {
              // Keep listening quietly; a missing server should not spam the user.
            });
        }
        record();
      };
      recorder.start();
      segmentTimer.current = setTimeout(() => {
        if (recorder.state === "recording") recorder.stop();
      }, STT_SEGMENT_MS);
    };
    record();
  }, [handleFinal, transcribe]);

  const stopLocalListening = useCallback(() => {
    if (segmentTimer.current) clearTimeout(segmentTimer.current);
    segmentTimer.current = null;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state === "recording") recorder.stop();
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
    await startMeter();
    const local = Boolean((optionsRef.current.sttUrl ?? "").trim());
    awakeRef.current = false;
    // The local recorder only captures while the phase is listening.
    setPhaseBoth("listening");
    if (local) {
      await startLocalListening().catch(() => {
        // Microphone refused: do not report a listening state that captures nothing.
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
    if (options.enabled) void start();
    else stop();
    return () => {
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.enabled, options.sttUrl]);

  useEffect(() => {
    if (options.language && recognitionRef.current) recognitionRef.current.lang = options.language;
  }, [options.language]);

  return { phase, level, transcript, supported, start, stop, speak, cancelSpeech };
}

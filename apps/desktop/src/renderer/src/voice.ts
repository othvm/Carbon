import { useCallback, useEffect, useRef, useState } from "react";

export type VoicePhase = "off" | "idle" | "listening" | "thinking" | "speaking" | "working";

export interface VoiceOptions {
  enabled: boolean;
  wakeWord: string;
  language: string;
  speakReplies: boolean;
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

export function useVoice(options: VoiceOptions): VoiceApi {
  const [phase, setPhase] = useState<VoicePhase>("off");
  const [level, setLevel] = useState(0);
  const [transcript, setTranscript] = useState("");
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const rafRef = useRef(0);
  const awakeRef = useRef(false);
  const speakingRef = useRef(false);
  const phaseRef = useRef<VoicePhase>("off");
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const supported =
    typeof window !== "undefined" &&
    Boolean(window.SpeechRecognition || window.webkitSpeechRecognition) &&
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
    speakingRef.current = false;
    if (phaseRef.current === "speaking") setPhaseBoth("listening");
  }, [setPhaseBoth]);

  const speak = useCallback(
    (text: string) => {
      if (!optionsRef.current.speakReplies || !text.trim()) return;
      if (typeof speechSynthesis === "undefined") return;
      speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text.slice(0, 4000));
      utterance.lang = optionsRef.current.language;
      utterance.rate = 1.02;
      utterance.pitch = 0.95;
      speakingRef.current = true;
      setPhaseBoth("speaking");
      utterance.onend = () => {
        speakingRef.current = false;
        setPhaseBoth("listening");
      };
      utterance.onerror = () => {
        speakingRef.current = false;
        setPhaseBoth("listening");
      };
      speechSynthesis.speak(utterance);
    },
    [setPhaseBoth],
  );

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
      if (interim && speakingRef.current) {
        cancelSpeech();
      }
      if (interim) setTranscript(interim);
      if (final) {
        const clean = final.trim();
        setTranscript(clean);
        if (!clean) return;
        if (speakingRef.current) cancelSpeech();
        const wake = optionsRef.current.wakeWord.toLowerCase();
        const lower = clean.toLowerCase();
        if (!awakeRef.current) {
          if (wake && lower.includes(wake)) {
            awakeRef.current = true;
            const stripped = clean.slice(lower.indexOf(wake) + wake.length).replace(/^[\s,،.:]+/, "");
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
  }, [cancelSpeech, setPhaseBoth]);

  const start = useCallback(async () => {
    if (!supported) return;
    await startMeter();
    const recognition = ensureRecognition();
    if (recognition) {
      try {
        recognition.start();
      } catch {
        /* already running */
      }
    }
    awakeRef.current = false;
    setPhaseBoth("listening");
  }, [ensureRecognition, setPhaseBoth, startMeter, supported]);

  const stop = useCallback(() => {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    stopMeter();
    cancelSpeech();
    awakeRef.current = false;
    setPhaseBoth("off");
    setTranscript("");
  }, [cancelSpeech, setPhaseBoth, stopMeter]);

  useEffect(() => {
    if (options.enabled) void start();
    else stop();
    return () => {
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.enabled]);

  useEffect(() => {
    if (options.language && recognitionRef.current) recognitionRef.current.lang = options.language;
  }, [options.language]);

  return { phase, level, transcript, supported, start, stop, speak, cancelSpeech };
}

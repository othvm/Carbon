/// <reference types="vite/client" />

interface CarbonBridgeApi {
  platform: string;
  connection(): Promise<{ baseUrl: string; token: string }>;
  windowAction(action: "minimize" | "maximize" | "close"): Promise<void>;
  openBar(): Promise<void>;
  pickFolder(): Promise<{ ok: boolean; path?: string; name?: string }>;
  createShortcut(): Promise<{ ok: boolean; path: string; message?: string }>;
}

interface Window {
  carbon?: CarbonBridgeApi;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  SpeechRecognition?: new () => SpeechRecognitionLike;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface SpeechResultEventLike {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}

#!/usr/bin/env python3
"""Carbon local voice server.

One process, two OpenAI-compatible endpoints:

  POST /v1/audio/speech          Kokoro-82M (local ONNX) for English and the
                                 languages it ships voices for; Arabic is routed
                                 to Edge neural TTS (no API key) because Kokoro
                                 has no Arabic voices.
  POST /v1/audio/transcriptions  faster-whisper (local CTranslate2).
  GET  /health                   readiness, models, engines.

Models load once at startup so the first spoken reply is not penalised by
model loading. Responses are cached briefly so repeated short replies replay
instantly.

Run:  python tools/local-voice/server.py
Env:  CARBON_ARABIC_VOICE (default ar-EG-SalmaNeural), CARBON_WHISPER_MODEL,
      CARBON_WHISPER_DEVICE, KOKORO_DIR
"""
from __future__ import annotations

import argparse
import asyncio
import io
import json
import os
import re
import socket
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import wave
from collections import OrderedDict
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np

ARABIC_RE = re.compile(r"[\u0600-\u06FF]")
EDGE_VOICE_RE = re.compile(r"^[a-z]{2,3}-[A-Z]{2}-\w+Neural$")
SENTENCE_RE = re.compile(r"(?<=[.!?؟…؛:])\s+")

KOKORO_LANGS = {
    "af": "en-us", "am": "en-us",
    "bf": "en-gb", "bm": "en-gb",
    "ef": "es", "em": "es",
    "ff": "fr-fr",
    "hf": "hi", "hm": "hi",
    "if": "it", "im": "it",
    "jf": "ja", "jm": "ja",
    "pf": "pt-br", "pm": "pt-br",
    "zf": "cmn", "zm": "cmn",
}

STATE = {
    "kokoro": None,
    "kokoro_voices": set(),
    "kokoro_lock": threading.Lock(),
    "whisper": None,
    "whisper_lock": threading.Lock(),
    "whisper_model": "",
    "whisper_device": "",
    "whisper_compute": "",
    "edge": False,
    "arabic_voice": os.environ.get("CARBON_ARABIC_VOICE", "ar-EG-SalmaNeural"),
    "tts_device": "cpu",
    "tts_port": 0,
    "stt_port": 0,
    "started": time.time(),
}

# Small replay cache: short replies ("Done.", "Sure.") become instant.
CACHE: "OrderedDict[tuple[str, str, float, str], tuple[bytes, str]]" = OrderedDict()
CACHE_LOCK = threading.Lock()
CACHE_MAX_BYTES = 24 * 1024 * 1024
cache_bytes = 0


def log(message: str) -> None:
    print(f"[voice {time.strftime('%H:%M:%S')}] {message}", flush=True)


def kokoro_lang(voice: str) -> str:
    return KOKORO_LANGS.get((voice or "af_heart").split("_")[0], "en-us")


def wav_bytes(samples, sample_rate: int) -> bytes:
    pcm = (np.clip(np.asarray(samples, dtype=np.float32), -1.0, 1.0) * 32767.0).astype("<i2")
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(int(sample_rate))
        writer.writeframes(pcm.tobytes())
    return buffer.getvalue()


def edge_speech(text: str, voice: str, rate: str = "+0%") -> bytes:
    import edge_tts

    async def once() -> bytes:
        audio = bytearray()
        async for chunk in edge_tts.Communicate(text, voice, rate=rate).stream():
            if chunk["type"] == "audio":
                audio.extend(chunk["data"])
        return bytes(audio)

    async def run() -> bytes:
        try:
            return await once()
        except Exception:  # noqa: BLE001 - "NoAudioReceived" on a cold connection
            # One retry keeps the persona instead of failing the whole reply.
            return await once()

    return asyncio.run(run())


# Offline last resort: the voice the operating system already ships. Windows uses
# SAPI through PowerShell, macOS `say`, Linux espeak-ng; the sample rate is fixed
# so the browser can play the WAV without a header fix-up.
SAPI_SCRIPT = """param(
  [string]$TextFile,
  [string]$OutFile,
  [string]$Lang,
  [int]$Rate
)
Add-Type -AssemblyName System.Speech
$text = Get-Content -Raw -Encoding UTF8 $TextFile
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice = $synth.GetInstalledVoices() | Where-Object {
  $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq $Lang
} | Select-Object -First 1
if (-not $voice) { throw "no $Lang voice installed" }
$synth.SelectVoice($voice.VoiceInfo.Name)
$synth.Rate = $Rate
$synth.SetOutputToWaveFile($OutFile)
$synth.Speak($text)
$synth.Dispose()
"""


def system_speech(text: str, lang: str, speed: float) -> bytes | None:
    """Speak with the OS voice; None when the platform has no matching voice."""
    rate = max(-10, min(10, round((speed - 1) * 10)))
    try:
        with tempfile.TemporaryDirectory(prefix="carbon-voice-") as folder:
            out = os.path.join(folder, "speech.wav")
            if os.name == "nt":
                script = os.path.join(folder, "speak.ps1")
                text_file = os.path.join(folder, "text.txt")
                with open(script, "w", encoding="utf-8") as handle:
                    handle.write(SAPI_SCRIPT)
                with open(text_file, "w", encoding="utf-8") as handle:
                    handle.write(text)
                process = subprocess.run(
                    ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script,
                     "-TextFile", text_file, "-OutFile", out, "-Lang", lang, "-Rate", str(rate)],
                    capture_output=True, timeout=90, check=False)
            elif sys.platform == "darwin":
                process = subprocess.run(
                    ["say", "--file-format=WAVE", "--data-format=LEI16@22050", "-o", out, text],
                    capture_output=True, timeout=90, check=False)
            else:
                process = subprocess.run(
                    ["espeak-ng", "-v", lang, "-s", str(int(175 * speed)), "-w", out, text],
                    capture_output=True, timeout=90, check=False)
            if process.returncode != 0:
                detail = process.stderr.decode("utf-8", "replace")[:160]
                log(f"system voice failed for '{lang}': {detail}")
                return None
            with open(out, "rb") as handle:
                return handle.read() or None
    except (OSError, subprocess.SubprocessError) as error:
        log(f"system voice unavailable: {type(error).__name__}: {error}")
        return None


def cache_get(key):
    with CACHE_LOCK:
        entry = CACHE.get(key)
        if entry is not None:
            CACHE.move_to_end(key)
        return entry


def cache_put(key, value):
    global cache_bytes
    size = len(value[0])
    with CACHE_LOCK:
        previous = CACHE.pop(key, None)
        if previous:
            cache_bytes -= len(previous[0])
        CACHE[key] = value
        cache_bytes += size
        while cache_bytes > CACHE_MAX_BYTES and CACHE:
            _key, removed = CACHE.popitem(last=False)
            cache_bytes -= len(removed[0])


def synthesize(text: str, voice: str, speed: float, arabic_voice: str = "") -> tuple[bytes, str, str, str]:
    """Return (audio, content_type, engine, voice actually used)."""
    cleaned = " ".join(text.split()).strip()
    if not cleaned:
        raise ValueError("input is empty")

    arabic = bool(ARABIC_RE.search(cleaned))
    explicit_edge = bool(EDGE_VOICE_RE.match(voice or ""))
    if arabic or explicit_edge:
        # The caller's pick wins, so one persona keeps its voice across scripts.
        target = voice if explicit_edge else (arabic_voice or STATE["arabic_voice"])
        if STATE["edge"]:
            # Edge takes a percentage where Kokoro takes a multiplier.
            rate = f"{(speed - 1) * 100:+.0f}%"
            try:
                return edge_speech(cleaned, target, rate), "audio/mpeg", "edge", target
            except Exception as error:  # noqa: BLE001 - offline is a normal state
                log(f"edge voice unavailable ({type(error).__name__}); using the system voice")
        # Offline, or edge-tts is not installed: an installed OS voice still speaks.
        fallback = system_speech(cleaned, "ar" if arabic else "en", speed)
        if fallback:
            return fallback, "audio/wav", "system", target
        raise RuntimeError(
            "Arabic speech needs edge-tts online, or an installed Arabic system voice "
            "(Windows: Settings › Time & language › Language › add Arabic speech)"
        )

    kokoro = STATE["kokoro"]
    if kokoro is None:
        fallback = system_speech(cleaned, "en", speed)
        if fallback:
            return fallback, "audio/wav", "system", "en"
        raise RuntimeError("Kokoro model is not loaded")
    if voice not in STATE["kokoro_voices"]:
        voice = "af_heart"
    with STATE["kokoro_lock"]:
        samples, sample_rate = kokoro.create(cleaned, voice=voice, speed=speed, lang=kokoro_lang(voice))
    return wav_bytes(samples, sample_rate), "audio/wav", "kokoro", voice


def decode_audio(raw: bytes) -> np.ndarray:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg is required to decode recorded audio")
    process = subprocess.run(
        [ffmpeg, "-nostdin", "-loglevel", "error", "-i", "pipe:0",
         "-f", "f32le", "-ac", "1", "-ar", "16000", "pipe:1"],
        input=raw,
        capture_output=True,
        check=False,
    )
    if process.returncode != 0:
        raise RuntimeError(process.stderr.decode("utf-8", "replace")[:300] or "audio decode failed")
    return np.frombuffer(process.stdout, dtype=np.float32)


def transcribe(audio: np.ndarray, language: str | None, hotwords: str) -> tuple[str, str]:
    model = STATE["whisper"]
    if model is None:
        raise RuntimeError("Whisper model is not loaded")
    with STATE["whisper_lock"]:
        segments, info = model.transcribe(
            audio,
            language=language or None,
            beam_size=1,
            best_of=1,
            vad_filter=False,
            without_timestamps=True,
            condition_on_previous_text=False,
            hotwords=hotwords or None,
        )
        text = "".join(segment.text for segment in segments).strip()
    return text, info.language


def normalize_language(value: str) -> str | None:
    value = (value or "").strip().lower()
    if not value:
        return None
    head = re.split(r"[-_]", value)[0]
    return head if re.fullmatch(r"[a-z]{2,3}", head or "") else None


def parse_multipart(body: bytes, content_type: str) -> dict[str, bytes]:
    message = BytesParser(policy=policy.default).parsebytes(
        b"Content-Type: " + content_type.encode() + b"\r\nMIME-Version: 1.0\r\n\r\n" + body
    )
    fields: dict[str, bytes] = {}
    for part in message.iter_parts():
        name = part.get_param("name", header="content-disposition")
        if not name:
            continue
        fields[name] = part.get_payload(decode=True) or b""
    return fields


class VoiceHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "CarbonVoice/1.0"

    def log_message(self, fmt: str, *args) -> None:  # noqa: A003 - stdlib signature
        log(f"{self.command} {self.path} -> {args[1] if len(args) > 1 else ''}")

    def _send(self, status: int, body: bytes, content_type: str, extra: dict[str, str] | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "content-type, authorization")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Max-Age", "86400")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status: int, payload: dict) -> None:
        self._send(status, json.dumps(payload, ensure_ascii=False).encode(), "application/json")

    def _error(self, status: int, message: str) -> None:
        self._json(status, {"error": {"message": message, "type": "carbon_voice_error"}})

    def do_OPTIONS(self) -> None:  # noqa: N802 - stdlib signature
        self._send(204, b"", "text/plain")

    def do_GET(self) -> None:  # noqa: N802 - stdlib signature
        if self.path.rstrip("/") in ("/health", "/v1/health"):
            self._json(200, {
                "ok": STATE["kokoro"] is not None,
                "tts": "kokoro" if STATE["kokoro"] else None,
                "arabic_tts": "edge" if STATE["edge"] else None,
                "arabic_voice": STATE["arabic_voice"],
                "tts_device": STATE["tts_device"],
                "kokoro_voices": len(STATE["kokoro_voices"]),
                "stt": STATE["whisper_model"] or None,
                "device": STATE["whisper_device"],
                "compute": STATE["whisper_compute"],
                "tts_port": STATE["tts_port"],
                "stt_port": STATE["stt_port"],
                "uptime": round(time.time() - STATE["started"], 1),
            })
            return
        if self.path.rstrip("/") == "/v1/models":
            self._json(200, {"data": [
                {"id": "kokoro", "object": "model", "owned_by": "local"},
                {"id": STATE["whisper_model"] or "whisper", "object": "model", "owned_by": "local"},
            ]})
            return
        self._error(404, "not found")

    def do_POST(self) -> None:  # noqa: N802 - stdlib signature
        started = time.perf_counter()
        path = self.path.split("?", 1)[0].rstrip("/")
        try:
            if path == "/v1/audio/speech":
                self.handle_speech(started)
            elif path == "/v1/audio/transcriptions":
                self.handle_transcription(started)
            else:
                self._error(404, "not found")
        except ValueError as error:
            self._error(400, str(error))
        except RuntimeError as error:
            self._error(503, str(error))
        except Exception as error:  # noqa: BLE001 - keep the server alive
            log(f"unexpected error: {type(error).__name__}: {error}")
            self._error(500, f"{type(error).__name__}: {error}")

    def handle_speech(self, started: float) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        payload = json.loads(self.rfile.read(length) or b"{}")
        text = str(payload.get("input") or "")
        voice = str(payload.get("voice") or "af_heart")
        arabic_voice = str(payload.get("arabic_voice") or "")
        if not EDGE_VOICE_RE.match(arabic_voice):
            arabic_voice = ""
        try:
            speed = float(payload.get("speed") or 1.0)
        except (TypeError, ValueError):
            speed = 1.0
        speed = max(0.5, min(2.0, speed))
        key = (voice, arabic_voice, " ".join(text.split()).strip(), speed, service_label())
        cached = cache_get(key)
        if cached is not None:
            audio, content_type = cached
            self._send(200, audio, content_type, {"X-Carbon-Voice": "cache",
                                                  "X-Carbon-Latency": f"{time.perf_counter() - started:.3f}"})
            return
        audio, content_type, engine, spoken = synthesize(text, voice, speed, arabic_voice)
        cache_put(key, (audio, content_type))
        # The header and the log name the exact voice: "a different voice" is
        # always traceable to the request that asked for it.
        self._send(200, audio, content_type, {
            "X-Carbon-Voice": f"{engine}:{spoken}",
            "X-Carbon-Latency": f"{time.perf_counter() - started:.3f}",
        })
        log(f"speech {len(text)} chars -> {engine}:{spoken} {len(audio) // 1024}KB in {time.perf_counter() - started:.2f}s")

    def handle_transcription(self, started: float) -> None:
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length)
        fields = parse_multipart(body, self.headers.get("Content-Type") or "")
        audio_raw = fields.get("file") or b""
        if not audio_raw:
            raise ValueError("missing file field")
        language = normalize_language(fields.get("language", b"").decode("utf-8", "replace"))
        hotwords = fields.get("hotwords", b"Carbon").decode("utf-8", "replace")
        audio = decode_audio(audio_raw)
        seconds = len(audio) / 16000
        if seconds < 0.15:
            self._json(200, {"text": ""})
            return
        text, detected = transcribe(audio, language, hotwords)
        self._json(200, {"text": text, "language": detected})
        log(f"stt {seconds:.1f}s audio -> '{text}' in {time.perf_counter() - started:.2f}s")


def service_label() -> str:
    """Cache namespace so switching engines never serves stale audio."""
    return "edge" if STATE["edge"] else "local"


def kokoro_providers(device: str) -> list[str]:
    """Kokoro is faster on the CPU; CUDA only when the user asked and it exists."""
    if device == "cuda":
        try:
            import onnxruntime as ort

            if "CUDAExecutionProvider" in ort.get_available_providers():
                return ["CUDAExecutionProvider", "CPUExecutionProvider"]
        except Exception:  # noqa: BLE001 - a missing provider is not an error
            pass
        log("CUDA is not available for Kokoro; staying on the CPU")
    return ["CPUExecutionProvider"]


def load_models(args) -> None:
    chosen = (args.tts_device or os.environ.get("CARBON_TTS_DEVICE", "cpu")).lower()
    STATE["tts_device"] = "cuda" if chosen == "cuda" else "cpu"
    model_dir = args.kokoro_dir or os.path.join(os.path.expanduser("~"), ".kokoro")
    model_path = os.path.join(model_dir, "kokoro-v1.0.onnx")
    voices_path = os.path.join(model_dir, "voices-v1.0.bin")
    if os.path.exists(model_path) and os.path.exists(voices_path):
        started = time.perf_counter()
        import onnxruntime as ort
        from kokoro_onnx import Kokoro

        kokoro = Kokoro(model_path, voices_path)
        # Four threads is the sweet spot on this class of CPU; onnxruntime's
        # default (all cores) is roughly twice as slow for this model.
        options = ort.SessionOptions()
        options.intra_op_num_threads = args.tts_threads
        options.inter_op_num_threads = 2
        kokoro.sess = ort.InferenceSession(model_path, options, providers=kokoro_providers(STATE["tts_device"]))
        STATE["kokoro"] = kokoro
        STATE["kokoro_voices"] = set(kokoro.get_voices())
        log(f"kokoro loaded in {time.perf_counter() - started:.2f}s ({len(STATE['kokoro_voices'])} voices, {args.tts_threads} threads)")
    else:
        log(f"kokoro model not found in {model_dir}")

    try:
        import edge_tts  # noqa: F401

        STATE["edge"] = True
        log("edge neural voices available for Arabic")
    except Exception:  # noqa: BLE001
        STATE["edge"] = False
        log("edge-tts not installed; Arabic speech will fall back to the system voice")

    model_name = args.model or os.environ.get("CARBON_WHISPER_MODEL", "small")
    requested = args.device or os.environ.get("CARBON_WHISPER_DEVICE", "auto")
    started = time.perf_counter()
    from faster_whisper import WhisperModel

    def build(device: str, compute: str) -> WhisperModel:
        model = WhisperModel(model_name, device=device, compute_type=compute, cpu_threads=args.threads)
        # A GPU can load and still fail on the first inference when the CUDA
        # runtime is missing, so probe before committing to it.
        list(model.transcribe(np.zeros(8000, dtype=np.float32), beam_size=1, vad_filter=False)[0])
        return model

    if requested == "auto":
        try:
            model, device, compute = build("cuda", "float16"), "cuda", "float16"
        except Exception as error:  # noqa: BLE001
            log(f"cuda whisper unavailable ({type(error).__name__}: {str(error)[:120]}); using CPU")
            model, device, compute = build("cpu", "int8"), "cpu", "int8"
    else:
        device = requested
        compute = args.compute_type or ("int8" if device == "cpu" else "float16")
        model = build(device, compute)

    STATE["whisper"] = model
    STATE["whisper_model"] = model_name
    STATE["whisper_device"] = device
    STATE["whisper_compute"] = compute
    log(f"whisper {model_name} on {device}/{compute} ready in {time.perf_counter() - started:.2f}s")


def warm() -> None:
    if STATE["kokoro"] is not None:
        started = time.perf_counter()
        with STATE["kokoro_lock"]:
            STATE["kokoro"].create("Ready.", voice="af_heart", speed=1.0, lang="en-us")
        log(f"kokoro warmup {time.perf_counter() - started:.2f}s")
    if STATE["whisper"] is not None:
        started = time.perf_counter()
        with STATE["whisper_lock"]:
            segments, _info = STATE["whisper"].transcribe(np.zeros(16000, dtype=np.float32),
                                                          beam_size=1, vad_filter=False,
                                                          without_timestamps=True)
            list(segments)
        log(f"whisper warmup {time.perf_counter() - started:.2f}s")


def serve(port: int) -> ThreadingHTTPServer:
    server = ThreadingHTTPServer(("127.0.0.1", port), VoiceHandler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, name=f"voice-{port}", daemon=True)
    thread.start()
    return server


def port_free(port: int) -> bool:
    """Windows lets a second socket bind a port already in use, so ask first."""
    probe = socket.socket()
    probe.settimeout(0.25)
    try:
        return probe.connect_ex(("127.0.0.1", port)) != 0
    finally:
        probe.close()


def pick_port(preferred: int) -> int:
    """Another app (a dev server, say) may own the default port."""
    for candidate in range(preferred, preferred + 20):
        if port_free(candidate):
            if candidate != preferred:
                log(f"port {preferred} is taken; using {candidate} instead")
            return candidate
    raise SystemExit(f"no free port near {preferred}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Carbon local Kokoro + Whisper server")
    parser.add_argument("--tts-port", type=int, default=8880)
    parser.add_argument("--stt-port", type=int, default=8000)
    parser.add_argument("--model", default="")
    parser.add_argument("--device", default="")
    parser.add_argument("--tts-device", default="", choices=["", "cpu", "cuda"])
    parser.add_argument("--compute-type", default="")
    parser.add_argument("--threads", type=int, default=8)
    parser.add_argument("--tts-threads", type=int, default=4)
    parser.add_argument("--kokoro-dir", default="")
    parser.add_argument("--no-warm", action="store_true")
    args = parser.parse_args()

    load_models(args)
    if not args.no_warm:
        warm()
    STATE["tts_port"] = pick_port(args.tts_port)
    STATE["stt_port"] = pick_port(args.stt_port)
    servers = [serve(STATE["tts_port"]), serve(STATE["stt_port"])]
    log(f"listening: tts http://127.0.0.1:{STATE['tts_port']}  stt http://127.0.0.1:{STATE['stt_port']}")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        log("stopping")
    finally:
        for server in servers:
            server.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())

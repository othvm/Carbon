import json
import os
import re
import subprocess
import sys

# Optimize CPU threads for fast Whisper + Kokoro neural inference on CPU
_THREADS = str(max(4, min(12, os.cpu_count() or 8)))
os.environ.setdefault("OMP_NUM_THREADS", _THREADS)
os.environ.setdefault("ORT_NUM_THREADS", _THREADS)

KOKORO_DIR = os.path.join(os.path.expanduser("~"), ".kokoro")
KOKORO_MODEL = os.path.join(KOKORO_DIR, "kokoro-v1.0.onnx")
KOKORO_VOICES = os.path.join(KOKORO_DIR, "voices-v1.0.bin")

BILINGUAL_PROMPT = (
    "كربون، سامعني، اعمل سكرين شوت، وريني، الديسكتوب، افتح، الصوت، اللابتوب، "
    "إزيك، عامل إيه، حالة الجهاز، Carbon, Othman, screenshot, desktop."
)

_whisper_model = None
_kokoro_model = None
_jarvis_voice = None


def get_whisper():
    global _whisper_model
    if _whisper_model is None:
        from faster_whisper import WhisperModel
        try:
            _whisper_model = WhisperModel(
                "base", device="cpu", compute_type="int8", local_files_only=True
            )
        except Exception:
            _whisper_model = WhisperModel("base", device="cpu", compute_type="int8")
    return _whisper_model


def get_kokoro():
    global _kokoro_model
    if _kokoro_model is None and os.path.exists(KOKORO_MODEL) and os.path.exists(KOKORO_VOICES):
        from kokoro_onnx import Kokoro
        _kokoro_model = Kokoro(KOKORO_MODEL, KOKORO_VOICES)
    return _kokoro_model


def get_jarvis_voice():
    """Composed British baritone blend matching classic JARVIS acoustics (~124 Hz f0)."""
    global _jarvis_voice
    kokoro = get_kokoro()
    if kokoro is None:
        return None
    if _jarvis_voice is None:
        try:
            daniel = kokoro.get_voice_style("bm_daniel")
            lewis = kokoro.get_voice_style("bm_lewis")
            _jarvis_voice = 0.75 * daniel + 0.25 * lewis
        except Exception:
            _jarvis_voice = "bm_daniel"
    return _jarvis_voice


def _decode_audio_to_16k(audio_path: str):
    import numpy as np
    try:
        import soundfile as sf
        audio, sr = sf.read(audio_path, dtype="float32")
    except Exception:
        # Decode Telegram .oga/.ogg/.mp3 via PyAV when soundfile fails
        import av
        container = av.open(audio_path)
        resampler = av.audio.resampler.AudioResampler(format="flt", layout="mono", rate=16000)
        chunks = []
        for frame in container.decode(audio=0):
            for out_frame in resampler.resample(frame):
                arr = out_frame.to_ndarray()
                chunks.append(arr.reshape(-1))
        container.close()
        audio = np.concatenate(chunks) if chunks else np.array([], dtype=np.float32)
        sr = 16000

    if audio.ndim > 1:
        audio = np.mean(audio, axis=1)
    if sr != 16000 and len(audio) > 0:
        new_len = int(len(audio) * 16000 / sr)
        audio = np.interp(
            np.linspace(0, len(audio) - 1, new_len),
            np.arange(len(audio)),
            audio,
        ).astype(np.float32)
    return audio.astype(np.float32)


def run_stt(audio_path: str):
    if not os.path.exists(audio_path):
        return {"error": f"Audio file not found: {audio_path}"}
    import numpy as np

    audio = _decode_audio_to_16k(audio_path)

    if len(audio) < 2400:
        return {"text": "", "language": "en"}

    rms = float(np.sqrt(np.mean(audio ** 2)))
    if rms < 0.0012:
        return {"text": "", "language": "en"}

    model = get_whisper()
    segments, info = model.transcribe(
        audio,
        vad_filter=True,
        beam_size=1,
        initial_prompt=BILINGUAL_PROMPT,
    )
    text = " ".join(seg.text.strip() for seg in segments).strip()
    return {"text": text, "language": info.language or "en"}


def clean_for_speech(text: str) -> str:
    clean = re.sub(r"!\[[^\]]*\]\([^\)]*\)", "", text)
    clean = re.sub(r"\[[^\]]*\]\([^\)]*\)", "", clean)
    clean = re.sub(r"\([\u0600-\u06FF\s]+\)", "", clean)
    clean = re.sub(r"[A-Za-z]:\\[^\s]+", "", clean)
    clean = re.sub(r"/(artifacts|scratch)/[^\s]+", "", clean)
    clean = re.sub(r"https?://\S+", "", clean)
    clean = clean.replace("`", "").replace("*", "").strip()
    return clean if clean else "Done, sir."


def run_offline_sapi_tts(text: str, wav_path: str):
    safe_text = text.replace("'", "''")
    ps = (
        "Add-Type -AssemblyName System.Speech; "
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
        f"$s.SetOutputToWaveFile('{wav_path}'); "
        f"$s.Speak('{safe_text}'); "
        "$s.Dispose();"
    )
    subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps],
        check=True,
        capture_output=True,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


def master_jarvis_audio(samples):
    import numpy as np
    arr = np.asarray(samples, dtype=np.float32)
    peak = float(np.max(np.abs(arr))) if len(arr) > 0 else 0.0
    if peak > 0.01:
        arr = arr * (0.90 / peak)
    return arr


def run_tts(text: str, out_path: str):
    import soundfile as sf

    spoken = clean_for_speech(text)
    wav_path = os.path.splitext(out_path)[0] + ".wav"
    kokoro = get_kokoro()
    jarvis_voice = get_jarvis_voice()

    if kokoro is not None and jarvis_voice is not None:
        try:
            samples, sample_rate = kokoro.create(
                spoken, voice=jarvis_voice, speed=1.01, lang="en-gb"
            )
            sf.write(wav_path, master_jarvis_audio(samples), sample_rate)
            return {"path": wav_path, "engine": "kokoro-jarvis"}
        except Exception:
            pass

    try:
        run_offline_sapi_tts(spoken, wav_path)
        return {"path": wav_path, "engine": "sapi-offline"}
    except Exception as e:
        return {"error": str(e)}


def main():
    try:
        get_whisper()
    except Exception:
        pass
    try:
        kokoro = get_kokoro()
        jarvis_voice = get_jarvis_voice()
        if kokoro is not None and jarvis_voice is not None:
            import soundfile as sf
            scratch_dir = os.path.join(os.getcwd(), "workspace", "scratch")
            os.makedirs(scratch_dir, exist_ok=True)
            ack_phrases = [
                ("ack_0.wav", "At once, sir."),
                ("ack_1.wav", "Right away, sir."),
                ("ack_2.wav", "On it, sir."),
                ("ack_listening.wav", "Yes, sir. Listening."),
                ("ack_working.wav", "Right away, sir. Executing that now."),
            ]
            for fname, phrase in ack_phrases:
                samples, sr = kokoro.create(
                    phrase, voice=jarvis_voice, speed=1.01, lang="en-gb"
                )
                sf.write(os.path.join(scratch_dir, fname), master_jarvis_audio(samples), sr)
    except Exception:
        pass

    print(json.dumps({"ready": True}), flush=True)

    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            cmd = req.get("cmd")
            if cmd == "stt":
                res = run_stt(req.get("audio_path", ""))
            elif cmd == "tts":
                res = run_tts(req.get("text", ""), req.get("out_path", ""))
            else:
                res = {"error": f"Unknown cmd: {cmd}"}
            print(json.dumps({"id": req_id, **res}), flush=True)
        except Exception as e:
            print(json.dumps({"id": req_id, "error": str(e)}), flush=True)


if __name__ == "__main__":
    main()

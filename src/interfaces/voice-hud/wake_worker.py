"""
Carbon 24/7 Continuous Wake-Word Service
Auto-selects the active physical microphone (skipping silent Bluetooth HFP profiles),
records double-buffered 0.5s hops into a 2.0s rolling window, normalizes gain,
and checks faster-whisper without aggressive VAD stripping so single words ("كربون" / "Carbon") trigger reliably.
"""
import ctypes
import ctypes.wintypes
import json
import os
import queue
import re
import threading
import time
import urllib.request

HUB_PORT = os.environ.get("CARBON_PORT") or os.environ.get("PORT") or "4141"
HUB_URL = os.environ.get("CARBON_HUB_URL", f"http://127.0.0.1:{HUB_PORT}")


def _hub_token():
    """Local Hub API token written by the daemon (storage/hub.token)."""
    try:
        here = os.path.abspath(__file__)
        root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(here))))
        with open(os.path.join(root, "storage", "hub.token"), "r", encoding="utf-8") as fh:
            return fh.read().strip()
    except Exception:
        return ""


HUB_TOKEN = _hub_token()


def hub_headers(extra=None):
    headers = dict(extra or {})
    if HUB_TOKEN:
        headers["X-Carbon-Token"] = HUB_TOKEN
    return headers
SAMPLE_RATE = 16000
HOP_SEC = 0.5
WINDOW_SEC = 2.0
HOP_SAMPLES = int(SAMPLE_RATE * HOP_SEC)
HOP_BYTES = HOP_SAMPLES * 2
WINDOW_SAMPLES = int(SAMPLE_RATE * WINDOW_SEC)
RMS_THRESHOLD = 0.0016

WAKE_REGEX = re.compile(
    r"(carbon|carboon|carbone|corbin|karbon|carvon|carbin|كربون|كاربون|قربون|كربن|كربو|يا\s*كربون|كر\s*بون)",
    re.IGNORECASE,
)

WAVE_FORMAT_PCM = 1
WHDR_DONE = 0x00000001


class WAVEINCAPS2W(ctypes.Structure):
    _fields_ = [
        ("wMid", ctypes.c_ushort),
        ("wPid", ctypes.c_ushort),
        ("vDriverVersion", ctypes.c_uint),
        ("szPname", ctypes.c_wchar * 32),
        ("dwFormats", ctypes.c_uint),
        ("wChannels", ctypes.c_ushort),
        ("wReserved1", ctypes.c_ushort),
    ]


class WAVEFORMATEX(ctypes.Structure):
    _fields_ = [
        ("wFormatTag", ctypes.c_ushort),
        ("nChannels", ctypes.c_ushort),
        ("nSamplesPerSec", ctypes.c_uint),
        ("nAvgBytesPerSec", ctypes.c_uint),
        ("nBlockAlign", ctypes.c_ushort),
        ("wBitsPerSample", ctypes.c_ushort),
        ("cbSize", ctypes.c_ushort),
    ]


class WAVEHDR(ctypes.Structure):
    _fields_ = [
        ("lpData", ctypes.c_char_p),
        ("dwBufferLength", ctypes.c_uint),
        ("dwBytesRecorded", ctypes.c_uint),
        ("dwUser", ctypes.c_size_t),
        ("dwFlags", ctypes.c_uint),
        ("dwLoops", ctypes.c_uint),
        ("lpNext", ctypes.c_void_p),
        ("reserved", ctypes.c_size_t),
    ]


def pick_best_mic_device():
    """Prefer built-in Microphone Array over disconnected Bluetooth HFP Hands-Free devices."""
    winmm = ctypes.windll.winmm
    n = winmm.waveInGetNumDevs()
    if n <= 0:
        return None, "none"
    devices = []
    for i in range(n):
        caps = WAVEINCAPS2W()
        if winmm.waveInGetDevCapsW(i, ctypes.byref(caps), ctypes.sizeof(caps)) == 0:
            devices.append((i, caps.szPname))
    # Prefer internal Microphone Array / USB mic over Bluetooth 'Headset' HFP profile
    for dev_id, name in devices:
        low = name.lower()
        if "array" in low or "realtek" in low or "usb" in low:
            return dev_id, name
    return devices[0] if devices else (0, "Default")


def is_voice_overlay_active():
    try:
        req = urllib.request.Request(
            f"{HUB_URL}/api/overlay/state",
            headers=hub_headers(),
            method="GET",
        )
        with urllib.request.urlopen(req, timeout=0.35) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return bool(data.get("visible")) and data.get("mode") == "voice"
    except Exception:
        return False


def trigger_voice_orb():
    try:
        data = json.dumps({"mode": "voice"}).encode("utf-8")
        req = urllib.request.Request(
            f"{HUB_URL}/api/overlay/show",
            data=data,
            headers=hub_headers({"Content-Type": "application/json"}),
            method="POST",
        )
        urllib.request.urlopen(req, timeout=1.2).close()
    except Exception:
        pass


def load_wake_model():
    from faster_whisper import WhisperModel
    for size in ("tiny", "base"):
        try:
            return WhisperModel(size, device="cpu", compute_type="int8", local_files_only=True)
        except Exception:
            continue
    return WhisperModel("base", device="cpu", compute_type="int8")


def main():
    import numpy as np

    dev_id, dev_name = pick_best_mic_device()
    if dev_id is None:
        print("[WakeWord] No audio input device found; standby disabled.", flush=True)
        return

    winmm = ctypes.windll.winmm
    wfx = WAVEFORMATEX(
        wFormatTag=WAVE_FORMAT_PCM,
        nChannels=1,
        nSamplesPerSec=SAMPLE_RATE,
        nAvgBytesPerSec=SAMPLE_RATE * 2,
        nBlockAlign=2,
        wBitsPerSample=16,
        cbSize=0,
    )

    hwi = ctypes.c_void_p()
    res = winmm.waveInOpen(ctypes.byref(hwi), dev_id, ctypes.byref(wfx), 0, 0, 0)
    if res != 0:
        print(f"[WakeWord] Failed waveInOpen on dev={dev_id} ({dev_name}, err={res}).", flush=True)
        return

    model = load_wake_model()
    print(f"[WakeWord] Listening 24/7 on mic[{dev_id}] '{dev_name}' (\"Carbon\" / \"كربون\").", flush=True)

    audio_q = queue.Queue(maxsize=12)
    stop_evt = threading.Event()

    def capture_loop():
        bufs = [ctypes.create_string_buffer(HOP_BYTES), ctypes.create_string_buffer(HOP_BYTES)]
        hdrs = [
            WAVEHDR(lpData=ctypes.cast(bufs[0], ctypes.c_char_p), dwBufferLength=HOP_BYTES),
            WAVEHDR(lpData=ctypes.cast(bufs[1], ctypes.c_char_p), dwBufferLength=HOP_BYTES),
        ]
        for h in hdrs:
            winmm.waveInPrepareHeader(hwi, ctypes.byref(h), ctypes.sizeof(h))
            winmm.waveInAddBuffer(hwi, ctypes.byref(h), ctypes.sizeof(h))
        winmm.waveInStart(hwi)

        idx = 0
        try:
            while not stop_evt.is_set():
                h = hdrs[idx]
                deadline = time.time() + HOP_SEC + 0.6
                while not (h.dwFlags & WHDR_DONE) and time.time() < deadline and not stop_evt.is_set():
                    time.sleep(0.02)
                if stop_evt.is_set():
                    break
                recorded = h.dwBytesRecorded
                if recorded > 0:
                    raw = bufs[idx].raw[:recorded]
                    arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
                    try:
                        audio_q.put_nowait(arr)
                    except queue.Full:
                        try:
                            audio_q.get_nowait()
                        except queue.Empty:
                            pass
                        audio_q.put_nowait(arr)
                winmm.waveInUnprepareHeader(hwi, ctypes.byref(h), ctypes.sizeof(h))
                h.dwFlags = 0
                h.dwBytesRecorded = 0
                winmm.waveInPrepareHeader(hwi, ctypes.byref(h), ctypes.sizeof(h))
                winmm.waveInAddBuffer(hwi, ctypes.byref(h), ctypes.sizeof(h))
                idx = 1 - idx
        finally:
            winmm.waveInStop(hwi)
            for h in hdrs:
                try:
                    winmm.waveInUnprepareHeader(hwi, ctypes.byref(h), ctypes.sizeof(h))
                except Exception:
                    pass

    cap_thread = threading.Thread(target=capture_loop, daemon=True)
    cap_thread.start()

    ring = np.zeros(0, dtype=np.float32)
    last_trigger = 0.0
    last_overlay_check = 0.0
    last_infer = 0.0
    voice_open = False

    try:
        while True:
            try:
                hop = audio_q.get(timeout=0.5)
            except queue.Empty:
                continue

            ring = np.concatenate([ring, hop])
            if len(ring) > WINDOW_SAMPLES:
                ring = ring[-WINDOW_SAMPLES:]

            now = time.time()
            if now - last_overlay_check > 0.45:
                voice_open = is_voice_overlay_active()
                last_overlay_check = now

            if voice_open or (now - last_trigger < 3.0):
                continue

            # Whisper on every 0.5s hop pinned a CPU core. Inference now runs at
            # most once per ~1s, which still catches a single spoken wake word.
            if now - last_infer < 1.0:
                continue

            if len(ring) < SAMPLE_RATE:
                continue

            tail = ring[-int(SAMPLE_RATE * 1.1):]
            rms = float(np.sqrt(np.mean(tail ** 2)))
            if rms < RMS_THRESHOLD:
                continue

            # Normalize quiet laptop mic signal up cleanly so Whisper recognizes distant speech
            peak = float(np.max(np.abs(ring)))
            norm_audio = np.clip(ring * (0.55 / max(0.02, peak)), -1.0, 1.0)

            last_infer = now
            segments, _ = model.transcribe(
                norm_audio,
                beam_size=1,
                vad_filter=False,
                initial_prompt="كربون، يا كربون، Carbon، Hey Carbon.",
            )
            spoken = " ".join(s.text.strip() for s in segments).strip()
            if spoken and WAKE_REGEX.search(spoken):
                print(f"[WakeWord] Triggered on \"{spoken}\"", flush=True)
                trigger_voice_orb()
                last_trigger = time.time()
                ring = np.zeros(0, dtype=np.float32)
    finally:
        stop_evt.set()
        cap_thread.join(timeout=1.0)
        winmm.waveInClose(hwi)


if __name__ == "__main__":
    main()

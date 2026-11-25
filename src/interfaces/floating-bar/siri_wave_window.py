"""
Native Win32 Per-Pixel Alpha Transparent Siri Wave Overlay (UpdateLayeredWindow)
Zero black box, zero WebView2 swapchain, calm hypnotic Siri aurora lobes
with direct Realtek mic capture + Auto-VAD + Streaming JARVIS Audio Playback.
"""
import ctypes
import ctypes.wintypes
import io
import json
import os
import queue
import threading
import time
import urllib.request
import wave
import winsound
import numpy as np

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


def merge_transcript(prefix, new_text):
    """Join a paused transcript with the continuation without duplicating text.

    Whisper often returns a growing transcript that already contains the prefix,
    which used to produce commands like "open chrome open chrome".
    """
    p = (prefix or "").strip()
    n = (new_text or "").strip()
    if not p:
        return n
    if not n:
        return p
    if n.lower().startswith(p.lower()):
        return n
    if p.lower().endswith(n.lower()):
        return p
    return f"{p} {n}".strip()
WAVE_W = 400
WAVE_H = 116
SPI_GETWORKAREA = 0x0030

WS_POPUP = 0x80000000
WS_EX_LAYERED = 0x00080000
WS_EX_TOPMOST = 0x00000008
WS_EX_TOOLWINDOW = 0x00000080
ULW_ALPHA = 0x00000002
AC_SRC_OVER = 0x00
AC_SRC_ALPHA = 0x01
DIB_RGB_COLORS = 0

WM_DESTROY = 0x0002
WM_LBUTTONDOWN = 0x0201
WM_KEYDOWN = 0x0100
WM_NCLBUTTONDOWN = 0x00A1
HTCAPTION = 2
VK_ESCAPE = 0x1B
VK_SPACE = 0x20

SAMPLE_RATE = 16000
CHUNK_SEC = 0.08
CHUNK_SAMPLES = int(SAMPLE_RATE * CHUNK_SEC)
CHUNK_BYTES = CHUNK_SAMPLES * 2
WAVE_FORMAT_PCM = 1
WHDR_DONE = 0x00000001


class POINT(ctypes.Structure):
    _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]


class SIZE(ctypes.Structure):
    _fields_ = [("cx", ctypes.c_long), ("cy", ctypes.c_long)]


class BLENDFUNCTION(ctypes.Structure):
    _fields_ = [
        ("BlendOp", ctypes.c_byte),
        ("BlendFlags", ctypes.c_byte),
        ("SourceConstantAlpha", ctypes.c_byte),
        ("AlphaFormat", ctypes.c_byte),
    ]


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", ctypes.c_uint32),
        ("biWidth", ctypes.c_long),
        ("biHeight", ctypes.c_long),
        ("biPlanes", ctypes.c_ushort),
        ("biBitCount", ctypes.c_ushort),
        ("biCompression", ctypes.c_uint32),
        ("biSizeImage", ctypes.c_uint32),
        ("biXPelsPerMeter", ctypes.c_long),
        ("biYPelsPerMeter", ctypes.c_long),
        ("biClrUsed", ctypes.c_uint32),
        ("biClrImportant", ctypes.c_uint32),
    ]


class WNDCLASSEXW(ctypes.Structure):
    _fields_ = [
        ("cbSize", ctypes.c_uint),
        ("style", ctypes.c_uint),
        ("lpfnWndProc", ctypes.c_void_p),
        ("cbClsExtra", ctypes.c_int),
        ("cbWndExtra", ctypes.c_int),
        ("hInstance", ctypes.c_void_p),
        ("hIcon", ctypes.c_void_p),
        ("hCursor", ctypes.c_void_p),
        ("hbrBackground", ctypes.c_void_p),
        ("lpszMenuName", ctypes.c_wchar_p),
        ("lpszClassName", ctypes.c_wchar_p),
        ("hIconSm", ctypes.c_void_p),
    ]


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
    winmm = ctypes.windll.winmm
    n = winmm.waveInGetNumDevs()
    if n <= 0:
        return None
    for i in range(n):
        caps = WAVEINCAPS2W()
        if winmm.waveInGetDevCapsW(i, ctypes.byref(caps), ctypes.sizeof(caps)) == 0:
            low = caps.szPname.lower()
            if "array" in low or "realtek" in low or "usb" in low:
                return i
    return 0


def wav_bytes_from_pcm(chunks):
    merged = np.concatenate(chunks) if chunks else np.zeros(0, dtype=np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(merged.tobytes())
    return buf.getvalue()


def resolve_local_audio_path(audio_url: str) -> str:
    if audio_url.startswith("/scratch/"):
        fn = audio_url.replace("/scratch/", "").lstrip("/")
        return os.path.abspath(os.path.join("workspace", "scratch", fn))
    if audio_url.startswith("/artifacts/"):
        fn = audio_url.replace("/artifacts/", "").lstrip("/")
        return os.path.abspath(os.path.join("workspace", "artifacts", fn))
    return audio_url


class SiriWaveOverlay:
    """Floating calm Siri-style translucent layered window with hands-free audio pipeline."""

    def __init__(self, on_visibility_change=None):
        self._on_visibility_change = on_visibility_change
        self._visible = False
        self._state = "idle"  # idle | listening | thinking | speaking
        self._energy = 0.0
        self._smooth_energy = 0.08
        self._phase = 0.0
        self._hwnd = None
        self._stop = False
        self._audio_q = queue.Queue()
        self._turn_epoch = 0
        self._pending_prefix = ""
        self._pending_time = 0.0
        self._state_lock = threading.Lock()

        # Precompute normalized grid for ultra-fast Siri rendering
        self._x = np.linspace(-1.0, 1.0, WAVE_W, dtype=np.float32)[None, :]
        self._y = np.linspace(-1.0, 1.0, WAVE_H, dtype=np.float32)[:, None]
        self._env = np.power(np.clip(1.0 - self._x * self._x, 0.0, 1.0), 1.85)

        self._ready_evt = threading.Event()
        threading.Thread(target=self._ui_thread, daemon=True).start()
        threading.Thread(target=self._playback_thread, daemon=True).start()
        threading.Thread(target=self._mic_thread, daemon=True).start()
        self._ready_evt.wait(timeout=3.0)

    def is_visible(self):
        return self._visible

    def show(self):
        self._visible = True
        self._state = "listening"
        if self._on_visibility_change:
            self._on_visibility_change(True)
        # Warm Qwen asynchronously while user speaks
        def _warm():
            try:
                req = urllib.request.Request(
                    f"{HUB_URL}/api/model/warm",
                    data=b"{}",
                    headers=hub_headers({"Content-Type": "application/json"}),
                    method="POST",
                )
                urllib.request.urlopen(req, timeout=1.5).close()
            except Exception:
                pass
        threading.Thread(target=_warm, daemon=True).start()

        if self._hwnd:
            user32 = ctypes.windll.user32
            x, y = self._bottom_center()
            user32.SetWindowPos(self._hwnd, -1, x, y, WAVE_W, WAVE_H, 0x0040 | 0x0010)
            user32.ShowWindow(self._hwnd, 8)  # SW_SHOWNA

    def hide(self):
        self._visible = False
        self._state = "idle"
        if self._on_visibility_change:
            self._on_visibility_change(False)
        if self._hwnd:
            ctypes.windll.user32.ShowWindow(self._hwnd, 0)

    def _bottom_center(self):
        rect = ctypes.wintypes.RECT()
        user32 = ctypes.windll.user32
        if user32.SystemParametersInfoW(SPI_GETWORKAREA, 0, ctypes.byref(rect), 0):
            wl, wt, wr, wb = rect.left, rect.top, rect.right, rect.bottom
        else:
            wl, wt, wr, wb = 0, 0, user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)
        x = wl + max(0, ((wr - wl) - WAVE_W) // 2)
        y = max(wt + 10, wb - WAVE_H - 12)
        return x, y

    def _render_bgra_premul(self):
        """Render calm, translucent Siri aurora ribbons directly as premultiplied BGRA (alpha=0 outside)."""
        t = self._phase
        target = 0.14
        if self._state == "speaking":
            target = 0.56 + 0.34 * abs(np.sin(time.time() * 4.2))
        elif self._state == "listening":
            target = 0.16 + min(1.0, self._energy) * 0.90
        elif self._state == "thinking":
            target = 0.34 + 0.10 * np.sin(time.time() * 3.0)

        atk = 0.22 if target > self._smooth_energy else 0.10
        self._smooth_energy += (target - self._smooth_energy) * atk
        e = self._smooth_energy

        x = self._x
        y = self._y
        env = self._env

        lobes = [
            # Vivid Siri color dispersion: Electric Sapphire, Crisp Ice Blue, Warm Amber Gold
            (0.62 * e, 3.3, 0.72, 0.0, np.array([255, 130, 58], np.float32)),   # BGR Sapphire
            (0.52 * e, 4.1, -0.58, 1.5, np.array([255, 208, 108], np.float32)), # BGR Ice Cyan
            (0.45 * e, 4.7, 0.86, 2.7, np.array([125, 200, 255], np.float32)),  # BGR Amber Gold
        ]

        accum_bgr = np.zeros((WAVE_H, WAVE_W, 3), dtype=np.float32)
        accum_a = np.zeros((WAVE_H, WAVE_W), dtype=np.float32)

        for amp, k, spd, ph, col_bgr in lobes:
            curve = amp * env * np.sin(x * k + t * spd + ph) * np.cos(x * 1.3 - t * 0.35 + ph)
            bound = np.abs(curve) + 0.020 * env
            dist = np.maximum(0.0, np.abs(y) - bound)
            # Soft translucent ribbon interior + crisp outer crest glow
            fill = np.exp(-dist * 18.0) * 0.48
            rim = np.exp(-np.abs(np.abs(y) - bound) * 30.0) * 0.52
            spine = np.exp(-np.abs(y - curve) * 26.0) * 0.58
            alpha = np.clip((fill + rim + spine) * env, 0.0, 0.90)
            accum_bgr += col_bgr[None, None, :] * (alpha[:, :, None] * 0.75)
            accum_a = np.maximum(accum_a, alpha)

        # Gentle white luminous filament threading smoothly through center
        core_curve = (0.34 * e) * env * np.sin(x * 3.6 + t * 0.65 + 0.4)
        core = np.exp(-np.abs(y - core_curve) * 32.0) * env * 0.72
        accum_bgr += np.array([255.0, 255.0, 255.0], np.float32)[None, None, :] * (core[:, :, None] * 0.80)
        accum_a = np.clip(np.maximum(accum_a, core), 0.0, 1.0)

        # Premultiply BGR cleanly by alpha for Win32 UpdateLayeredWindow
        safe_a = np.maximum(accum_a, 1e-4)
        base_bgr = np.clip(accum_bgr / safe_a[:, :, None], 0.0, 255.0)
        premul = np.zeros((WAVE_H, WAVE_W, 4), dtype=np.uint8)
        premul[:, :, :3] = np.clip(base_bgr * accum_a[:, :, None], 0.0, 255.0).astype(np.uint8)
        premul[:, :, 3] = np.clip(accum_a * 255.0, 0.0, 255.0).astype(np.uint8)
        return premul

    def _ui_thread(self):
        user32 = ctypes.windll.user32
        gdi32 = ctypes.windll.gdi32
        kernel32 = ctypes.windll.kernel32

        user32.DefWindowProcW.argtypes = [
            ctypes.wintypes.HWND,
            ctypes.wintypes.UINT,
            ctypes.wintypes.WPARAM,
            ctypes.wintypes.LPARAM,
        ]
        user32.DefWindowProcW.restype = ctypes.c_ssize_t
        user32.SendMessageW.argtypes = [
            ctypes.wintypes.HWND,
            ctypes.wintypes.UINT,
            ctypes.wintypes.WPARAM,
            ctypes.wintypes.LPARAM,
        ]
        user32.SendMessageW.restype = ctypes.c_ssize_t

        WNDPROC = ctypes.WINFUNCTYPE(
            ctypes.c_ssize_t,
            ctypes.wintypes.HWND,
            ctypes.wintypes.UINT,
            ctypes.wintypes.WPARAM,
            ctypes.wintypes.LPARAM,
        )

        def wnd_proc(hwnd, msg, wparam, lparam):
            if msg == WM_LBUTTONDOWN:
                user32.ReleaseCapture()
                user32.SendMessageW(hwnd, WM_NCLBUTTONDOWN, HTCAPTION, 0)
                return 0
            if msg == WM_KEYDOWN and wparam == VK_ESCAPE:
                self.hide()
                return 0
            if msg == WM_DESTROY:
                return 0
            return user32.DefWindowProcW(hwnd, msg, wparam, lparam)

        self._wndproc_ref = WNDPROC(wnd_proc)
        hinst = kernel32.GetModuleHandleW(None)
        cls_name = "CarbonSiriWavesClass"

        wc = WNDCLASSEXW(
            cbSize=ctypes.sizeof(WNDCLASSEXW),
            style=0,
            lpfnWndProc=ctypes.cast(self._wndproc_ref, ctypes.c_void_p).value,
            cbClsExtra=0,
            cbWndExtra=0,
            hInstance=hinst,
            hIcon=0,
            hCursor=user32.LoadCursorW(0, 32512),
            hbrBackground=0,
            lpszMenuName=None,
            lpszClassName=cls_name,
            hIconSm=0,
        )
        user32.RegisterClassExW(ctypes.byref(wc))

        x, y = self._bottom_center()
        hwnd = user32.CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
            cls_name,
            "CarbonVoiceWaves",
            WS_POPUP,
            x, y, WAVE_W, WAVE_H,
            0, 0, hinst, 0,
        )
        self._hwnd = hwnd

        # Create top-down 32-bit DIBSection for zero-copy per-pixel UpdateLayeredWindow blits
        hdc_screen = user32.GetDC(0)
        hdc_mem = gdi32.CreateCompatibleDC(hdc_screen)
        bmi = BITMAPINFOHEADER(
            biSize=ctypes.sizeof(BITMAPINFOHEADER),
            biWidth=WAVE_W,
            biHeight=-WAVE_H,  # Top-down
            biPlanes=1,
            biBitCount=32,
            biCompression=0,
        )
        bits_ptr = ctypes.c_void_p()
        hbmp = gdi32.CreateDIBSection(hdc_mem, ctypes.byref(bmi), DIB_RGB_COLORS, ctypes.byref(bits_ptr), 0, 0)
        old_bmp = gdi32.SelectObject(hdc_mem, hbmp)

        pt_src = POINT(0, 0)
        sz = SIZE(WAVE_W, WAVE_H)
        blend = BLENDFUNCTION(AC_SRC_OVER, 0, 255, AC_SRC_ALPHA)

        self._ready_evt.set()
        msg = ctypes.wintypes.MSG()
        last_frame = time.time()

        try:
            while not self._stop:
                while user32.PeekMessageW(ctypes.byref(msg), 0, 0, 0, 1):
                    user32.TranslateMessage(ctypes.byref(msg))
                    user32.DispatchMessageW(ctypes.byref(msg))

                if self._visible:
                    # Calm hypnotic Siri step rate (~0.032 idle/listening, ~0.045 speaking)
                    step = 0.048 if self._state == "speaking" else (0.034 + min(0.025, self._energy * 0.025))
                    self._phase += step
                    premul = self._render_bgra_premul()
                    ctypes.memmove(bits_ptr.value, premul.ctypes.data, WAVE_W * WAVE_H * 4)

                    rect = ctypes.wintypes.RECT()
                    user32.GetWindowRect(hwnd, ctypes.byref(rect))
                    pt_dst = POINT(rect.left, rect.top)
                    user32.UpdateLayeredWindow(
                        hwnd, hdc_screen, ctypes.byref(pt_dst), ctypes.byref(sz),
                        hdc_mem, ctypes.byref(pt_src), 0, ctypes.byref(blend), ULW_ALPHA
                    )

                elapsed = time.time() - last_frame
                sleep_time = max(0.008, (1.0 / 35.0) - elapsed)
                time.sleep(sleep_time)
                last_frame = time.time()
        finally:
            gdi32.SelectObject(hdc_mem, old_bmp)
            gdi32.DeleteObject(hbmp)
            gdi32.DeleteDC(hdc_mem)
            user32.ReleaseDC(0, hdc_screen)

    def _interrupt_playback(self):
        try:
            winsound.PlaySound(None, winsound.SND_PURGE)
        except Exception:
            pass
        while not self._audio_q.empty():
            try:
                self._audio_q.get_nowait()
            except queue.Empty:
                break

    def _playback_thread(self):
        while not self._stop:
            try:
                epoch, wav_path = self._audio_q.get(timeout=0.3)
            except queue.Empty:
                continue
            if epoch != self._turn_epoch or not self._visible:
                continue
            self._state = "speaking"
            try:
                if os.path.exists(wav_path):
                    winsound.PlaySound(wav_path, winsound.SND_FILENAME)
            except Exception:
                pass
            if epoch == self._turn_epoch and self._audio_q.empty() and self._state == "speaking":
                self._state = "listening" if self._visible else "idle"

    def _dispatch_utterance(self, pcm_chunks, epoch):
        try:
            self._state = "thinking"
            wav_bytes = wav_bytes_from_pcm(pcm_chunks)

            # 1. STT
            stt_req = urllib.request.Request(
                f"{HUB_URL}/api/voice/stt",
                data=wav_bytes,
                headers=hub_headers({"Content-Type": "audio/wav"}),
                method="POST",
            )
            with urllib.request.urlopen(stt_req, timeout=12) as resp:
                stt = json.loads(resp.read().decode("utf-8"))
            raw_text = (stt.get("text") or "").strip()
            if epoch != self._turn_epoch or not self._visible:
                # Save partial thought if user interrupted while still finishing a sentence
                if raw_text:
                    self._pending_prefix = merge_transcript(self._pending_prefix, raw_text)
                    self._pending_time = time.time()
                return

            if not raw_text:
                self._state = "listening" if self._visible else "idle"
                return

            # Merge any recent mid-pause continuation cleanly so Carbon answers the full thought
            if self._pending_prefix and (time.time() - self._pending_time) < 4.0:
                text = merge_transcript(self._pending_prefix, raw_text)
            else:
                text = raw_text
            # Consume the prefix now; keeping the full sentence here re-ran it
            # when the streaming request failed before reaching voice_done.
            self._pending_prefix = ""
            self._pending_time = time.time()

            # 2. NDJSON Streaming Voice Hub (0ms reflex + speak-first streaming)
            chat_req = urllib.request.Request(
                f"{HUB_URL}/api/voice/stream",
                data=json.dumps({"prompt": text}).encode("utf-8"),
                headers=hub_headers({"Content-Type": "application/json"}),
                method="POST",
            )
            with urllib.request.urlopen(chat_req, timeout=45) as resp:
                for raw_line in resp:
                    if epoch != self._turn_epoch or not self._visible:
                        return
                    line = raw_line.decode("utf-8", errors="ignore").strip()
                    if not line:
                        continue
                    try:
                        ev = json.loads(line)
                        if ev.get("audioUrl") and epoch == self._turn_epoch:
                            if ev.get("type") == "voice_done":
                                self._pending_prefix = ""
                            self._audio_q.put((epoch, resolve_local_audio_path(ev["audioUrl"])))
                    except Exception:
                        pass
            if epoch == self._turn_epoch:
                self._pending_prefix = ""
        except Exception:
            pass
        finally:
            if epoch == self._turn_epoch and self._audio_q.empty() and self._state == "thinking":
                self._state = "listening" if self._visible else "idle"

    def _mic_thread(self):
        dev_id = pick_best_mic_device()
        if dev_id is None:
            return
        winmm = ctypes.windll.winmm
        wfx = WAVEFORMATEX(WAVE_FORMAT_PCM, 1, SAMPLE_RATE, SAMPLE_RATE * 2, 2, 16, 0)
        hwi = ctypes.c_void_p()
        buf = ctypes.create_string_buffer(CHUNK_BYTES)
        hdr = WAVEHDR(lpData=ctypes.cast(buf, ctypes.c_char_p), dwBufferLength=CHUNK_BYTES)

        chunks = []
        speech_started = False
        silence_start = 0.0
        barge_hits = 0
        mic_open = False

        try:
            while not self._stop:
                if not self._visible:
                    if mic_open:
                        winmm.waveInStop(hwi)
                        winmm.waveInClose(hwi)
                        mic_open = False
                    chunks.clear()
                    speech_started = False
                    silence_start = 0.0
                    barge_hits = 0
                    self._energy = 0.0
                    time.sleep(0.06)
                    continue

                if not mic_open:
                    if winmm.waveInOpen(ctypes.byref(hwi), dev_id, ctypes.byref(wfx), 0, 0, 0) != 0:
                        time.sleep(0.25)
                        continue
                    mic_open = True

                hdr.dwFlags = 0
                hdr.dwBytesRecorded = 0
                winmm.waveInPrepareHeader(hwi, ctypes.byref(hdr), ctypes.sizeof(hdr))
                winmm.waveInAddBuffer(hwi, ctypes.byref(hdr), ctypes.sizeof(hdr))
                winmm.waveInStart(hwi)

                dl = time.time() + CHUNK_SEC + 0.25
                while not (hdr.dwFlags & WHDR_DONE) and time.time() < dl and not self._stop:
                    time.sleep(0.01)

                winmm.waveInUnprepareHeader(hwi, ctypes.byref(hdr), ctypes.sizeof(hdr))
                raw = buf.raw[:hdr.dwBytesRecorded]
                if not raw:
                    continue

                arr_i16 = np.frombuffer(raw, dtype=np.int16)
                arr_f = arr_i16.astype(np.float32) / 32768.0
                rms = float(np.sqrt(np.mean(arr_f * arr_f)))

                # Barge-in detection while Carbon is thinking or speaking: immediately yield to human!
                if self._state in ("thinking", "speaking"):
                    if rms >= 0.0085:
                        barge_hits += 1
                        chunks.append(arr_i16)
                        if barge_hits >= 2:
                            if self._state == "speaking":
                                self._pending_prefix = ""
                            self._turn_epoch += 1
                            self._interrupt_playback()
                            self._state = "listening"
                            speech_started = True
                            silence_start = 0.0
                            barge_hits = 0
                            self._energy = min(1.2, rms * 28.0)
                    else:
                        barge_hits = 0
                        if not speech_started:
                            chunks.clear()
                    continue

                # Active human listening with natural 1.35s pause tolerance
                self._energy = min(1.2, rms * 28.0)
                if rms >= 0.0020:
                    if not speech_started:
                        speech_started = True
                        chunks = [arr_i16]
                    else:
                        chunks.append(arr_i16)
                    silence_start = 0.0
                elif speech_started:
                    chunks.append(arr_i16)
                    if silence_start == 0.0:
                        silence_start = time.time()
                    elif time.time() - silence_start >= 1.35:
                        captured = chunks[:]
                        chunks.clear()
                        speech_started = False
                        silence_start = 0.0
                        self._energy = 0.0
                        epoch = self._turn_epoch
                        threading.Thread(
                            target=self._dispatch_utterance, args=(captured, epoch), daemon=True
                        ).start()
        finally:
            if mic_open:
                winmm.waveInStop(hwi)
                winmm.waveInClose(hwi)

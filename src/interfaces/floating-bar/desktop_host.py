import ctypes
import ctypes.wintypes
import json
import os
import sys
import threading
import time
import urllib.request
import webview
import webview.platforms.edgechromium  # Ensure CLR + WebView2 bindings load

from System import Action
from System.Drawing import Color, Icon
from Microsoft.Web.WebView2.Core import CoreWebView2PermissionState

# Import native per-pixel transparent Siri Wave overlay
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from siri_wave_window import SiriWaveOverlay

def _hub_port():
    """Same rule as core/config/hub.ts: any unusable PORT value falls back to 4141."""
    raw = (os.environ.get("CARBON_PORT") or os.environ.get("PORT") or "").strip()
    try:
        port = int(raw)
    except ValueError:
        return "4141"
    return str(port) if 0 < port < 65536 else "4141"


HUB_PORT = _hub_port()
BASE_URL = os.environ.get("CARBON_HUB_URL", f"http://127.0.0.1:{HUB_PORT}")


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
ICON_PATH = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "core", "identity", "carbon.ico")
)

try:
    ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("ProjectCarbon.AI.Desktop")
except Exception:
    pass

MOD_ALT = 0x0001
MOD_CONTROL = 0x0002
MOD_SHIFT = 0x0004
MOD_WIN = 0x0008
MOD_NOREPEAT = 0x4000
VK_C = 0x43
VK_SPACE = 0x20
WM_HOTKEY = 0x0312
SPI_GETWORKAREA = 0x0030

HOTKEY_BAR_PRIMARY = 1      # Ctrl + Alt + C
HOTKEY_BAR_SECONDARY = 2    # Ctrl + Shift + Space
HOTKEY_VOICE_HUD = 3        # Win + Alt + C

BAR_WIDTH = 696
BAR_COLLAPSED_HEIGHT = 70
BAR_EXPANDED_HEIGHT = 500
DOCK_MARGIN_BOTTOM = 14

DWMWA_WINDOW_CORNER_PREFERENCE = 33
DWMWA_BORDER_COLOR = 34
DWMWA_USE_IMMERSIVE_DARK_MODE = 20
DWMWCP_ROUND = 2
DWMWA_COLOR_NONE = 0xFFFFFFFE

GWL_EXSTYLE = -20
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_APPWINDOW = 0x00040000


def get_work_area():
    user32 = ctypes.windll.user32
    rect = ctypes.wintypes.RECT()
    if user32.SystemParametersInfoW(SPI_GETWORKAREA, 0, ctypes.byref(rect), 0):
        return rect.left, rect.top, rect.right, rect.bottom
    return 0, 0, user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)


def wait_for_server(timeout_sec=15):
    start = time.time()
    while time.time() - start < timeout_sec:
        try:
            with urllib.request.urlopen(f"{BASE_URL}/api/health", timeout=1) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.25)
    return False


def apply_dwm_chrome(hwnd):
    if not hwnd:
        return
    try:
        user32 = ctypes.windll.user32
        dwmapi = ctypes.windll.dwmapi

        user32.SetWindowRgn(hwnd, 0, True)

        ex_style = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
        ex_style = (ex_style | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW
        user32.SetWindowLongW(hwnd, GWL_EXSTYLE, ex_style)

        dark_mode = ctypes.c_int(1)
        dwmapi.DwmSetWindowAttribute(
            hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ctypes.byref(dark_mode), ctypes.sizeof(dark_mode)
        )

        corner_pref = ctypes.c_int(DWMWCP_ROUND)
        dwmapi.DwmSetWindowAttribute(
            hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ctypes.byref(corner_pref), ctypes.sizeof(corner_pref)
        )

        border_none = ctypes.c_uint32(DWMWA_COLOR_NONE)
        dwmapi.DwmSetWindowAttribute(
            hwnd, DWMWA_BORDER_COLOR, ctypes.byref(border_none), ctypes.sizeof(border_none)
        )
    except Exception:
        pass


def force_focus_window(title="Carbon"):
    try:
        user32 = ctypes.windll.user32
        hwnd = user32.FindWindowW(None, title)
        if hwnd:
            user32.ShowWindow(hwnd, 9)
            user32.SetForegroundWindow(hwnd)
            apply_dwm_chrome(hwnd)
        return hwnd
    except Exception:
        return 0


class DesktopApi:
    def __init__(self):
        self._window = None
        self._bar_visible = False
        self._expanded = False
        self._perm_hooked = False
        self._icon_applied = False
        self._lock = threading.RLock()
        self._siri_waves = SiriWaveOverlay(on_visibility_change=self._on_voice_vis)

    def _on_voice_vis(self, vis: bool):
        self._report_state("voice" if vis else "bar", vis or self._bar_visible)

    def _attach(self, window):
        self._window = window

    def _ensure_mic_permission(self):
        if self._perm_hooked or not self._window:
            return
        form = getattr(self._window, "native", None)
        br = getattr(form, "browser", None) if form else None
        if not br or not hasattr(br, "webview"):
            return

        def _hook():
            try:
                if br.webview.CoreWebView2 and not self._perm_hooked:
                    def on_perm(_sender, args):
                        args.State = CoreWebView2PermissionState.Allow
                    br.webview.CoreWebView2.PermissionRequested += on_perm
                    self._perm_hooked = True
            except Exception:
                pass

        try:
            br.webview.Invoke(Action(_hook))
        except Exception:
            pass

    def _apply_native_bar_style(self):
        if not self._window:
            return
        form = getattr(self._window, "native", None)
        if not form:
            return

        def _apply():
            try:
                if not self._icon_applied and os.path.exists(ICON_PATH):
                    form.Icon = Icon(ICON_PATH)
                    self._icon_applied = True
                form.BackColor = Color.FromArgb(8, 10, 15)
                apply_dwm_chrome(form.Handle.ToInt64())
            except Exception:
                pass

        try:
            form.Invoke(Action(_apply))
        except Exception:
            pass

    def _bottom_center_position(self, width, height, margin_bottom=DOCK_MARGIN_BOTTOM):
        wl, wt, wr, wb = get_work_area()
        sw = max(width, wr - wl)
        x = wl + max(0, (sw - width) // 2)
        y = max(wt + 10, wb - height - margin_bottom)
        return x, y

    def _report_state(self, mode=None, visible=None):
        m = mode or ("voice" if self._siri_waves.is_visible() else "bar")
        v = visible if visible is not None else (self._bar_visible or self._siri_waves.is_visible())

        def _post():
            try:
                data = json.dumps({"visible": bool(v), "mode": m}).encode("utf-8")
                req = urllib.request.Request(
                    f"{BASE_URL}/api/overlay/state",
                    data=data,
                    headers=hub_headers({"Content-Type": "application/json"}),
                    method="POST",
                )
                urllib.request.urlopen(req, timeout=0.6).close()
            except Exception:
                pass

        threading.Thread(target=_post, daemon=True).start()

    def resize(self, width, height):
        if not self._window:
            return
        with self._lock:
            self._expanded = height > 150
            w, h = int(width), int(height)
            x, y = self._bottom_center_position(w, h)
            self._window.resize(w, h)
            self._window.move(x, y)
            threading.Timer(0.05, self._apply_native_bar_style).start()

    def hide(self):
        with self._lock:
            self._bar_visible = False
            if self._window:
                self._window.hide()
            self._siri_waves.hide()
            self._report_state("bar", False)

    def _show_mode_internal(self, mode="bar"):
        with self._lock:
            if mode == "voice":
                if self._window and self._bar_visible:
                    self._bar_visible = False
                    self._window.hide()
                self._siri_waves.show()
                return

            self._siri_waves.hide()
            if not self._window:
                return
            self._ensure_mic_permission()
            h = BAR_EXPANDED_HEIGHT if self._expanded else BAR_COLLAPSED_HEIGHT
            x, y = self._bottom_center_position(BAR_WIDTH, h)
            self._window.resize(BAR_WIDTH, h)
            self._window.move(x, y)
            self._apply_native_bar_style()
            self._window.show()
            self._bar_visible = True
            self._report_state("bar", True)
            force_focus_window("Carbon")
            threading.Timer(0.08, self._apply_native_bar_style).start()
            try:
                self._window.evaluate_js("setTimeout(() => document.getElementById('promptInput')?.focus(), 60);")
            except Exception:
                pass

    def _toggle_mode_internal(self, mode="bar"):
        if mode == "voice":
            if self._siri_waves.is_visible():
                self._siri_waves.hide()
            else:
                self._show_mode_internal("voice")
            return

        if self._bar_visible:
            self._bar_visible = False
            if self._window:
                self._window.hide()
            self._report_state("bar", False)
        else:
            self._show_mode_internal("bar")

    def switch_mode(self, mode="voice"):
        threading.Timer(0.04, self._show_mode_internal, args=(mode,)).start()
        return True

    def reset_bar(self):
        self._expanded = False
        self.resize(BAR_WIDTH, BAR_COLLAPSED_HEIGHT)


def hotkey_loop(api: DesktopApi):
    user32 = ctypes.windll.user32
    ok_bar_1 = bool(user32.RegisterHotKey(None, HOTKEY_BAR_PRIMARY, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK_C))
    ok_bar_2 = bool(user32.RegisterHotKey(None, HOTKEY_BAR_SECONDARY, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_SPACE))
    ok_voice = bool(user32.RegisterHotKey(None, HOTKEY_VOICE_HUD, MOD_WIN | MOD_ALT | MOD_NOREPEAT, VK_C))

    print(
        f"[DesktopOverlay] Hotkeys active -> Floating Bar: Ctrl+Alt+C ({ok_bar_1}) / Ctrl+Shift+Space ({ok_bar_2}) | Voice HUD: Win+Alt+C ({ok_voice})",
        flush=True,
    )

    msg = ctypes.wintypes.MSG()
    while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) != 0:
        if msg.message == WM_HOTKEY:
            hk_id = msg.wParam
            if hk_id in (HOTKEY_BAR_PRIMARY, HOTKEY_BAR_SECONDARY):
                api._toggle_mode_internal("bar")
            elif hk_id == HOTKEY_VOICE_HUD:
                api._toggle_mode_internal("voice")
        user32.TranslateMessage(ctypes.byref(msg))
        user32.DispatchMessageW(ctypes.byref(msg))


def stdin_command_loop(api: DesktopApi):
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            payload = json.loads(line)
            cmd = payload.get("cmd")
            if cmd == "show":
                api._show_mode_internal(payload.get("mode", "bar"))
            elif cmd == "hide":
                api.hide()
        except Exception:
            pass


def main():
    start_mode = None
    if "--show" in sys.argv:
        idx = sys.argv.index("--show")
        if idx + 1 < len(sys.argv):
            start_mode = sys.argv[idx + 1].lower()

    if not wait_for_server():
        print(f"[DesktopOverlay] Carbon server at {BASE_URL} did not respond in time.", flush=True)
        sys.exit(1)

    api = DesktopApi()
    wl, wt, wr, wb = get_work_area()
    init_x = wl + max(0, ((wr - wl) - BAR_WIDTH) // 2)
    init_y = max(wt + 10, wb - BAR_COLLAPSED_HEIGHT - DOCK_MARGIN_BOTTOM)

    window = webview.create_window(
        "Carbon",
        url=f"{BASE_URL}/bar",
        width=BAR_WIDTH,
        height=BAR_COLLAPSED_HEIGHT,
        min_size=(160, 44),
        x=init_x,
        y=init_y,
        frameless=True,
        transparent=False,
        background_color="#080a0f",
        shadow=False,
        on_top=True,
        resizable=False,
        hidden=(start_mode != "bar"),
        js_api=api,
    )
    api._attach(window)
    api._bar_visible = (start_mode == "bar")

    def on_started():
        t = threading.Thread(target=hotkey_loop, args=(api,), daemon=True)
        t.start()
        threading.Thread(target=stdin_command_loop, args=(api,), daemon=True).start()
        time.sleep(0.9)
        api._ensure_mic_permission()
        api._apply_native_bar_style()
        if start_mode == "voice":
            api._siri_waves.show()
            print("[DesktopOverlay] Siri Voice Waves active (transparent ULW_ALPHA)", flush=True)
        elif start_mode == "bar":
            hwnd = force_focus_window("Carbon")
            print(f"[DesktopOverlay] Window active (mode=bar, hwnd={hwnd})", flush=True)

    webview.start(on_started, gui="edgechromium")


if __name__ == "__main__":
    main()

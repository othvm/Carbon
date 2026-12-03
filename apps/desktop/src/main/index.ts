import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, openSync, readFileSync } from "node:fs";
import net from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, session, shell } from "electron";

let mainWindow: BrowserWindow | null = null;
let core: ChildProcess | null = null;
let connection = { baseUrl: "", token: randomBytes(24).toString("hex") };

const dataDir = (): string =>
  process.env.CARBON_DATA_DIR ? path.resolve(process.env.CARBON_DATA_DIR) : path.join(homedir(), ".carbon");

/** Set by the core's "Run in background" switch: the window must not end the service. */
const backgroundEnabled = (): boolean => {
  try {
    return (
      JSON.parse(readFileSync(path.join(dataDir(), "background.json"), "utf8")) as { enabled?: boolean }
    ).enabled === true;
  } catch {
    return false;
  }
};

/** A core that survived the last window is reused instead of starting a second one:
 *  same database, same routines, same channels, same memory. */
async function adoptCore(): Promise<boolean> {
  try {
    const file = path.join(dataDir(), "runtime.json");
    if (!existsSync(file)) return false;
    const info = JSON.parse(readFileSync(file, "utf8")) as { port?: number; token?: string; pid?: number };
    if (!info.port || !info.token) return false;
    const res = await fetch(`http://127.0.0.1:${info.port}/health`, { signal: AbortSignal.timeout(800) });
    if (!res.ok) return false;
    connection = { baseUrl: `http://127.0.0.1:${info.port}`, token: info.token };
    console.log(`[carbon] adopted the running core at ${connection.baseUrl} (pid ${info.pid})`);
    return true;
  } catch {
    return false;
  }
}

const coreEntry = (): string => {
  if (process.env.CARBON_CORE_ENTRY) return process.env.CARBON_CORE_ENTRY;
  const appPath = app.getAppPath();
  const candidates = [
    path.resolve(appPath, "../core/dist/index.js"),
    path.resolve(appPath, "apps/core/dist/index.js"),
    path.resolve(process.resourcesPath ?? "", "core/index.js"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]!;
};

async function freePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 4318;
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

async function startCore(): Promise<void> {
  if (await adoptCore()) return;
  const port = Number(process.env.CARBON_PORT ?? (await freePort()));
  connection = { baseUrl: `http://127.0.0.1:${port}`, token: connection.token };
  const entry = coreEntry();
  if (!existsSync(entry)) {
    console.error(`[carbon] core entry missing: ${entry}`);
    return;
  }
  const nodeBinary = process.env.CARBON_NODE || (app.isPackaged ? process.execPath : "node");
  // Detached and logged to a file, so a background core keeps running after the
  // window closes instead of dying on a closed stdout pipe.
  const log = openSync(path.join(dataDir(), "core.log"), "a");
  core = spawn(nodeBinary, [entry], {
    cwd: path.dirname(entry),
    env: {
      ...process.env,
      CARBON_PORT: String(port),
      CARBON_TOKEN: connection.token,
      ELECTRON_RUN_AS_NODE: app.isPackaged ? "1" : "",
    },
    stdio: ["ignore", log, log],
    detached: true,
    windowsHide: true,
  });
  core.unref();
  core.on("exit", (code) => console.log(`[carbon] core exited ${code}`));

  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const res = await fetch(`${connection.baseUrl}/health`, { signal: AbortSignal.timeout(500) });
      if (res.ok) {
        console.log(`[carbon] core ready at ${connection.baseUrl}`);
        return;
      }
    } catch {
      /* retry */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  console.error("[carbon] core did not become healthy");
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1040,
    minHeight: 680,
    backgroundColor: "#050608",
    icon: path.join(app.getAppPath(), "resources/carbon.ico"),
    show: false,
    title: "Carbon",
    titleBarStyle: "hidden",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true,
      // The wake word must keep listening while another app has the focus.
      backgroundThrottling: false,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.webContents.on("did-finish-load", () => {
    void mainWindow?.webContents
      .executeJavaScript(
        "({ shell: !!document.querySelector('.app-shell'), title: document.querySelector('.main-title h1')?.textContent ?? '', body: document.body.innerText.slice(0, 120) })",
      )
      .then((result: unknown) => console.log("[carbon] renderer mounted", JSON.stringify(result)))
      .catch((error: unknown) => console.error("[carbon] renderer probe failed", error));
    setTimeout(() => {
      void mainWindow?.webContents
        .executeJavaScript(
          "({ shell: !!document.querySelector('.app-shell'), body: document.body.innerText.slice(0, 160), bridge: !!window.carbon, offline: document.querySelector('.offline-banner')?.textContent ?? '' })",
        )
        .then((result: unknown) => console.log("[carbon] renderer state", JSON.stringify(result)))
        .catch((error: unknown) => console.error("[carbon] state probe failed", error));
    }, 3500);
  });
  mainWindow.webContents.on("did-fail-load", (_event, code, description) => {
    console.error(`[carbon] renderer failed to load ${code}: ${description}`);
  });
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    console.error("[carbon] renderer process gone", details.reason);
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
}

app.whenReady().then(async () => {
  app.setAppUserModelId("com.carbon.desktop");
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(["media", "clipboard-read", "notifications"].includes(permission));
  });

  await startCore();

  ipcMain.handle("carbon:connection", () => connection);
  ipcMain.handle("carbon:window", (_event, action: "minimize" | "maximize" | "close") => {
    if (!mainWindow) return;
    if (action === "minimize") mainWindow.minimize();
    if (action === "maximize") {
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
    }
    if (action === "close") mainWindow.close();
  });
  ipcMain.handle("carbon:pick-folder", async () => {
    if (!mainWindow) return { ok: false as const };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Attach a folder",
      properties: ["openDirectory"],
    });
    const picked = result.filePaths[0];
    if (result.canceled || !picked) return { ok: false as const };
    return { ok: true as const, path: picked, name: path.basename(picked) };
  });

  // The login item belongs to the OS, so the renderer's switch is written here.
  ipcMain.handle("carbon:launch-at-login", (_event, enabled: boolean) => {
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
  });

  createMainWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  // "Run in background" means the core belongs to the machine, not to this window;
  // the login task brings it back after a restart.
  if (core && !backgroundEnabled()) {
    core.kill();
  }
  core = null;
});

process.on("uncaughtException", (error) => {
  console.error("[carbon] uncaught", error);
  void dialog.showErrorBox("Carbon", error.message);
});

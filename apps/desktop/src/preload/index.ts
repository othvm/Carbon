import { contextBridge, ipcRenderer } from "electron";

export interface CarbonConnection {
  baseUrl: string;
  token: string;
}

const api = {
  platform: process.platform,
  connection: (): Promise<CarbonConnection> => ipcRenderer.invoke("carbon:connection") as Promise<CarbonConnection>,
  windowAction: (action: "minimize" | "maximize" | "close"): Promise<void> =>
    ipcRenderer.invoke("carbon:window", action) as Promise<void>,
  openBar: (): Promise<void> => ipcRenderer.invoke("carbon:open-bar") as Promise<void>,
  pickFolder: (): Promise<{ ok: boolean; path?: string; name?: string }> =>
    ipcRenderer.invoke("carbon:pick-folder") as Promise<{ ok: boolean; path?: string; name?: string }>,
  createShortcut: (): Promise<{ ok: boolean; path: string; message?: string }> =>
    ipcRenderer.invoke("carbon:shortcut") as Promise<{ ok: boolean; path: string; message?: string }>,
};

contextBridge.exposeInMainWorld("carbon", api);

export type CarbonBridge = typeof api;

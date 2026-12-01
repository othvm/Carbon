import { contextBridge, ipcRenderer } from "electron";

export interface CarbonConnection {
  baseUrl: string;
  token: string;
}

const api = {
  connection: (): Promise<CarbonConnection> => ipcRenderer.invoke("carbon:connection") as Promise<CarbonConnection>,
  windowAction: (action: "minimize" | "maximize" | "close"): Promise<void> =>
    ipcRenderer.invoke("carbon:window", action) as Promise<void>,
  pickFolder: (): Promise<{ ok: boolean; path?: string; name?: string }> =>
    ipcRenderer.invoke("carbon:pick-folder") as Promise<{ ok: boolean; path?: string; name?: string }>,
};

contextBridge.exposeInMainWorld("carbon", api);

export type CarbonBridge = typeof api;

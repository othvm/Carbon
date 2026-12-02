import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";

/**
 * Keeps the local Kokoro/Whisper server available without asking the user to
 * start it by hand. The server is a separate Python process: it is detached so
 * a core restart does not reload the models, and it is skipped when something
 * already answers on the health endpoint.
 */

const ttsHealth = process.env.CARBON_VOICE_URL
  ? `${process.env.CARBON_VOICE_URL.replace(/\/+$/, "")}/health`
  : "http://127.0.0.1:8880/health";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

let child: ChildProcess | null = null;
let starting = false;

async function healthy(): Promise<boolean> {
  try {
    const response = await fetch(ttsHealth, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

export async function ensureVoiceServer(voice?: {
  sttDevice?: string;
  ttsDevice?: string;
}): Promise<void> {
  if (process.env.CARBON_VOICE_AUTOSTART === "0" || starting || child) return;
  if (await healthy()) {
    console.log("[carbon-core] voice server already running");
    return;
  }
  const script = join(repoRoot, "tools", "local-voice", "server.py");
  if (!existsSync(script)) {
    console.log("[carbon-core] voice server script missing; skipping autostart");
    return;
  }
  const python = process.env.CARBON_PYTHON || "python";
  const logDir = join(config.dataDir, "logs");
  mkdirSync(logDir, { recursive: true });
  const logPath = join(logDir, "voice.log");
  starting = true;
  try {
    const output = openSync(logPath, "a");
    // Device choice travels with the process: the card stays free unless the
    // user asked for it in Settings.
    const args = [script];
    if (voice?.sttDevice) args.push("--device", voice.sttDevice);
    if (voice?.ttsDevice) args.push("--tts-device", voice.ttsDevice);
    const proc = spawn(python, args, {
      cwd: repoRoot,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", output, output],
      env: { ...process.env, PYTHONUNBUFFERED: "1" },
    });
    closeSync(output);
    proc.on("error", (error) => {
      child = null;
      starting = false;
      console.error(`[carbon-core] voice server failed to start: ${error.message}`);
    });
    proc.on("exit", (code) => {
      child = null;
      starting = false;
      if (code !== 0) console.error(`[carbon-core] voice server exited (${code}); see ${logPath}`);
    });
    proc.unref();
    child = proc;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      await sleep(500);
      if (await healthy()) {
        console.log(`[carbon-core] voice server ready (pid ${proc.pid})`);
        return;
      }
      if (!child) return;
    }
    console.log(`[carbon-core] voice server is slow to start; see ${logPath}`);
  } finally {
    starting = false;
  }
}

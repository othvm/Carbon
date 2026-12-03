import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Store } from "./db.js";

/**
 * Ways Carbon speaks first: the installed system voice on this machine, and the
 * Telegram chats the user already paired. Both are opt-in per feature.
 */

function withTextFile<T>(text: string, run: (file: string) => T): T {
  const dir = mkdtempSync(path.join(tmpdir(), "carbon-say-"));
  const file = path.join(dir, "line.txt");
  try {
    writeFileSync(file, text.slice(0, 4000), "utf8");
    return run(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Offline speech with whatever the OS ships: SAPI on Windows, say, espeak. */
export function speakLocal(text: string): boolean {
  const spoken = text.trim();
  if (!spoken) return false;
  try {
    if (process.platform === "win32") {
      return withTextFile(spoken, (file) => {
        const script = [
          "Add-Type -AssemblyName System.Speech",
          "$text = Get-Content -Raw -Encoding UTF8 '" + file.replace(/'/g, "''") + "'",
          "$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer",
          "$voice.Rate = 0",
          "$voice.Speak($text)",
        ].join("; ");
        return spawnSync("powershell.exe", ["-NoProfile", "-Command", script], {
          windowsHide: true,
          timeout: 60_000,
        }).status === 0;
      });
    }
    if (process.platform === "darwin") {
      return withTextFile(spoken, (file) => spawnSync("say", ["-f", file], { timeout: 60_000 }).status === 0);
    }
    return withTextFile(spoken, (file) =>
      spawnSync("espeak-ng", ["-f", file], { timeout: 60_000 }).status === 0,
    );
  } catch {
    return false;
  }
}

/** Sends to every paired Telegram chat of an enabled channel, and nothing else. */
export async function announceTelegram(store: Store, text: string): Promise<number> {
  let sent = 0;
  for (const channel of store.listChannels()) {
    if (channel.kind !== "telegram" || !channel.enabled) continue;
    const token = channel.config.token?.trim();
    const chats = (channel.config.allowedChatIds ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (!token || chats.length === 0) continue;
    for (const chat of chats) {
      try {
        const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ chat_id: chat, text: text.slice(0, 3900), disable_notification: false }),
          signal: AbortSignal.timeout(12_000),
        });
        if (response.ok) sent += 1;
      } catch {
        // A missing connection must not take the caller down with it.
      }
    }
  }
  return sent;
}

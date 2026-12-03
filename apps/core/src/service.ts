import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config, lockFile } from "./config.js";

/**
 * Carbon's core is a separate process from the window. This module makes it a
 * service: one instance at a time, a login registration per OS, and a small flag
 * that tells the desktop not to kill it when the window closes.
 */

interface LockInfo {
  pid: number;
  port: number;
  startedAt: string;
}

const SERVICE_DIR = path.join(config.dataDir, "service");
const SERVICE_TASK = "Carbon Core";
const SERVICE_ID = "com.carbon.core";

/** A login task created with schtasks needs rights a normal user may not have, so
 *  Windows uses the per-user Startup folder with a hidden launcher instead. */
const winStartupDir = (): string =>
  path.join(process.env.APPDATA ?? path.join(process.env.HOME ?? "", "AppData/Roaming"), "Microsoft", "Windows", "Start Menu", "Programs", "Startup");
const winLauncher = (): string => path.join(winStartupDir(), `${SERVICE_TASK}.vbs`);
const backgroundFile = path.join(config.dataDir, "background.json");
const logFile = path.join(config.dataDir, "core.log");

const wrapperPath = (): string =>
  path.join(SERVICE_DIR, process.platform === "win32" ? "carbon-core.cmd" : "carbon-core.sh");

const isAlive = (pid: number): boolean => {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export function readLock(): LockInfo | null {
  try {
    const parsed = JSON.parse(readFileSync(lockFile, "utf8")) as Partial<LockInfo>;
    if (typeof parsed.pid !== "number" || typeof parsed.port !== "number") return null;
    return { pid: parsed.pid, port: parsed.port, startedAt: String(parsed.startedAt ?? "") };
  } catch {
    return null;
  }
}

/** One core per data directory. A lock left by a dead process is reclaimed. */
export function acquireLock(): { ok: true } | { ok: false; lock: LockInfo } {
  const existing = readLock();
  if (existing && existing.pid !== process.pid && isAlive(existing.pid)) {
    return { ok: false, lock: existing };
  }
  mkdirSync(config.dataDir, { recursive: true });
  writeFileSync(
    lockFile,
    JSON.stringify({ pid: process.pid, port: config.port, startedAt: new Date().toISOString() }, null, 2),
    "utf8",
  );
  return { ok: true };
}

export function releaseLock(): void {
  const current = readLock();
  if (current && current.pid === process.pid) rmSync(lockFile, { force: true });
}

export function isBackgroundEnabled(): boolean {
  try {
    return (JSON.parse(readFileSync(backgroundFile, "utf8")) as { enabled?: boolean }).enabled === true;
  } catch {
    return false;
  }
}

export function setBackgroundEnabled(enabled: boolean): void {
  mkdirSync(config.dataDir, { recursive: true });
  writeFileSync(backgroundFile, JSON.stringify({ enabled, updatedAt: new Date().toISOString() }, null, 2), "utf8");
}

/** A tiny launcher script, so the login task does not need to quote paths itself
 *  and can set the environment a packaged Electron binary needs to run as Node. */
function writeWrapper(): string {
  mkdirSync(SERVICE_DIR, { recursive: true });
  const entry = process.argv[1] ?? "";
  const file = wrapperPath();
  if (process.platform === "win32") {
    const lines = [
      "@echo off",
      "set ELECTRON_RUN_AS_NODE=1",
      `"${process.execPath}" "${entry}" --background >> "${logFile}" 2>&1`,
    ];
    writeFileSync(file, `${lines.join("\r\n")}\r\n`, "utf8");
  } else {
    const lines = [
      "#!/bin/sh",
      "ELECTRON_RUN_AS_NODE=1",
      "export ELECTRON_RUN_AS_NODE",
      `exec "${process.execPath}" "${entry}" --background >> "${logFile}" 2>&1`,
    ];
    writeFileSync(file, `${lines.join("\n")}\n`, { encoding: "utf8", mode: 0o755 });
  }
  return file;
}

function plistPath(): string {
  return path.join(
    process.env.HOME ?? "",
    "Library/LaunchAgents",
    `${SERVICE_ID}.plist`,
  );
}

function unitPath(): string {
  return path.join(process.env.HOME ?? "", ".config/systemd/user/carbon-core.service");
}

export function isAutostartInstalled(): boolean {
  if (process.platform === "win32") return existsSync(winLauncher());
  if (process.platform === "darwin") return existsSync(plistPath());
  return existsSync(unitPath());
}

export function installAutostart(): { ok: boolean; message: string } {
  const wrapper = writeWrapper();
  if (process.platform === "win32") {
    try {
      mkdirSync(winStartupDir(), { recursive: true });
      // wscript runs the console wrapper with no window at login.
      // VBScript escapes a quote by doubling it, so the path is wrapped in """…""".
      const vbsPath = '"""' + wrapper + '"""';
      const launcher = [
        'Set shell = CreateObject("WScript.Shell")',
        `shell.Run ${vbsPath}, 0, False`,
      ].join("\r\n");
      writeFileSync(winLauncher(), `${launcher}\r\n`, "utf8");
      return { ok: true, message: `Login launcher "${SERVICE_TASK}" installed in Startup` };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }
  if (process.platform === "darwin") {
    const file = plistPath();
    mkdirSync(path.dirname(file), { recursive: true });
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${SERVICE_ID}</string>
  <key>ProgramArguments</key>
  <array><string>${wrapper}</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><false/>
</dict>
</plist>
`;
    writeFileSync(file, plist, "utf8");
    const result = spawnSync("launchctl", ["load", "-w", file], { encoding: "utf8" });
    return result.status === 0
      ? { ok: true, message: `LaunchAgent ${SERVICE_ID} installed` }
      : { ok: false, message: (result.stderr || "launchctl failed").trim() };
  }
  const file = unitPath();
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    `[Unit]\nDescription=Carbon core\nAfter=network.target\n\n[Service]\nType=simple\nExecStart=${wrapper}\nRestart=on-failure\n\n[Install]\nWantedBy=default.target\n`,
    "utf8",
  );
  const result = spawnSync("systemctl", ["--user", "enable", "carbon-core.service"], { encoding: "utf8" });
  return result.status === 0
    ? { ok: true, message: "systemd user unit installed" }
    : { ok: false, message: (result.stderr || "systemctl failed").trim() };
}

export function removeAutostart(): { ok: boolean; message: string } {
  if (process.platform === "win32") {
    rmSync(winLauncher(), { force: true });
    return { ok: true, message: "Login launcher removed" };
  }
  if (process.platform === "darwin") {
    spawnSync("launchctl", ["unload", "-w", plistPath()], { encoding: "utf8" });
    rmSync(plistPath(), { force: true });
    return { ok: true, message: "LaunchAgent removed" };
  }
  spawnSync("systemctl", ["--user", "disable", "carbon-core.service"], { encoding: "utf8" });
  rmSync(unitPath(), { force: true });
  return { ok: true, message: "systemd user unit removed" };
}

export function serviceStatus(): {
  platform: string;
  running: boolean;
  pid: number;
  port: number;
  background: boolean;
  installed: boolean;
  entry: string;
  logFile: string;
} {
  const lock = readLock();
  return {
    platform: process.platform,
    running: Boolean(lock && isAlive(lock.pid)),
    pid: lock?.pid ?? process.pid,
    port: lock?.port ?? config.port,
    background: isBackgroundEnabled(),
    installed: isAutostartInstalled(),
    entry: process.argv[1] ?? "",
    logFile,
  };
}

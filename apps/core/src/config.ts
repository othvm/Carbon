import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const dataDir = process.env.CARBON_DATA_DIR
  ? path.resolve(process.env.CARBON_DATA_DIR)
  : path.join(homedir(), ".carbon");
const workspaceRoot = process.env.CARBON_WORKSPACE_DIR
  ? path.resolve(process.env.CARBON_WORKSPACE_DIR)
  : path.join(homedir(), "Carbon Workspace");

mkdirSync(dataDir, { recursive: true });
mkdirSync(workspaceRoot, { recursive: true });

const dbFile = path.join(dataDir, "carbon.sqlite");

/** Adopt a database written under an older file name once, so sessions are never lost. */
if (!existsSync(dbFile)) {
  const older = readdirSync(dataDir).find((name) => /^carbon[^/]*\.sqlite$/.test(name));
  if (older) {
    const base = older.replace(/\.sqlite$/, "");
    for (const suffix of ["", "-wal", "-shm"]) {
      const from = path.join(dataDir, `${base}.sqlite${suffix}`);
      if (existsSync(from)) renameSync(from, dbFile + suffix);
    }
  }
}

export const config = {
  dataDir,
  dbFile,
  workspaceRoot,
  port: Number(process.env.CARBON_PORT ?? 4318),
  host: "127.0.0.1",
  token: process.env.CARBON_TOKEN ?? "dev-token",
  version: "0.1.0",
  // Started by the login task (or by hand with --background) instead of the app.
  background: process.argv.includes("--background"),
} as const;

export const runtimeFile = path.join(dataDir, "runtime.json");
export const lockFile = path.join(dataDir, "core.lock");

export function writeRuntime(info: { port: number; token: string; pid: number }): void {
  writeFileSync(runtimeFile, JSON.stringify(info, null, 2), "utf8");
}

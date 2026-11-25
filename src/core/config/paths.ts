import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Absolute anchor for every on-disk resource Carbon owns.
 *
 * Previously each module resolved paths from `process.cwd()`. ESM evaluates all
 * imports before the first statement of the entry file runs, so `process.chdir()`
 * inside src/index.ts happened *after* several modules had already captured the
 * caller's directory. That made storage/vault/rules/workspace land in whatever
 * folder the user launched Carbon from.
 *
 * Resolving from this module's own location fixes that for both layouts:
 *   <root>/src/core/config/paths.ts   -> ../../.. = <root>
 *   <root>/dist/core/config/paths.js  -> ../../.. = <root>
 */
const moduleDir = path.dirname(fileURLToPath(import.meta.url));

export const CARBON_ROOT = path.resolve(moduleDir, '..', '..', '..');

/** Absolute path inside the Carbon installation. */
export function carbonPath(...segments: string[]): string {
  return path.join(CARBON_ROOT, ...segments);
}

/** Absolute path inside <root>/storage. */
export function storagePath(...segments: string[]): string {
  return carbonPath('storage', ...segments);
}

export function ensureDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Write a file atomically: temp file in the same directory, fsync, rename.
 * A crash mid-write can never truncate the previous good copy.
 */
export function writeFileAtomic(filePath: string, data: string | Buffer, mode = 0o600): void {
  const dir = path.dirname(filePath);
  ensureDir(dir);
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  const fd = fs.openSync(tmp, 'w', mode);
  try {
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, filePath);
}

/** True when `candidate` is the same as, or nested inside, `root`. */
export function isPathInside(root: string, candidate: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(candidate));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

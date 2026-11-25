#!/usr/bin/env node
/**
 * Copy every non-TypeScript asset from src/ into dist/.
 *
 * tsc compiles .ts only, but Carbon ships HTML/CSS/JS UI files, Python workers,
 * SKILL.md manuals and icon assets. Without this step `node dist/index.js`
 * started a hub that could not serve its own interface.
 */
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'src');
const distDir = path.join(root, 'dist');

const SKIP_EXTENSIONS = new Set(['.ts', '.tsx', '.map']);
let copied = 0;

async function copyTree(from, to) {
  let entries;
  try {
    entries = await fs.readdir(from, { withFileTypes: true });
  } catch {
    return;
  }
  await fs.mkdir(to, { recursive: true });

  for (const entry of entries) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) {
      await copyTree(source, target);
      continue;
    }
    if (!entry.isFile()) continue;
    if (SKIP_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
    await fs.copyFile(source, target);
    copied++;
  }
}

await copyTree(srcDir, distDir);
console.log(`[copy-assets] ${copied} non-TypeScript asset(s) copied into dist/`);

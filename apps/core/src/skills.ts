import { spawn } from "node:child_process";
import { cp, mkdir, readFile, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { Settings } from "@carbon/protocol";
import { config } from "./config.js";

/**
 * A skill is a folder with a SKILL.md. The prompt sees only its name, one-line
 * description and tags; the body is read when the model opens it, so a library of
 * skills costs a few dozen tokens instead of thousands.
 */

export interface Skill {
  name: string;
  description: string;
  tags: string[];
  permissions: string[];
  path: string;
  directory: string;
  source: "store" | "extra";
  bytes: number;
}

/** Installed skills live beside the database, so a test data directory owns its own. */
export const skillsRoot = (): string => path.join(config.dataDir, "skills");

let settingsGetter: (() => Settings) | null = null;

/** The settings are read lazily, so a path added in Settings is visible at once. */
export function configureSkills(getter: () => Settings): void {
  settingsGetter = getter;
}

function parseFrontmatter(text: string): { meta: Record<string, string>; body: string } {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of match[1]!.split(/\r?\n/)) {
    const pair = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (pair) meta[pair[1]!.toLowerCase()] = pair[2]!.trim().replace(/^["']|["']$/g, "");
  }
  return { meta, body: text.slice(match[0].length) };
}

const listOf = (value: string | undefined): string[] =>
  (value ?? "")
    .split(/[,;]/)
    .map((item) => item.trim().replace(/^#/, ""))
    .filter(Boolean);

async function readSkill(file: string, source: Skill["source"]): Promise<Skill | null> {
  try {
    const text = await readFile(file, "utf8");
    const { meta } = parseFrontmatter(text);
    const directory = path.dirname(file);
    const name = (meta.name || path.basename(directory)).trim().slice(0, 80);
    if (!name) return null;
    return {
      name,
      description: (meta.description || "").trim().slice(0, 200),
      tags: listOf(meta.tags).slice(0, 8),
      permissions: listOf(meta.permissions),
      path: file,
      directory,
      source,
      bytes: Buffer.byteLength(text),
    };
  } catch {
    return null;
  }
}

/** A directory is either one skill (it has SKILL.md) or a collection of them. */
async function scanDirectory(directory: string, source: Skill["source"], out: Skill[]): Promise<void> {
  const info = await stat(directory).catch(() => undefined);
  if (!info || !info.isDirectory()) return;
  const own = path.join(directory, "SKILL.md");
  if ((await stat(own).catch(() => undefined))?.isFile()) {
    const skill = await readSkill(own, source);
    if (skill && !out.some((item) => item.name === skill.name)) out.push(skill);
    return;
  }
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries.slice(0, 200)) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const file = path.join(directory, entry.name, "SKILL.md");
    if (!(await stat(file).catch(() => undefined))?.isFile()) continue;
    const skill = await readSkill(file, source);
    if (skill && !out.some((item) => item.name === skill.name)) out.push(skill);
  }
}

export async function listSkills(): Promise<Skill[]> {
  const out: Skill[] = [];
  await scanDirectory(skillsRoot(), "store", out);
  const extra = settingsGetter?.().skills.paths ?? [];
  for (const directory of extra) {
    if (directory.trim()) await scanDirectory(path.resolve(directory.trim()), "extra", out);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Titles only: the model opens a skill by name when it needs the body. */
export async function skillIndex(max = 40): Promise<string> {
  const skills = await listSkills();
  if (skills.length === 0) return "";
  const lines = skills
    .slice(0, max)
    .map(
      (skill) =>
        `- ${skill.name}${skill.description ? ` — ${skill.description}` : ""}${
          skill.tags.length > 0 ? ` [${skill.tags.join(", ")}]` : ""
        }`,
    );
  const extra = skills.length > max ? `\n(${skills.length - max} more; use skill_search)` : "";
  return lines.join("\n") + extra;
}

export async function searchSkills(query: string, limit = 6): Promise<Skill[]> {
  const terms = query
    .toLowerCase()
    .match(/[\p{L}\p{N}_-]{3,}/gu)
    ?.filter((term) => !["the", "and", "for", "with", "that"].includes(term)) ?? [];
  const skills = await listSkills();
  if (terms.length === 0) return skills.slice(0, limit);
  const scored = await Promise.all(
    skills.map(async (skill) => {
      let score = 0;
      const haystack = `${skill.name} ${skill.description} ${skill.tags.join(" ")}`.toLowerCase();
      for (const term of terms) if (haystack.includes(term)) score += 2;
      // The body is searched only when the header did not match; nothing of it
      // enters the prompt, so this is a local read, not extra context.
      if (score === 0) {
        const body = (await readFile(skill.path, "utf8").catch(() => "")).toLowerCase();
        for (const term of terms) if (body.includes(term)) score += 1;
      }
      return { skill, score };
    }),
  );
  return scored
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.skill);
}

export async function openSkill(name: string): Promise<{ skill: Skill; body: string } | null> {
  const wanted = name.trim().toLowerCase();
  const skills = await listSkills();
  const skill =
    skills.find((item) => item.name.toLowerCase() === wanted) ??
    skills.find((item) => item.name.toLowerCase().includes(wanted));
  if (!skill) return null;
  const text = await readFile(skill.path, "utf8").catch(() => "");
  return { skill, body: text };
}

const safeName = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

function run(command: string, args: string[], cwd?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, windowsHide: true });
    let error = "";
    child.stderr.on("data", (chunk: Buffer) => {
      error += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(error.trim() || `${command} exited ${code}`)),
    );
  });
}

/** Install from a folder the user already has, or clone a Git repository. */
export async function installSkill(source: string): Promise<Skill> {
  const value = source.trim();
  if (!value) throw new Error("A folder or Git URL is required");
  const root = skillsRoot();
  await mkdir(root, { recursive: true });
  const remote = /^(https?:\/\/|git@|ssh:\/\/)/i.test(value);
  const folderName = safeName(
    remote ? value.replace(/[#?].*$/, "").replace(/\/+$/, "").split(/[/:]/).pop() ?? "skill" : path.basename(value),
  );
  if (!folderName) throw new Error("Could not derive a skill name from that source");
  const target = path.join(root, folderName);
  if ((await stat(target).catch(() => undefined)) !== undefined) {
    throw new Error(`A skill named "${folderName}" is already installed`);
  }

  if (remote) {
    await run("git", ["clone", "--depth", "1", value, target]);
  } else {
    const from = path.resolve(value);
    const info = await stat(from).catch(() => undefined);
    if (!info?.isDirectory()) throw new Error(`Not a folder: ${from}`);
    if (await stat(path.join(from, "SKILL.md")).catch(() => undefined)) {
      await cp(from, target, { recursive: true });
    } else {
      // Pointing at a collection installs every skill folder inside it.
      await mkdir(target, { recursive: true });
      const entries = await readdir(from, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
        const file = path.join(from, entry.name, "SKILL.md");
        if (await stat(file).catch(() => undefined)) {
          await cp(path.join(from, entry.name), path.join(target, entry.name), { recursive: true });
        }
      }
    }
  }

  const installed = (await listSkills()).filter((skill) => skill.directory.startsWith(target));
  const first = installed[0];
  if (!first) {
    await rm(target, { recursive: true, force: true });
    throw new Error("That source has no SKILL.md, so it is not a skill");
  }
  return first;
}

export async function removeSkill(name: string): Promise<boolean> {
  const skills = await listSkills();
  const match = skills.find((skill) => skill.name.toLowerCase() === name.trim().toLowerCase());
  if (!match) return false;
  // A watched folder belongs to the user, so only the store is deleted.
  if (match.source === "extra") throw new Error("This skill lives in a folder you added; remove it there");
  const root = skillsRoot();
  const top = path.relative(root, match.directory).split(path.sep)[0]!;
  await rm(path.join(root, top), { recursive: true, force: true });
  return true;
}

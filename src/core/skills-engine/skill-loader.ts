import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import type { Skill } from './skill-types.js';
import { SkillRegistry } from './skill-registry.js';

/**
 * Loads skills from the skills folder that sits next to this module, so the
 * same code works from `src/` (tsx) and from `dist/` (compiled JS).
 *
 * The previous loader always resolved each skill's index.ts under `<cwd>/src`,
 * which made a built `dist/` undeployable and made the CLI fail when started
 * from another directory.
 */
export class SkillLoader {
  private skillsDir: string;
  private registry = SkillRegistry.getInstance();

  constructor(skillsDir?: string) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    this.skillsDir = skillsDir || path.resolve(here, '..', '..', 'skills');
  }

  public getSkillsDir(): string {
    return this.skillsDir;
  }

  private resolveEntry(folder: string): string | null {
    for (const candidate of ['index.js', 'index.ts', 'index.mjs']) {
      const full = path.join(folder, candidate);
      if (fs.existsSync(full)) return full;
    }
    return null;
  }

  public async loadAllSkills(): Promise<number> {
    if (!fs.existsSync(this.skillsDir)) {
      console.warn(`[SkillLoader] Skills directory not found: ${this.skillsDir}`);
      return 0;
    }

    let count = 0;
    const failures: string[] = [];

    for (const entry of fs.readdirSync(this.skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const indexPath = this.resolveEntry(path.join(this.skillsDir, entry.name));
      if (!indexPath) continue;

      try {
        const mod = await import(pathToFileURL(indexPath).href);
        const skill: Skill = mod.default || mod.skill;
        if (skill && skill.name && Array.isArray(skill.tools) && typeof skill.handler === 'function') {
          this.registry.registerSkill(skill);
          count++;
        } else {
          failures.push(`${entry.name}: module does not export a valid Skill`);
        }
      } catch (err: any) {
        failures.push(`${entry.name}: ${err.message}`);
      }
    }

    if (failures.length > 0) {
      console.error(`[SkillLoader] ${failures.length} skill(s) failed to load:\n  ${failures.join('\n  ')}`);
    }

    return count;
  }
}

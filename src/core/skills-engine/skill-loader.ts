import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Skill } from './skill-types.js';
import { SkillRegistry } from './skill-registry.js';

export class SkillLoader {
  private skillsDir: string;
  private registry = SkillRegistry.getInstance();

  constructor(skillsDir?: string) {
    this.skillsDir = skillsDir || path.resolve(process.cwd(), 'src', 'skills');
  }

  public async loadAllSkills(): Promise<number> {
    if (!fs.existsSync(this.skillsDir)) {
      return 0;
    }

    const entries = fs.readdirSync(this.skillsDir, { withFileTypes: true });
    let count = 0;

    for (const entry of entries) {
      if (entry.isDirectory()) {
        const skillFolderPath = path.join(this.skillsDir, entry.name);
        const indexPath = path.join(skillFolderPath, 'index.ts');

        if (fs.existsSync(indexPath)) {
          try {
            // Import the skill module dynamically
            const fileUrl = pathToFileURL(indexPath).href;
            const mod = await import(fileUrl);
            const skill: Skill = mod.default || mod.skill;

            if (skill && skill.name && Array.isArray(skill.tools)) {
              this.registry.registerSkill(skill);
              count++;
            }
          } catch (err: any) {
            console.error(`[SkillLoader] Failed loading skill "${entry.name}":`, err.message);
          }
        }
      }
    }

    return count;
  }
}

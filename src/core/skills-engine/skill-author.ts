import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ToolDefinition } from '../llm/types.js';
import { carbonPath } from '../config/paths.js';

export interface NewSkillSpec {
  name: string;
  displayName: string;
  description: string;
  triggers: string[];
  tools: ToolDefinition[];
  typescriptCode: string;
  markdownDoc: string;
}

export class SkillAuthor {
  private skillsDir: string;

  constructor(skillsDir?: string) {
    this.skillsDir = skillsDir || carbonPath('src', 'skills');
  }

  public async authorSkill(spec: NewSkillSpec): Promise<{ success: boolean; skillPath: string }> {
    if (process.env.CARBON_ALLOW_UNSAFE_SKILL_AUTHORING !== '1') {
      throw new Error('Dynamic executable skills are disabled by default. Set CARBON_ALLOW_UNSAFE_SKILL_AUTHORING=1 only after reviewing the code manually.');
    }
    const safeName = spec.name.toLowerCase().replace(/[^a-z0-9-_]/g, '-');
    const folderPath = path.join(this.skillsDir, safeName);

    if (!fs.existsSync(folderPath)) {
      fs.mkdirSync(folderPath, { recursive: true });
    }

    const docPath = path.join(folderPath, 'SKILL.md');
    const codePath = path.join(folderPath, 'index.ts');

    fs.writeFileSync(docPath, spec.markdownDoc, 'utf-8');
    fs.writeFileSync(codePath, spec.typescriptCode, 'utf-8');

    return {
      success: true,
      skillPath: folderPath,
    };
  }
}

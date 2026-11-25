import type { ToolDefinition } from '../llm/types.js';

export interface SkillHandlerContext {
  cwd: string;
  scratchDir: string;
  artifactsDir: string;
}

export type SkillToolHandler = (
  toolName: string,
  args: Record<string, any>,
  ctx?: SkillHandlerContext
) => Promise<any>;

export interface Skill {
  name: string;
  displayName: string;
  description: string;
  triggers: string[];
  tools: ToolDefinition[];
  handler: SkillToolHandler;
  version?: string;
  author?: string;
  instructions?: string;
}

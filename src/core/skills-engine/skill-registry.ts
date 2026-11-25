import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ToolDefinition } from '../llm/types.js';
import { CARBON_ROOT } from '../config/paths.js';
import type { Skill } from './skill-types.js';
import { MEMORY_TOOLS, handleMemoryToolCall } from '../memory/memory-tools.js';
import { WorkspaceManager } from '../runtime/workspace-manager.js';
import { PythonRunner } from '../runtime/python-runner.js';
import { ShellRunner } from '../runtime/shell-runner.js';

export const DISCOVERY_TOOLS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'skills_list',
      description: 'List all available Carbon skills located in src/skills/ and MCP servers.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'skills_load',
      description: 'Load a skill manual (SKILL.md) and activate its tools in the current conversation.',
      parameters: {
        type: 'object',
        properties: {
          skill_name: {
            type: 'string',
            description: 'The name of the skill to load (e.g. "system-environment", "social-intelligence").',
          },
        },
        required: ['skill_name'],
      },
    },
  },
];

export const WORKSPACE_TOOLS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'workspace_run_python',
      description: 'Execute Python code directly using host Python 3.13 in workspace/scratch.',
      parameters: {
        type: 'object',
        properties: {
          code: {
            type: 'string',
            description: 'The Python script to execute.',
          },
        },
        required: ['code'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_run_command',
      description: 'Execute a PowerShell command on the host system.',
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            description: 'The PowerShell command line to run.',
          },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_write_file',
      description: 'Create or update a file in the workspace (scratch or artifacts).',
      parameters: {
        type: 'object',
        properties: {
          filename: {
            type: 'string',
            description: 'The filename (e.g. "report.txt", "notes.md").',
          },
          content: {
            type: 'string',
            description: 'File contents.',
          },
          is_artifact: {
            type: 'boolean',
            description: 'Set true if this is a permanent output for Othman in workspace/artifacts, false for scratch.',
          },
        },
        required: ['filename', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'workspace_read_file',
      description: 'Read a file from workspace (scratch or artifacts).',
      parameters: {
        type: 'object',
        properties: {
          filename: {
            type: 'string',
            description: 'The filename to read.',
          },
          is_artifact: {
            type: 'boolean',
            description: 'Whether it is in artifacts.',
          },
        },
        required: ['filename'],
      },
    },
  },
];

export class SkillRegistry {
  private static instance: SkillRegistry;
  private skills: Map<string, Skill> = new Map();
  private workspace = WorkspaceManager.getInstance();
  private pythonRunner = new PythonRunner();
  private shellRunner = new ShellRunner();

  public static getInstance(): SkillRegistry {
    if (!SkillRegistry.instance) {
      SkillRegistry.instance = new SkillRegistry();
    }
    return SkillRegistry.instance;
  }

  public registerSkill(skill: Skill): void {
    this.skills.set(skill.name, skill);
  }

  public getSkill(name: string): Skill | undefined {
    return this.skills.get(name);
  }

  public getAllSkills(): Skill[] {
    return Array.from(this.skills.values());
  }

  /**
   * Dynamically selects relevant tools based on user prompt to prevent prompt bloat.
   * Keeps active tools minimal (< 6 tools) so Qwen2.5-7B maintains maximum speed.
   */
  public resolveToolsForPrompt(userPrompt: string): {
    tools: ToolDefinition[];
    activeSkillNames: string[];
  } {
    const lowerPrompt = userPrompt.toLowerCase();
    const activeSkills: Skill[] = [];
    const activeSkillNames: string[] = [];

    for (const [name, skill] of this.skills.entries()) {
      const matched = skill.triggers.some((trig) => lowerPrompt.includes(trig.toLowerCase()));
      if (matched) {
        activeSkills.push(skill);
        activeSkillNames.push(name);
      }
    }

    // Keep base prompt ultra-lean for fast 7B local inference
    const coreMemoryNames = ['memory_query', 'memory_store_fact'];
    const wantsFullMemory = /(update|edit|change|correct|dispute|delete|remove|forget|person|friend|family|who|تعديل|تحديث|حذف|امسح|انسى|تصحيح|صاحبي|اهلي|أهلي|عيلة|شخص)/i.test(
      lowerPrompt
    );
    const wantsWorkspace = /(python|script|code|command|powershell|terminal|cmd|file|read|write|create|save|artifact|scratch|report|ملف|كود|بايثون|سكربت|امر|أمر|شغل|اكتب|اقرأ|احفظ|تقرير)/i.test(
      lowerPrompt
    );

    const memorySlice = wantsFullMemory
      ? MEMORY_TOOLS
      : MEMORY_TOOLS.filter((t) => coreMemoryNames.includes(t.function.name));

    const dynamicTools: ToolDefinition[] = [
      ...DISCOVERY_TOOLS,
      ...memorySlice,
      ...(wantsWorkspace ? WORKSPACE_TOOLS : []),
    ];

    for (const skill of activeSkills) {
      dynamicTools.push(...skill.tools);
    }

    return {
      tools: dynamicTools,
      activeSkillNames,
    };
  }

  public getToolsForSkill(skillName: string): ToolDefinition[] {
    const skill = this.skills.get(skillName);
    return skill ? skill.tools : [];
  }

  public async executeTool(toolName: string, args: Record<string, any>): Promise<any> {
    // 0. Skill Discovery Tools
    if (toolName === 'skills_list') {
      const list = this.getAllSkills().map((s) => ({
        name: s.name,
        displayName: s.displayName,
        description: s.description,
        tools: s.tools.map((t) => t.function.name),
      }));
      return { success: true, skills: list };
    }

    if (toolName === 'skills_load') {
      const skill = this.skills.get(args.skill_name);
      if (!skill) {
        return { success: false, error: `Skill "${args.skill_name}" not found.` };
      }
      const here = path.dirname(fileURLToPath(import.meta.url));
      const docPath = path.resolve(here, '..', '..', 'skills', skill.name, 'SKILL.md');
      const manual = fs.existsSync(docPath) ? fs.readFileSync(docPath, 'utf-8') : skill.description;
      return {
        success: true,
        skill: skill.name,
        activatedTools: skill.tools.map((t) => t.function.name),
        manual,
      };
    }

    // 1. Check Memory Tools
    if (toolName.startsWith('memory_')) {
      return await handleMemoryToolCall(toolName, args);
    }

    // 2. Check Workspace Tools
    if (toolName === 'workspace_run_python') {
      const res = await this.pythonRunner.executeCode(args.code);
      return {
        success: res.exitCode === 0,
        stdout: res.stdout,
        stderr: res.stderr,
        exitCode: res.exitCode,
        executionMs: res.executionMs,
      };
    }

    if (toolName === 'workspace_run_command') {
      const res = await this.shellRunner.execute(args.command);
      return {
        success: res.exitCode === 0,
        stdout: res.stdout,
        stderr: res.stderr,
        exitCode: res.exitCode,
        executionMs: res.executionMs,
      };
    }

    if (toolName === 'workspace_write_file') {
      const fullPath = this.workspace.writeFile(args.filename, args.content, Boolean(args.is_artifact));
      return {
        success: true,
        path: fullPath,
        message: `Saved file to ${args.is_artifact ? 'artifacts' : 'scratch'}: ${args.filename}`,
      };
    }

    if (toolName === 'workspace_read_file') {
      const content = this.workspace.readFile(args.filename, Boolean(args.is_artifact));
      return {
        success: true,
        filename: args.filename,
        content,
      };
    }

    // 3. Check Registered Skills
    for (const skill of this.skills.values()) {
      const hasTool = skill.tools.some((t) => t.function.name === toolName);
      if (hasTool) {
        return await skill.handler(toolName, args, {
          cwd: CARBON_ROOT,
          scratchDir: this.workspace.getScratchDir(),
          artifactsDir: this.workspace.getArtifactsDir(),
        });
      }
    }

    throw new Error(`Tool not found in registry: ${toolName}`);
  }
}

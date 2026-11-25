import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Skill } from '../../core/skills-engine/skill-types.js';
import type { ToolDefinition } from '../../core/llm/types.js';
import { ShellRunner } from '../../core/runtime/shell-runner.js';
import { CARBON_ROOT, storagePath } from '../../core/config/paths.js';

const INTEGRATIONS_DIR = storagePath('integrations');

const discoverTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'cli_discover',
    description: 'Check if a CLI binary is installed on this machine and inspect its --help documentation.',
    parameters: {
      type: 'object',
      properties: {
        binary: { type: 'string', description: 'CLI command name (e.g. "gh", "git", "vercel", "supabase").' },
        subcommand: { type: 'string', description: 'Optional subcommand (e.g. "pr", "repo").' },
      },
      required: ['binary'],
    },
  },
};

const execCliTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'cli_execute',
    description:
      'Execute a developer CLI command (e.g. gh repo list, git status, vercel ls). Permission is enforced by the orchestrator before this runs.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Full CLI command to execute.' },
        cwd: { type: 'string', description: 'Optional working directory.' },
      },
      required: ['command'],
    },
  },
};

export const skill: Skill = {
  name: 'cli-toolbox',
  displayName: 'CLI Toolbox',
  description: 'Discover and safely operate installed system and cloud CLIs (gh, git, vercel, supabase, etc.).',
  triggers: ['cli', 'gh', 'github', 'supabase', 'vercel', 'git', 'winget', 'جيت هاب', 'سوبابيس'],
  tools: [discoverTool, execCliTool],
  handler: async (toolName, args) => {
    if (toolName === 'cli_discover') {
      const bin = String(args.binary || '').replace(/[^a-zA-Z0-9._-]/g, '');
      const sub = args.subcommand ? String(args.subcommand).replace(/[^a-zA-Z0-9._-]/g, '') : '';
      try {
        const whereOut = execSync(`where.exe ${bin}`, { encoding: 'utf-8', windowsHide: true }).trim();
        const helpCmd = sub ? `${bin} ${sub} --help` : `${bin} --help`;
        const helpOut = execSync(helpCmd, {
          encoding: 'utf-8',
          windowsHide: true,
          timeout: 8000,
        }).slice(0, 3000);

        fs.mkdirSync(INTEGRATIONS_DIR, { recursive: true });
        if (!sub) {
          fs.writeFileSync(
            path.join(INTEGRATIONS_DIR, `cli-${bin}.md`),
            `# CLI: ${bin}\n\n- **Binary Path:** ${whereOut.split(/\r?\n/)[0]}\n\n\`\`\`\n${helpOut}\n\`\`\`\n`,
            'utf-8'
          );
        }
        return { installed: true, binary: bin, path: whereOut.split(/\r?\n/)[0], help: helpOut };
      } catch (err: any) {
        return { installed: false, binary: bin, error: err.message };
      }
    }

    if (toolName === 'cli_execute') {
      const cmd = String(args.command || '').trim();
      if (!cmd) return { error: 'A command is required.' };
      // Permission is decided once, in AutonomousReActLoop / CarbonMcpServer,
      // so this tool must not create a second (and inconsistent) gate.
      const runner = new ShellRunner();
      const res = await runner.execute(cmd, args.cwd || process.env.CARBON_ORIGINAL_CWD || CARBON_ROOT, 30000);
      return {
        exitCode: res.exitCode,
        stdout: res.stdout.slice(0, 4000),
        stderr: res.stderr.slice(0, 1500),
      };
    }

    return { error: `Unknown tool: ${toolName}` };
  },
};

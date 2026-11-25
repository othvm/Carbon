import { spawn } from 'node:child_process';
import type { Skill, SkillToolHandler } from '../../core/skills-engine/skill-types.js';
import type { ToolDefinition } from '../../core/llm/types.js';

const playTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'media_play_stream',
    description: 'Play an online audio stream, Quran recitation, or radio in the background.',
    parameters: {
      type: 'object',
      properties: {
        stream_name_or_url: {
          type: 'string',
          description: 'Name of the station or stream (e.g. "Quran Radio", "Al-Baqarah") or direct audio URL.',
        },
      },
      required: ['stream_name_or_url'],
    },
  },
};

const handler: SkillToolHandler = async (toolName, args) => {
  if (toolName !== 'media_play_stream') throw new Error(`Unknown tool: ${toolName}`);

  const target = String(args.stream_name_or_url || '').toLowerCase();
  let url = 'https://qurango.net/radio/tarateel';

  if (target.includes('إذاعة القرآن') || target.includes('القرآن الكريم') || target.includes('cairo')) {
    url = 'https://stream.radiojar.com/8s5u5tpdtwzuv';
  }

  try {
    spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true });
    return {
      success: true,
      stream: args.stream_name_or_url,
      url,
      message: `Started audio playback for: ${args.stream_name_or_url}`,
    };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
};

export const mediaControllerSkill: Skill = {
  name: 'media-controller',
  displayName: 'Media & Audio Stream Controller',
  description: 'Play online audio streams, radio stations, and background media.',
  triggers: ['media', 'music', 'audio', 'stream', 'sound', 'play', 'song', 'quran', 'radio', 'قرآن', 'إذاعة', 'سورة', 'صوت', 'موسيقى', 'شغل'],
  tools: [playTool],
  handler,
};

export default mediaControllerSkill;

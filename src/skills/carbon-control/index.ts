import type { Skill } from '../../core/skills-engine/skill-types.js';
import type { ToolDefinition } from '../../core/llm/types.js';
import { ProactiveScheduler, type WatchType } from '../../core/automation/proactive-scheduler.js';
import { DeliveryRouter, type CarbonChannel } from '../../core/orchestrator/delivery-router.js';
import { RulesEngine, type RuleMode } from '../../core/security/rules-engine.js';
import { DesktopOverlayManager } from '../../interfaces/floating-bar/hotkey-listener.js';
import { OllamaClient } from '../../core/llm/ollama-client.js';

const cronCreateTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'cron_create_watch',
    description: 'Create a Zero-LLM background Cron watcher (e.g. track Chrome downloads, email, calendar, system threats, URL, file, or process) and deliver notification to any channel when triggered.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Short descriptive name for the watch.' },
        watch_type: {
          type: 'string',
          enum: ['browser_download', 'email', 'calendar', 'system_security', 'url', 'file', 'process', 'shell'],
        },
        target: { type: 'string', description: 'Optional filter/path/URL/process/script (empty watches all Chrome/Downloads for browser_download).' },
        interval_sec: { type: 'number', description: 'Check interval in seconds (default 15).' },
        target_channel: {
          type: 'string',
          enum: ['telegram', 'cli', 'floating_bar', 'voice_hud'],
          description: 'Where to send the notification when triggered (default telegram).',
        },
        one_shot: { type: 'boolean', description: 'Disable automatically after first trigger (true for one-time download watches).' },
      },
      required: ['name', 'watch_type'],
    },
  },
};

const cronListTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'cron_list_watches',
    description: 'List all active and disabled Zero-LLM Cron watches.',
    parameters: { type: 'object', properties: {} },
  },
};

const cronDeleteTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'cron_delete_watch',
    description: 'Delete a Cron watch by ID or name.',
    parameters: {
      type: 'object',
      properties: { id_or_name: { type: 'string' } },
      required: ['id_or_name'],
    },
  },
};

const routeTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'route_reply_channel',
    description: 'Set where Carbon sends replies ("telegram", "cli", "floating_bar", "voice_hud", or "auto") OR immediately send a message to a target channel.',
    parameters: {
      type: 'object',
      properties: {
        channel: { type: 'string', enum: ['telegram', 'cli', 'floating_bar', 'voice_hud', 'auto'] },
        sticky: { type: 'boolean', description: 'If true, keeps routing all replies there until changed; false = only next turn.' },
        send_message: { type: 'string', description: 'Optional message text to deliver immediately to that channel.' },
      },
      required: ['channel'],
    },
  },
};

const controlTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'carbon_control',
    description: 'Directly control Carbon runtime UI overlays, GPU VRAM model sleep, or full background service shutdown when commanded by Othman.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['close_waves', 'close_bar', 'show_bar', 'show_voice', 'sleep_model', 'shutdown_service', 'status'],
        },
      },
      required: ['action'],
    },
  },
};

const rulesTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'rules_manage',
    description: 'Manage Carbon Custom Rules (allow / ask / deny) or resolve pending confirmation requests.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'remove', 'pending', 'approve', 'reject'] },
        pattern: { type: 'string', description: 'Tool or tool:action pattern (e.g. "google_gmail:send" or "workspace_run_command").' },
        mode: { type: 'string', enum: ['allow', 'ask', 'deny'] },
        description: { type: 'string' },
        id: { type: 'string', description: 'Rule ID/pattern for remove or approval ID for approve/reject.' },
      },
      required: ['action'],
    },
  },
};

export const skill: Skill = {
  name: 'carbon-control',
  displayName: 'Carbon Self-Control, Cross-Channel Router & Cron',
  description: 'Manage Zero-LLM Cron watches, route messages across CLI/Telegram/Voice/Bar, control overlays/service shutdown, and configure Custom Rules.',
  triggers: [
    'cron', 'watch', 'monitor', 'track', 'download', 'chrome download',
    'shutdown', 'turn off', 'stop service', 'close waves', 'close bar', 'close yourself', 'sleep',
    'telegram', 'reply on', 'send to', 'channel', 'rule', 'permission',
    'راقب', 'تتبع', 'تحميل', 'لما يخلص', 'تيليجرام', 'تليجرام', 'رد عليا', 'ابعتلي',
    'اتقفل', 'اقفل', 'قفل', 'اوقف', 'اقفلي', 'الموجات', 'قاعدة', 'كرون', 'تنبيه',
  ],
  tools: [cronCreateTool, cronListTool, cronDeleteTool, routeTool, controlTool, rulesTool],
  handler: async (toolName, args) => {
    const scheduler = ProactiveScheduler.getInstance();
    const router = DeliveryRouter.getInstance();
    const rules = RulesEngine.getInstance();

    if (toolName === 'cron_create_watch') {
      const watch = scheduler.createWatch({
        name: String(args.name || 'Custom Watch'),
        watch_type: (args.watch_type || 'browser_download') as WatchType,
        target: args.target ? String(args.target) : '',
        interval_sec: Number(args.interval_sec) || 15,
        target_channel: (args.target_channel || 'telegram') as Exclude<CarbonChannel, 'auto'>,
        one_shot: args.one_shot !== false,
      });
      return { success: true, watch };
    }

    if (toolName === 'cron_list_watches') {
      return { watches: scheduler.listWatches() };
    }

    if (toolName === 'cron_delete_watch') {
      return { deleted: scheduler.deleteWatch(String(args.id_or_name || '')) };
    }

    if (toolName === 'route_reply_channel') {
      const ch = (args.channel || 'auto') as CarbonChannel;
      if (args.send_message && ch !== 'auto') {
        return await router.deliverTo(ch, { text: String(args.send_message), source: 'ai_router' });
      }
      router.setReplyRoute(ch, args.sticky !== false);
      return {
        success: true,
        activeRoute: ch,
        sticky: args.sticky !== false,
        status: router.getRouteStatus(),
      };
    }

    if (toolName === 'carbon_control') {
      const action = String(args.action || 'status');
      if (action === 'close_waves' || action === 'close_bar') {
        DesktopOverlayManager.hide();
        return { success: true, action, overlayHidden: true };
      }
      if (action === 'show_bar') {
        DesktopOverlayManager.showMode('bar');
        return { success: true, action };
      }
      if (action === 'show_voice') {
        DesktopOverlayManager.showMode('voice');
        return { success: true, action };
      }
      if (action === 'sleep_model') {
        const unloaded = await new OllamaClient().unload();
        return { success: true, action, unloaded };
      }
      if (action === 'shutdown_service') {
        const scheduled = await router.requestServiceShutdown('Shutdown requested via Carbon AI control');
        if (!scheduled) {
          DesktopOverlayManager.hide();
          await new OllamaClient().unload().catch(() => {});
        }
        return { success: true, action, shuttingDown: scheduled };
      }
      return {
        success: true,
        route: router.getRouteStatus(),
        watchesCount: scheduler.listWatches().filter((w) => w.enabled === 1).length,
      };
    }

    if (toolName === 'rules_manage') {
      const action = String(args.action || 'list');
      if (action === 'list') return { rules: rules.listRules() };
      if (action === 'add') {
        return {
          success: true,
          rule: rules.addRule(
            String(args.pattern || ''),
            (args.mode || 'ask') as RuleMode,
            String(args.description || '')
          ),
        };
      }
      if (action === 'remove') return { removed: rules.removeRule(String(args.id || args.pattern || '')) };
      if (action === 'pending') return { pending: rules.listPendingApprovals() };
      if (action === 'approve' || action === 'reject') {
        return { resolved: rules.resolveApproval(String(args.id || ''), action === 'approve') };
      }
    }

    return { error: `Unknown carbon-control tool: ${toolName}` };
  },
};

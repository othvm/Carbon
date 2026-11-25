import type { Skill } from '../../core/skills-engine/skill-types.js';
import type { ToolDefinition } from '../../core/llm/types.js';
import { CloudLLMRouter } from '../../core/llm/cloud-providers.js';
import { OllamaClient } from '../../core/llm/ollama-client.js';
import { TaskSupervisor } from '../../core/orchestrator/task-supervisor.js';
import { DeepResearchOrchestra } from '../../core/orchestrator/deep-research.js';

const providersTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'llm_providers',
    description: 'List all available cloud LLM providers, account counts, and default models.',
    parameters: { type: 'object', properties: {} },
  },
};

const chatTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'llm_chat',
    description: 'Query a specific external cloud LLM (e.g. "gemini", "groq", "openrouter", "nvidia_nim", "llm7").',
    parameters: {
      type: 'object',
      properties: {
        provider: { type: 'string', description: 'Provider name: gemini | groq | openrouter | nvidia_nim | llm7 | agens | xkiro.' },
        prompt: { type: 'string', description: 'Prompt to send to the model.' },
        model: { type: 'string', description: 'Optional specific model ID.' },
        use_google_search: { type: 'boolean', description: 'Enable live Google Search Grounding (Gemini only).' },
      },
      required: ['provider', 'prompt'],
    },
  },
};

const parallelTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'llm_parallel_fanout',
    description: 'Send multiple prompts to one or more cloud models simultaneously in parallel and aggregate results.',
    parameters: {
      type: 'object',
      properties: {
        requests: {
          type: 'array',
          description: 'List of parallel model tasks.',
          items: {
            type: 'object',
            properties: {
              provider: { type: 'string' },
              prompt: { type: 'string' },
              model: { type: 'string' },
              use_google_search: { type: 'boolean' },
            },
            required: ['provider', 'prompt'],
          },
        },
      },
      required: ['requests'],
    },
  },
};

const collaborateTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'llm_collaborate',
    description: 'Start a multi-round collaborative chat loop between Carbon and an external cloud model to design or solve a topic together.',
    parameters: {
      type: 'object',
      properties: {
        provider: { type: 'string', description: 'Peer provider (e.g. "gemini", "groq", "openrouter").' },
        topic: { type: 'string', description: 'Goal, question, or architecture plan to collaborate on.' },
        rounds: { type: 'number', description: 'Max dialogue rounds (default 2, max 4).' },
        model: { type: 'string', description: 'Optional peer model ID.' },
      },
      required: ['provider', 'topic'],
    },
  },
};

const taskStatusTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'task_status',
    description: 'Inspect recent and active background/parallel tasks from Carbon TaskSupervisor.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Number of tasks to list (default 10).' },
      },
    },
  },
};

const deepResearchTool: ToolDefinition = {
  type: 'function',
  function: {
    name: 'deep_research',
    description: 'Run parallel multi-agent Deep Research with live Google Grounding and cross-verification, exporting cited Markdown + Canvas HTML reports.',
    parameters: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: 'Research question or topic.' },
        depth: { type: 'string', enum: ['fast', 'deep'], description: 'fast or deep (default deep).' },
      },
      required: ['topic'],
    },
  },
};

export const skill: Skill = {
  name: 'agent-orchestra',
  displayName: 'Agent Orchestra & Multi-LLM Parallel Hub',
  description: 'Orchestrate multiple external LLMs in parallel, run bounded collaborative loops, deep research, and track tasks.',
  triggers: [
    'gemini', 'groq', 'openrouter', 'nvidia', 'llm7', 'agens', 'xkiro',
    'parallel', 'debate', 'collaborate', 'news', 'research', 'deep research', 'tasks',
    'تقرير', 'بحث', 'بحث عميق', 'موديل', 'موديلات', 'توازي', 'بالتوازي', 'جيميني', 'أخبار', 'اسأل',
  ],
  tools: [providersTool, chatTool, parallelTool, collaborateTool, deepResearchTool, taskStatusTool],
  handler: async (toolName, args) => {
    const router = CloudLLMRouter.getInstance();
    const supervisor = TaskSupervisor.getInstance();

    if (toolName === 'llm_providers') {
      return { providers: router.listAvailableProviders() };
    }

    if (toolName === 'llm_chat') {
      const res = await supervisor.runTrackedTask(
        `LLM chat (${args.provider})`,
        'llm_chat',
        () =>
          router.chat({
            provider: String(args.provider),
            prompt: String(args.prompt),
            model: args.model,
            useGoogleSearch: Boolean(args.use_google_search),
          })
      );
      return res.value || { ok: false, error: res.error };
    }

    if (toolName === 'llm_parallel_fanout') {
      const reqs = Array.isArray(args.requests) ? args.requests : [];
      if (reqs.length === 0) return { error: 'requests array cannot be empty.' };

      const results = await supervisor.runParallelTasks(
        reqs.map((r: any, idx: number) => ({
          title: `Parallel[${idx + 1}] ${r.provider}`,
          type: 'llm_parallel',
          fn: () =>
            router.chat({
              provider: String(r.provider),
              prompt: String(r.prompt),
              model: r.model,
              useGoogleSearch: Boolean(r.use_google_search),
            }),
        }))
      );

      return {
        total: results.length,
        results: results.map((r) => ({
          title: r.title,
          taskId: r.id,
          ...(r.value || { ok: r.ok, error: r.error }),
        })),
      };
    }

    if (toolName === 'llm_collaborate') {
      const rounds = Math.max(1, Math.min(4, Number(args.rounds) || 2));
      const localLlm = new OllamaClient();
      const topic = String(args.topic);
      const transcript: Array<{ speaker: string; text: string }> = [];

      const tracked = await supervisor.runTrackedTask(
        `Collaborate with ${args.provider}: ${topic.slice(0, 40)}`,
        'llm_collaborate',
        async () => {
          let carbonDraft = (
            await localLlm.chat([
              {
                role: 'system',
                content:
                  'You are Carbon, collaborating concisely with an external peer AI to refine a plan. Keep turns sharp and actionable.',
              },
              { role: 'user', content: `Propose your initial analysis/plan for: ${topic}` },
            ])
          ).content;
          transcript.push({ speaker: 'Carbon', text: carbonDraft });

          for (let r = 1; r <= rounds; r++) {
            const peerReply = await router.chat({
              provider: String(args.provider),
              model: args.model,
              prompt: `Topic: ${topic}\n\nCarbon's current proposal:\n${carbonDraft}\n\nCritique gaps, add missing insights, and if completely ready end with [AGREE].`,
              systemPrompt: 'You are an expert peer reviewer AI collaborating with Carbon. Be concise and incisive.',
            });
            if (!peerReply.ok) {
              transcript.push({ speaker: String(args.provider), text: `Error: ${peerReply.error}` });
              break;
            }
            transcript.push({ speaker: String(args.provider), text: peerReply.content });

            if (peerReply.content.includes('[AGREE]') && r >= 1) break;

            carbonDraft = (
              await localLlm.chat([
                {
                  role: 'system',
                  content:
                    'You are Carbon integrating peer AI feedback into a refined unified conclusion.',
                },
                {
                  role: 'user',
                  content: `Peer feedback:\n${peerReply.content}\n\nSynthesize updated plan (keep concise):`,
                },
              ])
            ).content;
            transcript.push({ speaker: 'Carbon', text: carbonDraft });
          }

          return { consensus: transcript[transcript.length - 1]?.text || '', transcript };
        }
      );

      return tracked.value || { error: tracked.error };
    }

    if (toolName === 'task_status') {
      return { tasks: supervisor.listTasks(Number(args.limit) || 10) };
    }

    if (toolName === 'deep_research') {
      return await DeepResearchOrchestra.getInstance().research(
        String(args.topic || ''),
        args.depth === 'fast' ? 'fast' : 'deep'
      );
    }

    return { error: `Unknown tool: ${toolName}` };
  },
};

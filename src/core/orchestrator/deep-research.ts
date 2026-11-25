import * as fs from 'node:fs';
import { CloudLLMRouter } from '../llm/cloud-providers.js';
import { OllamaClient } from '../llm/ollama-client.js';
import { TaskSupervisor } from './task-supervisor.js';
import { LiveCanvas } from '../../interfaces/floating-bar/live-canvas.js';
import { WorkspaceManager } from '../runtime/workspace-manager.js';

export interface DeepResearchResult {
  topic: string;
  summary: string;
  markdownPath: string;
  canvasPath: string;
  sourcesChecked: number;
  providersUsed: string[];
}

export class DeepResearchOrchestra {
  private static instance: DeepResearchOrchestra;
  private router = CloudLLMRouter.getInstance();
  private supervisor = TaskSupervisor.getInstance();
  private workspace = WorkspaceManager.getInstance();
  private canvas = LiveCanvas.getInstance();

  public static getInstance(): DeepResearchOrchestra {
    if (!DeepResearchOrchestra.instance) {
      DeepResearchOrchestra.instance = new DeepResearchOrchestra();
    }
    return DeepResearchOrchestra.instance;
  }

  public async research(topic: string, depth: 'fast' | 'deep' = 'deep'): Promise<DeepResearchResult> {
    const available = this.router.listAvailableProviders().map((p) => p.provider);
    const workers: Array<{ title: string; provider: string; prompt: string; useGoogleSearch?: boolean }> = [];

    if (available.includes('google_ai_studio') || available.includes('gemini')) {
      workers.push({
        title: 'DeepResearch[Google Grounding]',
        provider: 'google_ai_studio',
        useGoogleSearch: true,
        prompt: `Perform grounded factual web research on: "${topic}". Provide concrete facts, dates, metrics, and source URLs or domains. Avoid speculation.`,
      });
    }

    if (available.includes('groq')) {
      workers.push({
        title: 'DeepResearch[Technical Analysis]',
        provider: 'groq',
        prompt: `Analyze "${topic}" from a technical architecture and trade-offs perspective. Highlight strengths, failure modes, and key comparisons cleanly.`,
      });
    }

    if (depth === 'deep' && available.includes('openrouter')) {
      workers.push({
        title: 'DeepResearch[Cross-Verification]',
        provider: 'openrouter',
        prompt: `Critically fact-check common claims and edge cases about "${topic}". List potential risks, alternatives, and practical recommendations.`,
      });
    }

    // Fallback to local Ollama if no cloud provider keys configured
    if (workers.length === 0) {
      const ollama = new OllamaClient();
      const localRes = await ollama.chat([
        {
          role: 'user',
          content: `Provide a thorough, structured research brief on: "${topic}". Clearly separate confirmed technical facts from open questions.`,
        },
      ]);
      const mdPath = this.workspace.writeFile(
        `research_${Date.now()}.md`,
        `# Deep Research: ${topic}\n\n${localRes.content}`,
        true
      );
      const canvasPath = this.canvas.exportHtmlReport(`Deep Research: ${topic}`, localRes.content);
      return {
        topic,
        summary: localRes.content,
        markdownPath: mdPath,
        canvasPath,
        sourcesChecked: 1,
        providersUsed: ['local-ollama'],
      };
    }

    const tracked = await this.supervisor.runParallelTasks(
      workers.map((w) => ({
        title: w.title,
        type: 'deep_research',
        fn: () =>
          this.router.chat({
            provider: w.provider,
            prompt: w.prompt,
            useGoogleSearch: Boolean(w.useGoogleSearch),
          }),
      }))
    );

    const sections: string[] = [];
    const providersUsed: string[] = [];
    for (const t of tracked) {
      if (t.ok && t.value?.ok && t.value?.content) {
        providersUsed.push(`${t.title} (${t.value.provider}/${t.value.model})`);
        sections.push(`## ${t.title}\n\n${t.value.content}`);
      } else {
        sections.push(`## ${t.title}\n\n*Unavailable: ${t.value?.error || t.error || 'empty response'}*`);
      }
    }

    const rawBody = sections.join('\n\n---\n\n');
    let summary = rawBody;

    // Synthesize unified executive report using best available synthesizer
    const synthProvider = available.includes('google_ai_studio')
      ? 'google_ai_studio'
      : available.includes('gemini')
        ? 'gemini'
        : available[0];
    if (synthProvider && providersUsed.length > 1) {
      try {
        const synth = await this.router.chat({
          provider: synthProvider,
          prompt: `Synthesize the following parallel multi-agent research reports into one crisp, authoritative executive brief on "${topic}", resolving any contradictions and keeping cited points:\n\n${rawBody.slice(0, 12000)}`,
        });
        if (synth?.ok && synth.content) {
          summary = `${synth.content}\n\n---\n\n${rawBody}`;
        }
      } catch {}
    }

    const safeSlug = topic.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'topic';
    const mdPath = this.workspace.writeFile(
      `deep_research_${safeSlug}_${Date.now()}.md`,
      `# Deep Research: ${topic}\n\n${summary}`,
      true
    );
    const canvasPath = this.canvas.exportHtmlReport(`Deep Research: ${topic}`, summary, `canvas_${safeSlug}`);

    this.canvas.pushEvent({
      type: 'reply',
      title: `DeepResearch Complete: ${topic}`,
      detail: `Saved report (${providersUsed.length} parallel agents) -> ${mdPath}`,
    });

    return {
      topic,
      summary,
      markdownPath: mdPath,
      canvasPath,
      sourcesChecked: providersUsed.length,
      providersUsed,
    };
  }
}

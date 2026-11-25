import { OllamaClient } from '../llm/ollama-client.js';
import { PromptBuilder } from '../llm/prompt-builder.js';
import { SkillRegistry } from '../skills-engine/skill-registry.js';
import { CognitiveEngine } from '../memory/cognitive-engine.js';
import { PermissionGatekeeper } from '../security/permissions.js';
import { RulesEngine } from '../security/rules-engine.js';
import { DeliveryRouter } from './delivery-router.js';
import { LiveCanvas } from '../../interfaces/floating-bar/live-canvas.js';
import { ContextManager } from './context-manager.js';
import type { Message } from '../llm/types.js';

export interface OrchestratorOptions {
  interfaceSource?: 'cli' | 'floating_bar' | 'voice_hud' | 'telegram';
  maxTurns?: number;
  onToken?: (token: string) => void;
  onToolCall?: (toolName: string, args: Record<string, any>) => void;
  onToolResult?: (toolName: string, result: any) => void;
}

export interface OrchestratorResult {
  content: string;
  routedTo?: string;
  toolCallsExecuted: Array<{ name: string; args: Record<string, any>; result: any }>;
  totalTurns: number;
  totalLatencyMs: number;
}

export class AutonomousReActLoop {
  private static instance: AutonomousReActLoop;
  private llm: OllamaClient;
  private skills = SkillRegistry.getInstance();
  private memory = CognitiveEngine.getInstance();
  private gatekeeper = PermissionGatekeeper.getInstance();
  private rulesEngine = RulesEngine.getInstance();
  private deliveryRouter = DeliveryRouter.getInstance();
  private canvas = LiveCanvas.getInstance();
  private context: ContextManager;
  private runQueue: Promise<any> = Promise.resolve();

  public static getInstance(): AutonomousReActLoop {
    if (!AutonomousReActLoop.instance) {
      AutonomousReActLoop.instance = new AutonomousReActLoop();
    }
    return AutonomousReActLoop.instance;
  }

  constructor(llmClient?: OllamaClient, contextManager?: ContextManager) {
    this.llm = llmClient || new OllamaClient();
    this.context = contextManager || new ContextManager();
  }

  public run(userPrompt: string, options?: OrchestratorOptions): Promise<OrchestratorResult> {
    const task = this.runQueue.then(() => this.executeRun(userPrompt, options));
    this.runQueue = task.catch(() => {});
    return task;
  }

  private async executeRun(userPrompt: string, options?: OrchestratorOptions): Promise<OrchestratorResult> {
    const startTime = Date.now();
    const maxTurns = options?.maxTurns ?? 8;
    const toolCallsExecuted: Array<{ name: string; args: Record<string, any>; result: any }> = [];
    const originChannel = options?.interfaceSource || 'cli';
    this.canvas.pushEvent({
      type: 'prompt',
      title: `[${originChannel}] User Request`,
      detail: userPrompt,
    });

    // 1. Dynamic Tool Discovery based on user prompt
    const resolved = this.skills.resolveToolsForPrompt(userPrompt);
    const tools = [...resolved.tools];
    const activeSkillNames = resolved.activeSkillNames;

    // 2. Build Minimalist System Prompt (pure English JARVIS output by default)
    const systemPrompt = PromptBuilder.build({
      userPrompt,
      interfaceSource: options?.interfaceSource,
      activeContext: activeSkillNames.length > 0 ? `Loaded skills: ${activeSkillNames.join(', ')}` : undefined,
    });

    const messages: Message[] = [
      { role: 'system', content: systemPrompt },
      ...this.context.getHistory(),
      { role: 'user', content: userPrompt },
    ];

    let currentTurn = 0;
    let finalAssistantReply = '';

    while (currentTurn < maxTurns) {
      currentTurn++;

      // Buffer tokens during each turn and only forward to onToken if this turn is the final reply
      const turnTokens: string[] = [];
      const response = await this.llm.chat(
        messages,
        tools,
        options?.onToken ? (tok) => turnTokens.push(tok) : undefined
      );

      // Check if model called any tools
      if (!response.toolCalls || response.toolCalls.length === 0) {
        finalAssistantReply = response.content;
        if (options?.onToken) {
          for (const tok of turnTokens) options.onToken(tok);
        }
        break;
      }

      // Model requested tool calls
      messages.push({
        role: 'assistant',
        content: response.content || '',
        tool_calls: response.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: tc.arguments,
          },
        })),
      });

      // Execute each tool
      for (const call of response.toolCalls) {
        options?.onToolCall?.(call.name, call.arguments);
        this.canvas.pushEvent({
          type: 'tool_start',
          title: call.name,
          detail: JSON.stringify(call.arguments || {}),
        });

        // Unified Security Check: Custom RulesEngine first, then PermissionGatekeeper defaults
        const security = this.gatekeeper.evaluateWithRules(call.name, call.arguments, this.rulesEngine);
        if (security.decision === 'deny') {
          const deniedResult = { error: security.reason || 'Action denied by security policy' };
          options?.onToolResult?.(call.name, deniedResult);
          toolCallsExecuted.push({ name: call.name, args: call.arguments, result: deniedResult });
          messages.push({ role: 'tool', content: JSON.stringify(deniedResult) });
          continue;
        }
        if (security.decision === 'ask') {
          const askResult = {
            pendingApproval: true,
            approvalId: security.approvalId,
            message: security.reason || `Action paused by Custom Rule (${security.rulePattern}). Ask Othman to approve "${security.approvalId}" first.`,
          };
          this.canvas.pushEvent({ type: 'alert', title: `Approval Needed: ${call.name}`, detail: askResult.message });
          options?.onToolResult?.(call.name, askResult);
          toolCallsExecuted.push({ name: call.name, args: call.arguments, result: askResult });
          messages.push({ role: 'tool', content: JSON.stringify(askResult) });
          continue;
        }

        try {
          const result = await this.skills.executeTool(call.name, call.arguments);

          // Dynamically attach skill tools if skills_load activated a new skill
          if (call.name === 'skills_load' && result?.success && call.arguments?.skill_name) {
            const newTools = this.skills.getToolsForSkill(call.arguments.skill_name);
            for (const nt of newTools) {
              if (!tools.some((t) => t.function.name === nt.function.name)) {
                tools.push(nt);
              }
            }
          }

          if (result?.previewUrl || call.name.startsWith('browser_')) {
            this.canvas.pushEvent({
              type: 'browser_frame',
              title: result?.title || call.name,
              detail: result?.url || JSON.stringify(result).slice(0, 200),
              previewUrl: result?.previewUrl,
            });
          } else {
            this.canvas.pushEvent({
              type: 'tool_result',
              title: `${call.name} completed`,
              detail: JSON.stringify(result).slice(0, 220),
            });
          }

          options?.onToolResult?.(call.name, result);
          toolCallsExecuted.push({ name: call.name, args: call.arguments, result });

          messages.push({
            role: 'tool',
            content: JSON.stringify(result),
          });
        } catch (err: any) {
          const errorResult = { error: err.message };
          this.canvas.pushEvent({ type: 'alert', title: `${call.name} failed`, detail: err.message });
          options?.onToolResult?.(call.name, errorResult);
          toolCallsExecuted.push({ name: call.name, args: call.arguments, result: errorResult });

          messages.push({
            role: 'tool',
            content: JSON.stringify(errorResult),
          });
        }
      }
    }

    if (!finalAssistantReply.trim()) {
      const finalResp = await this.llm.chat(
        [...messages, { role: 'user', content: 'Summarize the actions taken and provide your final answer now without calling more tools.' }],
        [],
        options?.onToken
      ).catch(() => null);
      finalAssistantReply = finalResp?.content?.trim() || 'Task reached the maximum tool-call turn limit without a final response.';
    }

    const totalLatencyMs = Date.now() - startTime;

    // Cross-Interface Delivery Routing (e.g. asked in CLI -> deliver reply on Telegram)
    let routedTo: string | undefined;
    const targetChannel = this.deliveryRouter.resolveTargetChannel(originChannel);
    if (targetChannel !== originChannel && finalAssistantReply.trim()) {
      const savedMedia = toolCallsExecuted.find((t) => typeof t.result?.savedPath === 'string')?.result?.savedPath;
      const delivered = await this.deliveryRouter.deliverTo(targetChannel, {
        text: finalAssistantReply,
        source: originChannel,
        filePath: savedMedia,
      });
      if (delivered.delivered) {
        routedTo = targetChannel;
      }
    }

    this.canvas.pushEvent({
      type: 'reply',
      title: `Carbon [${routedTo || originChannel}]`,
      detail: finalAssistantReply,
    });

    // Save to context history
    this.context.addMessage({ role: 'user', content: userPrompt });
    this.context.addMessage({ role: 'assistant', content: finalAssistantReply });

    // Record interaction in Cognitive Living Memory
    this.memory.recordInteraction(
      options?.interfaceSource || 'cli',
      userPrompt,
      finalAssistantReply,
      totalLatencyMs
    );

    return {
      content: finalAssistantReply,
      routedTo,
      toolCallsExecuted,
      totalTurns: currentTurn,
      totalLatencyMs,
    };
  }
}

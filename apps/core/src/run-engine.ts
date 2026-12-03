import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Attachment, Mode, PermissionMode, RunEvent, RunUsage, SubMode } from "@carbon/protocol";
import { iso, ulid } from "@carbon/shared";
import type { Bus } from "./bus.js";
import { config } from "./config.js";
import type { Store } from "./db.js";
import { systemPrompt } from "./prompt.js";
import {
  resolveProvider,
  type ChatMessage,
  type Provider,
  type ProviderChunk,
  type ToolCall,
} from "./providers/index.js";
import { ingestAttachments, knowledgeBlock, retrieveKnowledge } from "./knowledge.js";
import { learnFromRun, memoryBlock, memoryIndexBlock, retrieveMemories } from "./memory.js";
import { skillIndex } from "./skills.js";
import { buildUsage } from "./pricing.js";
import { getTool, toolDefinitions, type ToolRisk } from "./tools.js";

/** Largest tool result replayed into the model context; the full text stays in the step log. */
const MAX_TOOL_CONTEXT = 12_000;

export interface StartRunInput {
  threadId: string;
  text: string;
  attachments?: Attachment[];
  mode: Mode;
  subMode: SubMode;
  permission: PermissionMode;
  skills?: string[];
  voice?: boolean;
}

class Cancelled extends Error {}

export class RunEngine {
  private readonly cancelled = new Map<string, boolean>();
  private readonly pending = new Map<string, (approved: boolean) => void>();
  /** Messages the user sends while a run is live; delivered at the next step. */
  private readonly steering = new Map<string, string[]>();
  private readonly active = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly bus: Bus,
  ) {}

  resolveApproval(id: string, approved: boolean): boolean {
    const resolve = this.pending.get(id);
    if (!resolve) return false;
    this.pending.delete(id);
    resolve(approved);
    return true;
  }

  cancel(runId: string): boolean {
    if (!this.store.getRun(runId)) return false;
    this.cancelled.set(runId, true);
    return true;
  }

  /** Queue a user message for the running agent instead of starting a second run. */
  steer(threadId: string, text: string): boolean {
    const value = text.trim();
    if (!value) return false;
    const run = this.store.listRunsForThread(threadId).find((item) =>
      ["queued", "running", "waiting_approval"].includes(item.status),
    );
    if (!run || !this.active.has(run.id)) return false;
    const queue = this.steering.get(run.id) ?? [];
    queue.push(value.slice(0, 8000));
    this.steering.set(run.id, queue);
    return true;
  }

  /** Drain steering input into the live conversation before the next model call. */
  private applySteering(runId: string): string[] {
    const queue = this.steering.get(runId);
    if (!queue || queue.length === 0) return [];
    this.steering.delete(runId);
    return queue;
  }

  startRun(input: StartRunInput): { runId: string; done: Promise<void> } {
    const thread = this.store.getThread(input.threadId);
    if (!thread) throw new Error("Thread not found");
    const workspace = this.store.getWorkspace(thread.workspaceId);
    if (!workspace) throw new Error("Workspace not found");

    const run = this.store.createRun({
      threadId: thread.id,
      workspaceId: workspace.id,
      mode: input.mode,
      subMode: input.subMode,
    });

    const emit = (event: RunEvent): void => {
      this.bus.publish(thread.id, event);
      if (event.type !== "message.delta") this.store.appendEvent(thread.id, run.id, event);
    };

    emit({ type: "run.created", runId: run.id, threadId: thread.id, mode: input.mode, at: iso() });
    emit({ type: "run.status", runId: run.id, status: "running", at: iso() });

    if (thread.title === "New chat") {
      const title = input.text.trim().slice(0, 48) || "New chat";
      this.store.patchThread(thread.id, { title, mode: input.mode });
      emit({ type: "thread.updated", threadId: thread.id, title, mode: input.mode, at: iso() });
    } else {
      this.store.touchThread(thread.id, input.mode);
    }

    const incognito = thread.incognito;
    const attachmentSuffix =
      input.attachments && input.attachments.length > 0
        ? `\n\n[[attachments]]\n${input.attachments
            .map((a) => `- ${a.name} (${a.kind})${a.path ? ` — ${a.path}` : ""}`)
            .join("\n")}`
        : "";

    this.store.addMessage({
      threadId: thread.id,
      role: "user",
      content: input.text + attachmentSuffix,
      meta: input.attachments?.length ? { attachments: input.attachments } : undefined,
      incognito,
    });

    this.active.add(run.id);
    const done = this.process({
      runId: run.id,
      threadId: thread.id,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      workspacePath: workspace.path || config.workspaceRoot,
      instructions: workspace.instructions,
      commands: workspace.commands,
      model: workspace.model,
      mode: input.mode,
      subMode: input.subMode,
      permission: input.permission,
      voice: input.voice ?? false,
      text: input.text,
      skills: input.skills ?? [],
      attachments: input.attachments ?? [],
      incognito,
      emit,
    });

    return { runId: run.id, done };
  }

  private async process(ctx: {
    runId: string;
    threadId: string;
    workspaceId: string;
    workspaceName: string;
    workspacePath: string;
    instructions: string;
    commands: string;
    model: string;
    mode: Mode;
    subMode: SubMode;
    permission: PermissionMode;
    voice: boolean;
    text: string;
    skills: string[];
    attachments: Attachment[];
    incognito: boolean;
    emit: (event: RunEvent) => void;
  }): Promise<void> {
    const settings = this.store.getSettings();
    // Attached files land in the workspace knowledge index, so later questions in
    // this workspace can be answered from excerpts instead of re-reading the disk.
    if (ctx.attachments.length > 0 && !ctx.incognito) {
      await ingestAttachments(this.store, ctx.workspaceId, ctx.workspacePath, ctx.attachments).catch(() => undefined);
    }
    const knowledge = knowledgeBlock(retrieveKnowledge(this.store, ctx.workspaceId, ctx.text, 5));
    // Tool rows in history have no provider call ids, so replaying them would create
    // orphan tool messages for cloud APIs. Keep the durable user/assistant transcript.
    const history = this.store
      .listMessages(ctx.threadId, 24)
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map<ChatMessage>((m, index, list) => ({
        role: m.role as ChatMessage["role"],
        // Old turns are context, not evidence: cap them so a long thread does not
        // keep inflating every prompt. The newest message is always sent whole.
        content:
          index === list.length - 1 || m.content.length <= 3000
            ? m.content
            : `${m.content.slice(0, 3000)}\n…[trimmed]`,
      }));

    // Titles go in the prompt; only the entries that match this message carry their
    // bodies. The rest stay one tool call away instead of costing tokens every turn.
    const memoryIndex = memoryIndexBlock(this.store, ctx.workspaceId, 40);
    const memory = memoryBlock(
      retrieveMemories(this.store, ctx.workspaceId, ctx.text, settings.memory.retrieve),
    );

    // Names and one-line descriptions only: the body is a tool call away.
    const skillsIndex = await skillIndex(40);

    const messages: ChatMessage[] = [
      {
        role: "system",
        content: systemPrompt({
          mode: ctx.mode,
          permission: ctx.permission,
          workspaceName: ctx.workspaceName,
          voice: ctx.voice,
          voiceLanguage: settings.voice.replyLanguage,
          instructions: ctx.instructions,
          commands: ctx.commands,
          memoryIndex,
          memory,
          skillsIndex,
          knowledge,
        }),
      },
      ...history,
    ];

    const availableTools = toolDefinitions(ctx.mode === "forge");
    // A skill selection is authoritative: only what the user ticked reaches the model.
    const tools =
      ctx.skills.length > 0
        ? availableTools.filter((tool) => ctx.skills.includes(tool.name))
        : availableTools;

    let provider: Provider | undefined;
    try {
      const resolved = await resolveProvider(settings, ctx.model);
      provider = resolved.provider;
      this.store.setRunStatus(ctx.runId, "running", { provider: provider.id });
    } catch {
      provider = undefined;
    }
    if (!provider) {
      this.finish(ctx, "failed", "No provider available");
      return;
    }

    const controller = new AbortController();
    const abort = (): void => controller.abort();
    const cancellationWatch = setInterval(() => {
      if (this.cancelled.get(ctx.runId)) abort();
    }, 120);

    let toolsUsed = 0;
    const seenCalls = new Set<string>();
    const usage = { inputTokens: 0, outputTokens: 0, measured: false };
    let produced = "";
    try {
      for (let iteration = 0; iteration < 6; iteration++) {
        if (this.cancelled.get(ctx.runId)) throw new Cancelled();

        for (const steerText of this.applySteering(ctx.runId)) {
          const saved = this.store.addMessage({
            threadId: ctx.threadId,
            role: "user",
            content: steerText,
            meta: { steering: true },
            incognito: ctx.incognito,
          });
          messages.push({ role: "user", content: steerText });
          ctx.emit({ type: "message.completed", runId: ctx.runId, message: saved, at: iso() });
          ctx.emit({
            type: "run.status",
            runId: ctx.runId,
            status: "running",
            detail: "Steering applied",
            at: iso(),
          });
        }

        const calls: ToolCall[] = [];
        let text = "";
        let started = false;
        const messageId = ulid();

        const consume = async (active: Provider): Promise<void> => {
          for await (const chunk of active.stream({
            messages,
            tools,
            model: active.model,
            temperature: settings.engine.temperature,
            signal: controller.signal,
          })) {
            if (this.cancelled.get(ctx.runId)) throw new Cancelled();
            if (chunk.type === "usage") {
              usage.inputTokens = Math.max(usage.inputTokens, chunk.usage.inputTokens);
              usage.outputTokens += chunk.usage.outputTokens;
              usage.measured = true;
              continue;
            }
            this.handleChunk(chunk, {
              messageId,
              calls,
              onStart: () => {
                if (!started) {
                  started = true;
                  ctx.emit({ type: "message.started", runId: ctx.runId, messageId, at: iso() });
                }
              },
              onText: (delta) => {
                text += delta;
                produced += delta;
                ctx.emit({ type: "message.delta", runId: ctx.runId, messageId, text: delta, at: iso() });
              },
            });
          }
        };

        try {
          await consume(provider);
        } catch (error) {
          if (error instanceof Cancelled || this.cancelled.get(ctx.runId)) throw new Cancelled();
          if (provider.id === "ollama") {
            const { EchoProvider } = await import("./providers/echo.js");
            const fallback = new EchoProvider();
            this.store.setRunStatus(ctx.runId, "running", { provider: "echo" });
            ctx.emit({
              type: "run.status",
              runId: ctx.runId,
              status: "running",
              detail: "Ollama stopped mid-run — used the local echo engine instead.",
              at: iso(),
            });
            provider = fallback;
            await consume(fallback);
          } else {
            throw error;
          }
        }

        if (text.trim()) {
          const saved = this.store.addMessage({
            threadId: ctx.threadId,
            role: "assistant",
            content: text,
            meta: { runId: ctx.runId, provider: provider.id },
            incognito: ctx.incognito,
          });
          ctx.emit({ type: "message.completed", runId: ctx.runId, message: saved, at: iso() });
        }

        if (calls.length === 0) break;

        messages.push({
          role: "assistant",
          content: text,
          tool_calls: calls,
        });

        for (const call of calls) {
          toolsUsed += 1;
          const signature = `${call.name}:${JSON.stringify(call.args)}`;
          // Repeating the exact same call only burns tokens and time; the earlier
          // result is already in the context the model is looking at.
          if (seenCalls.has(signature)) {
            messages.push({
              role: "tool",
              tool_name: call.name,
              tool_call_id: call.id,
              content: "You already made this exact call; its result is above. Use it instead of repeating.",
            });
            continue;
          }
          seenCalls.add(signature);
          const output = await this.executeTool(ctx, call);
          messages.push({
            role: "tool",
            tool_name: call.name,
            tool_call_id: call.id,
            content: output.length > MAX_TOOL_CONTEXT ? `${output.slice(0, MAX_TOOL_CONTEXT)}\n…[truncated]` : output,
          });
        }
        if (toolsUsed > 24) break;
      }

      this.finish(ctx, "succeeded", undefined, provider.id, this.summarizeUsage(usage, messages, produced, provider));

      // One small pass writes what is worth keeping. It runs after the reply is
      // delivered and never on incognito threads; failures are silent by design.
      if (settings.memory.autoLearn && !ctx.incognito && produced.trim().length > 0) {
        await learnFromRun({
          store: this.store,
          provider,
          workspaceId: ctx.workspaceId,
          threadId: ctx.threadId,
          userText: ctx.text,
          assistantText: produced,
          incognito: ctx.incognito,
        }).catch(() => 0);
      }
    } catch (error) {
      if (error instanceof Cancelled || this.cancelled.get(ctx.runId)) {
        this.finish(ctx, "cancelled", "Cancelled by the user", undefined, this.summarizeUsage(usage, messages, produced, provider));
      } else {
        const message = error instanceof Error ? error.message : String(error);
        ctx.emit({ type: "error", runId: ctx.runId, message, at: iso() });
        this.finish(ctx, "failed", message, provider.id, this.summarizeUsage(usage, messages, produced, provider));
      }
    } finally {
      clearInterval(cancellationWatch);
      this.cancelled.delete(ctx.runId);
      this.active.delete(ctx.runId);
      this.steering.delete(ctx.runId);
    }
  }

  /** Provider-reported usage when the API sent it; a character-based estimate otherwise. */
  private summarizeUsage(
    usage: { inputTokens: number; outputTokens: number; measured: boolean },
    messages: ChatMessage[],
    produced: string,
    provider: Provider,
  ): RunUsage {
    const estimate = (text: string): number => (text.length === 0 ? 0 : Math.max(1, Math.ceil(text.length / 4)));
    const inputTokens = usage.measured
      ? usage.inputTokens
      : messages.reduce((sum, message) => sum + estimate(message.content), 0);
    const outputTokens = usage.measured ? usage.outputTokens : estimate(produced);
    return buildUsage({
      inputTokens,
      outputTokens,
      model: provider.model || provider.id,
      estimated: !usage.measured,
    });
  }

  private handleChunk(
    chunk: ProviderChunk,
    sink: {
      messageId: string;
      calls: ToolCall[];
      onStart: () => void;
      onText: (text: string) => void;
    },
  ): void {
    if (chunk.type === "text" && chunk.text) {
      sink.onStart();
      sink.onText(chunk.text);
    } else if (chunk.type === "tool_call") {
      sink.calls.push(chunk.call);
    }
  }

  private async executeTool(
    ctx: {
      runId: string;
      threadId: string;
      workspaceId: string;
      workspacePath: string;
      permission: PermissionMode;
      mode: Mode;
      emit: (event: RunEvent) => void;
    },
    call: ToolCall,
  ): Promise<string> {
    const at = iso();
    ctx.emit({
      type: "tool.started",
      runId: ctx.runId,
      call: { id: call.id, name: call.name, input: call.args },
      at,
    });
    this.store.addStep({
      runId: ctx.runId,
      idx: Date.now() % 1_000_000,
      kind: "tool",
      name: call.name,
      input: call.args,
      status: "running",
      startedAt: at,
    });

    const spec = getTool(call.name);
    let output: string;
    let ok = false;

    // Every overwrite keeps the previous file content, so a bad edit is one click away
    // from being undone instead of losing the file.
    if (spec && call.name === "fs_write") {
      const requested = String(call.args.path ?? "").trim();
      const base = path.resolve(ctx.workspacePath);
      const absolute = requested ? path.resolve(base, requested) : "";
      const relative = absolute ? path.relative(base, absolute) : "";
      // Snapshot only files the tool itself could write; never read outside the workspace.
      if (requested && relative && !relative.startsWith("..") && !path.isAbsolute(relative)) {
        try {
          const existing = await readFile(absolute, "utf8");
          this.store.saveCheckpoint({
            workspaceId: ctx.workspaceId,
            path: relative.split(path.sep).join("/"),
            content: existing,
            runId: ctx.runId,
          });
        } catch {
          // A new file has nothing to snapshot.
        }
      }
    }

    if (!spec) {
      output = `Unknown tool: ${call.name}`;
    } else {
      const risk: ToolRisk = spec.risk;
      const decision = this.decide(ctx.permission, risk);
      if (decision === "deny") {
        output = `Refused: ${ctx.permission} mode does not allow ${call.name}.`;
      } else if (decision === "ask") {
        const approved = await this.requestApproval(ctx, call);
        if (!approved) output = "The user denied the tool.";
        else {
          try {
            output = await spec.execute(call.args, ctx.workspacePath);
            ok = true;
          } catch (error) {
            output = `Failed: ${error instanceof Error ? error.message : String(error)}`;
          }
        }
      } else {
        try {
          output = await spec.execute(call.args, ctx.workspacePath);
          ok = true;
        } catch (error) {
          output = `Failed: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
    }

    // Files Carbon writes become real library artifacts instead of staying invisible.
    if (ok && call.name === "fs_write") {
      const relative = String(call.args.path ?? "");
      if (relative) {
        this.store.addArtifact({
          name: relative.split(/[\\/]/).pop() ?? relative,
          kind: "file",
          path: relative,
          threadId: ctx.threadId,
          runId: ctx.runId,
        });
      }
    }

    this.store.audit(`tool:${call.name}`, output.slice(0, 500), ctx.runId);
    this.store.addStep({
      runId: ctx.runId,
      idx: Date.now() % 1_000_000,
      kind: "tool",
      name: call.name,
      output: output.slice(0, 2000),
      status: ok ? "completed" : "failed",
      startedAt: at,
      endedAt: iso(),
    });
    ctx.emit({
      type: "tool.completed",
      runId: ctx.runId,
      call: { id: call.id, name: call.name, output: output.slice(0, 8000), ok },
      at: iso(),
    });
    return output;
  }

  private decide(permission: PermissionMode, risk: ToolRisk): "allow" | "ask" | "deny" {
    if (permission === "read-only") return risk === "read" ? "allow" : "deny";
    if (permission === "full") return "allow";
    if (permission === "auto") return risk === "exec" ? "ask" : "allow";
    return risk === "read" ? "allow" : "ask";
  }

  private async requestApproval(
    ctx: { runId: string; emit: (event: RunEvent) => void },
    call: ToolCall,
  ): Promise<boolean> {
    const id = ulid();
    const reason = `Tool ${call.name} requires explicit approval in this mode.`;
    this.store.createApproval({ id, runId: ctx.runId, tool: call.name, input: call.args, reason });
    this.store.setRunStatus(ctx.runId, "waiting_approval");
    ctx.emit({
      type: "approval.requested",
      runId: ctx.runId,
      approval: { id, tool: call.name, input: call.args, reason },
      at: iso(),
    });

    const approved = await new Promise<boolean>((resolve) => {
      this.pending.set(id, resolve);
      setTimeout(() => {
        if (this.pending.delete(id)) resolve(false);
      }, 120_000);
    });

    this.store.resolveApproval(id, approved);
    this.store.setRunStatus(ctx.runId, "running");
    ctx.emit({ type: "approval.resolved", runId: ctx.runId, id, approved, at: iso() });
    this.store.audit(approved ? "approval:granted" : "approval:denied", call.name, ctx.runId);
    return approved;
  }

  private finish(
    ctx: { runId: string; threadId: string; emit: (event: RunEvent) => void },
    status: "succeeded" | "failed" | "cancelled",
    error?: string,
    provider?: string,
    usage?: RunUsage,
  ): void {
    if (usage) this.store.setRunUsage(ctx.runId, usage);
    this.store.setRunStatus(ctx.runId, status, { ...(error ? { error } : {}), ...(provider ? { provider } : {}) });
    ctx.emit({ type: "run.status", runId: ctx.runId, status, ...(error ? { detail: error } : {}), at: iso() });
  }
}

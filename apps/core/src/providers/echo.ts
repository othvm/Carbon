import type { Provider, ProviderChunk, ProviderRequest } from "./types.js";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Deterministic offline provider. Answers locally and exposes a small tool harness
 *  (`@tool fs_list {"path":"."}`) so the full run/tool/approval pipeline is testable offline. */
export class EchoProvider implements Provider {
  id = "echo";
  label = "Local echo";
  model = "carbon-echo";

  async *stream(request: ProviderRequest): AsyncGenerator<ProviderChunk> {
    const lastUser = [...request.messages].reverse().find((m) => m.role === "user");
    const text = lastUser?.content ?? "";
    const toolResults = request.messages.filter((m) => m.role === "tool");

    const directive = text.match(/@tool[:\s]+([a-zA-Z_]+)\s*(\{[\s\S]*\})?/);
    if (directive && toolResults.length === 0) {
      const name = directive[1]!;
      let args: Record<string, unknown> = {};
      try {
        args = directive[2] ? (JSON.parse(directive[2]) as Record<string, unknown>) : {};
      } catch {
        args = {};
      }
      yield { type: "tool_call", call: { id: crypto.randomUUID(), name, args } };
      return;
    }

    let reply: string;
    if (toolResults.length > 0) {
      const last = toolResults[toolResults.length - 1]!;
      reply = `Ran \`${last.tool_name ?? "tool"}\` successfully. Output (first 400 chars):\n\n${last.content.slice(0, 400)}`;
    } else {
      const hasAttachments = request.messages.some((m) => m.content.includes("[[attachments]]"));
      reply = [
        "I am Carbon, running on the local offline engine (no external model).",
        "",
        "The core is ready: sessions persist in SQLite, events stream live, and tools pass the permission engine.",
        "",
        hasAttachments ? "Attachments received and passed to the session as context." : "Try `@tool fs_list {\"path\":\".\"}` in Forge.",
        "",
        "Choose Ollama or an API provider in Settings to switch to a real model.",
      ].join("\n");
    }

    for (const word of reply.split(/(\s+)/)) {
      if (request.signal.aborted) return;
      if (word) yield { type: "text", text: word };
      await sleep(word.trim() ? 14 : 4);
    }
    yield { type: "done" };
  }
}
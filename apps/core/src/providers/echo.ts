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
      reply = `نفّذت الأداة \`${last.tool_name ?? "tool"}\` بنجاح. الناتج خلال أول 400 حرف:\n\n${last.content.slice(0, 400)}`;
    } else {
      const hasAttachments = request.messages.some((m) => m.content.includes("[[attachments]]"));
      reply = [
        "أنا كربون، أعمل الآن بالمحرك المحلي التجريبي (بدون موديل خارجي).",
        "",
        "النواة جاهزة: الجلسات محفوظة في SQLite، والأحداث تُبثّ لحظيًا، والأدوات تمر عبر محرك الصلاحيات.",
        "",
        hasAttachments ? "استلمت المرفقات وسأمرّرها كسياق للجلسة." : "جرّب `@tool fs_list {\"path\":\".\"}` في Forge.",
        "",
        "اختر Ollama أو مزوّد API من الإعدادات ليتحول الرد إلى موديل حقيقي فورًا.",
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
import type { MemoryRow, Store } from "./db.js";
import type { ChatMessage, Provider } from "./providers/index.js";

/**
 * Memory is stored as titled entries and never injected whole. The prompt carries
 * a small index (id + title) and the model reads the bodies it needs: either the
 * entries retrieved for the current question or the ones it opens with a tool.
 */

export interface MemoryHit {
  row: MemoryRow;
  score: number;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "what", "when", "where", "which",
  "how", "why", "are", "was", "were", "you", "your", "can", "does", "did", "about", "into",
  "have", "has", "had", "but", "not", "all", "any", "our", "out", "them", "then", "than",
]);

const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}_-]{2,}/gu) ?? [];

function terms(query: string): string[] {
  return [...new Set(words(query).filter((word) => word.length >= 3 && !STOP_WORDS.has(word)))];
}

/** Normalised text used to recognise a fact that is already stored. */
export function memoryKey(content: string): string {
  return words(content).join(" ").slice(0, 400);
}

/** Top memories for this question, scored with the same BM25 shape as knowledge. */
export function retrieveMemories(
  store: Store,
  workspaceId: string,
  query: string,
  limit = 5,
): MemoryHit[] {
  if (limit <= 0) return [];
  const queryTerms = terms(query);
  if (queryTerms.length === 0) return [];
  const rows = store.listMemoryRowsForWorkspace(workspaceId);
  if (rows.length === 0) return [];

  const tokenized = rows.map((row) => {
    const all = words(`${row.title} ${row.content} ${row.tags.join(" ")}`);
    const counts = new Map<string, number>();
    for (const word of all) counts.set(word, (counts.get(word) ?? 0) + 1);
    return { row, counts, length: all.length || 1 };
  });

  const docFrequency = new Map<string, number>();
  for (const term of queryTerms) {
    let df = 0;
    for (const doc of tokenized) if (doc.counts.has(term)) df += 1;
    docFrequency.set(term, df);
  }

  const averageLength = tokenized.reduce((sum, doc) => sum + doc.length, 0) / tokenized.length;
  const k1 = 1.2;
  const b = 0.75;
  const scored = tokenized.map((doc) => {
    let score = 0;
    for (const term of queryTerms) {
      const frequency = doc.counts.get(term) ?? 0;
      if (frequency === 0) continue;
      const df = docFrequency.get(term) ?? 0;
      const idf = Math.log(1 + (rows.length - df + 0.5) / (df + 0.5));
      score += idf * ((frequency * (k1 + 1)) / (frequency + k1 * (1 - b + (b * doc.length) / averageLength)));
    }
    return { row: doc.row, score };
  });

  return scored
    .filter((hit) => hit.score > 0.5)
    .sort((a, b2) => b2.score - a.score)
    .slice(0, limit);
}

/** Titles only: id, title and tags. Enough for the model to decide what to open. */
export function memoryIndexBlock(store: Store, workspaceId: string, max = 40): string {
  const rows = store.listMemoryRowsForWorkspace(workspaceId, 400);
  if (rows.length === 0) return "";
  const lines = rows
    .slice(0, max)
    .map((row) => `- ${row.id} · ${row.title}${row.tags.length > 0 ? ` [${row.tags.join(", ")}]` : ""}`);
  const extra = rows.length > max ? `\n(${rows.length - max} more not listed; use memory_search)` : "";
  return lines.join("\n") + extra;
}

/** Full bodies of the retrieved entries, bounded so memory cannot flood a prompt. */
export function memoryBlock(hits: MemoryHit[], maxChars = 1800): string {
  if (hits.length === 0) return "";
  const parts: string[] = [];
  let used = 0;
  for (const hit of hits) {
    const header = `[${hit.row.id}] ${hit.row.title}${hit.row.tags.length > 0 ? ` (${hit.row.tags.join(", ")})` : ""}`;
    const body = hit.row.content.slice(0, Math.max(0, maxChars - used - header.length - 2));
    if (!body) break;
    parts.push(`${header}\n${body}`);
    used += header.length + body.length + 2;
    if (used >= maxChars) break;
  }
  return parts.join("\n\n");
}

export function memorySearchText(store: Store, workspaceId: string, query: string, limit = 5): string {
  const hits = retrieveMemories(store, workspaceId, query, limit);
  if (hits.length === 0) {
    return "No memory matched that. The index above lists everything Carbon remembers.";
  }
  return hits
    .map((hit) => `[${hit.row.id}] ${hit.row.title}\n${hit.row.content}${hit.row.why ? `\n(why: ${hit.row.why})` : ""}`)
    .join("\n\n");
}

/** Write a fact unless an entry with the same words already exists. */
export function rememberFact(
  store: Store,
  input: {
    workspaceId?: string;
    threadId?: string;
    title?: string;
    content: string;
    tags?: string[];
    why?: string;
    scope?: string;
  },
): { created: boolean; row?: MemoryRow } {
  const content = input.content.trim();
  if (!content) return { created: false };
  const key = memoryKey(content);
  if (!key) return { created: false };
  const existing = store
    .listMemoryRowsForWorkspace(input.workspaceId ?? "", 1000)
    .find((row) => memoryKey(row.content) === key);
  if (existing) return { created: false, row: existing };
  const row = store.createMemoryRow({
    scope: input.scope ?? (input.workspaceId ? "workspace" : "global"),
    workspaceId: input.workspaceId,
    threadId: input.threadId,
    title: input.title,
    content,
    tags: input.tags,
    why: input.why,
  });
  return { created: true, row };
}

/** One extra model pass after a successful run: at most three durable facts, JSON only. */
export async function learnFromRun(input: {
  store: Store;
  provider: Provider;
  workspaceId: string;
  threadId: string;
  userText: string;
  assistantText: string;
  incognito: boolean;
}): Promise<number> {
  if (input.incognito) return 0;
  if (input.userText.trim().length < 12 || input.assistantText.trim().length === 0) return 0;

  const messages: ChatMessage[] = [
    {
      role: "system",
      content: [
        "You extract durable memory for Carbon, a personal assistant.",
        "Return JSON only: an array of at most 3 objects, each {title, content, tags, why}.",
        "Keep only facts that will still matter in later conversations: identity, preferences, ongoing projects, decisions, people, durable context.",
        "Never store passwords, API keys, one-off requests, greetings, or anything the assistant merely guessed.",
        "Write in English. title <= 80 chars, content <= 400 chars, tags <= 4 short words, why = the message or file it came from.",
        "When nothing is worth keeping, return [].",
      ].join("\n"),
    },
    {
      role: "user",
      content: `User said:\n${input.userText.slice(0, 2500)}\n\nAssistant answered:\n${input.assistantText.slice(0, 2500)}`,
    },
  ];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  let raw = "";
  try {
    for await (const chunk of input.provider.stream({
      messages,
      tools: [],
      model: input.provider.model,
      temperature: 0.1,
      signal: controller.signal,
    })) {
      if (chunk.type === "text") raw += chunk.text;
    }
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
  }

  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start === -1 || end <= start) return 0;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return 0;
  }
  if (!Array.isArray(parsed)) return 0;

  let learned = 0;
  for (const item of parsed.slice(0, 3)) {
    if (!item || typeof item !== "object") continue;
    const value = item as Record<string, unknown>;
    const content = typeof value.content === "string" ? value.content.trim().slice(0, 800) : "";
    if (content.length < 8) continue;
    const title = typeof value.title === "string" ? value.title.trim().slice(0, 120) : "";
    const tags = Array.isArray(value.tags)
      ? value.tags.filter((tag): tag is string => typeof tag === "string").slice(0, 4)
      : [];
    const why =
      typeof value.why === "string" && value.why.trim()
        ? value.why.trim().slice(0, 300)
        : `Learned from a conversation in thread ${input.threadId}`;
    try {
      if (rememberFact(input.store, {
        workspaceId: input.workspaceId,
        threadId: input.threadId,
        title,
        content,
        tags,
        why,
        scope: "workspace",
      }).created) learned += 1;
    } catch {
      // A malformed memory must never fail the run that produced it.
    }
  }
  return learned;
}

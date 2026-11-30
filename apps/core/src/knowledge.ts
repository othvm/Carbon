import { createHash } from "node:crypto";
import type { Dirent } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { Attachment } from "@carbon/protocol";
import type { KnowledgeHit, Store } from "./db.js";
import { pdfText } from "./pdf.js";

const DOCUMENT_EXTENSIONS = new Set([".pdf"]);

const TEXT_EXTENSIONS = new Set([
  ".md", ".txt", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".csv", ".tsv",
  ".yml", ".yaml", ".html", ".htm", ".css", ".scss", ".py", ".rs", ".go", ".java", ".kt",
  ".sql", ".sh", ".ps1", ".toml", ".ini", ".cfg", ".log", ".xml", ".svg", ".env.example",
]);

const MAX_FILE_BYTES = 128 * 1024;
const MAX_TOTAL_BYTES = 512 * 1024;
const MAX_FILES_PER_ATTACHMENT = 60;
const CHUNK_CHARS = 1200;
const CHUNK_OVERLAP = 150;
const MAX_CHUNKS_PER_FILE = 120;

const isTextFile = (file: string): boolean => {
  const ext = path.extname(file).toLowerCase();
  if (TEXT_EXTENSIONS.has(ext)) return true;
  return path.basename(file).startsWith(".env");
};

/** Break a document into overlapping chunks that stay close to paragraph boundaries. */
export function chunkText(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  if (normalized.length <= CHUNK_CHARS) return [normalized];
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < normalized.length && chunks.length < MAX_CHUNKS_PER_FILE) {
    let end = Math.min(normalized.length, cursor + CHUNK_CHARS);
    if (end < normalized.length) {
      const boundary = normalized.lastIndexOf("\n\n", end);
      if (boundary > cursor + CHUNK_CHARS / 2) end = boundary;
    }
    chunks.push(normalized.slice(cursor, end).trim());
    if (end >= normalized.length) break;
    cursor = Math.max(cursor + 1, end - CHUNK_OVERLAP);
  }
  return chunks.filter(Boolean);
}

async function collectFiles(target: string): Promise<string[]> {
  const info = await stat(target).catch(() => undefined);
  if (!info) return [];
  if (info.isFile()) return isTextFile(target) || DOCUMENT_EXTENSIONS.has(path.extname(target).toLowerCase()) ? [target] : [];
  if (!info.isDirectory()) return [];
  const files: string[] = [];
  const queue = [target];
  while (queue.length > 0 && files.length < MAX_FILES_PER_ATTACHMENT) {
    const dir = queue.shift()!;
    let entries: Dirent[] = [];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (entry.isFile() && isTextFile(full) && files.length < MAX_FILES_PER_ATTACHMENT) files.push(full);
    }
  }
  return files;
}

/** Read one attachment (file or folder) and store its chunks, skipping unchanged files. */
export async function ingestAttachment(
  store: Store,
  workspaceId: string,
  root: string,
  attachment: Attachment,
): Promise<{ files: number; chunks: number }> {
  const raw = (attachment.path ?? "").trim();
  if (!raw) return { files: 0, chunks: 0 };
  const target = path.isAbsolute(raw) ? raw : path.resolve(root, raw);
  const base = path.resolve(root);
  const relative = path.relative(base, target);
  if (relative.startsWith("..") && path.isAbsolute(raw) === false) return { files: 0, chunks: 0 };

  const files = await collectFiles(target);
  let total = 0;
  let stored = 0;
  for (const file of files) {
    if (total >= MAX_TOTAL_BYTES) break;
    const info = await stat(file).catch(() => undefined);
    if (!info || info.size === 0) continue;
    const buffer = await readFile(file).catch(() => undefined);
    if (!buffer) continue;
    const isPdf = DOCUMENT_EXTENSIONS.has(path.extname(file).toLowerCase());
    let text: string;
    try {
      text = isPdf ? pdfText(buffer) : buffer.subarray(0, MAX_FILE_BYTES).toString("utf8");
    } catch {
      // One damaged PDF must not abort the whole folder import.
      continue;
    }
    total += buffer.byteLength;
    if (!text.trim()) continue;
    const source = path.relative(base, file).split(path.sep).join("/");
    const hash = createHash("sha1").update(text).digest("hex");
    const chunks = chunkText(text);
    if (chunks.length === 0) continue;
    stored += store.saveKnowledgeDoc(workspaceId, source, hash, chunks);
  }
  return { files: files.length, chunks: stored };
}

export async function ingestAttachments(
  store: Store,
  workspaceId: string,
  root: string,
  attachments: Attachment[],
): Promise<{ files: number; chunks: number }> {
  let files = 0;
  let chunks = 0;
  for (const attachment of attachments) {
    try {
      const result = await ingestAttachment(store, workspaceId, root, attachment);
      files += result.files;
      chunks += result.chunks;
    } catch {
      // An unreadable attachment must never fail the run.
    }
  }
  return { files, chunks };
}

/** Turn one HTML document into reading-order text plus its title. */
export function htmlToText(html: string): { title: string; text: string } {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? "";
  const text = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_all, code: string) => String.fromCharCode(Number(code)))
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title: title.replace(/\s+/g, " "), text };
}

/** Fetch one page and index its text under the page URL. */
export async function ingestUrl(
  store: Store,
  workspaceId: string,
  rawUrl: string,
): Promise<{ source: string; title: string; chunks: number }> {
  const url = rawUrl.trim();
  if (!/^https?:\/\//i.test(url)) throw new Error("Only http(s) URLs can be indexed");
  const response = await fetch(url, {
    headers: { "user-agent": "Carbon/0.1 (+knowledge indexer)", accept: "text/html,text/plain;q=0.9" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`);
  const body = (await response.text()).slice(0, MAX_FILE_BYTES * 4);
  const contentType = response.headers.get("content-type") ?? "";
  const parsed = contentType.includes("html") ? htmlToText(body) : { title: "", text: body.trim() };
  if (!parsed.text) throw new Error("That page has no readable text");
  const chunks = chunkText(parsed.text);
  const source = url.replace(/[#?].*$/, "");
  const hash = createHash("sha1").update(parsed.text).digest("hex");
  const stored = store.saveKnowledgeDoc(workspaceId, source, hash, chunks);
  return { source, title: parsed.title, chunks: stored };
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "what", "when", "where", "which",
  "how", "why", "are", "was", "were", "you", "your", "can", "does", "did", "about", "into",
  "هذا", "هذه", "ذلك", "التي", "الذي", "على", "في", "من", "عن", "إلى", "ما", "هل", "كيف",
]);

const tokenize = (text: string): string[] => {
  const words = text.toLowerCase().match(/[\p{L}\p{N}_-]{3,}/gu) ?? [];
  return [...new Set(words.filter((word) => !STOP_WORDS.has(word)))];
};

/**
 * Small BM25 over the workspace's stored chunks. It runs in memory over one
 * workspace, which keeps retrieval well under a millisecond for typical folders.
 */
export function retrieveKnowledge(
  store: Store,
  workspaceId: string,
  query: string,
  limit = 5,
): KnowledgeHit[] {
  const terms = tokenize(query);
  if (terms.length === 0) return [];
  const chunks = store.listKnowledgeChunks(workspaceId, 4000);
  if (chunks.length === 0) return [];

  const docFrequency = new Map<string, number>();
  const tokenized = chunks.map((chunk) => {
    const words = chunk.text.toLowerCase().match(/[\p{L}\p{N}_-]{2,}/gu) ?? [];
    const counts = new Map<string, number>();
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
    for (const term of terms) if (counts.has(term)) docFrequency.set(term, (docFrequency.get(term) ?? 0) + 1);
    return { chunk, counts, length: words.length || 1 };
  });

  const averageLength = tokenized.reduce((sum, doc) => sum + doc.length, 0) / tokenized.length;
  const k1 = 1.2;
  const b = 0.75;
  const scored = tokenized.map((doc) => {
    let score = 0;
    for (const term of terms) {
      const frequency = doc.counts.get(term) ?? 0;
      if (frequency === 0) continue;
      const df = docFrequency.get(term) ?? 0;
      const idf = Math.log(1 + (chunks.length - df + 0.5) / (df + 0.5));
      score += idf * ((frequency * (k1 + 1)) / (frequency + k1 * (1 - b + (b * doc.length) / averageLength)));
    }
    return { ...doc.chunk, score };
  });

  return scored
    .filter((hit) => hit.score > 0.35)
    .sort((a, b2) => b2.score - a.score)
    .slice(0, limit);
}

/** Render retrieved chunks for the system prompt, bounded so the prompt stays small. */
export function knowledgeBlock(hits: KnowledgeHit[], maxChars = 3600): string {
  if (hits.length === 0) return "";
  const parts: string[] = [];
  let used = 0;
  for (const hit of hits) {
    const header = `[${hit.source}#${hit.chunkIndex}]`;
    const body = hit.text.slice(0, Math.max(0, maxChars - used - header.length - 2));
    if (!body) break;
    parts.push(`${header}\n${body}`);
    used += header.length + body.length + 2;
    if (used >= maxChars) break;
  }
  return parts.join("\n\n");
}

import { inflateSync } from "node:zlib";

/**
 * Dependency-free PDF text extraction.
 *
 * The extractor inflates every content stream, reads the ToUnicode CMaps that
 * subset fonts ship with (real documents encode glyph ids, not letters), and
 * replays the text-showing operators in order. There is no layout engine: the
 * output is reading-order text, which is what the knowledge index needs.
 * Scanned pages carry no text layer and return an empty string.
 */

const MAX_STREAM_BYTES = 8 * 1024 * 1024;
const MAX_STREAMS = 512;

function inflate(data: Buffer): Buffer {
  try {
    return inflateSync(data, { finishFlush: 2 });
  } catch {
    return Buffer.alloc(0);
  }
}

/** Every decompressed stream in the document, in file order. */
export function pdfStreams(buffer: Buffer): Buffer[] {
  const streams: Buffer[] = [];
  const marker = Buffer.from("stream");
  const endMarker = Buffer.from("endstream");
  let cursor = 0;
  while (cursor < buffer.length && streams.length < MAX_STREAMS) {
    const start = buffer.indexOf(marker, cursor);
    if (start === -1) break;
    let dataStart = start + marker.length;
    if (buffer[dataStart] === 0x0d) dataStart += 1;
    if (buffer[dataStart] === 0x0a) dataStart += 1;
    const end = buffer.indexOf(endMarker, dataStart);
    if (end === -1) break;
    const raw = buffer.subarray(dataStart, end);
    cursor = end + endMarker.length;
    if (raw.length === 0 || raw.length > MAX_STREAM_BYTES) continue;
    const header = buffer.subarray(Math.max(0, start - 400), start).toString("latin1");
    const decoded = /FlateDecode/.test(header) ? inflate(raw) : raw;
    if (decoded.length > 0) streams.push(decoded);
  }
  return streams;
}

type CodeMap = Map<string, string>;

function hexKey(bytes: number[]): string {
  return bytes.map((byte) => byte.toString(16).padStart(2, "0").toUpperCase()).join("");
}

const unescapeLiteral = (input: string): string =>
  input
    .replace(/\\([nrtbf])/g, (_all, code: string) => {
      const map: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };
      return map[code] ?? code;
    })
    .replace(/\\([0-7]{1,3})/g, (_all, oct: string) => String.fromCharCode(parseInt(oct, 8)))
    .replace(/\\(.)/g, "$1");

function utf16be(bytes: number[]): string {
  let out = "";
  for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!);
  return out;
}

/** Merge every ToUnicode CMap in the file into one code → character table. */
export function buildCodeMap(streams: Buffer[]): CodeMap {
  const map: CodeMap = new Map();
  for (const stream of streams) {
    const text = stream.toString("latin1");
    if (!text.includes("beginbfchar") && !text.includes("beginbfrange")) continue;

    for (const block of text.match(/beginbfchar([\s\S]*?)endbfchar/g) ?? []) {
      for (const pair of block.match(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g) ?? []) {
        const [, src, dst] = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/.exec(pair) ?? [];
        if (!src || !dst) continue;
        const bytes: number[] = [];
        for (let i = 0; i + 1 < dst.length; i += 2) bytes.push(parseInt(dst.slice(i, i + 2), 16));
        map.set(src.toUpperCase(), utf16be(bytes));
      }
    }

    for (const block of text.match(/beginbfrange([\s\S]*?)endbfrange/g) ?? []) {
      const triples = block.match(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]+>|\[[^\]]*\])/g) ?? [];
      for (const triple of triples) {
        const parts = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<([0-9a-fA-F]+)>|\[([^\]]*)\])/.exec(triple);
        if (!parts) continue;
        const low = parseInt(parts[1]!, 16);
        const high = parseInt(parts[2]!, 16);
        const width = Math.max(2, parts[1]!.length);
        if (high - low > 4096) continue;
        if (parts[4]) {
          const base = parts[4];
          for (let code = low; code <= high; code += 1) {
            const next = (parseInt(base, 16) + (code - low)).toString(16).padStart(base.length, "0");
            const bytes: number[] = [];
            for (let i = 0; i + 1 < next.length; i += 2) bytes.push(parseInt(next.slice(i, i + 2), 16));
            map.set(code.toString(16).padStart(width, "0").toUpperCase(), utf16be(bytes));
          }
        } else if (parts[5]) {
          const items = [...parts[5].matchAll(/<([0-9a-fA-F]+)>/g)].map((match) => match[1]!);
          items.forEach((item, index) => {
            const code = low + index;
            const bytes: number[] = [];
            for (let i = 0; i + 1 < item.length; i += 2) bytes.push(parseInt(item.slice(i, i + 2), 16));
            map.set(code.toString(16).padStart(width, "0").toUpperCase(), utf16be(bytes));
          });
        }
      }
    }
  }
  return map;
}

const widths = (map: CodeMap): number[] => {
  const sizes = new Set<number>();
  for (const key of map.keys()) sizes.add(key.length);
  return [...sizes].sort((a, b) => b - a);
};

function decodeBytes(bytes: number[], map: CodeMap): string {
  if (map.size === 0) return String.fromCharCode(...bytes);
  const sizes = widths(map);
  let out = "";
  for (let i = 0; i < bytes.length; ) {
    let matched = false;
    for (const size of sizes) {
      const chunk = bytes.slice(i, i + size / 2);
      if (chunk.length < size / 2) continue;
      const key = hexKey(chunk);
      const value = map.get(key);
      if (value !== undefined) {
        out += value;
        i += chunk.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      out += String.fromCharCode(bytes[i]!);
      i += 1;
    }
  }
  return out;
}

function literalToBytes(input: string): number[] {
  const bytes: number[] = [];
  for (const char of unescapeLiteral(input)) bytes.push(char.charCodeAt(0) & 0xff);
  return bytes;
}

function hexToBytes(input: string): number[] {
  const clean = input.replace(/[^0-9a-fA-F]/g, "");
  const bytes: number[] = [];
  for (let i = 0; i + 1 < clean.length; i += 2) bytes.push(parseInt(clean.slice(i, i + 2), 16));
  return bytes;
}

type PdfToken =
  | { kind: "string"; bytes: number[] }
  | { kind: "array"; text: string }
  | { kind: "word"; value: string };

/** Split a content stream into strings, arrays and the operators between them. */
function tokenizeContent(content: string, map: CodeMap): PdfToken[] {
  const tokens: PdfToken[] = [];
  let i = 0;
  const readLiteral = (from: number): { text: string; next: number } => {
    let depth = 1;
    let j = from + 1;
    let value = "";
    while (j < content.length && depth > 0) {
      const next = content[j] ?? "";
      if (next === "\\") {
        value += next + (content[j + 1] ?? "");
        j += 2;
        continue;
      }
      if (next === "(") depth += 1;
      if (next === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
      value += next;
      j += 1;
    }
    return { text: value, next: j + 1 };
  };

  while (i < content.length) {
    const char = content[i] ?? "";
    if (char === "%") {
      const lineEnd = content.indexOf("\n", i);
      i = lineEnd === -1 ? content.length : lineEnd + 1;
      continue;
    }
    if (char === "(") {
      const { text, next } = readLiteral(i);
      tokens.push({ kind: "string", bytes: literalToBytes(text) });
      i = next;
      continue;
    }
    if (char === "<" && content[i + 1] !== "<") {
      const end = content.indexOf(">", i);
      if (end === -1) break;
      tokens.push({ kind: "string", bytes: hexToBytes(content.slice(i + 1, end)) });
      i = end + 1;
      continue;
    }
    if (char === "[") {
      let depth = 1;
      let j = i + 1;
      let joined = "";
      while (j < content.length && depth > 0) {
        const next = content[j] ?? "";
        if (next === "[") depth += 1;
        if (next === "]") {
          depth -= 1;
          if (depth === 0) break;
        }
        if (next === "(") {
          const literal = readLiteral(j);
          joined += decodeBytes(literalToBytes(literal.text), map);
          j = literal.next;
          continue;
        }
        if (next === "<" && content[j + 1] !== "<") {
          const end = content.indexOf(">", j);
          if (end === -1) break;
          joined += decodeBytes(hexToBytes(content.slice(j + 1, end)), map);
          j = end + 1;
          continue;
        }
        j += 1;
      }
      tokens.push({ kind: "array", text: joined });
      i = j + 1;
      continue;
    }
    if (/\s/.test(char)) {
      i += 1;
      continue;
    }
    const match = /^[^\s()<>[\]/%]+/.exec(content.slice(i));
    if (!match) {
      i += 1;
      continue;
    }
    tokens.push({ kind: "word", value: match[0] });
    i += match[0].length;
  }
  return tokens;
}

/** Pull visible text out of one content stream. */
export function textFromContentStream(content: string, map: CodeMap = new Map()): string {
  const output: string[] = [];
  let pending = "";
  let breakNext = false;
  for (const token of tokenizeContent(content, map)) {
    if (token.kind === "string") {
      pending = decodeBytes(token.bytes, map);
      continue;
    }
    if (token.kind === "array") {
      pending = token.text;
      continue;
    }
    const op = token.value;
    if (op === "Tj" || op === "TJ") {
      if (breakNext) output.push("\n");
      breakNext = false;
      output.push(pending);
      pending = "";
      continue;
    }
    if (op === "'" || op === '"') {
      output.push("\n", pending);
      pending = "";
      breakNext = false;
      continue;
    }
    if (op === "Td" || op === "TD" || op === "T*" || op === "Tm" || op === "ET") breakNext = true;
  }
  return output.join("");
}

/** Reading-order text for a whole PDF, or an empty string when there is no text layer. */
export function pdfText(buffer: Buffer): string {
  const streams = pdfStreams(buffer);
  const map = buildCodeMap(streams);
  const pages: string[] = [];
  for (const stream of streams) {
    const content = stream.toString("latin1");
    if (!/\b(Tj|TJ|BT)\b/.test(content.slice(0, 4096))) continue;
    if (content.includes("beginbfchar")) continue;
    pages.push(textFromContentStream(content, map));
  }
  return pages
    .join("\n\n")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

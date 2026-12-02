import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { pdfText } from "./pdf.js";

/**
 * Text out of any file the user can attach, not just PDF.
 *
 * Three families are handled here: plain text (with BOM/UTF-16 detection), the
 * zip-based office formats (docx/xlsx/pptx/odt/ods/odp/epub — read straight out
 * of the archive, no dependency), and legacy binary documents (.doc/.xls/.ppt)
 * whose readable strings are recovered as a last resort. Images and media carry
 * no text, so they are refused rather than indexed as noise.
 */

const MAX_TEXT_BYTES = 12 * 1024 * 1024;

const ZIP_FORMATS: Record<string, RegExp> = {
  ".docx": /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/,
  ".xlsx": /^(xl\/sharedStrings|xl\/worksheets\/sheet\d+|xl\/comments\d*)\.xml$/,
  ".pptx": /^ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml$/,
  ".odt": /^content\.xml$/,
  ".ods": /^content\.xml$/,
  ".odp": /^content\.xml$/,
  ".epub": /\.(x?html|htm)$/i,
};

const HTML_EXTENSIONS = new Set([".html", ".htm", ".xhtml", ".svg"]);

const LEGACY_BINARY = new Set([".doc", ".xls", ".ppt", ".msg", ".pages", ".numbers", ".key"]);

/** Files whose bytes are not text and never will be: nothing to index. */
const SKIP_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".tif", ".tiff", ".heic", ".psd",
  ".mp4", ".mkv", ".mov", ".avi", ".webm", ".wmv", ".flv",
  ".mp3", ".wav", ".ogg", ".opus", ".flac", ".m4a", ".aac", ".wma",
  ".zip", ".7z", ".rar", ".tar", ".gz", ".bz2", ".xz", ".cab",
  ".exe", ".dll", ".so", ".dylib", ".msi", ".bin", ".iso", ".img", ".dmg", ".apk",
  ".ttf", ".otf", ".woff", ".woff2", ".eot", ".class", ".jar", ".pyc", ".pyd", ".wasm",
  ".sqlite", ".db", ".mdb", ".lnk", ".sys", ".lock",
]);

export const isTextExtension = (ext: string): boolean =>
  !SKIP_EXTENSIONS.has(ext) && !(ext in ZIP_FORMATS) && !HTML_EXTENSIONS.has(ext) && ext !== ".pdf";

/** Whether it is worth opening this file at all; the extractor decides the rest. */
export function isIndexable(file: string): boolean {
  const base = path.basename(file).toLowerCase();
  const ext = path.extname(base);
  if (!ext) return !base.startsWith(".") || base.startsWith(".env");
  return !SKIP_EXTENSIONS.has(ext);
}

const decodeEntities = (text: string): string =>
  text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_all, code: string) => String.fromCharCode(Number(code)));

/** Turn one HTML document into reading-order text plus its title. */
export function htmlToText(html: string): { title: string; text: string } {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? "";
  const text = decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|h[1-6]|tr|section|article|td|th)>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title: title.replace(/\s+/g, " "), text };
}

/** Office XML: paragraphs and rows become newlines, everything else is markup. */
function xmlToText(xml: string): string {
  return decodeEntities(
    xml
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<\?[\s\S]*?\?>/g, " ")
      .replace(/<w:tab\/>/g, " ")
      .replace(/<w:br\/>/g, "\n")
      .replace(/<\/(w:p|a:p|text:p|text:h|row|si|c|table:table-row)>/g, "\n")
      .replace(/<\/w:tc>/g, " ")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function rtfText(rtf: string): string {
  return rtf
    .replace(/\\'([0-9a-f]{2})/gi, (_all, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u(-?\d+)\??/g, (_all, code: string) => String.fromCharCode(Number(code) < 0 ? Number(code) + 65536 : Number(code)))
    .replace(/\\par[d]?/g, "\n")
    .replace(/\{\\\*[\s\S]*?\}/g, " ")
    .replace(/\\[a-z]+-?\d* ?/gi, " ")
    .replace(/[{}]/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function decodeText(buffer: Buffer): string {
  const slice = buffer.subarray(0, MAX_TEXT_BYTES);
  if (slice.length >= 2 && slice[0] === 0xff && slice[1] === 0xfe) return slice.subarray(2).toString("utf16le");
  if (slice.length >= 2 && slice[0] === 0xfe && slice[1] === 0xff) {
    const body = slice.subarray(2, 2 + ((slice.length - 2) & ~1));
    return Buffer.from(body).swap16().toString("utf16le");
  }
  // A NUL in every other byte is UTF-16LE written without a BOM.
  const sample = slice.subarray(0, Math.min(slice.length, 4000));
  let oddNulls = 0;
  for (let index = 1; index < sample.length; index += 2) if (sample[index] === 0) oddNulls += 1;
  if (sample.length > 8 && oddNulls > sample.length / 4) return slice.toString("utf16le");
  return slice.toString("utf8");
}

/** Control characters are the signal that a "text" file is really binary. */
function looksBinary(text: string): boolean {
  const sample = text.slice(0, 4000);
  if (!sample) return false;
  let bad = 0;
  for (const char of sample) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0 || (code < 9 && code !== 0) || (code > 13 && code < 32)) bad += 1;
  }
  return bad / sample.length > 0.05;
}

/** Last resort for legacy binary documents: recover their readable runs. */
function readableStrings(buffer: Buffer): string {
  const runs: string[] = [];
  const latin = buffer.subarray(0, MAX_TEXT_BYTES).toString("latin1");
  for (const match of latin.matchAll(/[\x20-\x7e\u00a0-\u00ff]{6,}/g)) runs.push(match[0]);
  const wide = decodeText(buffer).match(/[\p{L}\p{N}\p{P}\s]{8,}/gu) ?? [];
  for (const match of wide) if (/[\p{L}]{3,}/u.test(match)) runs.push(match);
  return runs
    .join("\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim()
    .slice(0, 120_000);
}

interface ZipEntry {
  name: string;
  data: Buffer;
}

/** Minimal zip reader: central directory + raw inflate, no dependency. */
function readZipEntries(buffer: Buffer): ZipEntry[] {
  let end = -1;
  const floor = Math.max(0, buffer.length - 66_000);
  for (let index = buffer.length - 22; index >= floor; index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      end = index;
      break;
    }
  }
  if (end < 0) return [];
  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  const entries: ZipEntry[] = [];
  for (let index = 0; index < count && index < 4000; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    offset += 46 + nameLength + extraLength + commentLength;
    if (!name || name.endsWith("/") || localOffset + 30 > buffer.length) continue;
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    const raw = buffer.subarray(start, start + compressedSize);
    try {
      entries.push({ name, data: method === 0 ? Buffer.from(raw) : inflateRawSync(raw) });
    } catch {
      // One damaged member must not lose the rest of the document.
    }
  }
  return entries;
}

function zipText(buffer: Buffer, pattern: RegExp, epub: boolean): string {
  const parts = readZipEntries(buffer).filter((entry) => pattern.test(entry.name));
  const pieces: string[] = [];
  for (const part of parts) {
    const raw = part.data.toString("utf8");
    const text = epub ? htmlToText(raw).text : xmlToText(raw);
    if (text) pieces.push(text);
  }
  return pieces.join("\n\n").slice(0, 400_000);
}

/**
 * The one entry point: any supported file in, readable text out. An empty string
 * means the format carries no text (an image) or the file is damaged.
 */
export function extractText(buffer: Buffer, file: string): string {
  const ext = path.extname(file).toLowerCase();
  if (buffer.length === 0) return "";
  if (ext === ".pdf") {
    try {
      return pdfText(buffer);
    } catch {
      return "";
    }
  }
  if (HTML_EXTENSIONS.has(ext)) return htmlToText(decodeText(buffer)).text;
  if (ext === ".rtf") return rtfText(decodeText(buffer));
  const zipPattern = ZIP_FORMATS[ext];
  if (zipPattern) return zipText(buffer, zipPattern, ext === ".epub");
  if (LEGACY_BINARY.has(ext)) return readableStrings(buffer);
  const text = decodeText(buffer);
  if (text.trim() && !looksBinary(text)) return text;
  // Unknown extension: keep whatever readable text it holds instead of dropping it.
  return looksBinary(text) ? readableStrings(buffer) : text.trim();
}

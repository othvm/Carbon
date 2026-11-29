import * as monaco from "monaco-editor";
import editorWorker from "monaco-editor/editor/editor.worker?worker";
import cssWorker from "monaco-editor/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/language/html/html.worker?worker";
import jsonWorker from "monaco-editor/language/json/json.worker?worker";
import tsWorker from "monaco-editor/language/typescript/ts.worker?worker";

type WorkerEnvironment = { getWorker(workerId: string, label: string): Worker };

// Monaco is bundled locally and runs its workers from this origin, so the
// renderer needs no network access and keeps the strict CSP.
(globalThis as unknown as { MonacoEnvironment: WorkerEnvironment }).MonacoEnvironment = {
  getWorker(_workerId: string, label: string): Worker {
    if (label === "json") return new jsonWorker();
    if (label === "css" || label === "scss" || label === "less") return new cssWorker();
    if (label === "html" || label === "handlebars" || label === "razor") return new htmlWorker();
    if (label === "typescript" || label === "javascript") return new tsWorker();
    return new editorWorker();
  },
};

/** Canvas font strings cannot resolve CSS variables, so read the real stack once. */
export function monoFont(): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim();
  return value || "ui-monospace, Consolas, monospace";
}

const LANGUAGES: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  css: "css",
  scss: "scss",
  less: "less",
  html: "html",
  htm: "html",
  md: "markdown",
  markdown: "markdown",
  py: "python",
  rs: "rust",
  go: "go",
  java: "java",
  kt: "kotlin",
  rb: "ruby",
  php: "php",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  ps1: "powershell",
  yml: "yaml",
  yaml: "yaml",
  sql: "sql",
  toml: "ini",
  ini: "ini",
  xml: "xml",
  svg: "xml",
};

export function languageFor(file: string): string {
  const ext = file.split(".").pop()?.toLowerCase() ?? "";
  return LANGUAGES[ext] ?? "plaintext";
}

monaco.editor.defineTheme("carbon-dark", {
  base: "vs-dark",
  inherit: true,
  rules: [],
  colors: {
    "editor.background": "#0d0d0f",
    "editor.foreground": "#fafafa",
    "editorLineNumber.foreground": "#5c5c63",
    "editorLineNumber.activeForeground": "#c7c7cc",
    "editor.lineHighlightBackground": "#151518",
    "editorCursor.foreground": "#fafafa",
    "editor.selectionBackground": "#2c2c33",
    "editorWidget.background": "#17171a",
    "editorWidget.border": "#2a2a2f",
    "editorGutter.background": "#0d0d0f",
  },
});

monaco.editor.defineTheme("carbon-light", {
  base: "vs",
  inherit: true,
  rules: [],
  colors: {
    "editor.background": "#ffffff",
    "editor.foreground": "#0a0a0c",
    "editorLineNumber.foreground": "#97979e",
    "editorLineNumber.activeForeground": "#3c3c42",
    "editor.lineHighlightBackground": "#f6f6f7",
    "editorCursor.foreground": "#0b0b0d",
    "editor.selectionBackground": "#dcdce2",
    "editorWidget.background": "#fafafa",
    "editorWidget.border": "#e3e3e8",
    "editorGutter.background": "#ffffff",
  },
});

export function editorTheme(): string {
  return document.documentElement.dataset.theme === "light" ? "carbon-light" : "carbon-dark";
}

export { monaco };

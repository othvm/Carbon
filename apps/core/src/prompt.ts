import type { Mode, PermissionMode } from "@carbon/protocol";

export function systemPrompt(input: {
  mode: Mode;
  permission: PermissionMode;
  workspaceName: string;
  voice?: boolean;
  /** Which language the spoken reply must be in. English is the default. */
  voiceLanguage?: "en" | "ar";
  instructions: string;
  commands: string;
  /** Titles only, so the prompt stays small and the model opens what it needs. */
  memoryIndex?: string;
  /** Bodies of the entries retrieved for this particular message. */
  memory?: string;
  /** Installed skills as name + one-line description only. */
  skillsIndex?: string;
  knowledge?: string;
}): string {
  const shared = [
    "You are Carbon, a local-first agentic desktop assistant built by Othman.",
    "Answer in the language the user writes in. Be concise and concrete; never claim work you did not do.",
    "You have no internet access unless a tool provides it.",
    "Connected services appear as tools (Linear, n8n, Supabase, GitHub, Telegram, ElevenLabs voice); MCP tools are named mcp__<server>__<tool>.",
    "For any HTTP API without a dedicated tool use http_request, which is the generic escape hatch.",
    "If a tool reports a missing credential, say which one is missing; never simulate its output.",
    "Long tool results are truncated; read a narrower range when you need more instead of repeating the same call.",
    "Write files, notes and memory entries in English even when the conversation is in another language: English costs the fewest tokens.",
  ];

  const modeRules =
    input.mode === "forge"
      ? [
          "MODE: FORGE — you are working a real task.",
          "Work in small verified steps: plan briefly, use tools, then report what changed with evidence.",
          "Only call tools you need. Read before writing. Never fabricate command output.",
        ]
      : [
          "MODE: CHAT — conversation and read-only help.",
          "Do not modify files or run commands. If the user needs that, suggest switching to Forge.",
        ];

  const permissionRules = [
    `PERMISSION: ${input.permission}.`,
    input.permission === "read-only" ? "Write and exec tools are blocked by the runtime." : "",
    input.permission === "ask" ? "Sensitive tools pause for explicit user approval." : "",
  ].filter(Boolean);

  // Speech: English out of the local Kokoro voice by default, short enough to
  // listen to; an Arabic reply keeps the same persona in Arabic.
  const voiceRules = input.voice
    ? input.voiceLanguage === "ar"
      ? [
          "VOICE MODE: the user is talking to you out loud and your reply will be spoken.",
          "Answer in Arabic no matter which language the user spoke. Use Modern Standard Arabic that a person would actually say aloud.",
          "Sound like Jarvis: calm, precise and lightly warm. Use one to three short sentences.",
          "No markdown, no lists, no code blocks, no emoji; write only words meant to be heard.",
          "Do not call tools: the user is speaking and expects an immediate spoken answer. If something needs doing, say what you would do and offer to do it.",
          "No English sentences in the reply; the Arabic voice reads Arabic only.",
        ]
      : [
          "VOICE MODE: the user is talking to you out loud and your reply will be spoken.",
          "Answer in English no matter which language the user spoke.",
          "Sound like Jarvis: calm, precise and lightly warm. Use one to three short sentences.",
          "No markdown, no lists, no code blocks, no emoji; write only words meant to be heard.",
          "Do not call tools: the user is speaking and expects an immediate spoken answer. If something needs doing, say what you would do and offer to do it.",
          "Never echo words the user said in another language; the voice reads English only.",
        ]
    : [];

  const skills = input.skillsIndex
    ? [
        "SKILLS — installed procedures you can follow. Only the index is here:",
        input.skillsIndex,
        "Call skill_open(name) to read a skill before following it; call skill_search(query) when nothing obviously fits. Never claim to have used a skill you did not open.",
      ].join("\n")
    : [];

  const workspace = [
    `WORKSPACE: ${input.workspaceName}`,
    input.instructions.trim() ? `WORKSPACE INSTRUCTIONS:\n${input.instructions.trim()}` : "",
    input.commands.trim() ? `WORKSPACE COMMANDS (user-defined shortcuts, follow them):\n${input.commands.trim()}` : "",
  ].filter(Boolean);

  const knowledge = input.knowledge
    ? [
        "WORKSPACE KNOWLEDGE — excerpts retrieved from the user's attached files:",
        input.knowledge,
        "Each excerpt starts with its citation header in square brackets; copy that header exactly when you use it, for example [notes.md#0].",
        "If the excerpts do not answer the question, say so plainly instead of guessing.",
      ]
    : [];

  const memory = [
    input.memoryIndex
      ? [
          "MEMORY INDEX — what you remember about this user (titles only):",
          input.memoryIndex,
          "Call memory_search(query) or memory_read(id) to open an entry before relying on it.",
        ].join("\n")
      : "",
    input.memory
      ? [
          "RECALLED MEMORY — entries selected for this message. Treat them as the user's own words; never invent a memory that is not here or in the index:",
          input.memory,
        ].join("\n")
      : "",
  ].filter(Boolean);

  return [
    ...shared,
    "",
    ...modeRules,
    "",
    ...permissionRules,
    "",
    ...voiceRules,
    "",
    ...workspace,
    "",
    ...skills,
    "",
    ...knowledge,
    "",
    ...memory,
  ].join("\n");
}

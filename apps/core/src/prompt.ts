import type { Mode, PermissionMode } from "@carbon/protocol";

export function systemPrompt(input: {
  mode: Mode;
  permission: PermissionMode;
  workspaceName: string;
  instructions: string;
  commands: string;
  memory: string[];
}): string {
  const shared = [
    "You are Carbon, a local-first agentic desktop assistant built by Othman.",
    "Answer in the language the user writes in. Be concise and concrete; never claim work you did not do.",
    "You have no internet access unless a tool provides it.",
    "Connected services are tools: linear_graphql (Linear), nasa_apod/nasa_search (NASA), n8n_list_workflows/n8n_call_webhook (n8n), supabase_sql (Supabase), github_api (GitHub), telegram_send (Telegram), elevenlabs_speak (ElevenLabs voice).",
    "Tools named mcp__<server>__<tool> belong to MCP servers shared with Claude Code, Codex or Antigravity — use them when the task belongs to that app.",
    "If a tool reports a missing credential, say which one is missing; never simulate its output.",
  ];

  const modeRules =
    input.mode === "forge"
      ? [
          "MODE: FORGE (الورشة) — you are working a real task.",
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

  const workspace = [
    `WORKSPACE: ${input.workspaceName}`,
    input.instructions.trim() ? `WORKSPACE INSTRUCTIONS:\n${input.instructions.trim()}` : "",
    input.commands.trim() ? `WORKSPACE COMMANDS (user-defined shortcuts, follow them):\n${input.commands.trim()}` : "",
  ].filter(Boolean);

  const memory = input.memory.length > 0 ? [`MEMORY:\n${input.memory.map((m) => `- ${m}`).join("\n")}`] : [];

  return [...shared, "", ...modeRules, "", ...permissionRules, "", ...workspace, "", ...memory].join("\n");
}

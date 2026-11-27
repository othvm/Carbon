export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: ToolCall[];
  tool_name?: string;
  tool_call_id?: string;
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type ProviderChunk =
  | { type: "text"; text: string }
  | { type: "tool_call"; call: ToolCall }
  | { type: "usage"; usage: { inputTokens: number; outputTokens: number } }
  | { type: "done" };

export interface ProviderRequest {
  messages: ChatMessage[];
  tools: ToolDefinition[];
  model: string;
  temperature: number;
  signal: AbortSignal;
}

export interface Provider {
  id: string;
  label: string;
  model: string;
  stream(request: ProviderRequest): AsyncGenerator<ProviderChunk>;
}
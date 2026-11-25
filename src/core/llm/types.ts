export interface ToolParameterSchema {
  type: string;
  description?: string;
  properties?: Record<string, any>;
  required?: string[];
  items?: any;
  enum?: string[];
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, any>;
      required?: string[];
    };
  };
}

export interface ToolCall {
  id?: string;
  name: string;
  arguments: Record<string, any>;
}

export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: Array<{
    id?: string;
    type?: string;
    function: {
      name: string;
      arguments: string | Record<string, any>;
    };
  }>;
}

export interface LLMResponse {
  content: string;
  toolCalls: ToolCall[];
  promptTokens?: number;
  completionTokens?: number;
  latencyMs: number;
}

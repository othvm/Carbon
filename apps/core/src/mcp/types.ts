export interface McpToolInfo {
  name: string;
  description?: string;
  inputSchema?: {
    type?: string;
    properties?: Record<string, unknown>;
    required?: string[];
  };
}

export interface McpServerDef {
  name: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  source: string;
  disabled?: boolean;
}

export interface McpServerStatus {
  name: string;
  source: string;
  transport: "stdio" | "http";
  command: string;
  connected: boolean;
  tools: string[];
  error?: string;
}

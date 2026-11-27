import { INTEGRATION_TOOLS } from "./integrations.js";
import { mcpManager } from "./mcp/manager.js";
import { registerTools } from "./tools.js";

/** Rebuilds the live tool list: built-ins + API integrations + connected MCP servers. */
export function refreshCapabilities(): { integrations: number; mcp: number } {
  const mcpTools = mcpManager.toolSpecs();
  registerTools([...INTEGRATION_TOOLS, ...mcpTools]);
  return { integrations: INTEGRATION_TOOLS.length, mcp: mcpTools.length };
}

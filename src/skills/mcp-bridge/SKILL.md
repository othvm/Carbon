# Universal MCP Bridge & Custom MCP Authoring

## Overview
Allows Carbon to connect to ANY external MCP server (stdio commands like `npx`/`uvx`/`node`/`python` OR HTTP JSON-RPC endpoints), execute any MCP tool, and **author & hot-connect brand-new custom MCP servers** on disk (`storage/mcp-servers/`) for any website, local application, database, or REST API, while exposing Carbon itself as a bidirectional MCP server (`/mcp` HTTP & `carbon mcp-server` stdio) to Cursor, Claude Desktop, VS Code, Windsurf, Antigravity, or n8n.

## Triggers
- mcp
- model context protocol
- mcp server
- add mcp
- build mcp
- create mcp
- custom mcp
- cursor
- claude desktop
- windsurf
- vscode
- antigravity
- سيرفر mcp
- اربط mcp
- اصنع mcp

## Tools
- `mcp_list_servers`: Lists all configured/connected MCP servers, their transports, and discovered tools, plus Carbon's own MCP endpoint info.
- `mcp_add_and_connect`: Registers any external stdio or HTTP MCP server in `storage/mcp_servers.json` and immediately hot-connects it into Carbon.
- `mcp_call_tool`: Calls any tool exposed by any connected MCP server.
- `mcp_remove_server`: Disconnects and removes an MCP server configuration.
- `mcp_build_custom_server`: Generates a working standalone Node.js MCP server in `storage/mcp-servers/<name>.mjs` wrapping an external API, app, or custom JS handlers, registers it, and connects it immediately!

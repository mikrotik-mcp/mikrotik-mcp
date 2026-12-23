const args = '["serve", "--transport", "stdio", "--config", "/path/to/devices.json"]';

function stdio(root = "mcpServers", explicitType = false) {
  return `{
  "${root}": {
    "mikrotik": {
      ${explicitType ? '"type": "stdio",\n      ' : ""}"command": "mikrotik-mcp",
      "args": ${args}
    }
  }
}`;
}

export const manualConfigs = {
  Codex: {
    title: "~/.codex/config.toml",
    language: "toml",
    code: `[mcp_servers.mikrotik]
command = "mikrotik-mcp"
args = ${args}`,
  },
  "Claude Desktop": { title: "claude_desktop_config.json", language: "json", code: stdio() },
  "Claude Code": { title: ".mcp.json", language: "json", code: stdio("mcpServers", true) },
  Cursor: { title: "~/.cursor/mcp.json", language: "json", code: stdio() },
  "VS Code": { title: ".vscode/mcp.json", language: "json", code: stdio("servers", true) },
  Zed: { title: "settings.json", language: "json", code: stdio("context_servers") },
  "GitHub Copilot": {
    title: "~/.copilot/mcp-config.json",
    language: "json",
    code: stdio("mcpServers", true),
  },
  "Gemini CLI": { title: "~/.gemini/settings.json", language: "json", code: stdio() },
  "Antigravity CLI": { title: "~/.gemini/config/mcp_config.json", language: "json", code: stdio() },
  Windsurf: { title: "~/.codeium/windsurf/mcp_config.json", language: "json", code: stdio() },
  ChatGPT: {
    title: "Authenticated HTTPS endpoint (example)",
    language: "text",
    code: "https://mcp.example.com/mcp",
  },
};

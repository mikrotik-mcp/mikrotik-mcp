const repo = "mikrotik-mcp/mikrotik-mcp";

export const clientTabGroup = "mikrotik-mcp-client";

export const installCommands = {
  Codex: `codex plugin marketplace add ${repo}\ncodex plugin add mikrotik-mcp@mikrotik-mcp`,
  "Claude Code": `claude plugin marketplace add ${repo}\nclaude plugin install mikrotik-mcp@mikrotik-mcp`,
  "Gemini CLI": `gemini extensions install https://github.com/${repo}`,
  "Antigravity CLI": `agy plugin install https://github.com/${repo}`,
  Cursor: `mkdir -p "$HOME/.cursor/plugins/local"
ln -s "$PWD/plugins/mikrotik-mcp" "$HOME/.cursor/plugins/local/mikrotik-mcp"`,
};

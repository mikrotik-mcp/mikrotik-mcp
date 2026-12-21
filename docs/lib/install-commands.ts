const repo = "mikrotik-mcp/mikrotik-mcp";

export const installCommands = {
  Codex: `codex plugin marketplace add ${repo}\ncodex plugin add mikrotik-mcp@mikrotik-mcp`,
  "Claude Code": `claude plugin marketplace add ${repo}\nclaude plugin install mikrotik-mcp@mikrotik-mcp`,
  "Gemini CLI": `gemini extensions install https://github.com/${repo}`,
  Antigravity: `agy plugin install https://github.com/${repo}`,
};

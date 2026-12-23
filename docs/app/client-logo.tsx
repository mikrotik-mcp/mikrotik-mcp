import type { installCommands } from "@root/lib/install-commands";
import type { manualConfigs } from "@root/lib/manual-config";

const logos = {
  Codex: "codex.svg",
  "Claude Code": "claudecode.svg",
  "Gemini CLI": "geminicli.svg",
  "Antigravity CLI": "antigravity.svg",
  Cursor: "cursor.svg",
  "Claude Desktop": "claude-color.svg",
  ChatGPT: "openai.svg",
  "VS Code": "vscode.svg",
  "GitHub Copilot": "githubcopilot.svg",
  Windsurf: "windsurf.svg",
  Zed: "zed.png",
  Antigravity: "antigravity.svg",
} satisfies Record<
  keyof typeof installCommands | keyof typeof manualConfigs | "Antigravity",
  string
>;

export function ClientLogo({ name }: { name: string }) {
  if (!Object.hasOwn(logos, name)) return null;
  const icon = `url(/clients/${logos[name as keyof typeof logos]}) center / contain no-repeat`;
  return (
    <span
      aria-hidden="true"
      className="size-[18px] shrink-0"
      style={
        ["Cursor", "ChatGPT", "Windsurf", "GitHub Copilot", "Zed"].includes(name)
          ? { mask: icon, backgroundColor: "var(--color-fd-foreground)" }
          : { background: icon }
      }
    />
  );
}

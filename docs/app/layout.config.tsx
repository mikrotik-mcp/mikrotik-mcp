import { resolveLinkItems } from "fumadocs-ui/layouts/shared";
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import { Logo } from "./logo";

export const githubUrl = "https://github.com/mikrotik-mcp/mikrotik-mcp";
const [github] = resolveLinkItems({ githubUrl });

export function GitHubLink({ children = "GitHub" }: { children?: React.ReactNode }) {
  return (
    <a className="github-link" href={githubUrl}>
      {"icon" in github && github.icon}
      {children}
    </a>
  );
}

export function Brand() {
  return (
    <span className="site-brand">
      <Logo size={26} />
      MikroTik MCP
    </span>
  );
}

export const baseOptions: BaseLayoutProps = {
  nav: {
    title: (
      <span className="site-brand">
        <Logo />
        <span>MikroTik MCP</span>
      </span>
    ),
  },
  githubUrl,
  links: [
    { text: "Guides", url: "/docs/guides/getting-started" },
    { text: "Dashboard", url: "/docs/dashboard" },
    { text: "Tool reference", url: "/docs/reference" },
  ],
  themeSwitch: {
    enabled: true,
    mode: "light-dark",
  },
  searchToggle: {
    enabled: true,
  },
};

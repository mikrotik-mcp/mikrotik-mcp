import { source } from "@root/lib/source";
import { DocsLayout } from "fumadocs-ui/layouts/notebook";
import { FullSearchTrigger } from "fumadocs-ui/layouts/shared/slots/search-trigger";
import {
  BookOpen,
  Bot,
  ChevronDown,
  Download,
  FileText,
  Hand,
  LayoutDashboard,
  Network,
  Router,
  Settings,
  Terminal,
} from "lucide-react";
import type { Node } from "fumadocs-core/page-tree";
import type { ReactNode } from "react";
import Link from "next/link";
import { Brand, githubUrl, GitHubLink } from "../layout.config";
import { version } from "../../../package.json";

const icons = new Map([
  ["/docs", Hand],
  ["/docs/guides/getting-started", Download],
  ["/docs/guides/connecting-clients", Bot],
  ["/docs/guides/installation-assistant", Settings],
  ["/docs/guides/multi-device", Network],
  ["/docs/guides/ssh-keys", Terminal],
]);

function navigation(item: Node): Node {
  if (item.type === "separator") return item;
  if (item.type === "page") {
    const Icon = icons.get(item.url) ?? FileText;
    return { ...item, name: item.url === "/docs" ? "Welcome!" : item.name, icon: <Icon /> };
  }
  const Icon =
    item.$id === "dashboard" ? LayoutDashboard : item.$id === "guides" ? Router : BookOpen;
  return { ...item, icon: <Icon />, children: item.children.map(navigation) };
}

const tree = {
  ...source.pageTree,
  children: [
    { type: "separator" as const, name: "Get Started" },
    ...source.pageTree.children.map(navigation),
  ],
};

export default function RootDocsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="docs-banner">
        MikroTik MCP v{version} <a href={`${githubUrl}/releases`}>See what’s new.</a>
      </div>
      <DocsLayout
        tree={tree}
        tabs={[
          { title: "Documentation", url: "/docs", icon: <BookOpen /> },
          { title: "Guides", url: "/docs/guides", icon: <Router /> },
          { title: "Dashboard", url: "/docs/dashboard", icon: <LayoutDashboard /> },
          { title: "Tool reference", url: "/docs/reference", icon: <Terminal /> },
        ]}
        nav={{
          title: <Brand />,
          mode: "top",
          children: (
            <>
              <a className="docs-version" href={`${githubUrl}/releases`}>
                v{version.split(".")[0]} <ChevronDown size={14} />
              </a>
              <div className="docs-tools">
                <Link href="/docs/dashboard">
                  <LayoutDashboard size={16} /> Dashboard
                </Link>
                <GitHubLink>mikrotik-mcp/mikrotik-mcp</GitHubLink>
              </div>
            </>
          ),
        }}
        sidebar={{
          collapsible: false,
          banner: (
            <div className="docs-search">
              <FullSearchTrigger />
              <Link
                href="/docs/guides/connecting-clients"
                aria-label="Connect your AI client"
                title="Connect your AI client"
              >
                <Bot size={18} />
              </Link>
            </div>
          ),
        }}
        themeSwitch={{ mode: "light-dark" }}
        containerProps={{ className: "docs-workspace" }}
      >
        {children}
      </DocsLayout>
    </>
  );
}

import Image from "next/image";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUpRight,
  Bot,
  LayoutDashboard,
  Router as RouterIcon,
  Terminal,
} from "lucide-react";
import { version } from "../../../package.json";
import { modules } from "../../../schemas/devtools-manifest.json";
import { description, origin, siteMetadata } from "@root/lib/metadata";
import { GitHubLink, githubUrl } from "../layout.config";
import { ArchitecturePlate } from "./architecture-plate";
import { ClientStrip, Install, ManualConfig, Snippet } from "./install";
import { RouteDemo } from "./route-demo";
import { Router } from "./router";
import { Film, Overview, Watch } from "./films";
import s from "./home.module.css";
import j from "./journey.module.css";
import { Journey } from "./journey";
import { Signal } from "./signal";

const allMcpsId = "e32928c1-0947-4b16-a0a2-b1a8edb2ac1f";

export const metadata = {
  other: { "allmcps-verification": `allmcps-site-verification=mikrotik-mcp-bun:${allMcpsId}` },
  alternates: {
    canonical: "/",
    types: { "text/markdown": "/index.md", "text/plain": "/llms.txt" },
  },
  openGraph: { ...siteMetadata.openGraph, url: "/" },
};

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", name: "MikroTik MCP", url: origin, inLanguage: "en" },
    {
      "@type": ["SoftwareApplication", "SoftwareSourceCode"],
      name: "MikroTik MCP",
      description,
      url: origin,
      softwareVersion: version,
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Linux, macOS, Windows",
      runtimePlatform: "Bun",
      programmingLanguage: "TypeScript",
      codeRepository: githubUrl,
      license: `${githubUrl}/blob/master/LICENSE`,
      softwareHelp: { "@type": "WebPage", url: `${origin}/docs` },
      offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
    },
  ],
};

const labs = [
  ["memory", "Memory", "Which edit survives?", "/docs/dashboard/memory"],
  ["traffic", "Traffic Flow", "Who filled the uplink?", "/docs/guides/traffic-flow"],
  ["safe-mode", "Safe Mode", "Did the rollback finish?", "/docs/guides/safe-mode"],
];

const shortcuts = [
  [RouterIcon, "Connect a router", "Installation and SSH", "/docs/guides/getting-started"],
  [Bot, "Set up your AI client", "Client configuration", "/docs/guides/connecting-clients"],
  [LayoutDashboard, "Dashboard tour", "Pages and screenshots", "/docs/dashboard"],
  [Terminal, "Find a tool", "Inputs and risk levels", "/docs/reference"],
] as const;

const install = "bun add -g @usex/mikrotik-mcp";

export default function HomePage() {
  return (
    <main id="main">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(structuredData).replace(/</g, "\\u003c"),
        }}
      />
      <Journey>
        <Signal />
        <div className={j.steps}>
          <div className={j.chapter}>
            <h1>
              <span className={j.step}>
                <span aria-hidden="true">01 / 03</span> <i /> MikroTik MCP Server for RouterOS
              </span>
              Talk to your
              <br />
              <em>network.</em>
            </h1>
            <p>
              MikroTik MCP is an open-source <strong>MCP server for RouterOS</strong>. Ask your AI
              assistant to inspect traffic, trace faults and preview changes.
            </p>
            <div className={s.actions}>
              <Link className={s.primary} href="/docs/guides/getting-started">
                Get started <ArrowUpRight size={17} />
              </Link>
              <a href="#install-the-plugin">
                Install plugin <ArrowDown size={16} />
              </a>
            </div>
            <Snippet inline>{install}</Snippet>
            <a className={j.scroll} href="#request">
              <ArrowDown size={16} /> Follow a tool call
            </a>
          </div>
          <div className={j.chapter} id="request">
            <p className={j.step}>
              02 / 03 <i /> Read-only request
            </p>
            <h2>
              Inside the <em>router.</em>
            </h2>
            <p>
              “How busy is ether1?” Your client requests a traffic sample. MikroTik MCP runs one
              RouterOS command over SSH.
            </p>
            <Snippet title="tools/call · params">{`{
  "name": "monitor_interface_traffic",
  "arguments": { "interfaces": ["ether1"] }
}`}</Snippet>
            <a className={j.scroll} href="#response">
              <ArrowDown size={16} /> See the response
            </a>
          </div>
          <div className={j.chapter} id="response">
            <p className={j.step}>
              03 / 03 <i /> Example response
            </p>
            <h2>
              Read the <em>signal.</em>
            </h2>
            <p>
              At the last sample, ether1 received 82.4 Mb/s. Each call returns a snapshot. Compare
              several samples to spot spikes.
            </p>
            <Snippet title="RouterOS · sample">{`INTERFACE TRAFFIC (ether1):

name: ether1
rx-bits-per-second: 82.4Mbps
tx-bits-per-second: 11.6Mbps`}</Snippet>
            <Link className={j.scroll} href="/docs/reference/interfaces#monitor_interface_traffic">
              Explore the tool <ArrowUpRight size={16} />
            </Link>
          </div>
        </div>
      </Journey>
      <ClientStrip />
      <section id="install-the-plugin" className={s.setup} aria-labelledby="plugin-title">
        <div>
          <h2 id="plugin-title">Install the plugin</h2>
          <p>
            With <a href="https://bun.sh">Bun</a> on your client’s PATH, run the commands for your
            client. The plugin starts the server and dashboard.
          </p>
          <p>Open a new chat and ask “Show my MikroTik dashboard link.”</p>
          <Link href="/docs/guides/getting-started#install-the-plugin">
            Connect your first router →
          </Link>
        </div>
        <Install />
      </section>
      <section>
        <h2>Explore MikroTik MCP</h2>
        <Link className={s.metric} href="/docs/reference">
          <Terminal size={16} />
          <strong>
            {modules.reduce((sum, item) => sum + item.tools.length, 0).toLocaleString("en-US")}
          </strong>{" "}
          tools across {modules.length} modules
        </Link>
        <nav className={s.routes} aria-label="Documentation shortcuts">
          {shortcuts.map(([Icon, title, detail, href]) => (
            <Link key={href} href={href}>
              <Icon size={22} />
              <h3>
                {title} <ArrowUpRight size={16} />
              </h3>
              <p>{detail}</p>
            </Link>
          ))}
        </nav>
      </section>
      <section
        id="manual-configuration"
        className={`${s.setup} ${s.manual}`}
        aria-labelledby="manual-title"
      >
        <div>
          <h2 id="manual-title">Configure your client manually</h2>
          <p>
            Install the CLI with Bun. Replace <code>/path/to/devices.json</code> with the absolute
            path to your <Link href="/docs/guides/multi-device">device file</Link>.
          </p>
          <p>
            Merge the entry into your client’s settings. Skip this step if you installed the plugin.
          </p>
          <Link href="/docs/guides/connecting-clients#local-stdio-template">
            Client setup guide →
          </Link>
          <div className={s.examples}>
            <Snippet>
              <span>{install}</span>
              {"\n"}
              <span>mikrotik-mcp --version</span>
            </Snippet>
          </div>
        </div>
        <ManualConfig />
      </section>
      <RouteDemo>
        <div>
          <h2>Why does my call freeze?</h2>
          <p>
            Switch between two routes to compare the time each packet takes to reach its
            destination.
          </p>
          <Watch />
        </div>
        <Router />
      </RouteDemo>
      <Overview />
      <section className={s.labs} aria-labelledby="labs">
        <h2 id="labs">Field Labs</h2>
        <div className={s.grid}>
          {labs.map(([id, topic, title, href]) => (
            <article key={id}>
              <Film id={id} title={title} />
              <Link href={href}>
                <h3>{title}</h3>
                <small>Read the {topic} guide ↗</small>
              </Link>
            </article>
          ))}
        </div>
      </section>
      <ArchitecturePlate />
      <footer className={s.footer}>
        <span>MikroTik MCP · v{version}</span>
        <Link href="/docs">Documentation</Link>
        <Link href="/docs/guides/development">Development</Link>
        <Link href="/llms.txt" prefetch={false}>
          For AI agents
        </Link>
        <GitHubLink />
        <a href={`https://allmcps.com/mcp/mikrotik-mcp-bun?verify=${allMcpsId}`}>
          <Image
            src="https://allmcps.com/api/badge/mikrotik-mcp-bun?style=directory"
            alt="MikroTik MCP on AllMCPs"
            width={220}
            height={40}
            unoptimized
          />
        </a>
      </footer>
    </main>
  );
}

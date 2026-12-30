import Image from "next/image";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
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
import { ClientStrip, Connect, Snippet } from "./install";
import { RouteDemo } from "./route-demo";

import { Film, Overview, Watch } from "./films";
import s from "./home.module.css";
import j from "./journey.module.css";
import { Journey } from "./journey";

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
        <section aria-labelledby="headline" className={j.hero} id="intro">
          <div className={j.copy}>
            <p className={j.kicker}>
              <i aria-hidden="true" /> MCP server for RouterOS
            </p>
            <h1 id="headline" data-type="intro">
              <span>Talk</span> <span>to</span> <span>your</span>
              <br />
              <span>
                network<i>.</i>
              </span>
            </h1>
            <p className={j.description}>
              Ask your AI assistant to inspect traffic, trace faults and preview changes on your
              MikroTik routers.
            </p>
            <div className={s.actions}>
              <Link className={s.primary} href="/docs/guides/getting-started">
                Get started <ArrowUpRight size={18} />
              </Link>
              <a className={s.secondary} href="#install-the-plugin">
                Install plugin <ArrowDown size={16} />
              </a>
            </div>
            <Snippet inline>{install}</Snippet>
          </div>
          <div className={j.tour}>
            <a href="#request">
              <ArrowDown size={16} /> Scroll to explore
            </a>
            <nav aria-label="Landing page chapters">
              <span>01</span>
              {["intro", "request", "install-the-plugin", "experience", "explore", "finale"].map(
                (id, i) => (
                  <a
                    key={id}
                    href={`#${id}`}
                    aria-label={
                      ["Introduction", "Inside MCP", "Connect", "Experience", "Explore", "Finale"][
                        i
                      ]
                    }
                  />
                ),
              )}
              <span>06</span>
            </nav>
          </div>
        </section>
        <div className={j.chapters}>
          <div className={j.passage} data-passage="" aria-hidden="true" />
          <section id="request" className={j.step}>
            <p className={s.label}>02 / Inside MCP</p>
            <h2 data-type="query">
              “How busy <br />
              is{" "}
              <span>
                <span>ether1</span>
                <i aria-hidden="true" />
              </span>
              ?”
            </h2>
            <p>
              MikroTik MCP turns your question into a read-only request. The server asks RouterOS
              for one traffic sample over SSH.
            </p>
            <Snippet title="tools/call · params">{`{
  "name": "monitor_interface_traffic",
  "arguments": { "interfaces": ["ether1"] }
}`}</Snippet>
            <a className={s.more} href="#response">
              See the response <ArrowDown size={16} />
            </a>
          </section>
          <section id="response" className={j.step}>
            <p className={s.label}>Example response / ether1</p>
            <h2 data-type="signal">
              Read the <span>signal.</span>
            </h2>
            <p>
              One snapshot captures both directions. Compare samples over time to find traffic
              spikes.
            </p>
            <dl className={j.readout}>
              <div>
                <dt>Received</dt>
                <dd>
                  82.4 <small>Mb/s</small>
                </dd>
              </div>
              <div>
                <dt>Sent</dt>
                <dd>
                  11.6 <small>Mb/s</small>
                </dd>
              </div>
            </dl>
            <Snippet title="RouterOS · sample">{`name: ether1
rx-bits-per-second: 82.4Mbps
tx-bits-per-second: 11.6Mbps`}</Snippet>
            <Link className={s.more} href="/docs/reference/interfaces#monitor_interface_traffic">
              Explore the tool <ArrowUpRight size={17} />
            </Link>
          </section>
          <div className={j.passage} data-passage="" aria-hidden="true" />
          <ClientStrip />
          <section id="install-the-plugin" className={s.section} aria-labelledby="plugin-title">
            <Connect install={install} />
          </section>
          <div className={s.section} id="experience">
            <RouteDemo>
              <div>
                <p className={s.label}>04 / Experience</p>
                <h2 data-type="route">
                  Why does my
                  <br />
                  call <span>freeze?</span>
                </h2>
                <p>
                  Compare two network routes. Choose a path to see how long the packets take to
                  reach their destination.
                </p>
                <Watch />
              </div>
            </RouteDemo>
            <Overview />
          </div>
          <div className={j.passage} data-passage="" aria-hidden="true" />
          <section className={s.section} id="explore" aria-labelledby="explore-title">
            <div>
              <p className={s.label}>05 / Explore</p>
              <h2 id="explore-title" data-type="scan">
                Explore MikroTik MCP.
              </h2>
              <a className={s.metric} href="/docs/reference">
                <strong>
                  {modules
                    .reduce((sum, item) => sum + item.tools.length, 0)
                    .toLocaleString("en-US")}{" "}
                  tools
                </strong>
                across {modules.length} modules <ArrowUpRight size={16} />
              </a>
              <nav className={s.routes} aria-label="Documentation shortcuts">
                {shortcuts.map(([Icon, title, detail, href]) => (
                  <Link key={href} href={href}>
                    <Icon size={22} />
                    <div>
                      <h3>{title}</h3>
                      <p>{detail}</p>
                    </div>
                    <ArrowUpRight size={18} />
                  </Link>
                ))}
              </nav>
            </div>
            <section className={s.labs} aria-labelledby="labs">
              <h2 id="labs" data-type="cut">
                Field Labs
              </h2>
              <div className={s.grid}>
                {labs.map(([id, topic, title, href]) => (
                  <article key={id}>
                    <Film id={id} title={title} />
                    <Link href={href}>
                      <h3>{title}</h3>
                      <small>
                        Read the {topic} guide <ArrowRight size={16} />
                      </small>
                    </Link>
                  </article>
                ))}
              </div>
            </section>
          </section>
          <ArchitecturePlate />
          <section id="finale" className={s.finale}>
            <div>
              <p className={s.label}>06 / Your network</p>
              <h2 data-type="finale">
                <span>Ask</span> <span>your</span> <span>first</span>
                <br />
                <span>
                  question<i>.</i>
                </span>
              </h2>
              <div className={s.actions}>
                <a className={s.primary} href="#install-the-plugin">
                  Install plugin <ArrowRight size={16} />
                </a>
                <Link className={s.secondary} href="/docs">
                  Read the docs <ArrowUpRight size={16} />
                </Link>
              </div>
            </div>
          </section>
        </div>
      </Journey>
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

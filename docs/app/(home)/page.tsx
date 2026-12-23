import Link from "next/link";
import { version } from "../../../package.json";
import { description, origin, siteMetadata } from "@root/lib/metadata";
import { githubUrl } from "../layout.config";
import { ArchitecturePlate } from "./architecture-plate";
import { Install } from "./install";
import { RouteDemo } from "./route-demo";
import { Router } from "./router";
import { Film, Overview, Watch } from "./films";
import s from "./home.module.css";

export const metadata = {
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
  ["01", "memory", "Memory", "Which edit survives?", "/docs/dashboard/memory"],
  ["04", "traffic", "Traffic Flow", "Who filled the uplink?", "/docs/guides/traffic-flow"],
  ["12", "safe-mode", "Safe Mode", "Did the rollback finish?", "/docs/guides/safe-mode"],
];

export default function HomePage() {
  return (
    <main className={s.home}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(structuredData).replace(/</g, "\\u003c"),
        }}
      />
      <RouteDemo>
        <div className={s.intro}>
          <p className={s.label}>MikroTik MCP &nbsp; / &nbsp; v{version}</p>
          <h1>
            Talk to your
            <br />
            <em>
              network<span>.</span>
            </em>
          </h1>
          <p>
            Trace slow connections on MikroTik RouterOS and preview changes before you approve them.
          </p>
          <Install />
          <div className={s.actions}>
            <Link href="/docs/guides/connecting-clients#install-the-plugin">
              Setup guide <span aria-hidden>→</span>
            </Link>
            <Watch />
          </div>
        </div>
        <Router />
      </RouteDemo>
      <nav className={s.routes} aria-label="Documentation shortcuts">
        {[
          ["Connect a router", "Installation & SSH", "/docs/guides/getting-started"],
          ["Set up your AI client", "Client configuration", "/docs/guides/connecting-clients"],
          ["Dashboard tour", "Pages & screenshots", "/docs/dashboard"],
          ["Find a tool", "Inputs & risk levels", "/docs/reference"],
        ].map(([title, detail, href]) => (
          <Link key={href} href={href}>
            <span>
              {title} <b aria-hidden>↗</b>
            </span>
            <small>{detail}</small>
          </Link>
        ))}
      </nav>
      <Overview />
      <section className={s.labs} aria-labelledby="labs">
        <p className={s.label}>Field Labs / English</p>
        <h2 id="labs">From the lab bench.</h2>
        <div className={s.grid}>
          {labs.map(([number, id, topic, title, href]) => (
            <article key={id}>
              <div className={s.tape}>
                <div aria-hidden="true">
                  <i />
                  Field Labs &nbsp; / &nbsp; {number}
                  <i />
                </div>
                <Film id={id} title={title} />
                <div className={s.spine}>
                  <b>{topic}</b>
                  <span>EN</span>
                </div>
              </div>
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
        <Link href="/docs/guides/development">Development</Link>
        <a href="https://github.com/mikrotik-mcp/mikrotik-mcp">GitHub ↗</a>
      </footer>
    </main>
  );
}

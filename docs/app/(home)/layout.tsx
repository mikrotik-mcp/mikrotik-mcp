import type { ReactNode } from "react";
import Link from "next/link";

import { Brand, GitHubLink } from "../layout.config";
import { version } from "../../../package.json";
import s from "./home.module.css";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <div className={s.home}>
      <a href="#main" className="sr-only focus:not-sr-only">
        Skip to content
      </a>
      <header className={s.nav}>
        <Link href="/">
          <Brand />
        </Link>
        <nav aria-label="Main">
          <Link href="/docs">Docs</Link>
          <Link href="/docs/guides">Guides</Link>
          <Link href="/docs/reference">Tools</Link>
          <GitHubLink>
            GitHub <small>v{version}</small>
          </GitHubLink>
        </nav>
        <div className={s.actions}>
          <Link href="/docs/dashboard">Dashboard</Link>
          <Link className={s.primary} href="/docs/guides/getting-started">
            Get started ↗
          </Link>
        </div>
      </header>
      {children}
    </div>
  );
}

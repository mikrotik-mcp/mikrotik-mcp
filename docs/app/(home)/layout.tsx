import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Brand, GitHubLink } from "../layout.config";
import { version } from "../../../package.json";
import { Navigation } from "./navigation";
import { BootScreen } from "./boot-screen";
import s from "./home.module.css";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <div className={s.home}>
      <BootScreen />
      <a href="#main" className={s.skip}>
        Skip to content
      </a>
      <header className={s.nav} data-landing-header="">
        <div>
          <Link href="/">
            <Brand />
          </Link>
          <Navigation>
            <Link href="/docs">Docs</Link>
            <Link href="/docs/guides">Guides</Link>
            <Link href="/docs/reference">Tools</Link>
            <Link href="/docs/dashboard">Dashboard</Link>
          </Navigation>
          <div className={s.source}>
            <span>v{version}</span>
            <GitHubLink>
              GitHub <ArrowUpRight size={15} />
            </GitHubLink>
          </div>
        </div>
      </header>
      {children}
    </div>
  );
}

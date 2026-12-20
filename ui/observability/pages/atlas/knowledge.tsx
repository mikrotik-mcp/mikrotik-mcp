import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CodeXml,
  Expand,
  ListTree,
  Network,
  Route,
  Shield,
  Shrink,
  KeyRound,
  Wifi,
  Cable,
  Gauge,
  Zap,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { PanelScrollArea } from "../../app/dashboard-scroll";
import { BlockMarkdown } from "../../components/markdown";
import { RouterOSCode } from "../../components/routeros-code";
import { MonitorButton, MonitorNote } from "../../components/monitoring-ui";
import { CopyButton } from "../../kit";
import type { Results } from "./catalog";
import { ResultList, SourceLink } from "./reader";
import { atlasRead } from "./shared";

const topics: Record<string, LucideIcon> = {
  WireGuard: Shield,
  "Bridge VLAN": Network,
  FastTrack: Zap,
  OSPF: Route,
  WiFi: Wifi,
  DHCP: Cable,
  IPsec: KeyRound,
  Queues: Gauge,
};

export function TopicIcon({ topic, size = 14 }: { topic: string; size?: number }) {
  const Icon = Object.hasOwn(topics, topic) ? topics[topic] : Network;
  return <Icon aria-hidden size={size} />;
}

export function CollectionIcon({ section, size = 16 }: { section: string; size?: number }) {
  const Icon = section === "examples" ? CodeXml : section === "warnings" ? CircleAlert : BookOpen;
  return <Icon aria-hidden size={size} />;
}

const partSize = 12000;

function Article({ row, section }: { row: Results["rows"][number]; section: string }) {
  const [manual, setManual] = useState(section === "manual");
  const [offset, setOffset] = useState<number | null>(0);
  const [page, setPage] = useState<{ text: string; next?: number }>();
  const [error, setError] = useState("");
  const id = manual && row.id ? String(row.id) : "";
  useEffect(() => {
    if (!id || offset === null) return;
    const ctrl = new AbortController();
    void atlasRead<Results>(
      "/api/atlas/library",
      { section: "page", query: id, offset },
      ctrl.signal,
    )
      .then((result) => {
        if (ctrl.signal.aborted) return;
        const chunk = result.rows[0]?.excerpt;
        if (typeof chunk !== "string" || !chunk) throw new Error("Page unavailable.");
        // SQLite slices the source by character count, even in the middle of a Markdown block.
        setPage((previous) => ({
          text: (previous?.text ?? "") + chunk,
          next: result.more ? offset + partSize : undefined,
        }));
      })
      .catch(() => {
        if (!ctrl.signal.aborted)
          setError(
            offset
              ? "Could not load the next part."
              : "Could not load the full page. Showing the search excerpt.",
          );
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setOffset(null);
      });
    return () => ctrl.abort();
  }, [id, offset]);
  const example = section === "examples" && !manual;
  const text = page?.text ?? String(row.excerpt ?? "");
  const title = String(row.title ?? "");
  const body = manual
    ? text.replace(/^# ([^\n]+)\n+/gm, (heading, label) => (label === title ? "" : heading))
    : text;
  const viewport = useRef<HTMLDivElement>(null);
  const [chapters, setChapters] = useState<HTMLElement[]>([]);
  const [current, setCurrent] = useState(0);
  useLayoutEffect(() => {
    // Use rendered headings so code comments never become navigation targets.
    const headings = page
      ? Array.from(viewport.current!.querySelectorAll<HTMLElement>("h1,h2,h3"))
      : [];
    const links =
      headings.length > 12 ? headings.filter((h, i) => !i || h.tagName !== "H3") : headings;
    setChapters(links);
    trackHeading(links);
  }, [page]);
  function trackHeading(links: HTMLElement[]) {
    const el = viewport.current;
    if (!el || !links.length) return;
    const top = el.getBoundingClientRect().top + 28;
    const last = el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
    setCurrent(
      last
        ? links.length - 1
        : Math.max(
            0,
            links.findLastIndex((h) => h.getBoundingClientRect().top <= top),
          ),
    );
  }
  return (
    <div className="kb-body">
      {chapters.length > 1 && (
        <nav aria-label="On this page" className="kb-chapters">
          {chapters.map((heading, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Jump to ${heading.textContent}`}
              title={heading.textContent ?? ""}
              aria-current={current === i ? "location" : undefined}
              onClick={() => {
                const el = viewport.current!;
                el.scrollTop +=
                  heading.getBoundingClientRect().top - el.getBoundingClientRect().top - 18;
              }}
            />
          ))}
        </nav>
      )}
      <PanelScrollArea
        className="kb-paper"
        orientation="vertical"
        key={String(manual)}
        viewportProps={{
          ref: viewport,
          onScroll: () => trackHeading(chapters),
          tabIndex: 0,
          "aria-label": title,
          role: "region",
        }}
      >
        <article>
          <div className="kb-headline">
            <h3>{title}</h3>
            {section === "examples" && row.id && (
              <MonitorButton
                size="sm"
                onClick={() => {
                  setOffset(0);
                  setPage(undefined);
                  setError("");
                  setManual(!manual);
                }}
              >
                {manual ? "Show example" : "Read page"}
              </MonitorButton>
            )}
          </div>
          {example ? (
            <div className="kb-code">
              <div>
                <CodeXml size={16} /> RouterOS <CopyButton text={text} label="Copy example" />
              </div>
              <pre dir="ltr">
                <code className="routeros-syntax">
                  <RouterOSCode text={text} />
                </code>
              </pre>
            </div>
          ) : (
            <BlockMarkdown text={body} />
          )}
          {error && (
            <MonitorNote tone="warn" role="alert">
              {error}
            </MonitorNote>
          )}
          {(page?.next || error) && (
            <footer>
              <MonitorButton
                size="sm"
                disabled={offset !== null}
                onClick={() => {
                  setError("");
                  setOffset(page?.next ?? 0);
                }}
              >
                {offset !== null ? "Loading…" : error ? "Try again" : "Continue reading"}
              </MonitorButton>
            </footer>
          )}
        </article>
      </PanelScrollArea>
    </div>
  );
}

export function KnowledgeReader({
  data,
  size,
  go,
}: {
  data: Results;
  size: number;
  go: (offset: number) => void;
}) {
  const [chosen, setChosen] = useState(0);
  const [wide, setWide] = useState(false);
  const { rows, section, offset } = data;
  const row = rows[chosen] ?? rows[0];
  const label = wide ? "Show results" : "Focus on article";
  return (
    <section className="kb-reader" data-kind={section} data-wide={wide}>
      <div className="kb-index" hidden={wide}>
        <header>
          <ListTree size={16} aria-hidden />
          <h3>Results</h3>
          <span aria-live="polite">
            {offset + 1}–{offset + rows.length}
          </span>
          <button
            type="button"
            aria-label="Previous results"
            disabled={!offset}
            onClick={() => go(Math.max(0, offset - size))}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            aria-label="Next results"
            disabled={!data.more}
            onClick={() => go(offset + size)}
          >
            <ChevronRight size={16} />
          </button>
        </header>
        <ResultList data={data} chosen={chosen} setChosen={setChosen} />
      </div>
      <div className="kb-document">
        <header>
          <CollectionIcon section={section} />
          <span>
            {section === "manual"
              ? "RouterOS manual"
              : section === "examples"
                ? "Configuration example"
                : (row.type ?? "Warning")}
          </span>
          <SourceLink url={row.url} label="Source" />
          <button type="button" onClick={() => setWide(!wide)} aria-label={label} title={label}>
            {wide ? <Shrink size={16} /> : <Expand size={16} />}
          </button>
        </header>
        <Article key={`${section}-${offset}-${chosen}-${row.id}`} row={row} section={section} />
      </div>
    </section>
  );
}

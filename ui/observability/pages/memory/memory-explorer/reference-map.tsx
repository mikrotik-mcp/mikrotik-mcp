import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, ChevronRight, Focus } from "lucide-react";
import type { ReferenceGraph, ReferenceMapData } from "../../../../../src/memory/rosetta-graph";
import { PanelScrollArea } from "../../../app/dashboard-scroll";
import {
  MonitorButton,
  MonitorDialog,
  MonitorNote,
  MonitorTabs,
} from "../../../components/monitoring-ui";
import { BlockMarkdown } from "../../../components/markdown";
import { SourceLink } from "../../atlas/reader";
import { palette } from "./graph";
import { useData, useWorkspace } from "./shared";

const kinds = [
  ["library", "manual"],
  ["collection"],
  ["command", "cli"],
  ["field", "property", "standard"],
  ["section", "table"],
  ["example", "guide", "reference"],
  ["callout", "change"],
  ["hardware", "benchmark"],
  ["video", "transcript"],
  ["release", "glossary", "dude", "figure"],
];
export const referenceColor = (kind: string) =>
  palette[
    Math.max(
      0,
      kinds.findIndex((group) => group.includes(kind)),
    )
  ];
export function caption(name: string, kind: string) {
  if (kind === "library") return "Rosetta";
  if (["example", "benchmark", "transcript", "cli", "standard"].includes(kind)) return name;
  const leaf = name.split(" · ").at(-1)!;
  return leaf.startsWith("/") ? leaf.split("/").at(-1) || leaf : leaf;
}

type Page = { node?: string; offset: number };
const first: Page = { offset: 0 };
const limit = 12;

export function useReferenceMap(query: string) {
  const { clearQuery } = useWorkspace();
  const [history, visit] = useState<Page[]>([first]);
  const [ready, setReady] = useState(!query);
  const [lastQuery, setLastQuery] = useState(query);
  if (query !== lastQuery) {
    setLastQuery(query);
    visit([first]);
    setReady(!query);
  }
  useEffect(() => {
    if (!query) return;
    const id = setTimeout(() => setReady(true), 240);
    return () => clearTimeout(id);
  }, [query]);
  const current = history[history.length - 1];
  const { node, offset } = current;
  const size = !node && !query ? 24 : limit;
  const params = new URLSearchParams({ offset: String(offset), limit: String(size) });
  if (node) params.set("node", node);
  else if (query) params.set("query", query);
  const { data, error } = useData<ReferenceMapData | { unavailable: true }>(
    ready ? `knowledge-map?${params}` : null,
    60000,
  );
  const reset = () => {
    visit([first]);
    clearQuery();
  };
  const map = data && !("unavailable" in data) && !error ? data : undefined;
  const open = (id: string) => visit([...history, { ...first, node: id }]);
  const move = (offset: number) => visit([...history.slice(0, -1), { ...current, offset }]);
  const controls = (
    <>
      {history.length > 1 && (
        <MonitorButton size="sm" onClick={() => visit(history.slice(0, -1))} icon={<ArrowLeft />}>
          Back
        </MonitorButton>
      )}
      {!!map && (offset > 0 || map.more) && (
        <PageControls offset={offset} size={size} more={map.more} move={move} label="map page" />
      )}
    </>
  );
  return {
    map,
    open,
    reset,
    controls,
    node,
    offset,
    error,
    unavailable: !!data && "unavailable" in data,
  };
}

function PageControls({
  offset,
  size,
  more,
  move,
  label,
}: {
  label: string;
  offset: number;
  size: number;
  more: boolean;
  move: (offset: number) => void;
}) {
  return (
    <div className="flex items-center gap-1">
      <MonitorButton
        size="sm"
        aria-label={`Previous ${label}`}
        disabled={!offset}
        onClick={() => move(offset - size)}
      >
        <ArrowLeft size={14} />
      </MonitorButton>
      <small>{offset / size + 1}</small>
      <MonitorButton
        size="sm"
        aria-label={`Next ${label}`}
        disabled={!more}
        onClick={() => move(offset + size)}
      >
        <ArrowRight size={14} />
      </MonitorButton>
    </div>
  );
}

export function ReferenceSelection({
  id,
  open,
  centered,
  reader,
  setReader,
}: {
  id: string;
  open: (id: string) => void;
  centered: boolean;
  reader: boolean;
  setReader: (open: boolean) => void;
}) {
  const [offset, move] = useState(0);
  const [start, jump] = useState(0);
  const [tab, change] = useState<"overview" | "links">();
  const { data, error } = useData<ReferenceGraph | { unavailable: true }>(
    `knowledge?node=${encodeURIComponent(id)}&limit=${limit}&offset=${offset}&start=${start}`,
  );
  if (error || (data && "unavailable" in data))
    return (
      <MonitorNote tone="warn" role="alert">
        This reference is unavailable. Reset the map to reload the library.
      </MonitorNote>
    );
  if (!data?.focus)
    return (
      <div className="mx-selection-empty" role="status">
        Opening reference…
      </div>
    );
  const { focus, links, more, nextStart } = data;
  const active = tab ?? (focus.excerpt ? "overview" : "links");
  const source = (
    <div className="text-primary [&_a]:inline-flex [&_a]:items-center [&_a]:gap-1">
      <SourceLink url={focus.url} label="Source" />
    </div>
  );
  const list = (
    <>
      {(offset > 0 || more) && (
        <div className="flex justify-center p-2">
          <PageControls
            offset={offset}
            size={limit}
            move={move}
            more={more}
            label="linked references"
          />
        </div>
      )}
      <div className="mx-links">
        {links.map((link) => (
          <MonitorButton
            key={link.id + link.relation + link.direction}
            variant="ghost"
            onClick={() => open(link.id)}
            title={link.title}
          >
            <i style={{ background: referenceColor(link.kind) }} />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <strong dir="auto">{link.title}</strong>
              <small>
                {link.direction === "in" ? "←" : "→"} {link.relation} · {link.kind}
              </small>
            </span>
            <ChevronRight aria-hidden />
          </MonitorButton>
        ))}
        {!links.length && <p>No linked references</p>}
      </div>
    </>
  );
  return (
    <>
      <MonitorTabs
        label="Selected reference"
        value={active}
        onChange={change}
        tabs={[
          { value: "overview", label: "Overview" },
          { value: "links", label: "Links" },
        ]}
      />
      {!centered && (
        <div className="px-4 pt-3">
          <MonitorButton size="sm" icon={<Focus />} onClick={() => open(id)}>
            Center on map
          </MonitorButton>
        </div>
      )}
      {active === "links" ? (
        list
      ) : (
        <div className="grid gap-3 p-4 leading-relaxed">
          <p className="mx-excerpt line-clamp-[12]" dir="auto">
            {focus.excerpt
              .slice(0, 660)
              .replace(/^# .+\n+/, "")
              .replace(/^> /gm, "")
              .trim() || focus.title}
          </p>
          {source}
        </div>
      )}
      {reader && (
        <MonitorDialog
          open
          width={840}
          title={focus.title}
          onOpenChange={setReader}
          footer={
            <div className="flex flex-wrap items-center gap-3">
              {source}
              {start > 0 && (
                <MonitorButton size="sm" onClick={() => jump(Math.max(0, start - 6000))}>
                  Previous part
                </MonitorButton>
              )}
              {nextStart !== undefined && (
                <MonitorButton size="sm" onClick={() => jump(nextStart)}>
                  Continue reading
                </MonitorButton>
              )}
            </div>
          }
        >
          <PanelScrollArea key={start} className="max-h-[65dvh]">
            {focus.excerpt ? (
              <article className="p-4 [overflow-wrap:anywhere]">
                {["manual", "section", "dude", "cli", "guide", "reference", "table"].includes(
                  focus.kind,
                ) ? (
                  <BlockMarkdown text={focus.excerpt} />
                ) : (
                  <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-5">
                    {focus.excerpt}
                  </pre>
                )}
              </article>
            ) : (
              list
            )}
          </PanelScrollArea>
        </MonitorDialog>
      )}
    </>
  );
}

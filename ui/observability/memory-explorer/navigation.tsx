import { Separator } from "@/components/ui/separator";
import {
  Activity,
  ArrowLeft,
  BookOpen,
  BrainCircuit,
  ChartNoAxesColumn,
  Clock3,
  Copy,
  Database,
  Gauge,
  GitFork,
  LayoutGrid,
  List,
  NotebookPen,
  Share2,
  SlidersHorizontal,
  SquareCheck,
  Spline,
  TriangleAlert,
  Workflow,
  Search,
  Waypoints,
} from "lucide-react";
import { Fragment, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { MonitorButton, MonitorSearch, MonitorSelect } from "../monitoring-ui";
import { PanelScrollArea } from "../dashboard-scroll";
import type { LucideIcon } from "lucide-react";
import "./memory.css";
import "./workspace.css";

type Item = [string, string, LucideIcon];
const pages: Item[] = [
  ["explorer", "Map", GitFork],
  ["timeline", "Timeline", Clock3],
  ["overview", "Overview", LayoutGrid],
  ["entities", "Entities", List],
  ["arcs", "Arcs", Spline],
  ["lessons", "Lessons", SquareCheck],
  ["adherence", "Adherence", ChartNoAxesColumn],
  ["dedup", "Duplicates", Copy],
  ["perf", "Performance", Gauge],
  ["ranking", "Recall", Search],
  ["errors", "Errors", TriangleAlert],
  ["preferences", "Settings", SlidersHorizontal],
  ["library", "Knowledge library", BookOpen],
  ["recall", "Recall lab", BrainCircuit],
  ["journal", "Journal & review", NotebookPen],
  ["sharing", "Shared memory", Share2],
  ["activity", "Activity", Activity],
  ["models", "Models & indexes", Workflow],
  ["settings", "Storage & engine", Database],
];

export function lastPage() {
  try {
    const saved = sessionStorage.getItem("memory-section");
    if (saved === "recall") return "ranking";
    if (saved === "settings") return "preferences";
    if (saved?.startsWith("view:") && pages.some(([key]) => key === saved.slice(5)))
      return saved.slice(5);
    if (saved && pages.some(([key]) => key === saved)) return saved;
  } catch {
    /* Storage is optional. */
  }
  return "explorer";
}

export function MemoryNavigation({
  value,
  onChange,
  rail,
  mobile,
  onExit,
  enabled,
  query,
  onSearch,
  actions,
}: {
  value: string;
  onChange: (page: string) => void;
  rail?: HTMLElement | null;
  mobile?: boolean;
  onExit?: () => void;
  enabled: boolean;
  query: string;
  onSearch: (text: string) => void;
  actions: ReactNode;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const disabled = (key: string) => !enabled && !["library", "settings", "models"].includes(key);
  useEffect(() => {
    const active = menu.current?.querySelector<HTMLElement>("[aria-selected=true]");
    active?.scrollIntoView?.({ block: "nearest" });
  }, [value, rail, mobile]);
  const search = enabled && (
    <MonitorSearch
      label="Search memory"
      value={query}
      onChange={(v) => onSearch(v.slice(0, 500))}
      placeholder="Search memory…"
    />
  );
  if (mobile)
    return (
      <nav className="mx-compact" aria-label="Memory navigation">
        <MonitorSelect
          label="Memory view"
          value={value}
          onChange={onChange}
          options={pages.map(([key, label]) => ({ value: key, label, disabled: disabled(key) }))}
        />
        {actions}
        {search}
      </nav>
    );
  const nav = (
    <nav className="mx-nav" aria-label="Memory">
      <h1>
        <Waypoints aria-hidden size={18} />
        <span>Memory</span>
      </h1>
      {search}
      <PanelScrollArea className="mx-nav-scroll">
        <div
          role="tablist"
          aria-label="Memory views"
          aria-orientation="vertical"
          ref={menu}
          onKeyDown={(e) => {
            const choices = Array.from(
              e.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]:not([disabled])"),
            );
            const i = choices.indexOf(e.target as HTMLButtonElement);
            if (i < 0) return;
            const next = (
              { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: choices.length - 1 } as Record<
                string,
                number
              >
            )[e.key];
            if (next === undefined) return;
            e.preventDefault();
            const button = choices[(next + choices.length) % choices.length];
            button.focus();
            button.click();
          }}
        >
          {pages.map(([key, label, Icon]) => (
            <Fragment key={key}>
              {key === "library" && <Separator className="my-2.5" />}
              <MonitorButton
                role="tab"
                tabIndex={key === value ? 0 : -1}
                aria-selected={key === value}
                aria-label={label}
                title={label}
                disabled={disabled(key)}
                onClick={() => onChange(key)}
                variant="ghost"
                icon={<Icon aria-hidden />}
              >
                <span>{label}</span>
              </MonitorButton>
            </Fragment>
          ))}
        </div>
      </PanelScrollArea>
      <div className="mx-nav-actions">{actions}</div>
      {onExit && (
        <MonitorButton
          className="mx-exit"
          variant="ghost"
          onClick={onExit}
          icon={<ArrowLeft />}
          title="Back to dashboard"
          aria-label="Back to dashboard"
        >
          <span>Back to dashboard</span>
        </MonitorButton>
      )}
    </nav>
  );
  return rail ? createPortal(nav, rail) : nav;
}

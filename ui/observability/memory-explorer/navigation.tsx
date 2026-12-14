import {
  Activity,
  BookOpen,
  Boxes,
  BrainCircuit,
  ChartNoAxesCombined,
  CircleAlert,
  CopyCheck,
  Database,
  Eye,
  Gauge,
  History,
  Layers,
  Library,
  ListChecks,
  Network,
  NotebookPen,
  PanelsTopLeft,
  Route,
  Settings2,
  Share2,
  SlidersHorizontal,
  Telescope,
  Timer,
  Workflow,
} from "lucide-react";
import { MonitorTabs } from "../monitoring-ui";
import type { LucideIcon } from "lucide-react";
import "./memory.css";

type Item = [string, string, LucideIcon];
const groups: { header: Item; pages: Item[] }[] = [
  {
    header: ["explorer", "Explorer", Telescope],
    pages: [
      ["explorer", "Map", Network],
      ["timeline", "Timeline", History],
      ["overview", "Overview", PanelsTopLeft],
      ["entities", "Entities", Boxes],
      ["arcs", "Arcs", Route],
    ],
  },
  {
    header: ["library", "Knowledge", Library],
    pages: [
      ["library", "Knowledge library", BookOpen],
      ["recall", "Recall lab", BrainCircuit],
      ["journal", "Journal & review", NotebookPen],
      ["sharing", "Shared memory", Share2],
    ],
  },
  {
    header: ["lessons", "Review", ListChecks],
    pages: [
      ["lessons", "Lessons", Layers],
      ["adherence", "Adherence", ChartNoAxesCombined],
      ["dedup", "Duplicates", CopyCheck],
    ],
  },
  {
    header: ["perf", "Insights", Gauge],
    pages: [
      ["perf", "Performance", Timer],
      ["ranking", "Recall", Eye],
      ["errors", "Errors", CircleAlert],
      ["activity", "Activity", Activity],
    ],
  },
  {
    header: ["settings", "Settings", Settings2],
    pages: [
      ["settings", "Storage & engine", Database],
      ["models", "Models & indexes", Workflow],
      ["preferences", "Preferences", SlidersHorizontal],
    ],
  },
];
const pages = groups.flatMap((group) => group.pages);
const label = ([value, name, Icon]: Item) => ({
  value,
  label: name,
  icon: <Icon aria-hidden="true" size={16} />,
});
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
}: {
  value: string;
  onChange: (page: string) => void;
}) {
  const group = groups.find((g) => g.pages.some(([key]) => key === value)) ?? groups[0];
  return (
    <nav aria-label="Memory navigation" className="mx-nav">
      <MonitorTabs
        label="Memory sections"
        value={group.header[0]}
        tabs={groups.map((g) => label(g.header))}
        onChange={(next) => {
          if (next !== group.header[0]) onChange(next);
        }}
      />
      <MonitorTabs
        label={`${group.header[1]} views`}
        value={value}
        tabs={group.pages.map(label)}
        onChange={onChange}
      />
    </nav>
  );
}

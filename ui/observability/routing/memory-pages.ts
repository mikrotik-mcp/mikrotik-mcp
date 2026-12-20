import {
  GitFork,
  Clock3,
  LayoutGrid,
  List,
  Spline,
  SquareCheck,
  ChartNoAxesColumn,
  Copy,
  Gauge,
  Search,
  TriangleAlert,
  SlidersHorizontal,
  BookOpen,
  NotebookPen,
  Share2,
  Activity,
  Workflow,
} from "lucide-react";
export const memoryPages = [
  {
    id: "memory",
    tab: "explorer",
    label: "Memory map",
    sub: "Explore connections between entities",
    icon: GitFork,
  },
  {
    id: "memory/timeline",
    tab: "timeline",
    label: "Timeline",
    sub: "Browse events in time order",
    icon: Clock3,
  },
  {
    id: "memory/overview",
    tab: "overview",
    label: "Memory overview",
    sub: "Review memory health and trends",
    icon: LayoutGrid,
  },
  {
    id: "memory/entities",
    tab: "entities",
    label: "Entities",
    sub: "Inspect people, devices and projects",
    icon: List,
  },
  { id: "memory/arcs", tab: "arcs", label: "Arcs", sub: "Follow related events", icon: Spline },
  {
    id: "memory/lessons",
    tab: "lessons",
    label: "Lessons",
    sub: "Review learned guidance",
    icon: SquareCheck,
  },
  {
    id: "memory/adherence",
    tab: "adherence",
    label: "Adherence",
    sub: "Check how lessons were applied",
    icon: ChartNoAxesColumn,
  },
  {
    id: "memory/dedup",
    tab: "dedup",
    label: "Duplicates",
    sub: "Find overlapping records",
    icon: Copy,
  },
  {
    id: "memory/perf",
    tab: "perf",
    label: "Performance",
    sub: "Inspect latency and retrieval statistics",
    icon: Gauge,
  },
  {
    id: "memory/ranking",
    tab: "ranking",
    label: "Recall",
    sub: "Test retrieval and ranking",
    icon: Search,
  },
  {
    id: "memory/errors",
    tab: "errors",
    label: "Errors",
    sub: "Investigate failed calls",
    icon: TriangleAlert,
  },
  {
    id: "memory/settings",
    tab: "settings",
    label: "Memory settings",
    sub: "Configure storage and preferences",
    icon: SlidersHorizontal,
  },
  {
    id: "memory/library",
    tab: "library",
    label: "Knowledge library",
    sub: "Browse and edit stored knowledge",
    icon: BookOpen,
  },
  {
    id: "memory/journal",
    tab: "journal",
    label: "Journal & review",
    sub: "Review notes and decisions",
    icon: NotebookPen,
  },
  {
    id: "memory/sharing",
    tab: "sharing",
    label: "Shared memory",
    sub: "Manage shared knowledge",
    icon: Share2,
  },
  {
    id: "memory/activity",
    tab: "activity",
    label: "Activity",
    sub: "Inspect changes to memory",
    icon: Activity,
  },
  {
    id: "memory/models",
    tab: "models",
    label: "Models & indexes",
    sub: "Manage models and search indexes",
    icon: Workflow,
  },
] as const;
export type MemoryId = (typeof memoryPages)[number]["id"];
export function memoryPage(tab: string) {
  return memoryPages.find((page) => page.tab === tab) ?? memoryPages[0];
}
export function lastPage() {
  try {
    const saved = sessionStorage.getItem("memory-section");
    if (saved === "recall" || saved === "view:recall") return "ranking";
    if (saved === "preferences" || saved === "view:preferences") return "settings";
    if (saved?.startsWith("view:") && memoryPages.some(({ tab }) => tab === saved.slice(5)))
      return saved.slice(5);
    if (saved && memoryPages.some(({ tab }) => tab === saved)) return saved;
  } catch {
    /* Storage is optional. */
  }
  return "explorer";
}

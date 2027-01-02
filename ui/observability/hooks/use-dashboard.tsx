import { useHotkeys } from "@tanstack/react-hotkeys";
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api, deleteEvents, postJson } from "../services/api";
import { Moon, PanelLeft, RefreshCw, Sun } from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { DEFAULT_FEED_LIMIT } from "../lib/prefs";
import {
  MOBILE_QUERY,
  shortcutLabel,
  useMediaQuery,
  useSidebarCollapsed,
} from "../app/dashboard-shell";
import type { PaletteAction } from "../components/navigation/command-palette";
import { rememberRecentPage } from "../routing/recent-pages";
import { useThemeToggle } from "../components/beui/registry/components/motion/theme-toggle";
import type { ViewId } from "../routing/navigation";
import { parseViewHash, viewGroup, VIEWS } from "../routing/navigation";
import type { FeedWindow } from "../pages/feed/feed-analysis";
import { feedWindowStart, mergeFeed } from "../pages/feed/feed-analysis";
import { useFeedMotion } from "../pages/feed/feed-motion";
import type { MonitorPageInfo } from "../components/monitoring-ui";
import { withoutVeyr } from "../pages/feed/feed-veyr";
import { FEED_CAP } from "../lib/format";
import { useLiveStream, useReveals } from "./index";
import { useWhatsNew } from "../components/whats-new/whats-new";
import type {
  CapabilitiesJson,
  CapabilitiesPayload,
  DevicesPayload,
  Filter,
  LiveMode,
  Meta,
  SSHPoolPayload,
  Stats,
  ToolEvent,
  TopologyPayload,
} from "../types";
import { observe } from "../app/observations";
import type { BufferMap } from "../app/observations";
import { useLocation, useNavigate, useMatches } from "@tanstack/react-router";
import { HelpPanel } from "../components/navigation/help-panel";
import { reloadServer } from "../components/navigation/reload-server";
import { download } from "../lib/download";

const EMPTY_FILTER: Filter = { tool: "", risk: "", device: "", status: "", q: "" };

export function useDashboardState() {
  const calls = useLocation({
    select: (location) =>
      location.pathname === "/feed" ? location.state.overviewCalls : undefined,
  });
  const restoredWindow = useLocation({
    select: (location) =>
      location.pathname === "/overview" ? location.state.overview?.windowMs : undefined,
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useSidebarCollapsed();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const isMobile = useMediaQuery(MOBILE_QUERY);
  const theme = useThemeToggle({ variant: "circle" });
  const [stats, setStats] = useState<Stats | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [{ devices, topology, buffers }, updateNetwork] = useState<{
    devices: DevicesPayload | null;
    topology: TopologyPayload | null;
    buffers: BufferMap;
  }>(() => ({ devices: null, topology: null, buffers: new Map() }));
  const setDevices = useCallback((fleet: DevicesPayload) => {
    const now = Date.now();
    updateNetwork((prev) => ({
      ...prev,
      devices: fleet,
      buffers: observe(prev.buffers, fleet, prev.topology, now),
    }));
  }, []);
  const setTopology = useCallback((graph: TopologyPayload | null) => {
    const now = Date.now();
    updateNetwork((prev) => ({
      ...prev,
      topology: graph,
      buffers: prev.devices ? observe(prev.buffers, prev.devices, graph, now) : prev.buffers,
    }));
  }, []);
  const [sshPool, setSshPool] = useState<SSHPoolPayload | null>(null);
  const whatsNew = useWhatsNew(meta?.version);
  const [topologyLoading, setTopologyLoading] = useState(true);
  const [config, setConfig] = useState<Record<string, unknown> | null>(null);
  const [editingConfig, setEditingConfig] = useState(false);
  // A device entry seeded from the topology map's "Add to config →" action.
  const [seed, setSeed] = useState<{ name: string; body: Record<string, unknown> } | null>(null);
  const [taskFilter, setTaskFilter] = useState("");
  const [feed, setFeed] = useState<ToolEvent[]>([]);
  const { panel: feedPanel, mark: markArrival } = useFeedMotion(feed);
  const backlogRequest = useRef<AbortController | null>(null);
  const duringLoad = useRef<ToolEvent[]>([]);
  const [feedWindow, setFeedWindow] = useState<FeedWindow>(calls?.period ?? "all");
  const [feedClock, setFeedClock] = useState(() => Date.now());
  const [feedLoading, setFeedLoading] = useState(true);
  const [defaultWindow, setWindowMs] = useState(3_600_000);
  const windowMs = restoredWindow ?? defaultWindow;
  // The Live Feed row limit is a real config value (`dashboard.feedLimit`), so it
  // shows in the effective config and the config editor and is shared by every
  // viewer. Derive it from the loaded config; the Config-page control persists a
  // change through the same apply endpoint the editor uses.
  const feedLimit =
    Number((config?.dashboard as Record<string, unknown> | undefined)?.feedLimit) ||
    DEFAULT_FEED_LIMIT;
  const setFeedLimit = useCallback(
    async (n: number): Promise<void> => {
      if (!config) return;
      const dashboard = { ...(config.dashboard as Record<string, unknown>), feedLimit: n };
      // rollbackMs: 0 → apply + persist immediately, no rollback countdown; the
      // server merges back any redacted secrets. Refetch so the JSON view, the
      // editor and the feed table all pick up the new value.
      await postJson("/api/config", { config: { ...config, dashboard }, rollbackMs: 0 }).catch(() =>
        toast.error("Could not save the feed limit"),
      );
      await api<Record<string, unknown>>("/api/config")
        .then(setConfig)
        .catch(() => {});
    },
    [config],
  );
  const [paused, setPaused] = useState(false);
  const [liveMode, setLiveMode] = useState<LiveMode>("off");
  const [lastLiveEvent, setLastLiveEvent] = useState<ToolEvent | null>(null);
  const [lastLiveEventAt, setLastLiveEventAt] = useState<number | null>(null);
  const [statsAt, setStatsAt] = useState<number | null>(null);
  const [poolAt, setPoolAt] = useState<number | null>(null);
  const [alertsAt, setAlertsAt] = useState<number | null>(null);
  const [selected, setSelected] = useState<ToolEvent | null>(null);
  // The Live Feed call shown in the side inspector (wide screens only).
  const [inspected, setInspected] = useState<ToolEvent | null>(null);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  // Per-device counter bumped on each live event — feeds the connectivity graph's
  // round-trip "burst" so a new tool call visibly travels out and back.
  const [pulses, setPulses] = useState<Record<string, number>>({});
  const [filter, setFilter] = useState<Filter>(calls?.filter ?? EMPTY_FILTER);
  // Restore a drill-down on Back or Forward. Ordinary navigation never inherits
  // the previous node, task or pending destructive selection.
  const [appliedCalls, setAppliedCalls] = useState(calls);
  if (calls !== appliedCalls) {
    setAppliedCalls(calls);
    setFeedWindow(calls?.period ?? "all");
    setFilter(calls?.filter ?? EMPTY_FILTER);
    setTaskFilter("");
    setInspected(null);
    setSelectedIds(new Set());
    setConfirmingDelete(false);
  }
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const rootRef = useRef<HTMLDivElement | null>(null);
  useReveals(rootRef);
  const view = useMatches({
    select: (matches) => parseViewHash(`#${matches.at(-1)?.pathname}`) ?? "overview",
  });
  const navigate = useNavigate();
  const setView = useCallback(
    (next: ViewId) => {
      void navigate({
        to: `/${next}`,
        viewTransition:
          document.documentElement.dataset.motion !== "minimal" &&
          !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      });
    },
    [navigate],
  );
  useEffect(() => {
    try {
      localStorage.setItem("mt-view", view);
    } catch {
      /* Storage is optional. */
    }
  }, [view]);
  // Per-page "About this page" help, remembered per view across reloads.
  const [helpOpen, setHelpOpen] = useState<Set<ViewId>>(() => {
    try {
      const raw = localStorage.getItem("mt-help-open");
      return new Set(raw ? (JSON.parse(raw) as ViewId[]) : []);
    } catch {
      return new Set();
    }
  });
  const toggleHelp = (v: ViewId): void =>
    setHelpOpen((prev) => {
      const next = new Set(prev);
      if (next.has(v)) next.delete(v);
      else next.add(v);
      try {
        localStorage.setItem("mt-help-open", JSON.stringify([...next]));
      } catch {
        /* storage unavailable — help just won't persist */
      }
      return next;
    });

  // Batch bursts into one render. Keep receiving task updates even when the journal is paused.
  const queue = useRef<ToolEvent[]>([]);
  const scheduled = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (scheduled.current !== null) clearTimeout(scheduled.current);
      scheduled.current = null;
      queue.current = [];
    },
    [],
  );
  useLiveStream(
    useCallback(
      (e: ToolEvent) => {
        if (e.taskId || e.tool === "task_session")
          window.dispatchEvent(new CustomEvent("task-update", { detail: e }));
        if (pausedRef.current) return;
        if (backlogRequest.current && !backlogRequest.current.signal.aborted) {
          duringLoad.current.push(e);
          if (duringLoad.current.length > FEED_CAP) duringLoad.current.shift();
        }
        queue.current.push(e);
        if (queue.current.length > FEED_CAP) queue.current.shift();
        if (scheduled.current !== null) return;
        scheduled.current = setTimeout(() => {
          scheduled.current = null;
          const batch = queue.current;
          queue.current = [];
          if (pausedRef.current || !batch.length) return;
          const now = Date.now();
          setLastLiveEvent(batch[batch.length - 1]!);
          setLastLiveEventAt(now);
          setFeedClock(now);
          for (const event of batch) markArrival(event);
          setFeed((current) => mergeFeed(batch, current, FEED_CAP));
          setPulses((current) => {
            const next = { ...current };
            for (const { device } of batch) if (device) next[device] = (next[device] ?? 0) + 1;
            return next;
          });
        }, 50);
      },
      [markArrival],
    ),
    useCallback((m: LiveMode) => setLiveMode(m), []),
  );

  // Only the searchable journal needs all captured bodies. An inspector
  // opened elsewhere fetches the individual call by ID.
  const fullFeed = view === "feed";
  useEffect(() => {
    if ((!fullFeed && view !== "overview") || paused) return;
    setFeedClock(Date.now());
    const timer = setInterval(() => setFeedClock(Date.now()), 15000);
    return () => clearInterval(timer);
  }, [fullFeed, paused, view]);
  const taskQuery = fullFeed && taskFilter ? `&taskId=${encodeURIComponent(taskFilter)}` : "";
  const loadBacklog = useCallback(() => {
    if (paused) return;
    backlogRequest.current?.abort();
    const request = new AbortController();
    backlogRequest.current = request;
    duringLoad.current = [];
    void api<{ events: ToolEvent[] }>(
      `/api/events?limit=${FEED_CAP}${fullFeed ? taskQuery : "&summary=1"}`,
      request.signal,
    )
      .then((r) => {
        if (!request.signal.aborted && !pausedRef.current)
          setFeed(mergeFeed(duringLoad.current, r.events, FEED_CAP));
      })
      .catch(() => {})
      .finally(() => {
        if (backlogRequest.current === request) {
          backlogRequest.current = null;
          duringLoad.current = [];
        }
        if (!request.signal.aborted) setFeedLoading(false);
      });
  }, [fullFeed, paused, taskQuery]);

  const refreshContext = useRef("");
  refreshContext.current = `${view}:${windowMs}:${taskQuery}`;
  const refreshDashboard = async () => {
    const requestContext = refreshContext.current;
    const signal = AbortSignal.timeout(10_000);
    if (view === "feed") {
      if (pausedRef.current) return;
      const before = new Set(feed.map((event) => event.id));
      const [backlog, metadata] = await Promise.all([
        api<{ events: ToolEvent[] }>(`/api/events?limit=${FEED_CAP}${taskQuery}`, signal),
        api<Meta>("/api/meta", signal),
      ]);
      if (refreshContext.current !== requestContext || pausedRef.current) return;
      setMeta(metadata);
      setFeed((current) =>
        [
          ...new Map(
            [...current.filter((event) => !before.has(event.id)), ...backlog.events].map(
              (event) => [event.id, event],
            ),
          ).values(),
        ]
          .sort((a, b) => b.ts - a.ts)
          .slice(0, FEED_CAP),
      );
    } else if (view === "devices") {
      const value = await api<DevicesPayload>("/api/devices", signal);
      if (refreshContext.current === requestContext) setDevices(value);
    } else if (view === "overview") {
      const [value, metadata, fleet] = await Promise.all([
        api<Stats>(`/api/stats?window=${windowMs}&buckets=24`, signal),
        api<Meta>("/api/meta", signal),
        api<DevicesPayload>("/api/devices", signal),
      ]);
      if (refreshContext.current !== requestContext) return;
      setStats(value);
      setStatsAt(Date.now());
      setMeta(metadata);
      setDevices(fleet);
    }
  };

  // Initial load.
  useEffect(() => {
    loadBacklog();
    return () => backlogRequest.current?.abort();
  }, [loadBacklog]);

  // Returning to the tab after a while: the live socket revives itself (see
  // useLiveStream), but events that arrived while we were away were never pushed —
  // refetch the backlog so the feed catches up immediately instead of resuming
  // from a stale point.
  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState === "visible") loadBacklog();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [loadBacklog]);

  // Analytics + devices polling.
  useEffect(() => {
    const request = new AbortController();
    let statsPending = false;
    let topologyPending = false;
    const fetchAll = (): void => {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]);
      if (!statsPending) {
        statsPending = true;
        void api<Stats>(`/api/stats?window=${windowMs}&buckets=24`, signal)
          .then((value) => {
            if (signal.aborted) return;
            setStats(value);
            setStatsAt(Date.now());
          })
          .catch(() => {})
          .finally(() => {
            statsPending = false;
          });
      }
      void api<Meta>("/api/meta", signal)
        .then(setMeta)
        .catch(() => {});
      void api<DevicesPayload>("/api/devices", signal)
        .then(setDevices)
        .catch(() => {});
      void api<SSHPoolPayload>("/api/ssh-pool", signal)
        .then((value) => {
          setSshPool(value);
          setPoolAt(Date.now());
        })
        .catch(() => {});
      if (!topologyPending) {
        topologyPending = true;
        void api<TopologyPayload>("/api/topology", signal)
          .then((graph) => {
            if (!signal.aborted) setTopology(graph);
          })
          .catch(() => {
            // An unverified cached address must not keep a client's traffic query alive.
            if (!request.signal.aborted) setTopology(null);
          })
          .finally(() => {
            topologyPending = false;
            if (!request.signal.aborted) setTopologyLoading(false);
          });
      }
    };
    fetchAll();
    const t = setInterval(() => {
      if (!pausedRef.current && !document.hidden) fetchAll();
    }, 4000);
    return () => {
      request.abort();
      clearInterval(t);
    };
  }, [windowMs, setDevices, setTopology]);
  useEffect(() => {
    const load = (): void =>
      void api<Record<string, unknown>>("/api/config")
        .then(setConfig)
        .catch(() => {});
    load();
    const t = setInterval(() => {
      if (!document.hidden) load();
    }, 30_000);
    return () => clearInterval(t);
  }, []);

  // Toggle a device enabled/disabled and refresh the device list.
  const toggleDevice = useCallback(
    (name: string, disabled: boolean): void => {
      void postJson<DevicesPayload>("/api/devices/toggle", { device: name, disabled })
        .then((r) => {
          setDevices(r);
          toast.success(`Device ${name} ${disabled ? "disabled" : "enabled"}`);
        })
        .catch(() => toast.error(`Could not ${disabled ? "disable" : "enable"} ${name}`));
    },
    [setDevices],
  );

  // Probe a device now / drop-and-reconnect its pooled SSH connection. Both hit
  // the server, which refreshes the cached health and returns the full device
  // payload, so the card reflects the result immediately.
  const probeAction = useCallback(
    async (kind: "test" | "reconnect", name: string): Promise<void> => {
      try {
        const r = await postJson<DevicesPayload & { status?: { reachable?: boolean | null } }>(
          `/api/devices/${kind}`,
          { device: name },
        );
        setDevices(r);
        const reachable = r.status?.reachable;
        const verb = kind === "reconnect" ? "Reconnected to" : "Tested";
        if (reachable === false) toast.error(`${name} is unreachable`);
        else toast.success(`${verb} ${name}`);
      } catch {
        toast.error(`Could not ${kind === "reconnect" ? "reconnect to" : "test"} ${name}`);
      }
    },
    [setDevices],
  );
  const testDevice = useCallback((name: string) => probeAction("test", name), [probeAction]);
  const reconnectDevice = useCallback(
    (name: string) => probeAction("reconnect", name),
    [probeAction],
  );

  // Capabilities. `GET /api/capabilities` is deliberately non-probing — it
  // reports only what has already been learned, so loading this page cannot fan
  // a probe out to every configured router. The Probe button does the real work.
  const [capabilities, setCapabilities] = useState<Record<string, CapabilitiesJson | null>>({});
  const loadCapabilities = useCallback(async () => {
    try {
      const res = await api<CapabilitiesPayload>("/api/capabilities");
      setCapabilities(Object.fromEntries(res.devices.map((d) => [d.device, d.capabilities])));
    } catch {
      /* capabilities are supplementary — never break the devices view */
    }
  }, []);
  useEffect(() => {
    void loadCapabilities();
  }, [loadCapabilities]);

  // Firing-alert count for the nav badge. Polled rather than streamed: alerts
  // change on the order of minutes, and a dedicated socket message type for a
  // single integer is not worth the protocol surface.
  const [firingCount, setFiringCount] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    const poll = async (): Promise<void> => {
      try {
        const res = await api<{ active?: unknown[] }>("/api/alerts");
        if (live) {
          setFiringCount(Array.isArray(res.active) ? res.active.length : null);
          setAlertsAt(Date.now());
        }
      } catch {
        /* alerting may not be configured — the badge simply stays hidden */
      }
    };
    void poll();
    const t = setInterval(() => void poll(), 15_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  const probeCapabilities = useCallback(async (name: string) => {
    const res = await postJson<{
      device?: string;
      capabilities?: CapabilitiesJson;
      error?: string;
    }>("/api/capabilities/refresh", { device: name });
    if (res.error) {
      toast.error(`Capability probe failed: ${res.error}`);
      return;
    }
    if (res.capabilities) {
      setCapabilities((prev) => ({ ...prev, [name]: res.capabilities as CapabilitiesJson }));
      toast.success(`Probed ${name}`);
    }
  }, []);

  // Esc closes the drawer (the What's New modal handles its own Escape key).
  useEffect(() => {
    const h = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        setSelected(null);
        setInspected(null);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const feedStart = feedWindowStart(feedWindow, feedClock);
  const [showVeyr, setShowVeyr] = useState(() => {
    try {
      return localStorage.getItem("mt-feed-show-veyr") === "1";
    } catch {
      return false;
    }
  });
  const journal = useMemo(
    () => (fullFeed && !showVeyr ? withoutVeyr(feed) : feed),
    [feed, fullFeed, showVeyr],
  );
  const visible = useMemo(() => {
    const q = filter.q.trim().toLowerCase();
    return journal
      .filter((e) => {
        if (taskFilter && e.taskId !== taskFilter) return false;
        if (e.ts < feedStart) return false;
        if (filter.tool && e.tool !== filter.tool) return false;
        if (filter.risk && e.risk !== filter.risk) return false;
        if (filter.device && e.device !== filter.device) return false;
        if (filter.status === "ok" && e.isError) return false;
        if (filter.status === "error" && !e.isError) return false;
        if (
          q &&
          !e.id.toLowerCase().includes(q) &&
          !e.tool.toLowerCase().includes(q) &&
          !e.input.toLowerCase().includes(q) &&
          !e.output.toLowerCase().includes(q) &&
          !(e.error ?? "").toLowerCase().includes(q)
        )
          return false;
        return true;
      })
      .sort((a, b) => b.ts - a.ts); // newest first
  }, [journal, filter, feedStart, taskFilter]);
  const hasFilters = Boolean(
    taskFilter ||
    feedWindow !== "all" ||
    filter.tool ||
    filter.risk ||
    filter.device ||
    filter.status ||
    filter.q,
  );

  function clearFeedFilters() {
    setTaskFilter("");
    setSelectedIds(new Set());
    setInspected(null);
    setConfirmingDelete(false);
    setFeedWindow("all");
    setFilter(EMPTY_FILTER);
    if (calls) void navigate({ to: "/feed", replace: true, resetScroll: false });
  }

  // Errors + ok/error split derived from the live `feed` (the same data the
  // table shows), so the panels never disagree with the table. The windowed
  // `/api/stats` only counts events inside its time window, which is why a
  // table error older than the window used to leave "Recent errors" empty.
  const feedErrors = useMemo(() => feed.filter((e) => e.isError), [feed]);
  const feedStatus = useMemo(
    () => ({ ok: feed.length - feedErrors.length, error: feedErrors.length }),
    [feed, feedErrors],
  );

  const openDetail = useCallback(async (e: ToolEvent) => {
    try {
      setSelected(await api<ToolEvent>(`/api/event/${encodeURIComponent(e.id)}`));
    } catch {
      setSelected(e);
    }
  }, []);

  // Live Feed: on wide screens a row opens the side inspector; on narrow ones,
  // where there is no room beside the table, it opens the full drawer.
  const inspect = useCallback(
    async (e: ToolEvent) => {
      if (!window.matchMedia("(min-width: 1024px)").matches) {
        void openDetail(e);
        return;
      }
      setInspected(e);
      try {
        setInspected(await api<ToolEvent>(`/api/event/${encodeURIComponent(e.id)}`));
      } catch {
        // Keep the row's copy; it already has everything the inspector shows.
      }
    },
    [openDetail],
  );

  // The rows actually rendered (the table caps at `feedLimit`) — selection and
  // "select all" operate over exactly these, so the header checkbox always
  // matches what is on screen rather than the whole buffer.
  const shownRows = useMemo(() => visible.slice(0, feedLimit), [visible, feedLimit]);
  const shownIds = useMemo(() => shownRows.map((e) => e.id), [shownRows]);
  const allShownSelected = shownIds.length > 0 && shownIds.every((id) => selectedIds.has(id));
  const someShownSelected = !allShownSelected && shownIds.some((id) => selectedIds.has(id));

  // Range selection: the last row toggled is the "anchor". Holding Shift while
  // toggling another row selects every row between the anchor and it (inclusive).
  // The anchor is tracked by id (not index) so it survives new events prepending
  // to the feed between the two clicks. `shiftHeldRef` is set on the checkbox's
  // pointer-down because Radix's onCheckedChange doesn't carry the mouse event.
  const anchorIdRef = useRef<string | null>(null);
  const shiftHeldRef = useRef(false);
  const selectRow = useCallback(
    (id: string) => {
      const shift = shiftHeldRef.current;
      shiftHeldRef.current = false;
      setSelectedIds((prev) => {
        const next = new Set(prev);
        const anchor = anchorIdRef.current;
        if (shift && anchor && anchor !== id) {
          const a = shownIds.indexOf(anchor);
          const b = shownIds.indexOf(id);
          if (a !== -1 && b !== -1) {
            for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(shownIds[i]);
            return next;
          }
        }
        if (next.has(id)) next.delete(id);
        else next.add(id);
        anchorIdRef.current = id;
        return next;
      });
    },
    [shownIds],
  );

  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const everyShownSelected = shownIds.length > 0 && shownIds.every((id) => next.has(id));
      if (everyShownSelected) for (const id of shownIds) next.delete(id);
      else for (const id of shownIds) next.add(id);
      return next;
    });
  }, [shownIds]);

  const deleteSelected = useCallback(async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    try {
      await deleteEvents({ ids });
      const removed = new Set(ids);
      setFeed((f) => f.filter((e) => !removed.has(e.id)));
      setSelectedIds(new Set());
      toast.success(`Deleted ${ids.length} event${ids.length === 1 ? "" : "s"}`);
    } catch {
      // network/permission error — leave selection intact for a retry
      toast.error("Could not delete the selected events");
    } finally {
      setConfirmingDelete(false);
    }
  }, [selectedIds]);

  // Export the SELECTED rows when any are checked, otherwise every visible row.
  const exportRows = (kind: "csv" | "json"): void => {
    const rows = selectedIds.size ? visible.filter((e) => selectedIds.has(e.id)) : visible;
    if (kind === "json") {
      download("mcp-events.json", JSON.stringify(rows, null, 2), "application/json");
      return;
    }
    const cols = ["ts", "tool", "risk", "device", "durationMs", "isError", "error", "reason"];
    const esc = (v: string): string => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const body = rows
      .map((e) =>
        [
          new Date(e.ts).toISOString(),
          e.tool,
          e.risk,
          e.device ?? "",
          String(e.durationMs),
          String(e.isError),
          e.error ?? "",
          e.reason ?? "",
        ]
          .map(esc)
          .join(","),
      )
      .join("\n");
    download("mcp-events.csv", `${cols.join(",")}\n${body}\n`, "text/csv");
  };

  const mcp = (config?.mcp ?? {}) as Record<string, unknown>;
  const dash = (config?.dashboard ?? {}) as Record<string, unknown>;
  const ssh = (config?.ssh ?? {}) as Record<string, unknown>;
  const attacks = (config?.attacks ?? {}) as Record<string, unknown>;
  const schedules = (config?.schedules ?? {}) as Record<string, unknown>;
  const flows = (config?.flows ?? {}) as Record<string, unknown>;
  // `""` means "no filter"; the Select wrapper maps it onto a Radix-safe sentinel.

  const toggleNavigation = useCallback((): void => {
    if (isMobile) setMobileNavOpen((open) => !open);
    else setSidebarCollapsed(!sidebarCollapsed);
  }, [isMobile, sidebarCollapsed, setSidebarCollapsed]);
  useHotkeys(
    [
      {
        hotkey: { default: "Control+B", alternates: ["Meta+B"] },
        callback: toggleNavigation,
        options: { requireReset: true },
      },
      {
        hotkey: { default: "Control+K", alternates: ["Meta+K"] },
        callback: () => {
          setMobileNavOpen(false);
          setPaletteOpen((open) => !open);
        },
        options: { requireReset: true },
      },
    ],
    { target: window, ignoreInputs: false, ignoreDefaultPrevented: true, stopPropagation: false },
  );
  useEffect(() => rememberRecentPage(view), [view]);
  const paletteActions: PaletteAction[] = [
    isMobile
      ? {
          id: "navigation",
          label: "Open navigation",
          icon: <PanelLeft aria-hidden="true" />,
          shortcut: shortcutLabel("B"),
          run: () => setMobileNavOpen(true),
        }
      : {
          id: "navigation",
          label: sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar",
          icon: <PanelLeft aria-hidden="true" />,
          shortcut: shortcutLabel("B"),
          run: () => setSidebarCollapsed(!sidebarCollapsed),
        },
    {
      id: "theme",
      label: theme.isDark ? "Switch to light mode" : "Switch to dark mode",
      icon: theme.isDark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />,
      run: theme.toggle,
    },
    {
      id: "reload",
      label: "Reload server config",
      icon: <RefreshCw aria-hidden="true" />,
      run: () => void reloadServer(false),
    },
  ];

  const cur = VIEWS.find((v) => v.id === view) ?? VIEWS[0];
  // Every page draws its own Signal header (PageIntro) from its board.
  const group = viewGroup(view);
  const isMonitoring = true;
  const monitorPage: MonitorPageInfo | null = isMonitoring
    ? {
        eyebrow: group.label,
        title: cur.label,
        helpOpen: helpOpen.has(view),
        onToggleHelp: () => toggleHelp(view),
        helpPanel: <HelpPanel view={view} />,
      }
    : null;

  return {
    mobileNavOpen,
    setMobileNavOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    paletteOpen,
    setPaletteOpen,
    isMobile,
    stats,
    meta,
    devices,
    sshPool,
    whatsNew,
    feed,
    paused,
    liveMode,
    lastLiveEvent,
    lastLiveEventAt,
    statsAt,
    poolAt,
    alertsAt,
    selected,
    setSelected,
    rootRef,
    view,
    setView,
    helpOpen,
    toggleHelp,
    refreshDashboard,
    firingCount,
    openDetail,
    toggleNavigation,
    paletteActions,
    cur,
    isMonitoring,
    monitorPage,
    windowMs,
    setWindowMs,
    feedStatus,
    feedErrors,
    setFeedWindow,
    setFilter,
    seed,
    setSeed,
    setConfig,
    setDevices,
    pulses,
    capabilities,
    toggleDevice,
    testDevice,
    reconnectDevice,
    probeCapabilities,
    topology,
    buffers,
    topologyLoading,
    config,
    editingConfig,
    setEditingConfig,
    mcp,
    dash,
    ssh,
    attacks,
    schedules,
    flows,
    feedLimit,
    setFeedLimit,
    setTaskFilter,
    clearFeedFilters,
    setPaused,
    journal,
    selectedIds,
    confirmingDelete,
    deleteSelected,
    setConfirmingDelete,
    exportRows,
    feedLoading,
    visible,
    feedWindow,
    feedClock,
    filter,
    inspect,
    feedPanel,
    hasFilters,
    showVeyr,
    setShowVeyr,
    setSelectedIds,
    setInspected,
    taskFilter,
    shownRows,
    someShownSelected,
    allShownSelected,
    toggleSelectAll,
    selectRow,
    inspected,
    shiftHeldRef,
    lookupOpen,
    setLookupOpen,
  };
}
export const DashboardContext = createContext<ReturnType<typeof useDashboardState> | null>(null);
export function useDashboard() {
  const dashboard = useContext(DashboardContext);
  if (!dashboard) throw new Error("Missing dashboard layout");
  return dashboard;
}

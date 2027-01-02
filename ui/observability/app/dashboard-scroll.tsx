import { useLayoutEffect, useRef } from "react";
import type { ComponentProps } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import type { ViewId } from "../routing/navigation";
import { enterPage } from "./page-entrance";

/** Shared scroll surface for dashboard menus, tabs and portalled dialogs. */
export function PageScrollArea(props: ComponentProps<typeof ScrollArea>) {
  return <ScrollArea type="auto" {...props} />;
}

interface Visit {
  top: number;
  left: number;
  control?: string;
}

// Keep Overview's return position across a reload of a drill-down. Never persist node IDs.
const storageKey = "mt-obs-overview-visits";

function readVisits(): Map<string, Visit> {
  const visits = new Map<string, Visit>();
  try {
    const records = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
    for (const [key, top, left, control] of records.slice(-12)) {
      if (typeof key === "string" && Number.isFinite(top) && Number.isFinite(left)) {
        visits.set(key, {
          top,
          left,
          control: control === "flow-page" || control === "router-page" ? control : undefined,
        });
      }
    }
  } catch {
    // History navigation still works in memory when the browser blocks storage.
  }
  return visits;
}

function saveVisit(key: string, visit: Visit) {
  const visits = readVisits();
  visits.delete(key);
  visits.set(key, visit);
  const records = Array.from(visits, ([id, { top, left, control }]) => [
    id,
    top,
    left,
    control === "flow-page" || control === "router-page" ? control : undefined,
  ]);
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(records.slice(-12)));
  } catch {
    // Storage can be full or disabled.
  }
}

/** Only history navigation restores a scroll position. A fresh route starts at the top. */
export function DashboardMain({
  view,
  route = view,
  historyKey,
  ...props
}: ComponentProps<"main"> & {
  view: ViewId;
  route?: ViewId;
  historyKey?: string;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const visits = useRef(new Map<string, Visit>());
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || !historyKey) return;
    const history = visits.current;
    const saved =
      history.get(historyKey) ?? (view === "overview" ? readVisits().get(historyKey) : undefined);
    let watch: ResizeObserver | undefined;
    let timer: number | undefined;
    function stop() {
      watch?.disconnect();
      window.clearTimeout(timer);
    }
    if (saved) {
      // The detail pane may mount after topology and the selected report arrive.
      const restore = () => {
        element.scrollTop = saved.top;
        element.scrollLeft = saved.left;
        const target = saved.control
          ? element.querySelector<HTMLElement>(`[data-restore="${CSS.escape(saved.control)}"]`)
          : null;
        target?.focus({ preventScroll: true });
        if ((!saved.control || target) && element.scrollTop >= saved.top - 1) stop();
      };
      if (typeof ResizeObserver !== "undefined" && element.firstElementChild) {
        watch = new ResizeObserver(restore);
        watch.observe(element.firstElementChild);
        timer = window.setTimeout(stop, 2500);
      }
      restore();
    }
    const inputs = ["wheel", "pointerdown", "keydown"] as const;
    for (const input of inputs) element.addEventListener(input, stop);
    const remember = () => {
      const visit = history.get(historyKey);
      if (view === "overview" && visit) saveVisit(historyKey, visit);
    };
    window.addEventListener("pagehide", remember);
    return () => {
      stop();
      for (const input of inputs) element.removeEventListener(input, stop);
      window.removeEventListener("pagehide", remember);
      remember();
      if (history.size > 40) history.delete(history.keys().next().value!);
    };
  }, [historyKey, view]);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (element && !element.scrollTop && !element.scrollLeft) return enterPage(element);
  }, [route]);
  return (
    <PageScrollArea
      key={view}
      orientation="both"
      className="shell-page-frame"
      viewportProps={{
        ref: viewport,
        onScroll: ({ currentTarget }) => {
          if (!historyKey) return;
          visits.current.set(historyKey, {
            top: currentTarget.scrollTop,
            left: currentTarget.scrollLeft,
            control: visits.current.get(historyKey)?.control,
          });
        },
        onFocusCapture: ({ currentTarget, target }) => {
          if (!historyKey) return;
          visits.current.set(historyKey, {
            top: currentTarget.scrollTop,
            left: currentTarget.scrollLeft,
            control: target.dataset.restore,
          });
        },
        className: "shell-page-viewport",
        tabIndex: 0,
        role: "region",
        "aria-label": "Page content",
      }}
    >
      <main {...props} />
    </PageScrollArea>
  );
}

/** Keep a bounded panel's scrollbars inside its flex or grid allocation. */
export function PanelScrollArea({
  className,
  orientation = "both",
  ...props
}: ComponentProps<typeof ScrollArea>) {
  return (
    <PageScrollArea
      className={cn("panel-scroll", className)}
      orientation={orientation}
      {...props}
    />
  );
}

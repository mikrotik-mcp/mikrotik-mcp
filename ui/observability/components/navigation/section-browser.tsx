import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement, ReactNode, RefObject } from "react";
import { animate, createScope, stagger } from "animejs";
import { ArrowLeft, ChevronDown, ChevronsDownUp, ChevronsUpDown, Pin, X } from "lucide-react";
import { ScrollArea } from "../ui/scroll-area";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../ui/tooltip";
import { viewGroup, VIEWS } from "../../routing/navigation";
import type { navigationGroups, ViewId } from "../../routing/navigation";

type Group = ReturnType<typeof navigationGroups>[number];
export type SectionPath = { view: ViewId; id: string; pinned?: boolean };

interface Props {
  path: SectionPath;
  change: (path: SectionPath) => void;
  groups: Group[];
  group: Group;
  viewport: RefObject<HTMLDivElement | null>;
  children: ReactNode;
  groupIcon: (id: string) => ReactNode;
  pageRow: (page: Group["items"][number]) => ReactNode;
  instance: string;
  pinCount: number;
  alerts: ReactNode;
}

const dockLabels: Record<string, string> = {
  monitoring: "Monitor",
  network: "Network",
  intelligence: "Atlas",
  fleet: "Fleet",
  governance: "Govern",
  "users-vpn": "Users",
  diagnostics: "Tools",
  security: "Security",
  configuration: "Router",
  recovery: "Backup",
  workspace: "MCP",
};

const rowSelector = ".topic-toggle, .shell-section-pages .shell-nav-link";
const reduceMotion = "(prefers-reduced-motion: reduce)";

/** The section dock previews groups independently of the page open in the dashboard. */
export function SectionBrowser({
  path,
  change,
  group,
  groups,
  viewport,
  children,
  groupIcon,
  pageRow,
  instance,
  pinCount,
  alerts,
}: Props) {
  const { view } = path;
  const mobile = instance === "mobile-nav";
  const active = viewGroup(view);
  const pinned = !!path.pinned && pinCount > 0;
  const hasPins = pinCount > 0;
  const selected = pinned ? "pins" : group.id;
  const preview = !pinned && group.id !== active.id;
  const root = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  const previous = useRef<number | null>(null);
  const [closed, setClosed] = useState<string[]>([]);
  // Keep the indicator mounted for route changes, but always reveal a new destination.
  const [lastView, setLastView] = useState(view);
  if (lastView !== view) {
    setLastView(view);
    setClosed([]);
  }
  const grouped = group.topics.length > 1;
  const panelId = `${instance}-pages`;
  const currentLabel = VIEWS.find((item) => item.id === view)?.label;
  const show = (id: string) => {
    setClosed([]);
    change({ view, id });
    viewport.current?.scrollTo({ top: 0 });
  };
  const returnToPage = () => {
    show(active.id);
    requestAnimationFrame(() =>
      viewport.current
        ?.querySelector<HTMLElement>('.shell-section-pages [aria-current="page"]')
        ?.focus(),
    );
  };
  const showPins = () => {
    if (pinned) return show(group.id);
    change({ view, id: group.id, pinned: true });
    viewport.current?.scrollTo({ top: 0 });
  };

  // Measure the selected button instead of assuming row heights on touch or compact screens.
  useLayoutEffect(() => {
    const rail = dock.current;
    const cursor = indicator.current;
    const chosen = rail?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!rail || !cursor || !chosen || !root.current) return;
    const start = previous.current;
    function place() {
      if (!rail || !cursor || !chosen) return;
      const top = chosen.offsetTop;
      cursor.style.top = `${top}px`;
      cursor.style.height = `${chosen.offsetHeight}px`;
      previous.current = top;
      const scroller = rail.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
      if (!scroller) return;
      if (top < scroller.scrollTop) scroller.scrollTop = top;
      else if (top + chosen.offsetHeight > scroller.scrollTop + scroller.clientHeight)
        scroller.scrollTop = top + chosen.offsetHeight - scroller.clientHeight;
    }
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(rail);
    const scope = createScope({ root: root.current, mediaQueries: { reduceMotion } }).add(
      (self) => {
        if (self?.matches.reduceMotion || start === null) return;
        const delta = start - chosen.offsetTop;
        if (delta) animate(cursor, { y: [delta, 0], duration: 340, ease: "outQuart" });
        const items = root.current?.querySelectorAll(
          pinned ? ".shell-pin-row:nth-child(-n+8) .shell-pin" : ".topic-block, .section-title",
        );
        if (items?.length)
          animate(items, {
            y: [delta > 0 ? -10 : 10, 0],
            opacity: [0, 1],
            duration: 250,
            delay: stagger(20),
            ease: "outQuart",
          });
      },
    );
    return () => {
      observer?.disconnect();
      scope.revert();
    };
  }, [selected, pinned, hasPins]);

  const lastClosed = useRef(closed);
  useLayoutEffect(() => {
    const opened = lastClosed.current.filter((label) => !closed.includes(label));
    lastClosed.current = closed;
    if (!opened.length || !root.current) return;
    const scope = createScope({ root: root.current, mediaQueries: { reduceMotion } }).add(
      (self) => {
        if (self?.matches.reduceMotion) return;
        const rows = Array.from(root.current!.querySelectorAll<HTMLElement>(".topic-block"))
          .filter((block) => opened.includes(block.dataset.topic ?? ""))
          .flatMap((block) => Array.from(block.querySelectorAll(".shell-nav-row")));
        if (rows.length)
          animate(rows, {
            opacity: [0, 1],
            y: [-5, 0],
            ease: "outQuart",
            duration: 185,
            delay: stagger(12),
          });
      },
    );
    return () => scope.revert();
  }, [closed]);

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      target.closest("[data-reordering=true]")
    )
      return;
    const inDock = !!target.closest(".section-dock");
    const focusSelected = () =>
      dock.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    if (event.key === "Escape" && (pinned || preview)) {
      event.preventDefault();
      event.stopPropagation();
      show(active.id);
      dock.current?.querySelector<HTMLElement>(`[data-destination="${active.id}"]`)?.focus();
      return;
    }
    if (target.closest(".shell-pinned")) return;
    if (!inDock && event.key === "ArrowLeft") {
      event.preventDefault();
      const topic = target
        .closest(".topic-block")
        ?.querySelector<HTMLButtonElement>(".topic-toggle");
      if (topic && topic !== target) topic.focus();
      else focusSelected();
      return;
    }
    if (event.key === "ArrowRight") {
      if (inDock) {
        event.preventDefault();
        if (target.getAttribute("aria-pressed") !== "true") target.click();
        requestAnimationFrame(() =>
          viewport.current?.querySelector<HTMLElement>(`${rowSelector}, .shell-pin`)?.focus(),
        );
      } else if (target.matches(".topic-toggle")) {
        event.preventDefault();
        if (target.getAttribute("aria-expanded") === "false") target.click();
        requestAnimationFrame(() => target.parentElement?.querySelector<HTMLElement>("a")?.focus());
      }
      return;
    }
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const rows = [
      ...(root.current?.querySelectorAll<HTMLElement>(
        inDock ? ".section-dock button" : rowSelector,
      ) ?? []),
    ];
    if (!rows.length) return;
    const i = rows.indexOf(target);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? rows.length - 1
          : event.key === "ArrowDown"
            ? (i + 1) % rows.length
            : i <= 0
              ? rows.length - 1
              : i - 1;
    event.preventDefault();
    rows[next]?.focus();
  };
  const withHint = (key: string, label: string, detail: string, button: ReactElement) =>
    mobile ? (
      button
    ) : (
      <Tooltip key={key}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent
          className="shell-rail-tooltip"
          side="right"
          sideOffset={12}
          collisionPadding={10}
        >
          <strong>{label}</strong>
          <span>{detail}</span>
        </TooltipContent>
      </Tooltip>
    );
  return (
    <div className="route-browser" ref={root} onKeyDown={keys}>
      <ScrollArea className="dock-scroll">
        <div className="section-dock" ref={dock} role="group" aria-label="Sections">
          <span ref={indicator} className="dock-cursor" aria-hidden="true" />
          <TooltipProvider delayDuration={270} skipDelayDuration={450}>
            {pinCount > 0 &&
              withHint(
                "pins",
                "Pinned pages",
                "Drag to reorder your shortcuts",
                <button
                  key="pins"
                  type="button"
                  className="dock-pins"
                  onClick={showPins}
                  aria-label={`Pinned pages (${pinCount})`}
                  aria-pressed={pinned}
                  aria-controls={panelId}
                >
                  <Pin aria-hidden="true" /> {mobile && "Pinned"}
                </button>,
              )}
            {groups.map((item) =>
              withHint(
                item.id,
                item.label,
                item.description,
                <button
                  type="button"
                  key={item.id}
                  data-destination={item.id}
                  aria-label={item.label}
                  aria-controls={panelId}
                  aria-pressed={selected === item.id}
                  onClick={() => show(item.id)}
                >
                  {groupIcon(item.id)}
                  {mobile && (dockLabels[item.id] ?? item.label)}
                  {item.id === active.id && selected !== active.id && <i aria-hidden="true" />}
                </button>,
              ),
            )}
          </TooltipProvider>
        </div>
      </ScrollArea>
      <div className="route-content" id={panelId}>
        <div className="section-title">
          <strong aria-live="polite">{pinned ? "Pinned" : group.label}</strong>
          {alerts}
          {pinned ? (
            <button type="button" aria-label="Close pinned pages" onClick={showPins}>
              <X />
            </button>
          ) : (
            grouped && (
              <button
                type="button"
                aria-label={closed.length ? "Expand all topics" : "Collapse all topics"}
                title={closed.length ? "Expand all topics" : "Collapse all topics"}
                onClick={() => setClosed(closed.length ? [] : group.topics.map((t) => t.label))}
              >
                {closed.length ? <ChevronsUpDown /> : <ChevronsDownUp />}
              </button>
            )
          )}
        </div>
        {(preview || pinned) && (
          <button type="button" className="route-return" onClick={returnToPage}>
            <ArrowLeft aria-hidden="true" /> Back to {currentLabel}
          </button>
        )}
        <ScrollArea className="shell-nav-scroll" viewportProps={{ ref: viewport }}>
          <div className="sb-scroll">
            {mobile && (
              <p className="mobile-pin-help">
                {pinned
                  ? "Reorder pins to change your first three shortcuts."
                  : "Pin pages to add them to the bottom bar."}
              </p>
            )}
            {!pinned && (
              <section className="shell-nav-group shell-section-pages" aria-label={group.label}>
                {group.topics.map((topic, i) => {
                  const open = !closed.includes(topic.label);
                  const id = `${instance}-topic-${i}`;
                  return (
                    <div key={topic.label} className="topic-block" data-topic={topic.label}>
                      {grouped && (
                        <button
                          type="button"
                          className="topic-toggle"
                          aria-expanded={open}
                          aria-controls={id}
                          onClick={() =>
                            setClosed((old) =>
                              open
                                ? [...old, topic.label]
                                : old.filter((label) => label !== topic.label),
                            )
                          }
                        >
                          {topic.label}
                          <span className="topic-rule" />
                          {!open && <span className="topic-size">{topic.views.length}</span>}
                          <ChevronDown aria-hidden="true" />
                        </button>
                      )}
                      <div id={id} className="nav" hidden={!open}>
                        {open &&
                          group.items
                            .filter((item) => topic.views.includes(item.id))
                            .map((item) => pageRow(item))}
                      </div>
                    </div>
                  );
                })}
              </section>
            )}
            {children}
          </div>
        </ScrollArea>
      </div>
    </div>
  );
}

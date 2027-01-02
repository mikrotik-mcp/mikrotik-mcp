import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { CornerDownLeft, Search } from "lucide-react";
import { animate, createScope, spring } from "animejs";
import { navigationGroups, viewGroup, VIEWS } from "../../routing/navigation";
import type { ViewId } from "../../routing/navigation";
import { readRecentPages } from "../../routing/recent-pages";
import { motionAllowed, REDUCE_MOTION, shortcutLabel } from "../../app/dashboard-shell";
import { PageScrollArea } from "../../app/dashboard-scroll";
import { PalettePreview } from "./palette-preview";
import type { PreviewData } from "./palette-preview";
import { parseLocalQuery } from "./palette-query";

export interface PaletteAction {
  id: string;
  label: string;
  icon: ReactNode;
  shortcut?: string;
  run: () => void;
}

type Row =
  | { key: string; kind: "page" | "recent"; view: ViewId; section: string }
  | { key: string; kind: "action"; action: PaletteAction; section: string };

function words(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** Wraps every searched word found in `text` in <mark>. */
function highlight(text: string, terms: string[]): ReactNode {
  if (!terms.length) return text;
  const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = text.split(new RegExp(`(${escaped.join("|")})`, "gi"));
  return parts.map((part, index) =>
    terms.includes(part.toLowerCase()) ? (
      <mark key={index}>{part}</mark>
    ) : (
      <Fragment key={index}>{part}</Fragment>
    ),
  );
}

function sentence(sub: string): string {
  return /^[A-Z][a-z]/.test(sub) ? sub[0].toLowerCase() + sub.slice(1) : sub;
}

/** Ctrl/⌘ K: jump to any page or run one of a few shell actions. */
export function CommandPalette({
  devices,
  stats,
  open,
  onOpenChange,
  onNavigate,
  renderIcon,
  actions,
}: PreviewData & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigate: (view: ViewId) => void;
  renderIcon: (view: ViewId) => ReactNode;
  actions: PaletteAction[];
}): ReactNode {
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <PaletteDialog
      devices={devices}
      stats={stats}
      onClose={() => onOpenChange(false)}
      onNavigate={onNavigate}
      renderIcon={renderIcon}
      actions={actions}
    />,
    document.body,
  );
}

function PaletteDialog({
  devices,
  stats,
  onClose,
  onNavigate,
  renderIcon,
  actions,
}: PreviewData & {
  onClose: () => void;
  onNavigate: (view: ViewId) => void;
  renderIcon: (view: ViewId) => ReactNode;
  actions: PaletteAction[];
}): ReactNode {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [recent] = useState(() => readRecentPages());
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const highlightRef = useRef<HTMLSpanElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const terms = words(query);
  const local = useMemo(() => parseLocalQuery(query), [query]);

  const pages = useMemo(() => navigationGroups(query).flatMap((group) => group.items), [query]);
  const rows: Row[] = useMemo(
    () =>
      local
        ? []
        : [
            ...pages.map((page) => ({
              key: `page-${page.id}`,
              kind: "page" as const,
              view: page.id,
              section: "Pages",
            })),
            ...recent.map((id) => ({
              key: `recent-${id}`,
              kind: "recent" as const,
              view: id,
              section: "Recent",
            })),
            ...actions.map((action) => ({
              key: `action-${action.id}`,
              kind: "action" as const,
              action,
              section: "Actions",
            })),
          ],
    [pages, recent, actions, local],
  );
  const current = Math.min(active, rows.length - 1);

  // Focus goes back where it came from when the palette closes.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    inputRef.current?.focus({ preventScroll: true });
    return () => opener?.focus?.({ preventScroll: true });
  }, []);

  // Scrim fades in, the palette scales up from 0.98.
  useEffect(() => {
    const scope = createScope({ root: rootRef, mediaQueries: { reduceMotion: REDUCE_MOTION } }).add(
      (self) => {
        if (self?.matches.reduceMotion || document.documentElement.dataset.motion === "minimal")
          return;
        animate(".shell-scrim", { opacity: [0, 1], duration: 160, ease: "outQuad" });
        animate(".pal", { opacity: [0, 1], scale: [0.98, 1], duration: 180, ease: "outQuart" });
      },
    );
    return () => scope.revert();
  }, []);

  // The selected row's highlight slides between results.
  const placed = useRef(false);
  useLayoutEffect(() => {
    const list = listRef.current;
    const marker = highlightRef.current;
    const row = list?.querySelector<HTMLElement>(`[data-index="${current}"]`);
    if (!list || !marker) return;
    if (!row) {
      marker.style.opacity = "0";
      if (viewportRef.current) viewportRef.current.scrollTop = 0;
      return;
    }
    marker.style.opacity = "1";
    marker.style.height = `${row.offsetHeight}px`;
    const viewport = viewportRef.current ?? list;
    const top = row.offsetTop + (list.previousElementSibling?.clientHeight ?? 0);
    if (current === 0) viewport.scrollTop = 0;
    else if (top < viewport.scrollTop) viewport.scrollTop = top - 8;
    else if (top + row.offsetHeight > viewport.scrollTop + viewport.clientHeight)
      viewport.scrollTop = top + row.offsetHeight - viewport.clientHeight + 8;
    if (
      !placed.current ||
      !motionAllowed() ||
      document.documentElement.dataset.motion === "minimal"
    ) {
      placed.current = true;
      marker.style.transform = `translateY(${row.offsetTop}px)`;
      return;
    }
    animate(marker, { y: row.offsetTop, ease: spring({ bounce: 0.1, duration: 200 }) });
  }, [current, rows]);

  const run = (row: Row | undefined, newTab = false): void => {
    if (!row) return;
    if (row.kind === "action") {
      onClose();
      row.action.run();
      return;
    }
    if (newTab) {
      window.open(`#${row.view}`, "_blank", "noopener");
      return;
    }
    onClose();
    onNavigate(row.view);
  };

  let previousSection = "";
  return (
    <div ref={rootRef} className="shell-palette-root">
      <div className="shell-scrim" aria-hidden="true" onClick={onClose} />
      <div
        className="pal"
        role="dialog"
        aria-modal="true"
        aria-label="Search pages and actions"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          } else if (event.key === "Tab") {
            const stops = event.currentTarget.querySelectorAll<HTMLElement>(
              "input,button:not(:disabled)",
            );
            const first = stops[0],
              last = stops[stops.length - 1];
            if (event.target === (event.shiftKey ? first : last)) {
              event.preventDefault();
              (event.shiftKey ? last : first)?.focus();
            }
          }
        }}
      >
        <div className="pal-in">
          <Search aria-hidden="true" />
          {/* kit-exempt: command palette combobox search, drives the result list keys */}
          <input
            ref={inputRef}
            role="combobox"
            aria-label="Search pages and actions"
            aria-expanded={!local}
            aria-controls="shell-palette-list"
            aria-autocomplete="list"
            aria-activedescendant={rows[current] ? `shell-palette-${rows[current].key}` : undefined}
            placeholder="Search pages, actions or CPU > 70%…"
            name="dashboard-search"
            maxLength={180}
            value={query}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || local) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                if (!rows.length) return;
                const step = event.key === "ArrowDown" ? 1 : -1;
                setActive((current + step + rows.length) % rows.length);
              } else if (event.key === "Enter") {
                event.preventDefault();
                run(rows[current], event.ctrlKey || event.metaKey);
              }
            }}
          />
          <kbd className="kbd2">Esc</kbd>
        </div>
        <PageScrollArea className="shell-palette-scroll" viewportProps={{ ref: viewportRef }}>
          {(local || !terms.length) && (
            <PalettePreview
              devices={devices}
              stats={stats}
              local={local}
              change={(s) => {
                setQuery(s);
                setActive(0);
                inputRef.current?.focus({ preventScroll: true });
              }}
            />
          )}
          <div
            ref={listRef}
            id="shell-palette-list"
            className="pal-g"
            role="listbox"
            hidden={!!local}
            style={local ? { display: "none" } : undefined}
          >
            <span ref={highlightRef} className="pal-hl" aria-hidden="true" />
            {!local && pages.length === 0 && (
              <div className="shell-nav-empty" role="status">
                <strong>No matching pages</strong>
                <span>Try “flows”, “backup” or “router”.</span>
              </div>
            )}
            {rows.map((row, index) => {
              const heading = row.section !== previousSection;
              previousSection = row.section;
              const selected = index === current;
              const page =
                row.kind === "action" ? null : VIEWS.find((item) => item.id === row.view)!;
              return (
                <Fragment key={row.key}>
                  {heading && (
                    <span className="label" role="presentation" data-first={index === 0}>
                      {row.section}
                    </span>
                  )}
                  <div
                    id={`shell-palette-${row.key}`}
                    className={selected ? "pal-r on" : "pal-r"}
                    role="option"
                    aria-selected={selected}
                    data-index={index}
                    onMouseMove={() => {
                      if (!selected) setActive(index);
                    }}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={(event) => run(row, event.ctrlKey || event.metaKey)}
                  >
                    {row.kind === "action" ? row.action.icon : renderIcon(row.view)}
                    <span className="pal-t">
                      {row.kind === "action"
                        ? row.action.label
                        : highlight(page!.label, row.kind === "page" ? terms : [])}
                    </span>
                    {page && (
                      <span className="sub">
                        {row.kind === "page"
                          ? highlight(`${viewGroup(page.id).label} · ${sentence(page.sub)}`, terms)
                          : viewGroup(page.id).label}
                      </span>
                    )}
                    <span className="r">
                      {row.kind === "action"
                        ? row.action.shortcut && <kbd className="kbd2">{row.action.shortcut}</kbd>
                        : selected && (
                            <>
                              <CornerDownLeft aria-hidden="true" />
                              Open
                            </>
                          )}
                    </span>
                  </div>
                </Fragment>
              );
            })}
          </div>
        </PageScrollArea>
        {local ? (
          <div className="pal-f">
            Edit your query to update this preview. No router commands run.
          </div>
        ) : (
          <div className="pal-f" aria-hidden="true">
            <span>
              <kbd className="kbd2">↑</kbd>
              <kbd className="kbd2">↓</kbd>
              move
            </span>
            <span>
              <kbd className="kbd2">↵</kbd>
              open
            </span>
            <span>
              <kbd className="kbd2">{shortcutLabel("↵")}</kbd>
              new tab
            </span>
            <span className="pal-count">
              {terms.length
                ? `${pages.length} ${pages.length === 1 ? "page matches" : "pages match"}`
                : `${pages.length} pages`}
            </span>
          </div>
        )}
        <span className="sr-only" role="status" aria-live="polite">
          {!local && terms.length
            ? `${pages.length} ${pages.length === 1 ? "page" : "pages"} found`
            : ""}
        </span>
      </div>
    </div>
  );
}

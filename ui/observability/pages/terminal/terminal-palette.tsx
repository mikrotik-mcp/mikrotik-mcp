/**
 * Command palette (Ctrl+Shift+P): every action of the terminal page in one
 * searchable list, for work without the mouse.
 */
import { PanelScrollArea } from "../../app/dashboard-scroll";
import { CircleHelp, Search, SquareTerminal, Wrench } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Kbd } from "../../kit";
import { popIn } from "../../kit/motion";
import { paneRegistry, terminalApi, workspace } from "./terminal-lib";

export interface PaletteAction {
  id: string;
  /** What the action does, e.g. "Open a shell on home-ax3". */
  label: string;
  /** The heading it is listed under: Open, Panes, Favourites, … */
  group: string;
  icon?: ReactNode;
  run: () => void;
}

/** Actions whose label or group holds every word of the query, in any order. */
export function filterActions(actions: PaletteAction[], query: string): PaletteAction[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return actions;
  return actions.filter((action) => {
    const text = `${action.label} ${action.group}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export function CommandPalette({
  actions,
  onClose,
}: {
  actions: PaletteAction[];
  onClose: () => void;
}): ReactNode {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const listId = useId();
  // "?" starts a question: known commands and MCP tools whose words match it.
  const asking = query.startsWith("?");
  const [answers, setAnswers] = useState<PaletteAction[]>([]);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (card.current) return popIn(card.current, card.current.querySelectorAll(".term-pal-i"));
  }, []);
  useEffect(() => {
    const question = query.slice(1).trim();
    if (!asking || question.length < 3) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      terminalApi
        .suggest(question, abort.signal)
        .then((found) => {
          if (abort.signal.aborted) return;
          setNotice(
            !found.commands.length && !found.tools.length
              ? "No suggestions. Try different words."
              : "",
          );
          setAnswers([
            ...found.commands.map((command) => ({
              id: `cmd:${command}`,
              label: command,
              group: "Put in the input",
              icon: <SquareTerminal size={14} />,
              run: () =>
                (paneRegistry.get(workspace.activePane) ?? paneRegistry.all()[0])?.insert(command),
            })),
            ...found.tools.map((tool) => ({
              id: `tool:${tool.name}`,
              label: `${tool.title} (${tool.name})`,
              group: "MCP tool · copy name",
              icon: <Wrench size={14} />,
              run: () => void navigator.clipboard.writeText(tool.name),
            })),
          ]);
        })
        .catch(() => {
          if (!abort.signal.aborted)
            setNotice("Suggestions unavailable. Edit the question to try again.");
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query, asking]);
  const shown = useMemo(
    () => (asking ? answers : filterActions(actions, query).slice(0, 60)),
    [actions, query, asking, answers],
  );
  const options = shown.length + Number(!asking);
  const marked = Math.min(index, Math.max(0, options - 1));
  // Listed under their group headings, in the order the groups first appear.
  const grouped = useMemo(() => {
    const byGroup = new Map<string, { action: PaletteAction; at: number }[]>();
    shown.forEach((action, at) =>
      byGroup.set(action.group, [...(byGroup.get(action.group) ?? []), { action, at }]),
    );
    return [...byGroup];
  }, [shown]);

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [marked, shown]);

  const choose = (action: PaletteAction | undefined): void => {
    if (!action) return;
    onClose();
    action.run();
  };
  const ask = () => {
    setQuery("? ");
    setNotice("");
    setIndex(0);
    field.current?.focus();
  };

  return (
    <div
      className="term-modal term-pal-back"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="term-pal" ref={card}>
        <label className="term-pal-in">
          <Search size={15} />
          {/* kit-exempt: command palette search, drives the result list keys */}
          <input
            ref={field}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the palette opens on a key press
            autoFocus
            value={query}
            placeholder="Type an action, a router or a favourite…"
            role="combobox"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded="true"
            aria-activedescendant={options ? `${listId}-${marked}` : undefined}
            autoComplete="off"
            spellCheck={false}
            aria-label="Search actions"
            onChange={(event) => {
              const next = event.target.value;
              setQuery(next);
              setNotice(
                next.startsWith("?") && next.slice(1).trim().length >= 3
                  ? "Looking for matching commands and tools…"
                  : "",
              );
              setAnswers([]);
              setIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") onClose();
              else if (event.key === "Enter") {
                event.preventDefault();
                if (!asking && marked === shown.length) ask();
                else choose(shown[marked]);
              } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const size = options || 1;
                setIndex((marked + (event.key === "ArrowDown" ? 1 : -1) + size) % size);
              }
            }}
          />
          <Kbd>Esc</Kbd>
        </label>
        <PanelScrollArea className="max-h-[min(420px,60vh)]">
          <div ref={list} id={listId} role="listbox" aria-label="Actions" className="term-pal-list">
            {shown.length === 0 && (
              <p className="term-pal-empty" role="status">
                {notice ||
                  (asking
                    ? "Type what you want to do. Matching is by words: earlier commands, favourites and MCP tools."
                    : "No action matches.")}
              </p>
            )}
            {grouped.map(([group, items]) => (
              <div key={group} role="group" aria-label={group}>
                <div className="term-pal-g">{group}</div>
                {items.map(({ action, at }) => (
                  <div
                    key={action.id}
                    id={`${listId}-${at}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={at === marked}
                    className="term-pal-i"
                    onMouseEnter={() => setIndex(at)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choose(action)}
                  >
                    {action.icon}
                    <span className="t">{action.label}</span>
                    {at === marked && <span className="m">↵</span>}
                  </div>
                ))}
              </div>
            ))}
            {!asking && (
              <>
                <div className="term-pal-g">Ask</div>
                <div
                  id={`${listId}-${shown.length}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={marked === shown.length}
                  className="term-pal-i"
                  onMouseEnter={() => setIndex(shown.length)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={ask}
                >
                  <CircleHelp size={14} />
                  <span className="t">Type ? and a question: “? show wifi clients”</span>
                  <span className="m">router commands and MCP tools</span>
                </div>
              </>
            )}
          </div>
        </PanelScrollArea>
      </div>
    </div>
  );
}

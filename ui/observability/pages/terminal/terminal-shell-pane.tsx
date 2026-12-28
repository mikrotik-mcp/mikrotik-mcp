/**
 * Interactive shell pane: a real RouterOS console (xterm.js over one SSH PTY),
 * for what the block terminal cannot do — entering a menu, y/n prompts, live
 * monitors, the built-in editor.
 */
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { IDockviewPanelProps } from "dockview-react";
import { ArrowLeft, LogOut, PanelsTopLeft, RotateCw, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { withToken } from "../../services/api";
import { Led } from "../../kit";
import { shellLineView, followTheme, xtermFont, xtermTheme } from "./terminal-xterm";

type Link = "connecting" | "online" | "closed";
function shellView(term: Terminal) {
  const b = term.buffer.active;
  const row = b.type === "alternate" ? term.rows - 1 : b.cursorY;
  return shellLineView(b.type, b.getLine(b.baseY + row)?.translateToString(true) ?? "");
}

const TOKEN = new URLSearchParams(location.search).get("token") ?? "";
const post = (path: string, body: unknown, signal?: AbortSignal): Promise<Response> =>
  fetch(withToken(path), {
    method: "POST",
    signal,
    headers: {
      "content-type": "application/json",
      ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}),
    },
    body: JSON.stringify(body),
  });

export function ShellPane(
  props: IDockviewPanelProps<{ device: string; color?: string }>,
): ReactNode {
  const device = props.params.device;
  const host = useRef<HTMLDivElement>(null);
  const [link, setLink] = useState<Link>("connecting");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [size, setSize] = useState("");
  const terminal = useRef<Terminal | null>(null);
  const [view, setView] = useState<ReturnType<typeof shellView>>("busy");
  const shortcut = (key: string) => {
    const term = terminal.current;
    if (!term || view === "busy" || shellView(term) !== view) return;
    term.input(key);
    term.focus();
  };

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    setLink("connecting");
    setError("");
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: xtermFont(element),
      fontSize: 12.5,
      lineHeight: 1.2,
      scrollback: 5000,
      theme: xtermTheme(element),
    });
    const unfollow = followTheme(term, element);
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(element);
    terminal.current = term;
    setView("busy");
    const parsed = term.onWriteParsed(() => setView(shellView(term)));
    fit.fit();
    const abort = new AbortController();
    let id = "";
    // Keys are sent one request after another, so they arrive in order.
    let queue: Promise<unknown> = Promise.resolve();
    const send = (path: string, body: Record<string, unknown>): void => {
      queue = queue.then(() => (id ? post(path, { id, ...body }).catch(() => {}) : undefined));
    };
    const typing = term.onData((data) => send("/api/terminal/shell/input", { data }));
    const resizing = term.onResize(({ cols, rows }) => {
      setSize(`${cols}×${rows}`);
      send("/api/terminal/shell/resize", { cols, rows });
    });
    const observer = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        /* the pane is hidden: fit again when it is shown */
      }
    });
    observer.observe(element);

    void (async () => {
      try {
        const res = await post(
          "/api/terminal/shell/open",
          { device, cols: term.cols, rows: term.rows },
          abort.signal,
        );
        if (!res.ok || !res.body) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `HTTP ${res.status}`);
        }
        id = res.headers.get("x-shell-id") ?? "";
        setLink("online");
        setSize(`${term.cols}×${term.rows}`);
        term.focus();
        const reader = res.body.getReader();
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          term.write(chunk.value);
        }
        setLink("closed");
      } catch (e) {
        if (abort.signal.aborted) return;
        setError(e instanceof Error ? e.message : String(e));
        setLink("closed");
      }
    })();

    return () => {
      // Aborting the stream closes the session on the server.
      abort.abort();
      unfollow();
      observer.disconnect();
      typing.dispose();
      resizing.dispose();
      parsed.dispose();
      terminal.current = null;
      term.dispose();
    };
  }, [device, attempt]);

  return (
    <section
      className="term-pane term-shell"
      data-link={link}
      data-pane-color={props.params.color || undefined}
    >
      <header className="term-st">
        <span className="term-link" data-link={link === "closed" ? "reconnecting" : link}>
          <Led tone={link === "online" ? "ok" : link === "connecting" ? "warn" : "bad"} />
          <b>
            {link === "online" && "interactive shell"}
            {link === "connecting" && "opening shell…"}
            {link === "closed" && "session closed"}
          </b>
        </span>
        <span className="term-st-id">{device}</span>
        {size && <span className="term-shell-size">{size}</span>}
        <span
          className="term-st-rec"
          title="What the router prints is recorded (toolbar: Recordings). Typed keys are not."
        >
          ● output recorded
        </span>
        <span className="sp" />
        {link === "online" && (
          <>
            <button
              type="button"
              className="term-ib"
              disabled={view === "busy"}
              aria-label="Next task"
              title="Next task (/task next, Ctrl+T)"
              onClick={() => shortcut("\x14")}
            >
              <PanelsTopLeft size={14} />
            </button>
            {view === "task" ? (
              <button
                type="button"
                className="term-ib"
                aria-label="Back to prompt"
                title="Back to prompt (B)"
                onClick={() => shortcut("b")}
              >
                <ArrowLeft size={14} />
              </button>
            ) : (
              <button
                type="button"
                className="term-ib"
                disabled={view !== "prompt"}
                aria-label="Prepare quit"
                title="Type /quit here. Press Enter to close this shell."
                onClick={() => shortcut("/quit")}
              >
                <LogOut size={14} />
              </button>
            )}
          </>
        )}
        <button
          type="button"
          className="term-ib"
          onClick={() => setAttempt((n) => n + 1)}
          aria-label={link === "closed" ? "Reconnect" : "Restart"}
          title={link === "closed" ? "Open a new session" : "Close this session and open a new one"}
        >
          <RotateCw size={14} />
        </button>
      </header>
      {error && (
        <div className="term-banner">
          <TriangleAlert size={13} /> {error}
        </div>
      )}
      <div className="term-shell-host" ref={host} />
    </section>
  );
}

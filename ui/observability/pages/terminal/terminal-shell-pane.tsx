/**
 * Interactive shell pane: a real RouterOS console (xterm.js over one SSH PTY),
 * for what the block terminal cannot do — entering a menu, y/n prompts, live
 * monitors, the built-in editor.
 */
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { IDockviewPanelProps } from "dockview-react";
import { ArrowLeft, KeyRound, LogOut, PanelsTopLeft, RotateCw, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { PanelScrollArea } from "../../app/dashboard-scroll";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverDescription,
} from "../../components/ui/popover";
import { withToken } from "../../services/api";
import type { TextInputProps } from "../../kit";
import { Led, TextInput } from "../../kit";
import { shellLineView, followTheme, xtermFont, xtermTheme } from "./terminal-xterm";

const grantHint = "Check the destination fields and current shell view.";
type ClientCommand = "/system telnet" | "/tool mac-telnet";
type Target = Record<string, string | number>;
type Link = "connecting" | "online" | "closed";
/** Keep the typed port intact so an invalid destination cannot silently change on blur. */
function TargetInput(
  props: Pick<TextInputProps, "name" | "placeholder" | "required" | "inputMode" | "pattern">,
) {
  const [value, setValue] = useState("");
  return <TextInput {...props} value={value} onChange={setValue} />;
}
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
  const grant =
    useRef<(command: "/task next" | "/quit" | ClientCommand, target?: Target) => Promise<void>>(
      undefined,
    );
  const [client, setClient] = useState<ClientCommand>();
  const [permission, setPermission] = useState<{ command: string; token: string }>();
  const [grantError, setGrantError] = useState("");
  useEffect(() => {
    if (!permission) return;
    const expiry = setTimeout(() => setPermission(undefined), 60_000);
    return () => clearTimeout(expiry);
  }, [permission]);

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
    let outputBytes = 0;
    let pendingInput = false;
    let revision = 0;
    const invalidate = () => {
      revision++;
      setPermission(undefined);
    };
    grant.current = async (command, target) => {
      invalidate();
      setGrantError("");
      const current = revision;
      await queue;
      const screen = shellView(term);
      if (
        current !== revision ||
        pendingInput ||
        !id ||
        screen === "busy" ||
        (command !== "/task next" && screen !== "prompt")
      ) {
        setGrantError(grantHint);
        return;
      }
      try {
        const res = await post(
          "/api/terminal/shell/grant",
          { id, command, outputBytes, target },
          abort.signal,
        );
        const data = (await res.json()) as { token?: string; error?: string };
        if (!res.ok || !data.token || current !== revision) setGrantError(data.error || grantHint);
        else {
          const label = [
            command,
            ...Object.entries(target ?? {}).map(([k, v]) => `${k}=${v}`),
          ].join(" ");
          setPermission({ command: label, token: data.token });
          setClient(undefined);
        }
      } catch {
        if (!abort.signal.aborted) setGrantError(grantHint);
      }
    };
    const typing = term.onData((data) => {
      invalidate();
      pendingInput = true;
      send("/api/terminal/shell/input", { data });
    });
    const resizing = term.onResize(({ cols, rows }) => {
      invalidate();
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
          invalidate();
          const size = chunk.value.byteLength;
          term.write(chunk.value, () => {
            outputBytes += size;
            pendingInput = false;
          });
        }
        setLink("closed");
      } catch (e) {
        if (abort.signal.aborted) return;
        setError(e instanceof Error ? e.message : String(e));
        setLink("closed");
      }
    })();

    return () => {
      grant.current = undefined;
      invalidate();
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
            <Popover
              onOpenChange={() => {
                setGrantError("");
                setClient(undefined);
              }}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="term-ib"
                  aria-label="Shell controls"
                  title="Allow one MCP shell action"
                  disabled={view === "busy"}
                >
                  <KeyRound size={14} />
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80 max-w-[calc(100vw-16px)]">
                <PanelScrollArea className="max-h-[calc(var(--radix-popover-content-available-height)-32px)]">
                  <div className="grid gap-3">
                    <PopoverHeader>
                      <PopoverTitle>Allow one MCP action</PopoverTitle>
                      <PopoverDescription>
                        {client
                          ? `Connect from ${device} on a trusted network. Sign in here, never through MCP.`
                          : `Choose what MCP can do in this pane on ${device}. Quit sends Enter and closes this session.`}
                      </PopoverDescription>
                    </PopoverHeader>
                    {client ? (
                      <form
                        key={client}
                        className="grid gap-2 text-xs"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const target: Target = {};
                          for (const [key, value] of new FormData(event.currentTarget)) {
                            if (typeof value === "string" && value)
                              target[key] = key === "port" ? Number(value) : value;
                          }
                          void grant.current?.(client, target);
                        }}
                      >
                        {client === "/system telnet" ? (
                          <>
                            <label>
                              IP address
                              <TargetInput
                                name="address"
                                required
                                placeholder="IPv4 or IPv6%interface"
                              />
                            </label>
                            <div className="grid grid-cols-2 gap-2">
                              <label>
                                TCP port
                                <TargetInput
                                  name="port"
                                  inputMode="numeric"
                                  pattern="[0-9]{1,5}"
                                  placeholder="23"
                                />
                              </label>
                              <label>
                                VRF
                                <TargetInput name="vrf" placeholder="Default" />
                              </label>
                            </div>
                            <span>Telnet sends unencrypted traffic.</span>
                          </>
                        ) : (
                          <>
                            <label>
                              Destination MAC
                              <TargetInput name="host" required placeholder="02:00:00:00:00:01" />
                            </label>
                            <label>
                              Interface or list
                              <TargetInput name="interface" placeholder="All interfaces" />
                            </label>
                            <span>
                              Choosing an interface requires RouterOS 7.22+. Leaving this blank
                              sends connection attempts on every interface.
                            </span>
                          </>
                        )}
                        <div className="flex gap-2">
                          <Button type="submit" size="sm" disabled={view !== "prompt"}>
                            {client === "/system telnet" ? "Allow Telnet" : "Allow MAC Telnet"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setClient(undefined);
                              setGrantError("");
                            }}
                          >
                            Back
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        <Button size="sm" onClick={() => void grant.current?.("/task next")}>
                          Allow next task
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={view !== "prompt"}
                          onClick={() => void grant.current?.("/quit")}
                        >
                          Allow quit
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={view !== "prompt"}
                          onClick={() => setClient("/system telnet")}
                        >
                          Telnet…
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={view !== "prompt"}
                          onClick={() => setClient("/tool mac-telnet")}
                        >
                          MAC Telnet…
                        </Button>
                      </div>
                    )}
                    {!client && permission && (
                      <div className="grid gap-2 text-xs">
                        <label className="break-all">
                          Token for {permission.command}
                          <Input
                            className="mt-1 font-mono"
                            readOnly
                            value={permission.token}
                            onFocus={(e) => e.currentTarget.select()}
                          />
                        </label>
                        <span>
                          Use with control_routeros_shell within 60 seconds. Typing, resizing or new
                          output cancels it.
                        </span>
                      </div>
                    )}
                    {grantError && (
                      <p role="alert" className="text-sm">
                        {grantError}
                      </p>
                    )}
                  </div>
                </PanelScrollArea>
              </PopoverContent>
            </Popover>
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

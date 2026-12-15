/**
 * Live Feed pieces from the Live Feed boards: the "Live" heading with its LED,
 * the status line, the phone filter toggle and the
 * phone call list. main.tsx keeps the feed state and the table.
 */
import { useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { ListFilter } from "lucide-react";
import { num } from "./format";
import { formatMs, MonitorButton, RiskBadge, StatusDot } from "./monitoring-ui";
import type { ToolEvent } from "./types";
import "./live-feed.css";

const PHONE = "(max-width: 639px)";

function subscribePhone(onChange: () => void): () => void {
  const mq = window.matchMedia(PHONE);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** True at phone width (639px and under), where the phone board applies. */
export function usePhone(): boolean {
  return useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia(PHONE).matches,
    () => false,
  );
}

/** Renders `phone` at phone width and `children` everywhere else. */
export function PhoneSwitch({
  phone,
  children,
}: {
  phone: ReactNode;
  children: ReactNode;
}): ReactNode {
  return usePhone() ? phone : children;
}

/** "Live" with a pulsing LED; "Paused" or "Offline" when the stream is not live. */
export function LiveHeading({ offline, paused }: { offline: boolean; paused: boolean }): ReactNode {
  return (
    <span className="live-feed-heading">
      Live Feed <small>{offline ? "Offline" : paused ? "Paused" : "Streaming"}</small>
      <StatusDot
        tone={offline ? "default" : paused ? "warn" : "good"}
        pulse={!offline && !paused}
      />
    </span>
  );
}

/** "1,284 calls in memory · 3 failed". */
export function FeedStatusLine({
  events,
  offline,
}: {
  events: ToolEvent[];
  offline: boolean;
}): ReactNode {
  const failed = events.reduce((n, e) => n + (e.isError ? 1 : 0), 0);
  // A fragment: the status line is a flex row, so its parts space out as on the board.
  return (
    <>
      <span className="font-mono text-[12px]/[21px]">{num(events.length)}</span>
      {` calls in memory${failed > 0 ? " · " : ""}`}
      {failed > 0 && <b>{num(failed)} failed</b>}
      {offline && <span>· reconnecting on its own; calls are still recorded</span>}
    </>
  );
}

/**
 * The tool, risk and device selects. On a phone they hide behind a Filters
 * button, as on the phone board; elsewhere they sit in the filter row.
 */
export function FeedFilterSelects({
  children,
  segmented,
}: {
  children: ReactNode;
  segmented: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <>
      <span className="live-feed-selects" data-open={open || undefined}>
        {children}
      </span>
      <span className="live-feed-seg">{segmented}</span>
      <MonitorButton
        size="sm"
        className="live-feed-toggle"
        icon={<ListFilter />}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        Filters
      </MonitorButton>
    </>
  );
}

/** The phone call list: tool and LED, then time · device · error; risk and duration on the right. */
export function FeedPhoneRows({
  rows,
  hhmm,
  onOpen,
}: {
  rows: ToolEvent[];
  hhmm: (ts: number) => string;
  onOpen: (e: ToolEvent) => void;
}): ReactNode {
  return (
    <div className="live-feed-phone-rows">
      {rows.map((e) => (
        <button
          key={e.id}
          type="button"
          className="monitor-row live-feed-phone-row"
          data-call-id={e.id}
          data-outcome={e.isError ? "failed" : "ok"}
          data-failed={e.isError || undefined}
          aria-label={`${e.tool}, ${e.isError ? "failed" : "ok"}, ${hhmm(e.ts)}`}
          onClick={() => onOpen(e)}
        >
          <span className="flex min-w-0 flex-col gap-[3px]">
            <span className="flex min-w-0 items-center gap-2">
              <StatusDot tone={e.isError ? "bad" : "good"} />
              <span className="p truncate font-mono text-[12px]">{e.tool}</span>
            </span>
            <span className="text-muted-foreground truncate pl-[15px] text-[12px]">
              <span className="font-mono">{hhmm(e.ts)}</span> ·{" "}
              <span className="font-mono">{e.device ?? "—"}</span>
              {e.isError && (
                <>
                  {" "}
                  · <span className="text-destructive">{e.error ?? "Failed"}</span>
                </>
              )}
            </span>
          </span>
          <span className="flex flex-col items-end gap-1">
            <RiskBadge risk={e.risk} short />
            <span className="text-muted-foreground text-[12px] tabular-nums">
              {formatMs(e.durationMs)}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

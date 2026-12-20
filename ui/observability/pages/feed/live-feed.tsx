import { useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { ListFilter } from "lucide-react";
import { num } from "../../lib/format";
import { MonitorButton, StatusDot } from "../../components/monitoring-ui";
import type { ToolEvent } from "../../types";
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

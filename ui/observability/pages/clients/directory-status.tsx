import { X } from "lucide-react";
import { useRef } from "react";
import type { ReactNode } from "react";
import { MonitorButton } from "../../components/monitoring-ui";
import "./directory-status.css";

/** Counts are for the loaded directory, before paging. Clearing a filter never changes the router. */
export function DirectoryStatus({
  noun,
  matches,
  total,
  onReset,
  children,
}: {
  noun: string;
  matches: number;
  total: number;
  onReset?: () => void;
  children?: ReactNode;
}) {
  const count = useRef<HTMLSpanElement>(null);
  return (
    <div className="network-results">
      <span
        className="network-results-summary"
        ref={count}
        tabIndex={-1}
        aria-live={onReset ? "polite" : "off"}
        aria-atomic="true"
      >
        <span className="network-results-track" aria-hidden="true">
          <span style={{ transform: `scaleX(${total ? Math.min(1, matches / total) : 0})` }} />
        </span>
        <span className="network-results-count">
          {noun} <strong>{matches.toLocaleString()}</strong>
          {onReset && ` of ${total.toLocaleString()}`}
        </span>
      </span>
      {onReset && (
        <MonitorButton
          variant="ghost"
          size="sm"
          icon={<X aria-hidden="true" />}
          onClick={() => {
            count.current?.focus({ preventScroll: true });
            onReset();
          }}
        >
          Clear filters
        </MonitorButton>
      )}
      {children && <div className="network-results-tools">{children}</div>}
    </div>
  );
}

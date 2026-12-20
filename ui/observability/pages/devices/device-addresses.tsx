import { Plus, X } from "lucide-react";
import { TextInput } from "../../kit";
import { MonitorButton } from "../../components/monitoring-ui";

/** Keep host as the canonical primary; the rest are fallbacks, tried in order. */
export function DeviceAddressesEditor({
  host,
  fallbackHosts,
  onChange,
  invalid = false,
  compact = false,
}: {
  host: string;
  fallbackHosts: string[];
  onChange: (host: string, fallbackHosts: string[]) => void;
  invalid?: boolean;
  compact?: boolean;
}) {
  const hosts = [host, ...fallbackHosts];
  const change = (next: string[]) => onChange(next[0], next.slice(1));
  return (
    <>
      <div className="flex flex-col gap-1.5" role="group" aria-label="Management addresses">
        {hosts.map((value, index) => (
          <div className="dv-addr-row" data-primary={index === 0} key={index}>
            {(!compact || hosts.length > 1) && (
              <span className="monitor-chip w-16 justify-center">
                {index === 0 ? "Primary" : index + 1}
              </span>
            )}
            <TextInput
              id={index === 0 ? "f_host" : `f_fallback_${index}`}
              wrapClassName="min-w-0 flex-1"
              mono
              label={index === 0 ? "Host / IP" : `Alternate IP ${index}`}
              invalid={invalid && !value.trim() ? true : undefined}
              value={value}
              placeholder={index === 0 ? "192.168.88.1" : "203.0.113.10 or IPv6"}
              onChange={(v) => change(hosts.map((h, i) => (i === index ? v.trim() : h)))}
              autoComplete="off"
              spellCheck={false}
              dir="ltr"
            />
            {index > 0 && (
              <MonitorButton
                size="sm"
                variant="ghost"
                aria-label={`Make ${value || `address ${index + 1}`} primary`}
                disabled={!value.trim()}
                onClick={() => change([value, ...hosts.filter((_, i) => i !== index)])}
              >
                Set primary
              </MonitorButton>
            )}
            {(!compact || hosts.length > 1) && (
              <button
                type="button"
                className="monitor-icon-btn disabled:opacity-40"
                aria-label={`Remove ${value || `address ${index + 1}`}`}
                disabled={hosts.length === 1}
                onClick={() => change(hosts.filter((_, i) => i !== index))}
              >
                <X aria-hidden="true" />
              </button>
            )}
          </div>
        ))}
        <div className="flex items-center gap-2">
          <MonitorButton
            size="sm"
            variant="ghost"
            disabled={hosts.length >= 8}
            icon={<Plus aria-hidden="true" />}
            onClick={() => change([...hosts, ""])}
          >
            Add fallback address
          </MonitorButton>
          <span className="flex-1" />
          {!compact && (
            <span className="monitor-hint">
              Up to 8. The last working address gets a head start.
            </span>
          )}
        </div>
      </div>
    </>
  );
}

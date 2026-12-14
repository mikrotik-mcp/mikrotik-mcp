import type { memoryErrors } from "../../../src/observability/memory-metrics";
import { MonitorPanel, MonitorEmpty } from "../monitoring-ui";
import { Rows, Read, date } from "./shared";

export function Errors() {
  return (
    <Read<ReturnType<typeof memoryErrors>> route="errors?hours=168">
      {(r) => (
        <MonitorPanel
          title="Errors"
          description="Recorded failures · last 7 days"
          extra={Object.entries(r.counts)
            .map(([k, n]) => `${k} (${n})`)
            .join(" · ")}
        >
          {r.errors.length ? (
            <Rows>
              {r.errors.map((e, i) => (
                <div className="mx-entry" key={i}>
                  <div className="me-line">
                    <strong>{e.component}</strong>
                    <small>{date(e.ts)}</small>
                  </div>
                  <p>{e.message}</p>
                  <small>{e.note}</small>
                </div>
              ))}
            </Rows>
          ) : (
            <MonitorEmpty compact title="No memory errors recorded" />
          )}
        </MonitorPanel>
      )}
    </Read>
  );
}

import { tipProps } from "../kit";
import { TriangleAlert } from "lucide-react";
import { PanelScrollArea } from "../dashboard-scroll";
import type { adherence } from "../../../src/observability/memory-metrics";
import { MonitorEmpty, MetricStrip, Metric } from "../monitoring-ui";
import { Period, pct } from "./shared";

export function Adherence() {
  return (
    <Period<ReturnType<typeof adherence>>
      title="Adherence"
      description="How agents read, record and follow lessons"
      route="adherence"
      summary={(a, n) =>
        `last ${n} ${n === 1 ? "day" : "days"} · ${a.read_calls} reads / ${a.write_calls} writes / ${a.prepare_calls} prepare() · ${a.lesson_surfaces} ${a.lesson_surfaces === 1 ? "lesson" : "lessons"} surfaced`
      }
    >
      {(a) => {
        const peak = Math.max(1, ...a.series.map((d) => d.read + d.write));
        const tips = [];
        if (a.write_calls > 5 && a.prepare_rate < 0.3)
          tips.push("Low prepare-rate. Call memory_prepare before recording new information.");
        if (a.write_calls > 10 && a.read_write_ratio < 0.5)
          tips.push(
            "Writes are more than double the reads. Check for relevant memory before writing.",
          );
        if (a.lesson_surfaces > 5 && a.lesson_followthrough < 0.1)
          tips.push("Few lessons were followed. Review outcomes with memory_mark_lesson_followed.");
        return (
          <>
            <MetricStrip label="Memory usage" className="mx-adh">
              <Metric label="Prepare-rate" value={pct(a.prepare_rate)} />
              <Metric
                label="Read / write ratio"
                value={a.write_calls ? a.read_write_ratio.toFixed(2) : "—"}
              />
              <Metric label="Lesson followthrough" value={pct(a.lesson_followthrough)} />
              <Metric label="Prepare() calls" value={a.prepare_calls} />
              <Metric label="Read calls" value={a.read_calls} />
              <Metric label="Write calls" value={a.write_calls} />
            </MetricStrip>
            <h3 className="mx-sub">Per-day breakdown</h3>
            <p className="mx-copy">
              Stacked bars show <i />
              reads and <i />
              writes per day. The strip below marks days with a <code>prepare()</code> call.
            </p>
            {a.series.length ? (
              <PanelScrollArea className="mx-daily" orientation="horizontal">
                <div className="mx-columns" role="list" aria-label="Daily memory calls">
                  {a.series.map((d) => {
                    const total = d.read + d.write;
                    const label = `${d.day} · ${d.read} reads · ${d.write} writes · ${d.prepare} prepare()`;
                    return (
                      <div
                        key={d.day}
                        role="listitem"
                        aria-label={label}
                        {...tipProps({
                          title: d.day,
                          sub: `${total} calls`,
                          rows: [
                            { label: "Reads", value: d.read, color: "var(--chart-1)" },
                            { label: "Writes", value: d.write, color: "var(--chart-3)" },
                            { label: "Prepare()", value: d.prepare, color: "var(--chart-2)" },
                          ],
                        })}
                      >
                        <div className="mx-stack-bar">
                          <i style={{ height: `${(100 * d.read) / peak}%` }} />
                          <i style={{ height: `${(100 * d.write) / peak}%` }} />
                        </div>
                        <div data-prepared={d.prepare > 0} />
                        <time dateTime={d.day}>{d.day.slice(5)}</time>
                        <b>{total}</b>
                      </div>
                    );
                  })}
                </div>
              </PanelScrollArea>
            ) : (
              <MonitorEmpty compact title="No memory calls in this period" />
            )}
            <div className="mx-tips">
              {tips.length
                ? tips.map((t) => (
                    <p key={t}>
                      <TriangleAlert size={13} aria-hidden />
                      {t}
                    </p>
                  ))
                : a.write_calls
                  ? "Prepare-rate counts the share of write days with at least one preparation."
                  : "No writes in this period."}
            </div>
          </>
        );
      }}
    </Period>
  );
}

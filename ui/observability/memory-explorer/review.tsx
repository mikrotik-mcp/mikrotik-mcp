import { tipProps } from "../kit";
import { TriangleAlert } from "lucide-react";
import { PanelScrollArea } from "../dashboard-scroll";
import { useState } from "react";
import type { MemoryInsights } from "../../../src/memory/insights";
import type { adherence } from "../../../src/observability/memory-metrics";
import { MonitorButton, MonitorEmpty, MonitorPanel, MetricStrip, Metric } from "../monitoring-ui";
import { Period, Rows, Read, Confirm, pct, write, useWorkspace, useAction } from "./shared";

type LessonReport = ReturnType<MemoryInsights["lessons"]>;
export function Lessons() {
  const { inspect } = useWorkspace();
  return (
    <Period<LessonReport>
      title="Lessons"
      description="How often agents follow recorded rules"
      route="lessons"
      summary={(data, days) =>
        `Last ${days} ${days === 1 ? "day" : "days"} · ${data.total_surfaces} appearances · ${data.per_lesson.length} lessons`
      }
    >
      {(data) => (
        <>
          <MetricStrip label="Lesson outcomes">
            <Metric
              label="Follow-through"
              value={data.followed + data.ignored ? pct(data.follow_rate) : "—"}
              hint={`${data.total_surfaces} appearances`}
            />
            <Metric tone="good" label="Followed" value={data.followed} />
            <Metric tone={data.ignored ? "warn" : "default"} label="Missed" value={data.ignored} />
            <Metric
              label="Unconfirmed"
              value={data.unknown}
              hint={`${data.not_applicable} unrelated`}
            />
          </MetricStrip>
          <h3 className="mx-sub">Per-lesson follow-rate</h3>
          <p className="mx-copy">
            Select a lesson to inspect the original record. Two or more misses flag it for review.
            Unconfirmed appearances stay out of the follow rate.
          </p>
          {data.per_lesson.length ? (
            <Rows>
              {data.per_lesson.map((row) => (
                <MonitorButton
                  key={row.lesson_ulid}
                  className="mx-event"
                  variant="ghost"
                  onClick={() => inspect(row.lesson_ulid)}
                >
                  <span dir="auto">{row.content}</span>
                  <small>
                    {row.surfaces} {row.surfaces === 1 ? "appearance" : "appearances"} ·{" "}
                    {row.followed} followed · {row.ignored} missed · {row.not_applicable} unrelated
                    · {row.unknown} unconfirmed {row.ignored >= 2 ? "· Needs review" : ""}
                  </small>
                  <span className="mx-meter">
                    {[row.followed, row.ignored, row.not_applicable, row.unknown].map((n, i) => (
                      <i key={i} style={{ width: pct(n / row.surfaces) }} />
                    ))}
                  </span>
                </MonitorButton>
              ))}
            </Rows>
          ) : (
            <MonitorEmpty compact title="No lessons surfaced in this period" />
          )}
        </>
      )}
    </Period>
  );
}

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
                            { label: "Reads", value: d.read, color: "var(--mx-purple)" },
                            { label: "Writes", value: d.write, color: "var(--mx-amber)" },
                            { label: "Prepare()", value: d.prepare, color: "var(--mx-mint)" },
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
type Pair = ReturnType<MemoryInsights["pairs"]>[number];
export function Duplicates() {
  const [choice, choose] = useState<Pair | number>();
  const [result, report] = useState("");
  const { inspect } = useWorkspace();
  const { run, busy, feedback } = useAction();
  return (
    <MonitorPanel
      title="Duplicates"
      description="Borderline pairs"
      extra={
        <div className="me-actions">
          <MonitorButton
            disabled={busy}
            onClick={() =>
              run(async () => {
                report("");
                await write("run", { cmd: "dedupe" });
                return "Similarity scan requested.";
              })
            }
          >
            Recompute
          </MonitorButton>
          {[0.92, 0.88].map((n) => (
            <MonitorButton key={n} disabled={busy} onClick={() => choose(n)}>
              Sweep ≥ {n}
            </MonitorButton>
          ))}
        </div>
      }
    >
      <div className="me-stack">
        {feedback}
        {result && <div role="status">{result}</div>}
        <Read<Pair[]> route="dedup_candidates?limit=200">
          {(pairs) =>
            pairs.length ? (
              <Rows>
                {pairs.map((pair) => (
                  <article key={pair.id} className="mx-entry">
                    <div className="me-line">
                      <strong>
                        {pct(pair.similarity)} match · {pair.event_type}
                      </strong>
                      <div className="me-actions">
                        <MonitorButton
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              report("");
                              await write("dedup_keep_both", { pending_id: pair.id });
                              return "Kept both memories.";
                            })
                          }
                        >
                          Keep both
                        </MonitorButton>
                        <MonitorButton size="sm" disabled={busy} onClick={() => choose(pair)}>
                          Archive newer
                        </MonitorButton>
                      </div>
                    </div>
                    <div className="me-columns">
                      <MonitorButton
                        variant="ghost"
                        className="mx-event"
                        onClick={() => inspect(pair.candidate_ulid)}
                      >
                        <small>Original</small>
                        <span dir="auto">{pair.candidate_content}</span>
                      </MonitorButton>
                      <MonitorButton
                        variant="ghost"
                        className="mx-event"
                        onClick={() => inspect(pair.new_ulid)}
                      >
                        <small>Newer</small>
                        <span dir="auto">{pair.new_content}</span>
                      </MonitorButton>
                    </div>
                  </article>
                ))}
              </Rows>
            ) : (
              <MonitorEmpty compact title="No duplicate pairs awaiting review" />
            )
          }
        </Read>
        {choice !== undefined && (
          <Confirm
            title={typeof choice === "number" ? "Run sweep" : "Archive newer"}
            danger
            onCancel={() => choose(undefined)}
            onConfirm={async () => {
              if (typeof choice === "number") {
                const r = await write<{ n_merged: number; n_clusters: number }>("dedup_sweep", {
                  threshold: choice,
                });
                report(`Archived ${r.n_merged} memories across ${r.n_clusters} groups.`);
              } else {
                await write("dedup_merge", {
                  pending_id: choice.id,
                  new_ulid: choice.new_ulid,
                  canonical_ulid: choice.candidate_ulid,
                });
                report("Archived the newer record.");
              }
            }}
          >
            {typeof choice === "number"
              ? `Archive eligible duplicates with similarity of at least ${pct(
                  choice,
                )} across the workspace, including pairs outside this list?`
              : `Keep the original and archive this record? ${choice.new_content}`}
          </Confirm>
        )}
      </div>
    </MonitorPanel>
  );
}

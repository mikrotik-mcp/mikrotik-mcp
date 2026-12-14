import { useState } from "react";
import type { MemoryInsights } from "../../../src/memory/insights";
import type { adherence } from "../../../src/observability/memory-metrics";
import { MonitorButton, MonitorEmpty, MonitorPanel, MetricStrip, Metric } from "../monitoring-ui";
import { Period, Rows, Read, Confirm, pct, write, useWorkspace, useAction } from "./shared";

type LessonReport = ReturnType<MemoryInsights["lessons"]>;
export function Lessons() {
  const { inspect } = useWorkspace();
  return (
    <Period>
      {(days) => (
        <Read<LessonReport> route={`lessons?days=${days}`}>
          {(data) => (
            <>
              <MetricStrip label="Lesson outcomes">
                <Metric
                  label="Follow-through"
                  value={data.followed + data.ignored ? pct(data.follow_rate) : "—"}
                  hint={`${data.total_surfaces} appearances`}
                />
                <Metric tone="good" label="Followed" value={data.followed} />
                <Metric
                  tone={data.ignored ? "warn" : "default"}
                  label="Missed"
                  value={data.ignored}
                />
                <Metric
                  label="Unconfirmed"
                  value={data.unknown}
                  hint={`${data.not_applicable} unrelated`}
                />
              </MetricStrip>
              <MonitorPanel
                title="Lesson history"
                description="Select a lesson to inspect the original record."
              >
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
                          {row.followed} followed · {row.ignored} missed · {row.not_applicable}{" "}
                          unrelated · {row.unknown} unconfirmed{" "}
                          {row.ignored >= 2 ? "· Needs review" : ""}
                        </small>
                        <span className="mx-meter">
                          {[row.followed, row.ignored, row.not_applicable, row.unknown].map(
                            (n, i) => (
                              <i key={i} style={{ width: pct(n / row.surfaces) }} />
                            ),
                          )}
                        </span>
                      </MonitorButton>
                    ))}
                  </Rows>
                ) : (
                  <MonitorEmpty compact title="No lessons surfaced in this period" />
                )}
              </MonitorPanel>
            </>
          )}
        </Read>
      )}
    </Period>
  );
}
export function Adherence() {
  return (
    <Period>
      {(days) => (
        <Read<ReturnType<typeof adherence>> route={`adherence?days=${days}`}>
          {(a) => {
            const max = Math.max(1, ...a.series.map((d) => d.read + d.write));
            return (
              <>
                <MetricStrip label="Memory usage">
                  <Metric
                    label="Prepare rate"
                    value={a.write_calls ? pct(a.prepare_rate) : "—"}
                    hint={`${a.prepare_calls} prepare calls`}
                  />
                  <Metric
                    label="Reads"
                    value={a.read_calls}
                    hint={a.write_calls ? `${a.read_write_ratio.toFixed(1)} per write` : undefined}
                  />
                  <Metric label="Writes" value={a.write_calls} />
                  <Metric
                    label="Lesson follow-through"
                    value={a.lesson_surfaces ? pct(a.lesson_followthrough) : "—"}
                    hint={`${a.lesson_surfaces} appearances`}
                  />
                </MetricStrip>
                <MonitorPanel
                  title="Daily use"
                  description="Prepare rate measures the share of write days with at least one preparation."
                >
                  {a.series.length ? (
                    <Rows>
                      {a.series.map((row) => (
                        <div className="mx-entry" key={row.day}>
                          <div className="me-line">
                            <strong>{row.day}</strong>
                            <small>
                              {row.read} reads · {row.write} writes · {row.prepare} preparations
                            </small>
                          </div>
                          <div className="mx-meter">
                            <i style={{ width: pct(row.read / max) }} />
                            <i style={{ width: pct(row.write / max) }} />
                          </div>
                        </div>
                      ))}
                    </Rows>
                  ) : (
                    <MonitorEmpty compact title="No memory calls in this period" />
                  )}
                </MonitorPanel>
              </>
            );
          }}
        </Read>
      )}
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
      description="Compare both revisions before archiving the newer record."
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

import { displayDatesInText } from "../../../lib/display-date";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowRightLeft,
  ArrowUpRight,
  BookOpen,
  Cable,
  Clock3,
  DatabaseBackup,
  Layers,
  ListOrdered,
  Radar,
  ScanSearch,
  Search,
  Server,
  ShieldCheck,
  X,
} from "lucide-react";
import type { MemoryRecall } from "../../../../../src/memory/knowledge";
import type { Entity } from "../../../../../src/memory/types";
import { api } from "../../../services/api";
import { CopyButton } from "../../../components/atoms";
import { PanelScrollArea } from "../../../app/dashboard-scroll";
import { Combobox, NumberInput, TextInput } from "../../../kit";
import { saveMemory } from "../memory-editors";
import { MemoryScopeBadge } from "../memory-sharing";
import {
  formatMs,
  MonitorButton,
  MonitorEmpty,
  MonitorNote,
  MonitorSelect,
  MonitorSwitch,
  Segmented,
} from "../../../components/monitoring-ui";
import { errorText, pct, useWorkspace, write } from "./shared";
import "./recall.css";

type Item = MemoryRecall["items"][number];
interface DebugReport {
  confidence: number;
  elapsed_ms?: number;
  mode?: string;
  fallback?: string;
  n_total_in_workspace: number;
  results: {
    ulid: string;
    tier: string;
    event_type: string;
    content: string;
    score?: number;
    bm25_score?: number;
    vec_score?: number;
    rerank?: number;
  }[];
}
type Output = { result: MemoryRecall; baseline?: MemoryRecall } | { debug: DebugReport };
type Mode = "compare" | "lexical" | "debug";
const modes: { value: Mode; label: string }[] = [
  { value: "compare", label: "Hybrid vs lexical" },
  { value: "lexical", label: "Lexical only" },
  { value: "debug", label: "Debugger" },
];
const budgets = ["3000", "6000", "16000"].map((value) => ({
  value,
  label: `${Number(value).toLocaleString("en-US")} chars`,
}));
const examples = [
  {
    icon: ShieldCheck,
    title: "Upgrade checks",
    query: "What should I check before a RouterOS upgrade?",
  },
  { icon: DatabaseBackup, title: "Backup policy", query: "Where do we keep encrypted backups?" },
  { icon: Cable, title: "WAN failover", query: "How does the backup WAN take over?" },
];

// Decorative wave. Actual rank positions are drawn from the two result sets below.
function Signal() {
  return (
    <div className="rc-signal" aria-hidden="true">
      <svg viewBox="0 0 1000 200" preserveAspectRatio="none" fill="none" stroke="currentColor">
        {[false, true].map((right) => (
          <g
            key={String(right)}
            transform={right ? "translate(1000 0) scale(-1 1)" : undefined}
            color={right ? "var(--entity-3)" : "var(--success)"}
          >
            {Array.from({ length: 32 }, (_, i) => {
              const a = i / 31;
              return (
                <path
                  key={i}
                  opacity={0.16 + a * 0.34}
                  d={`M-10 ${115 - 80 * a} C 90 ${20 + 200 * a} 160 ${202 - 145 * a} 240 ${95 - 40 * a} S 385 ${45 + 155 * a} 500 100`}
                />
              );
            })}
            {[
              [58, 60],
              [154, 146],
              [210, 54],
              [267, 123],
              [320, 82],
              [377, 140],
              [403, 62],
              [122, 88],
              [335, 38],
            ].map(([x, y], i) => (
              <g key={x} className="rc-star" style={{ animationDelay: `-${i * 0.77}s` }}>
                <circle cx={x} cy={y} r={i % 3 === 0 ? 4 : 2.5} fill="currentColor" />
                {i % 3 === 0 && <circle cx={x} cy={y} r="9" opacity=".42" />}
              </g>
            ))}
          </g>
        ))}
      </svg>
      <div className="rc-lens">
        <ScanSearch strokeWidth={1.5} />
      </div>
    </div>
  );
}

function Scope({
  value,
  change,
  busy,
}: {
  value: string;
  change: (s: string) => void;
  busy: boolean;
}) {
  const [choices, set] = useState<Entity[]>([]);
  const [error, fail] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void api<{ items: Entity[] }>(
        `/api/memory/entities?q=${encodeURIComponent(value.trim().slice(0, 200))}&limit=50&offset=0`,
        abort.signal,
      )
        .then((data) => {
          if (!abort.signal.aborted) {
            set(data.items);
            fail("");
          }
        })
        .catch((e) => {
          if (!abort.signal.aborted) fail(errorText(e));
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [value]);
  return (
    <div className="rc-scope">
      <div>
        <span>Scope</span>
        <Combobox
          label="Recall scope"
          icon={<Server />}
          value={value}
          onChange={change}
          options={choices.map((e) => ({
            label: e.name,
            value: e.name,
            description: e.entityType,
          }))}
          disabled={busy}
          placeholder="All knowledge"
          noun="entity"
          allowCustom={false}
        />
        {value && (
          <MonitorButton
            disabled={busy}
            size="sm"
            variant="ghost"
            aria-label="Clear scope"
            onClick={() => change("")}
            icon={<X />}
          />
        )}
      </div>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}

export function Recall() {
  const { entity } = useWorkspace();
  const [scope, setScope] = useState(entity ?? "");
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode>("compare");
  const [k, limit] = useState<number | null>(10);
  const [budget, setBudget] = useState("6000");
  const [related, include] = useState(true);
  const [rerank, toggle] = useState(false);
  const [output, show] = useState<Output>();
  const [error, fail] = useState("");
  const [busy, mark] = useState(false);
  const debug = mode === "debug";
  const valid =
    k !== null &&
    Number.isInteger(k) &&
    k >= 1 &&
    k <= 50 &&
    (debug ? !!query.trim() : scope.trim().length <= 200);
  function edit<T>(set: (value: T) => void) {
    return (value: T) => {
      if (busy) return;
      set(value);
      show(undefined);
      fail("");
    };
  }
  async function run() {
    if (!valid || busy) return;
    mark(true);
    show(undefined);
    fail("");
    try {
      if (debug) {
        show({
          debug: await write<DebugReport>("recall", { query: query.trim(), top_k: k, rerank }),
        });
      } else {
        const search = (path: "lexical" | "hybrid") =>
          saveMemory<MemoryRecall>("/api/memory/recall", {
            query: query.trim(),
            ...(scope.trim() ? { entityName: scope.trim() } : {}),
            includeRelated: related,
            limit: k,
            maxChars: Number(budget),
            mode: path,
            explain: true,
          });
        if (mode === "lexical" || !query.trim()) show({ result: await search("lexical") });
        else {
          const [baseline, result] = await Promise.all([search("lexical"), search("hybrid")]);
          show({ baseline, result });
        }
      }
    } catch (e) {
      fail(errorText(e));
    } finally {
      mark(false);
    }
  }
  return (
    <div className="rc-page">
      <header className="rc-between">
        <div>
          <h2>Recall</h2>
          <p>Explore what the model sees and why each memory ranks.</p>
        </div>
        {debug ? (
          <div className="rc-global">
            <Layers size={15} />
            Entire workspace
          </div>
        ) : (
          <Scope value={scope} change={edit(setScope)} busy={busy} />
        )}
      </header>
      <form
        className="rc-box rc-form"
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
        data-compact={!!output}
      >
        <div className="rc-sky">
          <Signal />
          <div className="rc-search">
            <TextInput
              label="Query"
              ref={input}
              icon={<Search />}
              value={query}
              onChange={edit(setQuery)}
              maxLength={500}
              dir="auto"
              disabled={busy}
              placeholder="Ask a question or enter keywords…"
              end={
                query ? (
                  <MonitorButton
                    disabled={busy}
                    variant="ghost"
                    size="sm"
                    aria-label="Clear query"
                    icon={<X />}
                    onClick={() => {
                      edit(setQuery)("");
                      input.current?.focus();
                    }}
                  />
                ) : undefined
              }
            />
            <MonitorButton type="submit" variant="primary" disabled={!valid || busy}>
              {busy ? "Searching…" : "Run recall"}
              {busy ? <Radar className="animate-spin" /> : <ArrowRight />}
            </MonitorButton>
          </div>
        </div>
        <fieldset disabled={busy} className="rc-settings">
          <div className="rc-controls">
            <Segmented
              label="Retrieval paths"
              options={modes}
              value={mode}
              onChange={edit(setMode)}
            />
            <div className="rc-control">
              <span>Top K</span>
              <NumberInput
                label="Top K"
                min={1}
                max={50}
                value={k}
                onChange={edit(limit)}
                invalid={!Number.isInteger(k)}
              />
            </div>
            {debug ? (
              <label className="rc-control">
                <MonitorSwitch label="Rerank" checked={rerank} onChange={edit(toggle)} />
                Rerank
              </label>
            ) : (
              <>
                <div className="rc-control">
                  <span>Context</span>
                  <MonitorSelect
                    label="Context budget"
                    value={budget}
                    options={budgets}
                    onChange={edit(setBudget)}
                  />
                </div>
                <label className="rc-control">
                  <MonitorSwitch
                    label="Include related entities"
                    checked={related}
                    onChange={edit(include)}
                    disabled={!scope.trim()}
                  />
                  Include related
                </label>
              </>
            )}
          </div>
          <p>
            {debug
              ? "Inspect workspace scores. Rerank explicitly requests the installed reranker for this query."
              : scope.trim()
                ? "Shared and group policies always apply. Related memories are for reference only."
                : mode === "compare"
                  ? "Compare keyword matches with hybrid search. Choose a scope to include group policies and related memories."
                  : "Search by keywords. Choose a scope to include group policies and related memories."}
          </p>
          {!debug && scope.trim().length > 200 && (
            <small role="alert">Scope must be 200 characters or fewer.</small>
          )}
        </fieldset>
      </form>
      {error && (
        <MonitorNote tone="bad" role="alert">
          {error}
        </MonitorNote>
      )}
      {busy ? (
        <div className="rc-running" role="status">
          Searching memory…
        </div>
      ) : output ? (
        <Results output={output} />
      ) : (
        <section className="rc-examples">
          <h3>Try a query</h3>
          <div>
            {examples.map(({ icon: Icon, title, query: text }) => (
              <MonitorButton
                key={title}
                variant="ghost"
                onClick={() => {
                  edit(setQuery)(text);
                  input.current?.focus();
                }}
              >
                <span>
                  <Icon size={18} />
                  {title}
                  <ArrowUpRight size={15} />
                </span>
                <span>{text}</span>
              </MonitorButton>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

const keyOf = (item: Item) => `${item.id}-${item.revision}`;
const time = (ms?: number) => (ms === undefined ? "—" : formatMs(ms));

function Policy({ result }: { result: MemoryRecall }) {
  return (
    <>
      {result.warnings.map((w) => (
        <MonitorNote tone="warn" key={w}>
          {w}
        </MonitorNote>
      ))}
      {result.truncated && (
        <MonitorNote tone="warn">
          Some memories were omitted. Try increasing Top K or the context budget.
        </MonitorNote>
      )}
      {result.constraintsOmitted > 0 && (
        <MonitorNote tone="bad">Omitted constraints: {result.constraintsOmitted}</MonitorNote>
      )}
      {!!result.applicableScopes?.length && (
        <div className="rc-scopes" aria-label="Applicable memory scopes">
          {result.applicableScopes.map((s) => (
            <span key={s.entityName}>
              <MemoryScopeBadge scope={s.scope} />
              {s.entityName}
            </span>
          ))}
        </div>
      )}
      {!!result.conflicts?.length && (
        <MonitorNote tone="bad">
          <section aria-label="Conflicting memories" className="grid gap-1">
            <b>Resolve conflicts before applying these memories</b>
            {result.conflicts.map((c) => (
              <span key={c.key}>
                <code>{c.key}</code> —{" "}
                {c.memories.map((m) => `#${m.id} ${m.entityName} (${m.scope})`).join(" ↔ ")}
              </span>
            ))}
            <span>No scope wins automatically. Verify the source records in the library.</span>
          </section>
        </MonitorNote>
      )}
    </>
  );
}

function Scores({
  score,
  bm25,
  vector,
  rerank,
}: {
  score?: number;
  bm25?: number;
  vector?: number;
  rerank?: number;
}) {
  return (
    <span className="rc-scores">
      {Object.entries({ Score: score, BM25: bm25, Vector: vector, Rerank: rerank }).map(
        ([name, value]) => (
          <span key={name}>
            {name} <b>{typeof value === "number" ? value.toFixed(3) : "—"}</b>
          </span>
        ),
      )}
    </span>
  );
}

function Ranked({ output }: { output: Output }) {
  const { inspect } = useWorkspace();
  const entries =
    "debug" in output
      ? output.debug.results.map((r) => ({
          id: r.ulid,
          content: r.content,
          kind: r.event_type,
          meta: r.tier,
          scores: { score: r.score, bm25: r.bm25_score, vector: r.vec_score, rerank: r.rerank },
          reasons: [] as string[],
        }))
      : output.result.items.map((item) => ({
          id: keyOf(item),
          content: item.content,
          kind: item.kind,
          meta: (
            <>
              <MemoryScopeBadge scope={item.scope} />#{item.id} {item.entityName} ·{" "}
              {item.applicability}
            </>
          ),
          scores: item.ranking,
          reasons: item.reasons,
        }));
  if (!entries.length)
    return (
      <MonitorEmpty compact title="No matching memories">
        Try a different query or scope.
      </MonitorEmpty>
    );
  return (
    <div className="rc-list">
      {entries.map((r, i) => (
        <MonitorButton
          className="rc-entry"
          variant="ghost"
          key={r.id}
          onClick={() => inspect(r.id)}
        >
          <span className="rc-position">{i + 1}</span>
          <span className="rc-body">
            <span className="rc-meta">
              <strong>{r.kind}</strong>
              {r.meta}
              <ArrowUpRight size={15} />
            </span>
            <span dir="auto">{displayDatesInText(r.content)}</span>
            <Scores {...r.scores} />
            {!!r.reasons.length && (
              <span className="rc-reasons">
                {r.reasons.map((reason) => (
                  <small key={reason}>{reason}</small>
                ))}
              </span>
            )}
          </span>
        </MonitorButton>
      ))}
    </div>
  );
}

// Link only the same record revision. An item missing from either side has no line.
function Comparison({ baseline, result }: { baseline: MemoryRecall; result: MemoryRecall }) {
  const { inspect } = useWorkspace();
  const [active, highlight] = useState("");
  const end = new Map(result.items.map((item, index) => [keyOf(item), index]));
  const start = new Map(baseline.items.map((item, index) => [keyOf(item), index]));
  const rows = Math.max(start.size, end.size);
  if (!rows) return <MonitorEmpty title="No matches on either path" compact />;
  function column(report: MemoryRecall, other: Map<string, number>, first: boolean) {
    return (
      <div>
        {report.items.map((item, i) => {
          const key = keyOf(item);
          const index = other.get(key);
          const delta = index === undefined ? undefined : first ? i - index : index - i;
          return (
            <MonitorButton
              key={key}
              variant="ghost"
              title={`#${item.id} · ${item.entityName} · ${displayDatesInText(item.content)}`}
              data-active={active === key}
              onMouseEnter={() => highlight(key)}
              onMouseLeave={() => highlight("")}
              onFocus={() => highlight(key)}
              onBlur={() => highlight("")}
              onClick={() => inspect(key)}
            >
              <b>{i + 1}</b>
              <span dir="auto">{displayDatesInText(item.content)}</span>
              <small>
                {delta === undefined
                  ? first
                    ? "Out"
                    : "New"
                  : delta === 0
                    ? "="
                    : delta > 0
                      ? `↑${delta}`
                      : `↓${-delta}`}
              </small>
            </MonitorButton>
          );
        })}
      </div>
    );
  }
  return (
    <div className="rc-comparison">
      <div className="rc-between">
        <strong>Lexical · {time(baseline.retrieval?.elapsedMs)}</strong>
        <strong>
          {result.retrieval?.mode === "lexical"
            ? "Final · lexical"
            : result.retrieval?.mode === "hybrid"
              ? "Hybrid"
              : "Final"}{" "}
          · {time(result.retrieval?.elapsedMs)}
        </strong>
      </div>
      <div className="rc-ranks">
        {column(baseline, end, true)}
        <svg
          viewBox={`0 0 100 ${rows * 50}`}
          preserveAspectRatio="none"
          fill="none"
          aria-hidden="true"
        >
          {baseline.items.map((item, i) => {
            const key = keyOf(item),
              j = end.get(key);
            if (j === undefined) return null;
            const y = i * 50 + 25,
              z = j * 50 + 25;
            return (
              <path
                key={key}
                d={`M0 ${y} C45 ${y} 55 ${z} 100 ${z}`}
                stroke={
                  i === j ? "var(--muted-foreground)" : i > j ? "var(--success)" : "var(--entity-3)"
                }
                strokeWidth={active === key ? 3 : 1.5}
                opacity={active && active !== key ? 0.16 : 0.86}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </svg>
        {column(result, start, false)}
      </div>
    </div>
  );
}

function Results({ output }: { output: Output }) {
  const [view, select] = useState("ranked");
  const debug = "debug" in output ? output.debug : undefined;
  const result = "result" in output ? output.result : undefined;
  const baseline = "baseline" in output ? output.baseline : undefined;
  const count = debug?.results.length ?? result?.items.length ?? 0;
  const confidence = debug?.confidence ?? result?.items[0]?.confidence;
  const mode = debug?.mode ?? result?.retrieval?.mode;
  const fallback = debug?.fallback ?? result?.retrieval?.fallback;
  return (
    <section className="rc-output">
      <div className="rc-between">
        <h3 aria-live="polite">
          {count} {count === 1 ? "match" : "matches"}
          {debug && ` in ${debug.n_total_in_workspace} active memories`}
          {result?.references && ` · ${result.references.matches.length} Rosetta references`}
        </h3>
        {result && (
          <Segmented
            label="Recall results"
            value={view}
            onChange={select}
            options={[
              {
                value: "ranked",
                label: (
                  <>
                    <ListOrdered />
                    Ranked
                  </>
                ),
              },
              ...(baseline
                ? [
                    {
                      value: "compare",
                      label: (
                        <>
                          <ArrowRightLeft />
                          Compare
                        </>
                      ),
                    },
                  ]
                : []),
              {
                value: "context",
                label: (
                  <>
                    <BookOpen />
                    Context
                  </>
                ),
              },
            ]}
          />
        )}
      </div>
      <div className="rc-stats">
        <span>
          <Clock3 size={14} />
          {time(debug?.elapsed_ms ?? result?.retrieval?.elapsedMs)}
        </span>
        <span>
          {mode ?? "—"}
          {result?.retrieval?.model && ` · ${result.retrieval.model}`}
        </span>
        {count > 0 && confidence != null && (
          <span>
            Top match confidence <b>{pct(confidence)}</b>
          </span>
        )}
        {baseline && (
          <span>
            Lexical · {baseline.items.length} in {time(baseline.retrieval?.elapsedMs)}
          </span>
        )}
      </div>
      {fallback && <MonitorNote tone="warn">{fallback}</MonitorNote>}
      {result && <Policy result={result} />}
      {result?.references && view === "ranked" && (
        <details className="glass p-3">
          <summary className="cursor-pointer">
            {result.references.source} · Read-only references
          </summary>
          {result.references.matches.map((hit) => (
            <div className="mt-3" key={hit.id}>
              <b>{hit.title}</b> · {hit.kind}
              <p>{hit.excerpt}</p>
              <code>{hit.id}</code>
            </div>
          ))}
        </details>
      )}
      <div className="rc-box">
        {view === "ranked" && <Ranked output={output} />}
        {view === "compare" && baseline && result && (
          <Comparison baseline={baseline} result={result} />
        )}
        {view === "context" && result && (
          <div className="rc-context">
            <div className="rc-between">
              <strong>
                Exact LLM context · {result.context.length.toLocaleString()} characters
              </strong>
              <CopyButton text={result.context} label="Copy context" />
            </div>
            <PanelScrollArea className="max-h-[420px]">
              <pre className="monitor-pre">{displayDatesInText(result.context)}</pre>
            </PanelScrollArea>
          </div>
        )}
      </div>
    </section>
  );
}

import {
  Archive,
  ArrowUpRight,
  BrushCleaning,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CopyCheck,
  Layers3,
  RefreshCw,
  ScanSearch,
} from "lucide-react";
import { useId, useState } from "react";
import { diffLines } from "../../../../../src/core/diff";
import type { MemoryInsights } from "../../../../../src/memory/insights";
import { Menu } from "../../../kit";
import { saveMemory } from "../memory-editors";
import {
  MonitorButton,
  MonitorEmpty,
  MonitorNote,
  Segmented,
} from "../../../components/monitoring-ui";
import { Confirm, pct, Read, useAction, useWorkspace, write } from "./shared";
import "./duplicates.css";

type Pair = ReturnType<MemoryInsights["pairs"]>[number];
type Side = "original" | "newer";
type Decision = { pair: Pair; keep: Side };
const other = (keep: Side) => (keep === "original" ? "newer" : "original");
const recordId = (pair: Pair, side: Side) =>
  (side === "original" ? pair.candidate_ulid : pair.new_ulid).split("-")[0];

async function archiveOther({ pair, keep }: Decision) {
  if (keep === "original") {
    return write("dedup_merge", {
      pending_id: pair.id,
      new_ulid: pair.new_ulid,
      canonical_ulid: pair.candidate_ulid,
    });
  }
  // The dashboard merge endpoint only keeps the original. Journal supports either side.
  const [a, leftRevision] = pair.candidate_ulid.split("-").map(Number);
  const [b, rightRevision] = pair.new_ulid.split("-").map(Number);
  return saveMemory("/api/memory/duplicates", {
    a,
    b,
    leftRevision,
    rightRevision,
    action: "keepRight",
  });
}
type Mode = "preview" | "diff" | "source";
const modes = [
  { value: "preview", label: "Preview" },
  { value: "diff", label: "Differences" },
  { value: "source", label: "Source" },
] satisfies { value: Mode; label: string }[];

// The two prints illustrate the comparison. Only the central dial encodes similarity.
function Print() {
  const clip = useId();
  return (
    <svg
      className="du-print"
      aria-hidden="true"
      viewBox="0 0 160 160"
      fill="none"
      stroke="currentColor"
    >
      <defs>
        <clipPath id={clip}>
          <path d="M17 81C19 35 44 14 82 14S144 40 143 80Q142 130 106 142Q68 154 36 130Q13 114 17 81Z" />
        </clipPath>
      </defs>
      <path
        d="M2 23V10Q2 4 8 4H21M139 4H152Q158 4 158 10V23M158 137V150Q158 156 152 156H139M21 156H8Q2 156 2 150V137"
        opacity=".54"
        strokeWidth="1.5"
      />
      <g clipPath={`url(#${clip})`} strokeWidth="2.6" strokeLinecap="round">
        <g transform="rotate(-16 80 80)">
          {Array.from({ length: 14 }, (_, i) => {
            const r = (i + 1) * 5.25;
            return (
              <path
                key={i}
                d={`M${76 - r} 78 C${76 - r} ${78 - r * 1.52} ${76 + r} ${78 - r * 1.52} ${76 + r} 78 C${76 + r} ${109 - i * 2} ${105 + r / 2} ${119 - i * 3.1} 151 ${119 - i * 3.4}`}
                strokeDasharray={i % 3 === 1 ? `${r * 2.7} 7 200` : undefined}
              />
            );
          })}
          {Array.from({ length: 14 }, (_, i) => {
            const x = 76 - i * 5.25;
            return (
              <path
                key={i}
                d={`M${x} ${i % 5 === 3 ? 84 : 78} C${x} ${109 + i} ${x - 12} ${136 - i} ${x - 54} ${155 - i * 4}`}
                strokeDasharray={i % 3 === 2 ? `${12 + i * 2} 7 120` : undefined}
              />
            );
          })}
          {Array.from({ length: 9 }, (_, i) => (
            <path
              key={i}
              d={`M${81 - i * 3} ${100 + i * 7}Q${96 - i * 2} ${126 + i * 7} 152 ${125 + i * 6}`}
            />
          ))}
        </g>
      </g>
    </svg>
  );
}

function Match({ pair }: { pair: Pair }) {
  const gradient = useId();
  const { inspect } = useWorkspace();
  function record(label: string, id: string) {
    return (
      <MonitorButton
        variant="ghost"
        className="du-record"
        onClick={() => inspect(id)}
        aria-label={`Inspect ${label.toLowerCase()} memory #${id.split("-")[0]}`}
      >
        <Print />
        <span>
          {label} <small>#{id.split("-")[0]}</small>
          <ArrowUpRight />
        </span>
      </MonitorButton>
    );
  }
  return (
    <div className="du-graphic">
      {record("Original", pair.candidate_ulid)}
      <div className="du-dial" role="img" aria-label={`${pct(pair.similarity)} match`}>
        <svg viewBox="0 0 180 180" aria-hidden="true" fill="none">
          <defs>
            <linearGradient id={gradient}>
              <stop stopColor="var(--success)" />
              <stop offset="1" stopColor="var(--entity-3)" />
            </linearGradient>
          </defs>
          <circle
            cx="90"
            cy="90"
            r="84"
            stroke="var(--line-2)"
            strokeWidth="5"
            strokeDasharray="1 4.5"
          />
          <circle cx="90" cy="90" r="74" stroke="var(--glass-3)" strokeWidth="6" />
          <circle
            className="du-progress"
            cx="90"
            cy="90"
            r="74"
            transform="rotate(-90 90 90)"
            pathLength="100"
            stroke={`url(#${gradient})`}
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={`${pair.similarity * 100} 100`}
          />
        </svg>
        <strong>{pct(pair.similarity)}</strong>
        <span>Match</span>
      </div>
      {record("Newer", pair.new_ulid)}
    </div>
  );
}

// Keep stored content as text. Recognise only the inline code and emphasis used in lessons.
function inline(text: string) {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((part, i) => {
    const strong = part.startsWith("**") && part.endsWith("**") && part.length > 4;
    const value = strong ? part.slice(2, -2) : part;
    if (value.startsWith("`") && value.endsWith("`") && value.length > 2)
      return <code key={i}>{value.slice(1, -1)}</code>;
    return strong ? <strong key={i}>{value}</strong> : part;
  });
}

function Preview({ text }: { text: string }) {
  const feedback =
    /^\[\*\*`([^`]+)`\*\*\] \*\*(Feedback #\d+)\*\* \(\*\*([^*]+)\*\*(?: in \*\*`([^`]+)`\*\*)?\):\s*/.exec(
      text,
    );
  const body = feedback ? text.slice(feedback[0].length) : text;
  return (
    <>
      {feedback && (
        <span className="du-feedback">
          <code>{feedback[1]}</code>
          <span>
            {feedback[2]} · {feedback[3].toLowerCase()} {feedback[4] && `in ${feedback[4]}`}
          </span>
        </span>
      )}
      {body.split(/\s+(?=\*\*[^*\n]{1,60}:\*\*)/).map((block, i) => {
        const heading = /^\*\*([^*\n]+):\*\*\s*/.exec(block);
        return (
          <span className="du-block" key={i}>
            {heading && <span className="du-subheading">{heading[1]}</span>}
            <span className="du-text" dir="auto">
              {inline(block.slice(heading?.[0].length ?? 0))}
            </span>
          </span>
        );
      })}
    </>
  );
}

// Compare whole tokens using the same bounded diff as the file viewer. Render in the
// input's own order even when the diff falls back to counting tokens in long documents.
function differences(pair: Pair) {
  const tokenize = (s: string) => s.replace(/\*\*|`/g, "").split(/(\s+)/);
  const left = tokenize(pair.candidate_content),
    right = tokenize(pair.new_content);
  const lines = (tokens: string[]) => tokens.filter((_, i) => i % 2 === 0).join("\n");
  const { ops } = diffLines(lines(left), lines(right));
  const removed = new Set<number>(),
    added = new Set<number>();
  for (const op of ops) {
    if (op.type === "del" && op.aLine) removed.add(op.aLine);
    if (op.type === "add" && op.bLine) added.add(op.bLine);
  }
  function mark(tokens: string[], changed: Set<number>) {
    return tokens.map((word, i) =>
      i % 2 === 0 && changed.has(i / 2 + 1) ? <mark key={i}>{word}</mark> : word,
    );
  }
  return [mark(left, removed), mark(right, added)];
}

function Comparison({
  pair,
  busy,
  onArchive,
  onKeepBoth,
}: {
  pair: Pair;
  busy: boolean;
  onArchive: (choice: Decision) => void;
  onKeepBoth: () => void;
}) {
  const [mode, setMode] = useState<Mode>("preview");
  const [keep, setKeep] = useState<Side>();
  const group = useId();
  const diff = mode === "diff" ? differences(pair) : undefined;
  return (
    <>
      <Match pair={pair} />
      <div className="du-toolbar">
        <h3>
          Compare records <span>{pair.event_type}</span>
        </h3>
        <Segmented label="Comparison view" value={mode} options={modes} onChange={setMode} />
      </div>
      <div className="du-columns" role="radiogroup" aria-label="Record to keep">
        {(["original", "newer"] as const).map((side, i) => {
          const text = side === "original" ? pair.candidate_content : pair.new_content;
          return (
            <label key={side} className="du-doc">
              <span className="du-side">
                {side}
                <span className="du-pick">{keep === side ? "Selected" : "Keep"}</span>
                <input
                  type="radio"
                  name={group}
                  value={side}
                  disabled={busy}
                  aria-label={`Keep ${side} #${recordId(pair, side)}`}
                  checked={keep === side}
                  onChange={() => setKeep(side)}
                />
              </span>
              {mode === "preview" ? (
                <Preview text={text} />
              ) : (
                <span className={mode === "source" ? "du-source" : "du-diff"} dir="auto">
                  {diff ? diff[i] : text}
                </span>
              )}
            </label>
          );
        })}
      </div>
      <footer className="du-decision">
        <span role="status">
          <ScanSearch />
          {keep
            ? `Keep ${keep} #${recordId(pair, keep)} and archive #${recordId(pair, other(keep))}.`
            : "Select the record to keep, or keep both."}
        </span>
        <div className="du-actions">
          <MonitorButton
            disabled={busy || !keep}
            icon={<Archive />}
            onClick={() => keep && onArchive({ pair, keep })}
          >
            {keep ? `Archive ${other(keep)}` : "Archive other"}
          </MonitorButton>
          <MonitorButton
            variant="primary"
            icon={<CheckCheck />}
            disabled={busy}
            onClick={onKeepBoth}
          >
            Keep both
          </MonitorButton>
        </div>
      </footer>
    </>
  );
}

export function Duplicates() {
  const [choice, choose] = useState<Decision | number>();
  const [result, report] = useState("");
  const [selected, select] = useState<string>();
  const { run, busy, feedback } = useAction();
  return (
    <div className="du-page">
      <header className="du-header">
        <div>
          <h2>Duplicates</h2>
          <p>Review similar memories and decide which to keep.</p>
        </div>
        <div className="du-actions">
          <MonitorButton
            disabled={busy}
            icon={<RefreshCw />}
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
          <Menu
            label="Sweep threshold"
            trigger={
              <MonitorButton disabled={busy} icon={<BrushCleaning />}>
                Sweep <ChevronDown />
              </MonitorButton>
            }
            groups={[
              [0.92, 0.88].map((threshold) => ({
                label: `Sweep ≥ ${threshold}`,
                onSelect: () => choose(threshold),
                disabled: busy,
              })),
            ]}
          />
        </div>
      </header>
      {feedback}
      {result && <MonitorNote role="status">{result}</MonitorNote>}
      <Read<Pair[]> route="dedup_candidates?limit=200">
        {(pairs) => {
          const index = Math.max(
            0,
            pairs.findIndex((p) => p.id === selected),
          );
          const pair = pairs[index];
          if (!pair)
            return (
              <MonitorEmpty icon={<CopyCheck />} title="No duplicate pairs awaiting review">
                Recompute to check for new matches.
              </MonitorEmpty>
            );
          return (
            <section className="du-panel" aria-label="Duplicate review">
              <div className="du-queue">
                <span role="status">
                  <Layers3 />
                  {pairs.length === 1 ? "1 pair pending" : `Pair ${index + 1} of ${pairs.length}`}
                </span>
                {pairs.length > 1 && (
                  <div className="du-actions">
                    <MonitorButton
                      size="sm"
                      aria-label="Previous pair"
                      disabled={busy || index === 0}
                      onClick={() => select(pairs[index - 1].id)}
                    >
                      <ChevronLeft />
                    </MonitorButton>
                    <MonitorButton
                      size="sm"
                      aria-label="Next pair"
                      disabled={busy || index === pairs.length - 1}
                      onClick={() => select(pairs[index + 1].id)}
                    >
                      <ChevronRight />
                    </MonitorButton>
                  </div>
                )}
              </div>
              <Comparison
                key={pair.id}
                pair={pair}
                busy={busy}
                onArchive={choose}
                onKeepBoth={() =>
                  run(async () => {
                    report("");
                    await write("dedup_keep_both", { pending_id: pair.id });
                    return "Kept both memories.";
                  })
                }
              />
            </section>
          );
        }}
      </Read>
      {choice !== undefined && (
        <Confirm
          title={typeof choice === "number" ? "Run sweep" : `Archive ${other(choice.keep)}`}
          danger
          onCancel={() => choose(undefined)}
          onConfirm={async () => {
            if (typeof choice === "number") {
              const r = await write<{ n_merged: number; n_clusters: number }>("dedup_sweep", {
                threshold: choice,
              });
              report(`Archived ${r.n_merged} memories across ${r.n_clusters} groups.`);
            } else {
              await archiveOther(choice);
              report(`Archived the ${other(choice.keep)} record.`);
            }
          }}
        >
          {typeof choice === "number" ? (
            `Archive eligible duplicates with similarity of at least ${pct(choice)} across the workspace, including pairs outside this list?`
          ) : (
            <>
              Keep {choice.keep} #{recordId(choice.pair, choice.keep)} and archive{" "}
              {other(choice.keep)} #{recordId(choice.pair, other(choice.keep))}?
              <p dir="auto">
                {choice.keep === "original"
                  ? choice.pair.new_content
                  : choice.pair.candidate_content}
              </p>
            </>
          )}
        </Confirm>
      )}
    </div>
  );
}

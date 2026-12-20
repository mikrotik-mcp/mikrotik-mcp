import { useId, useMemo, useRef, useState } from "react";
import { z } from "zod";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Braces,
  CheckCircle2,
  Download,
  FileCode2,
  FlaskConical,
  ListTree,
  Play,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import type { Lab } from "../../../../src/network-lab/model";
import { tunnel } from "../../../../src/network-lab/tunnel";
import { collectHints, JsonEditor } from "../config/config-studio";
import { PanelScrollArea } from "../../app/dashboard-scroll";
import { tipProps } from "../../kit";
import { MonitorButton, MonitorDialog, Segmented } from "../../components/monitoring-ui";
import { LocalFile } from "./import";
import { keyPositions, maxInput, pretty, reviewDraft } from "./input-draft";
import { tracePoints } from "./tunnel-detail";
import "./input-dialog.css";

type Direction = "rxMbps" | "txMbps";
type Path = { name: string; rxMbps: (number | null)[]; txMbps?: (number | null)[] };

const rate = (v: number | null) =>
  v === null ? "—" : v.toLocaleString("en-US", { maximumSignificantDigits: 4 });

function PathPreview({ name, values }: { name: string; values: (number | null)[] }) {
  const id = useId();
  const reads = values.filter((v) => v !== null);
  const average = reads.length ? reads.reduce((a, b) => a + b, 0) / reads.length : null;
  const trace = tracePoints(
    values.map((_, i) => i),
    values,
  );
  return (
    <div
      className="nli-preview"
      {...tipProps({
        title: name,
        sub: "Mbps",
        rows: [
          { label: "Mean", value: rate(average) },
          { label: "Peak", value: reads.length ? rate(trace.peak) : "—" },
          { label: "Missing", value: values.length - reads.length },
        ],
      })}
    >
      <div>
        <b>{name}</b>
        <span>{reads.length} samples</span>
      </div>
      <strong>{rate(average)}</strong> <small>Mbps avg</small>
      {reads.length ? (
        <svg
          viewBox="-1 -4 102 112"
          preserveAspectRatio="none"
          role="img"
          aria-label="Throughput by sample"
        >
          <defs>
            <linearGradient id={id} x2="0" y2="1">
              <stop stopColor="currentColor" stopOpacity=".4" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
            </linearGradient>
          </defs>
          {trace.lines.map(({ d, start, end }) => {
            return (
              <g key={start}>
                <path d={`${d} L${end},100 L${start},100 Z`} fill={`url(#${id})`} />
                <path
                  d={d}
                  stroke="currentColor"
                  strokeWidth="2"
                  fill="none"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          })}
          {trace.points.map(
            ({ x, y }, i) =>
              y !== null &&
              (values.length < 18 || (values[i - 1] == null && values[i + 1] == null)) && (
                <path
                  key={i}
                  d={`M${x},${y}v0.01`}
                  vectorEffect="non-scaling-stroke"
                  stroke="currentColor"
                  strokeWidth="5"
                  strokeLinecap="round"
                />
              ),
          )}
        </svg>
      ) : (
        <p>No measurements in this direction.</p>
      )}
    </div>
  );
}

function InputOutline({
  data,
  isTunnel,
  jump,
}: {
  data: Record<string, unknown>;
  isTunnel: boolean;
  jump: (key: string) => void;
}) {
  const [direction, choose] = useState<Direction>(
    data.direction === "Upload" ? "txMbps" : "rxMbps",
  );
  const [selected, select] = useState(0);
  const paths = isTunnel ? (data.paths as Path[]) : undefined;
  const keys = Object.keys(data);
  const items = paths?.map((path) => {
    const values = path[direction] ?? [];
    const read = values.filter((v) => v !== null);
    return {
      name: path.name,
      values,
      peak: read.length ? Math.max(...read) : null,
      count: read.length,
    };
  });
  const active = items?.[selected] ? selected : 0;
  const scale = Math.max(...(items ?? []).map((i) => i.peak ?? 0), 0) || 1;
  return (
    <aside className="nli-outline" data-direction={direction}>
      <div className="nli-bar">
        <strong>
          <ListTree size={16} />
          {paths ? "Paths" : "Fields"} <small>{paths?.length ?? keys.length}</small>
        </strong>
        {paths && (
          <Segmented
            label="Preview direction"
            value={direction}
            onChange={choose}
            options={[
              {
                value: "rxMbps",
                label: (
                  <>
                    <ArrowDownLeft size={13} />
                    RX
                  </>
                ),
              },
              {
                value: "txMbps",
                label: (
                  <>
                    <ArrowUpRight size={13} />
                    TX
                  </>
                ),
              },
            ]}
          />
        )}
      </div>
      {items && <PathPreview name={items[active].name} values={items[active].values} />}
      <div className="nli-legend">
        <span>Jump to {paths ? "path" : "field"}</span>
        <span>{paths ? "Peak Mbps" : "Value type"}</span>
      </div>
      <PanelScrollArea orientation="vertical" className="nli-items">
        {items
          ? items.map(({ name, values, peak, count }, i) => (
              <button
                type="button"
                className="nli-jump"
                key={i}
                aria-pressed={i === active}
                onClick={() => {
                  select(i);
                  jump(String(i));
                }}
                {...tipProps({
                  title: name,
                  sub: direction === "rxMbps" ? "RX" : "TX",
                  rows: [
                    { label: "Samples", value: count },
                    { label: "Gaps", value: values.length - count },
                    { label: "Peak", value: peak === null ? "—" : `${rate(peak)} Mbps` },
                  ],
                })}
              >
                <span>{name}</span>
                <svg
                  viewBox={`0 0 ${Math.max(values.length, 1) * 4} 26`}
                  preserveAspectRatio="none"
                  role="img"
                  aria-label={`${count} readings`}
                >
                  {values.map((v, k) =>
                    v === null ? null : (
                      <rect
                        key={k}
                        x={4 * k + 0.5}
                        y={24 - (22 * v) / scale}
                        width={3}
                        height={1 + (22 * v) / scale}
                        rx={0.65}
                      />
                    ),
                  )}
                </svg>
                <b>{rate(peak)}</b>
              </button>
            ))
          : keys.map((key) => {
              const v = data[key];
              return (
                <button type="button" className="nli-jump" key={key} onClick={() => jump(key)}>
                  <span>{key}</span>
                  <b>{Array.isArray(v) ? `Array [${v.length}]` : v === null ? "null" : typeof v}</b>
                </button>
              );
            })}
      </PanelScrollArea>
    </aside>
  );
}

export function InputDialog({
  lab,
  current,
  error,
  warn,
  save,
  run,
  close,
}: {
  lab: Lab;
  current?: { data: Record<string, unknown>; label: string };
  error: string;
  warn: (message: string) => void;
  save: (text: string) => void;
  run: (value: unknown, label: string) => void;
  close: () => void;
}) {
  const example = useMemo(() => pretty(lab.example), [lab]);
  const initial = useMemo(() => (current ? pretty(current.data) : example), [current, example]);
  const [text, edit] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  const hints = useMemo(
    () => collectHints(z.toJSONSchema(lab.schema, { io: "input", unrepresentable: "any" })),
    [lab],
  );
  const review = useMemo(() => reviewDraft(lab, text), [lab, text]);
  const formatted = review.status === "valid" ? pretty(review.value) : undefined;
  const isTunnel = lab.id === tunnel.id;

  const changed = text !== initial;
  const label =
    !changed && current ? current.label : formatted === example ? "Example" : "Manual input";
  function update(next: string) {
    warn("");
    edit(next);
  }
  function replace(next: string) {
    update(next);
    ref.current?.scrollTo(0, 0);
  }
  function jump(key: string) {
    const el = ref.current;
    const start = keyPositions(text, isTunnel).get(key);
    if (!el || start === undefined) return;
    const before = text.slice(0, start);
    const line = before.split("\n").length - 1;
    const height = Number.parseFloat(getComputedStyle(el).lineHeight);
    el.scrollIntoView({ block: "nearest" });
    el.focus({ preventScroll: true });
    el.setSelectionRange(start, text.indexOf(":", start) + 1);
    el.scrollTop = Math.max(0, (line - 3) * height);
  }
  return (
    <MonitorDialog
      open
      width={1040}
      dismissible={!changed}
      onOpenChange={(v) => {
        if (!v) close();
      }}
      title={
        <span className="nli-title">
          <Braces size={21} />
          Inputs · {lab.title}
        </span>
      }
      description={
        <>
          <span className="nli-source">{label}</span> · Edits stay here. Omit secrets and redact
          labels.
        </>
      }
      footer={
        <div className="nli-actions">
          <MonitorButton
            icon={<FlaskConical />}
            disabled={text === example}
            onClick={() => replace(example)}
          >
            Use example
          </MonitorButton>
          <MonitorButton
            disabled={!changed}
            icon={<RotateCcw />}
            variant="ghost"
            onClick={() => replace(initial)}
          >
            Reset
          </MonitorButton>
          <MonitorButton
            icon={<Download />}
            disabled={review.status === "syntax"}
            onClick={() => save(text)}
          >
            Save inputs
          </MonitorButton>
          <MonitorButton
            variant="primary"
            icon={<Play />}
            disabled={review.status !== "valid"}
            onClick={() => {
              if (review.status === "valid") run(review.value, label);
            }}
          >
            Analyze
          </MonitorButton>
        </div>
      }
    >
      <div className="monitor-dialog-body nli-body">
        <div className="nli-work">
          <div className="nli-editor">
            <div className="nli-bar">
              <strong>
                <FileCode2 size={16} />
                inputs.json{changed && <i aria-label="Edited" />}
              </strong>
              <MonitorButton
                size="sm"
                variant="ghost"
                disabled={!formatted || formatted === text || formatted.length > maxInput}
                onClick={() => formatted && replace(formatted)}
              >
                Format
              </MonitorButton>
              <LocalFile label="Open JSON" accept=".json" read={replace} warn={warn} />
            </div>
            <JsonEditor
              text={text}
              onTextChange={update}
              hints={hints}
              maxLength={maxInput}
              label="JSON evidence"
              editorRef={ref}
            />
            <div className="nli-stats">
              <span data-state={review.status} role="status">
                {review.status === "valid" ? (
                  <CheckCircle2 size={14} />
                ) : (
                  <TriangleAlert size={14} />
                )}
                {review.status === "syntax"
                  ? "Invalid JSON"
                  : review.status === "schema"
                    ? "Check fields"
                    : "Valid input"}
              </span>
              <span>{text.split("\n").length.toLocaleString("en-US")} lines</span>
              <span>{text.length.toLocaleString("en-US")} / 500,000</span>
            </div>
          </div>
          {review.status === "valid" ? (
            <InputOutline data={review.value} isTunnel={isTunnel} jump={jump} />
          ) : (
            <aside className="nli-issue">
              <TriangleAlert size={20} />
              <strong>
                {review.status === "syntax" ? "Check JSON syntax" : "Check input fields"}
              </strong>
              <p role="alert">{review.message}</p>
            </aside>
          )}
        </div>
        {error && (
          <p className="nli-error" role="alert">
            <TriangleAlert size={16} />
            {error}
          </p>
        )}
      </div>
    </MonitorDialog>
  );
}

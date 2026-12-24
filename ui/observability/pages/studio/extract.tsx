import { useMemo, useState } from "react";
import {
  Table2,
  Braces,
  Columns3,
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  Terminal,
  Undo2,
  LockKeyhole,
  Cable,
} from "lucide-react";
import { CopyButton, Select } from "../../kit";
import { JsonView } from "../../components/highlight";
import { RouterOSCode } from "../../components/routeros-code";
import { SourceEditor } from "../scripts/router-script-editor";
import { RecordTable } from "../terminal/terminal-table";
import { JsonDraft } from "./source";
import { parseRecords } from "../../../../src/core/routeros-parse";
import { processRows, querySchema } from "../../../../src/atlas/query";
import "./extract.css";

const examples = [
  {
    label: "Interfaces",
    command: "/interface print detail",
    text: "0 R name=ether1 mtu=1500 type=ether\n1 name=ether2 mtu=1400 type=ether\n2 R name=wg-office mtu=1420 type=wireguard",
    select: ["name", "mtu"],
  },
  {
    label: "Routes",
    command: "/ip route print detail",
    text: "0 As dst-address=0.0.0.0/0 gateway=192.0.2.1 distance=1\n1 Xs dst-address=0.0.0.0/0 gateway=198.51.100.1 distance=2\n2 DAc dst-address=192.0.2.0/24 gateway=ether1 distance=0",
    select: ["dst-address", "gateway", "distance"],
  },
  {
    label: "DHCP leases",
    command: "/ip dhcp-server lease print detail",
    text: "0 D address=192.0.2.21 host-name=studio status=bound\n1 D address=192.0.2.32 host-name=printer status=bound\n2 address=192.0.2.50 host-name=desk status=waiting",
    select: ["address", "host-name", "status"],
  },
];
const pretty = (value: unknown) => JSON.stringify(value, null, 2);
const templateFor = (example: (typeof examples)[number]) =>
  pretty({ select: example.select, limit: 25 });

export function Extract() {
  const [example, choose] = useState(examples[0]);
  const [text, update] = useState(example.text);
  const [template, edit] = useState(() => templateFor(example));
  const [backup, remember] = useState<{ text: string; template: string }>();
  const [overflow, warn] = useState(false);
  const [json, show] = useState(false);
  const [row, inspect] = useState(0);
  const input = useMemo(() => parseRecords(text), [text]);
  const sample = Math.min(row, Math.max(0, input.rows.length - 1));
  const columns = input.columns.slice(0, 50);
  function replace(next: { text: string; template: string }) {
    warn(false);
    update(next.text);
    edit(next.template);
    inspect(0);
  }
  let analysis, issue;
  try {
    const draft: unknown = JSON.parse(template);
    const query = querySchema.parse(draft);
    analysis = {
      query,
      draft: draft as Record<string, unknown>,
      ...processRows(input.rows, query),
    };
  } catch (e) {
    issue =
      e instanceof SyntaxError
        ? "Complete the JSON query to resume parsing."
        : "Check the query fields and input. Numeric comparisons need numbers without units.";
  }
  const result = analysis;
  const selected = [...new Set(result?.query.select ?? columns)];
  const missing = selected.filter((key) => !input.columns.includes(key));
  const mapped = columns.length <= 7;
  function select(keys: string[]) {
    if (!result) return;
    const next = { ...result.draft, select: keys };
    const formatted = pretty(next);
    const value = formatted.length <= 4096 ? formatted : JSON.stringify(next);
    warn(value.length > 4096);
    if (value.length <= 4096) edit(value);
  }
  return (
    <section className="extract">
      <div className="studio-title">
        <h2>Parse output</h2>
        <span className="extract-local">
          <LockKeyhole size={13} />
          Local only
        </span>
      </div>
      <div className="extract-bench">
        <div className="extract-command">
          <div className="extract-example">
            <Select
              label="Example command"
              value={example.label}
              options={examples.map(({ label }) => ({ value: label, label }))}
              onChange={(v) => choose(examples.find((e) => e.label === v)!)}
            />
          </div>
          <div className="extract-cli routeros-syntax">
            <Terminal size={15} />
            <code>
              <RouterOSCode text={example.command} />
            </code>
            <CopyButton text={example.command} label="Copy RouterOS command" />
          </div>
          <div className="studio-actions">
            {backup && (
              <button
                aria-label="Undo load example"
                title="Undo load example"
                onClick={() => {
                  replace(backup);
                  remember(undefined);
                }}
              >
                <Undo2 />
              </button>
            )}
            <button
              disabled={text === example.text && template === templateFor(example)}
              onClick={() => {
                remember({ text, template });
                replace({ text: example.text, template: templateFor(example) });
              }}
            >
              Load example
            </button>
          </div>
        </div>
        <div className="extract-editors">
          <SourceEditor
            label="RouterOS text"
            source={text}
            onChange={(s) => {
              warn(false);
              update(s);
              inspect(0);
            }}
            output
            disabled={false}
            maxLength={100000}
          />
          <JsonDraft
            label="Query template · JSON"
            text={template}
            edit={(value) => {
              warn(false);
              edit(value);
            }}
            keys={Object.keys(querySchema.shape)}
            maxLength={4096}
          />
        </div>
        <div className="extract-info">
          <span>Paste sanitized print output. Select fields to update the query.</span>
          {input.rows.length > 0 && (
            <code>
              {input.format} · {input.rows.length} {input.rows.length === 1 ? "record" : "records"}
            </code>
          )}
        </div>
      </div>
      {!result ? (
        <p role="alert">{issue}</p>
      ) : !input.rows.length ? (
        <p role="status">Paste RouterOS print results or load an example to detect fields.</p>
      ) : (
        <div className="extract-board studio-card">
          {!result.query.aggregate && columns.length > 0 && (
            <div className="extract-map">
              <div className="studio-line">
                <b>
                  <Columns3 size={16} />
                  Field map{" "}
                  <small>
                    {result?.query.select ? selected.length - missing.length : input.columns.length}{" "}
                    of {input.columns.length} selected
                  </small>
                </b>
                <div className="extract-sample">
                  <button
                    disabled={sample === 0}
                    onClick={() => inspect(sample - 1)}
                    aria-label="Previous input row"
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <span>
                    Row {sample + 1} / {input.rows.length}
                  </span>
                  <button
                    disabled={sample === input.rows.length - 1}
                    onClick={() => inspect(sample + 1)}
                    aria-label="Next input row"
                  >
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
              {overflow && (
                <p role="alert">
                  This selection exceeds the 4,096 character query limit. Remove a field first.
                </p>
              )}
              {missing.length > 0 && (
                <div className="extract-missing">
                  Fields absent from input · {missing.join(", ")}{" "}
                  <button onClick={() => select(columns)}>Use detected fields</button>
                </div>
              )}
              {input.columns.length > 50 && (
                <p>Showing the first 50 fields. Use JSON to select others.</p>
              )}
              <div className="extract-fields" data-wired={mapped}>
                {columns.map((col) => {
                  const on = selected.includes(col);
                  const source = input.rows[sample];
                  const value = Object.hasOwn(source, col) ? source[col] : undefined;
                  return (
                    <button
                      key={col}
                      aria-label={`Include ${col}`}
                      aria-pressed={on}
                      disabled={on ? selected.length <= 1 : selected.length >= 50}
                      onClick={() =>
                        select(on ? selected.filter((k) => k !== col) : [...selected, col])
                      }
                    >
                      <span>
                        <strong title={col}>{col}</strong>
                        {on ? <Check size={14} /> : <Plus size={14} />}
                      </span>
                      <code title={value}>{value || "—"}</code>
                    </button>
                  );
                })}
              </div>
              {mapped && (
                <svg
                  className="extract-wires"
                  viewBox="0 0 700 42"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  {columns.map((col, i) => {
                    const x = ((i + 0.5) * 700) / columns.length;
                    return (
                      <path
                        key={col}
                        data-on={selected.includes(col)}
                        d={
                          selected.includes(col)
                            ? `M${x} 0 V5 Q${x} 19 ${x + (350 - x) * 0.12} 19 H${350 + (x - 350) * 0.12} Q350 19 350 33 V42`
                            : `M${x} 0V10`
                        }
                      />
                    );
                  })}
                </svg>
              )}
            </div>
          )}
          <div className="studio-line extract-result">
            <b aria-live="polite">
              <Cable size={17} />
              Result{" "}
              <small>
                {result.matched} matched · {result.rows.length} shown
              </small>
            </b>
            <div className="studio-actions">
              <button aria-pressed={!json} onClick={() => show(false)}>
                <Table2 />
                Table
              </button>
              <button aria-pressed={json} onClick={() => show(true)}>
                <Braces />
                JSON
              </button>
              <CopyButton text={pretty(result.rows)} label="Copy structured rows" />
            </div>
          </div>
          {json ? (
            <JsonView value={result.rows} maxHeight={400} />
          ) : result.rows.some((item) => Object.keys(item).length) ? (
            <RecordTable
              output={result.rows.map((item) =>
                Object.fromEntries(Object.entries(item).map(([k, v]) => [k, String(v)])),
              )}
            />
          ) : (
            <p>No visible rows. Check the selection and filter fields.</p>
          )}
        </div>
      )}
    </section>
  );
}

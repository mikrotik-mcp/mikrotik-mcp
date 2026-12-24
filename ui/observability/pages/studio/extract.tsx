import { useState } from "react";
import { Table2, Braces, Columns3, ArrowRight } from "lucide-react";
import { CopyButton } from "../../kit";
import { JsonView } from "../../components/highlight";
import { SourceEditor } from "../scripts/router-script-editor";
import { RecordTable } from "../terminal/terminal-table";
import { JsonDraft } from "./source";
import { extract } from "../../../../src/automation/extract";
import { querySchema } from "../../../../src/atlas/query";

export function Extract() {
  const [text, update] = useState(
    "0 R name=ether1 mtu=1500 type=ether\n1 name=ether2 mtu=1400 type=ether\n2 R name=wg-office mtu=1420 type=wireguard",
  );
  const [template, edit] = useState(
    JSON.stringify({ select: ["name", "mtu"], limit: 25 }, null, 2),
  );
  const [json, show] = useState(false);
  let analysis, issue;
  try {
    const query = querySchema.parse(JSON.parse(template));
    analysis = { query, ...extract({ text, query }) };
  } catch (e) {
    issue =
      e instanceof SyntaxError
        ? "Complete the JSON query to resume parsing."
        : "Check the query fields and input. Numeric comparisons need numbers without units.";
  }
  const result = analysis;
  return (
    <section>
      <div className="studio-title">
        <div>
          <h2>Parse output</h2>
          <p>
            Paste sanitized RouterOS print output and choose the fields to keep. Processing stays in
            this tab.
          </p>
        </div>
      </div>
      <div className="studio-pair studio-filters">
        <SourceEditor
          label="RouterOS text"
          source={text}
          onChange={update}
          disabled={false}
          maxLength={100000}
        />
        <JsonDraft
          label="Query template · JSON"
          text={template}
          edit={edit}
          keys={Object.keys(querySchema.shape)}
          maxLength={4096}
        />
      </div>
      {result ? (
        <>
          {!result.query.aggregate && result.columns.length > 0 && (
            <div className="studio-actions studio-columns">
              <Columns3 size={16} /> <span>Fields</span>
              {result.columns.slice(0, 50).map((col) => {
                const current = result.query.select ?? result.columns.slice(0, 50);
                const on = current.includes(col);
                return (
                  <button
                    key={col}
                    aria-pressed={on}
                    disabled={on ? current.length <= 1 : current.length >= 50}
                    onClick={() => {
                      const select = on ? current.filter((k) => k !== col) : [...current, col];
                      edit(JSON.stringify({ ...result.query, select }, null, 2));
                    }}
                  >
                    {col}
                  </button>
                );
              })}
            </div>
          )}
          <div className="studio-card studio-stack">
            <div className="studio-line">
              <b>
                {result.format}
                <ArrowRight size={14} />
                {result.matched} matched · {result.rows.length} shown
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
                <CopyButton
                  text={JSON.stringify(result.rows, null, 2)}
                  label="Copy structured rows"
                />
              </div>
            </div>
            {json ? (
              <JsonView value={result.rows} maxHeight={400} />
            ) : result.rows.length && result.rows.some((row) => Object.keys(row).length) ? (
              <RecordTable
                output={result.rows.map((row) =>
                  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, String(v)])),
                )}
              />
            ) : (
              <p>No visible rows. Check the selection and filter fields.</p>
            )}
          </div>
        </>
      ) : (
        <p role="alert">{issue}</p>
      )}
    </section>
  );
}

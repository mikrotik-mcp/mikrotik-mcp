import { JsonDraft } from "./source";
import { PathMap } from "./path-map";
import { Braces, RotateCcw, Download, Boxes } from "lucide-react";
import { ChrLab } from "./chr";
import { generateLab, clabInput } from "../../../../src/automation/clab";
import { TextInput, Field } from "../../kit";
import { useState } from "react";
import { ZodError } from "zod";
import { analyzeFailure, topology } from "../../../../src/automation/topology";
const initial = {
  nodes: ["home", "nl2", "nl3", "exit"],
  exit: "exit",
  links: [
    { from: "home", to: "nl2" },
    { from: "home", to: "nl3" },
    { from: "nl2", to: "exit" },
    { from: "nl3", to: "exit" },
  ],
  failed: ["nl2"],
};
export function Topology() {
  const [image, setImage] = useState("vrnetlab/mikrotik_routeros:7.17.0");
  const [code, edit] = useState(JSON.stringify(initial, null, 2));
  const [editing, show] = useState(false);
  let valid, error;
  try {
    const data = topology.parse(JSON.parse(code));
    const paths = analyzeFailure(data);
    valid = { data, paths, lab: clabInput.safeParse({ ...data, name: "rehearsal", image }) };
  } catch (e) {
    error =
      e instanceof ZodError
        ? e.issues[0]?.message
        : e instanceof Error
          ? e.message.slice(0, 250)
          : "Check topology";
  }
  const { data, paths, lab } = valid ?? {};
  function outage(failed: string[]) {
    edit(JSON.stringify({ ...data, failed }, null, 2));
  }
  return (
    <section>
      <div className="studio-title">
        <div>
          <h2>Failure lab</h2>
          <p>Toggle a router to trace failover. Select a source to inspect its path.</p>
        </div>
        <div className="studio-actions">
          <button onClick={() => outage([])} disabled={!data?.failed.length}>
            <RotateCcw />
            Restore all
          </button>
          <button aria-pressed={editing} onClick={() => show(!editing)}>
            <Braces />
            Topology JSON
          </button>
        </div>
      </div>
      {editing && (
        <JsonDraft
          label="Topology JSON"
          text={code}
          edit={edit}
          keys={["nodes", "links", "exit", "failed", "from", "to"]}
          maxLength={30000}
        />
      )}
      {error && (
        <div role="alert">
          {error}{" "}
          <button className="studio-go" onClick={() => edit(JSON.stringify(initial, null, 2))}>
            Load example
          </button>
        </div>
      )}
      {data && paths && lab && (
        <>
          <PathMap
            graph={data}
            paths={paths}
            toggle={(n) =>
              outage(
                data.failed.includes(n) ? data.failed.filter((m) => m !== n) : [...data.failed, n],
              )
            }
          />
          <div className="studio-caption">
            Local simulation · The first available next hop wins. No router traffic.
          </div>
        </>
      )}
      <ChrLab graph={data} />
      {lab && (
        <details className="studio-fold">
          <summary>
            <Boxes size={16} />
            Containerlab · physical topology
          </summary>
          <p>
            Choose a trusted, locally available CHR image. The topology includes every link, without
            outage states or addresses. Use an isolated lab host.
          </p>
          <Field label="Tagged image">
            <TextInput value={image} onChange={setImage} label="Tagged image" />
          </Field>
          {lab.success ? (
            <a
              className="studio-go text-center"
              download="rehearsal.clab.yml"
              href={`data:application/yaml;charset=utf-8,${encodeURIComponent(JSON.stringify(generateLab(lab.data), null, 2))}`}
            >
              <Download size={16} />
              Download CHR topology
            </a>
          ) : (
            <p role="alert">
              {lab.error.issues[0]?.path[0] === "image"
                ? "Supply an image name and tag."
                : lab.error.issues[0]?.message}
            </p>
          )}
        </details>
      )}
    </section>
  );
}

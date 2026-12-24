import { Topology } from "./topology";
import { Extract } from "./extract";
import { Workflows } from "./workflows";
import { Events } from "./events";
import { Intent } from "./intent";
import { Ipam } from "./ipam";
import { useState } from "react";
import { TextInput, TextArea, Select } from "../../kit";
import { compareFilters } from "../../../../src/sim/verify";
import "./studio.css";

const demo = "/ip firewall filter\nadd chain=forward action=drop";
function Impact() {
  const [before, setBefore] = useState(demo);
  const [candidate, setCandidate] = useState(
    demo.replace("add", "add chain=forward protocol=tcp dst-port=443 action=accept\nadd"),
  );
  const [source, setSource] = useState("10.0.0.0/8"),
    [destination, setDestination] = useState("0.0.0.0/0");
  const [protocol, setProtocol] = useState<"tcp" | "udp">("tcp");
  const [result, setResult] = useState<ReturnType<typeof compareFilters>>();
  return (
    <section onChangeCapture={() => setResult(undefined)}>
      <h2>Which packets change course?</h2>
      <p>
        Sample exports · IPv4 forward · bridge → ether1 · new connections · after destination NAT
      </p>
      <div className="studio-pair">
        <TextArea
          label="Current filter"
          mono
          rows={7}
          maxLength={200000}
          value={before}
          onChange={setBefore}
        />
        <TextArea
          label="Proposed filter"
          mono
          rows={7}
          maxLength={200000}
          value={candidate}
          onChange={setCandidate}
        />
        <TextInput label="Source" maxLength={64} value={source} onChange={setSource} />
        <TextInput
          label="Destination"
          maxLength={64}
          value={destination}
          onChange={setDestination}
        />
        <Select
          label="Protocol"
          value={protocol}
          options={["tcp", "udp"].map((value) => ({ value, label: value.toUpperCase() }))}
          onChange={(v) => {
            setProtocol(v as typeof protocol);
            setResult(undefined);
          }}
        />
        <button
          className="studio-go"
          disabled={!before.trim() || !candidate.trim()}
          onClick={() =>
            setResult(
              compareFilters({ config_text: before, candidate, source, destination, protocol }),
            )
          }
        >
          Trace both filters →
        </button>
      </div>
      {result && (
        <div aria-live="polite">
          <h3>
            {result.status === "unknown" ? "Incomplete" : `${result.changedCells} changed cells`} ·{" "}
            {result.checked} / {result.cells} checked
          </h3>
          <p>{result.reason}</p>
          {result.changes?.map(({ before, after, packet: p }, i) => (
            <div className="studio-path" key={i}>
              <strong>{before}</strong>
              <code>
                {p.srcAddress}:{p.srcPort} → {p.dstAddress}:{p.dstPort}
              </code>
              <strong>{after}</strong>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
const panels = {
  "Failure lab": Topology,
  "Parse output": Extract,
  Workflows,
  "Incident score": Events,
  Expectations: Intent,
  "Address space": Ipam,
  "Filter impact": Impact,
};
export function AutomationStudio() {
  const [tab, open] = useState<keyof typeof panels>("Filter impact");
  const Panel = panels[tab];
  return (
    <div className="studio">
      <header>
        <h1>Automation Studio</h1>
        <nav aria-label="Studio tools">
          {(Object.keys(panels) as (keyof typeof panels)[]).map((name) => (
            <button key={name} aria-pressed={tab === name} onClick={() => open(name)}>
              {name}
            </button>
          ))}
        </nav>
      </header>
      <Panel />
    </div>
  );
}

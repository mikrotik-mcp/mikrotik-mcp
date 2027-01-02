import { tabTrack } from "../../kit/tab-track";
import {
  Network,
  Workflow,
  ScanText,
  Activity,
  ListChecks,
  Grid2X2,
  ShieldCheck,
  ArrowRight,
  CircuitBoard,
  Route,
} from "lucide-react";
import { SourceEditor } from "../scripts/router-script-editor";
import { Field, TextInput, Select } from "../../kit";
import { Topology } from "./topology";
import { Extract } from "./extract";
import { Workflows } from "./workflows";
import { Events } from "./events";
import { Intent } from "./intent";
import { Ipam } from "./ipam";
import { useState } from "react";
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
    <section>
      <div className="studio-title">
        <div>
          <h2>Filter impact</h2>
          <p>
            Compare new IPv4 connections after destination NAT. Start with the sample exports or
            paste your own.
          </p>
        </div>
      </div>
      <div className="studio-pair studio-filters">
        <SourceEditor
          label="Current filter"
          source={before}
          onChange={(v) => {
            setBefore(v);
            setResult(undefined);
          }}
          disabled={false}
          maxLength={200000}
        />
        <SourceEditor
          label="Proposed filter"
          source={candidate}
          onChange={(v) => {
            setCandidate(v);
            setResult(undefined);
          }}
          disabled={false}
          maxLength={200000}
        />
      </div>
      <div className="studio-wire">
        <Route size={17} />
        bridge
        <ArrowRight />
        forward
        <ArrowRight />
        ether1
      </div>
      <div className="studio-pair studio-trace">
        <Field label="Source">
          <TextInput
            label="Source"
            maxLength={64}
            value={source}
            onChange={(v) => {
              setSource(v);
              setResult(undefined);
            }}
          />
        </Field>
        <Field label="Destination">
          <TextInput
            label="Destination"
            maxLength={64}
            value={destination}
            onChange={(v) => {
              setDestination(v);
              setResult(undefined);
            }}
          />
        </Field>
        <Field label="Protocol">
          <Select
            label="Protocol"
            value={protocol}
            options={["tcp", "udp"].map((value) => ({ value, label: value.toUpperCase() }))}
            onChange={(v) => {
              setProtocol(v as typeof protocol);
              setResult(undefined);
            }}
          />
        </Field>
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
        <div className="studio-verdicts" aria-live="polite">
          <h3>
            {result.status === "unknown"
              ? "Incomplete"
              : `${result.changedCells} changed cell${result.changedCells === 1 ? "" : "s"}`}{" "}
            · {result.checked} / {result.cells} checked
          </h3>
          <p>{result.reason}</p>
          {result.changedCells !== undefined && !!result.checked && (
            <div className="studio-ratio">
              <i style={{ width: `${(100 * result.changedCells) / result.checked}%` }} />
            </div>
          )}
          {result.changes?.map(({ before, after, packet: p }, i) => (
            <div className="studio-path" key={i}>
              <strong data-verdict={before}>{before}</strong>
              <code>
                {p.srcAddress}:{p.srcPort} → {p.dstAddress}:{p.dstPort}
              </code>
              <strong data-verdict={after}>{after}</strong>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
const panels = {
  "Failure lab": [Topology, Network],
  "Parse output": [Extract, ScanText],
  Workflows: [Workflows, Workflow],
  "Incident score": [Events, Activity],
  Expectations: [Intent, ListChecks],
  "Address space": [Ipam, Grid2X2],
  "Filter impact": [Impact, ShieldCheck],
} as const;
export function AutomationStudio() {
  const [tab, open] = useState<keyof typeof panels>("Failure lab");
  const [visited, visit] = useState<(keyof typeof panels)[]>(["Failure lab"]);
  return (
    <div className="studio">
      <header>
        <h1>
          <CircuitBoard aria-hidden="true" size={29} />
          Automation Studio
        </h1>
        <nav ref={tabTrack} aria-label="Studio tools">
          {(Object.keys(panels) as (keyof typeof panels)[]).map((name) => {
            const Icon = panels[name][1];
            return (
              <button
                key={name}
                aria-pressed={tab === name}
                onClick={() => {
                  open(name);
                  if (!visited.includes(name)) visit([...visited, name]);
                }}
              >
                <Icon size={16} aria-hidden="true" />
                {name}
              </button>
            );
          })}
        </nav>
      </header>
      {visited.map((name) => {
        const [Panel] = panels[name];
        return (
          <div hidden={tab !== name} key={name}>
            <Panel />
          </div>
        );
      })}
    </div>
  );
}

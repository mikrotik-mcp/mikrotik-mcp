import { ChrLab } from "./chr";
import { generateLab, clabInput } from "../../../../src/automation/clab";
import { TextInput, Field, TipTarget, TextArea } from "../../kit";
import { useState } from "react";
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
  let model, paths;
  try {
    model = topology.parse(JSON.parse(code));
    paths = analyzeFailure(model);
  } catch (e) {
    return (
      <section>
        <h2>Remove a router from the path</h2>
        <p>Correct the topology to resume the simulation.</p>
        <div className="studio-pair">
          <Field label="Topology JSON">
            <TextArea
              label="Topology JSON"
              mono
              rows={16}
              value={code}
              onChange={edit}
              maxLength={30000}
            />
          </Field>
          <p role="alert">{e instanceof Error ? e.message.slice(0, 250) : "Check topology"}</p>
        </div>
      </section>
    );
  }
  const data = model;
  const lab = clabInput.safeParse({ ...data, name: "rehearsal", image });
  const position = (name: string) => {
    const a = (data.nodes.indexOf(name) * 2 * Math.PI) / data.nodes.length;
    return { x: 220 + 150 * Math.sin(a), y: 175 - 130 * Math.cos(a) };
  };
  return (
    <section>
      <h2>Remove a router from the path</h2>
      <p>
        Toggle nodes to rehearse outages. Links are ordered next hops toward {data.exit}. No device
        traffic.
      </p>
      <div className="studio-pair">
        <Field label="Topology JSON">
          <TextArea
            label="Topology JSON"
            mono
            rows={19}
            value={code}
            onChange={edit}
            maxLength={30000}
          />
        </Field>
        <div>
          <svg
            viewBox="0 0 440 350"
            className="w-full"
            role="img"
            aria-label="Declared topology with offline nodes in amber"
          >
            {data.links.map(({ from, to }) => {
              const a = position(from),
                b = position(to);
              return (
                <line
                  key={`${from}:${to}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke="var(--primary)"
                  strokeWidth="2"
                  strokeDasharray={
                    data.failed.includes(from) || data.failed.includes(to) ? "5 7" : undefined
                  }
                />
              );
            })}
            {data.nodes.map((n) => {
              const { x, y } = position(n);
              return (
                <TipTarget
                  card={{
                    title: n,
                    sub: data.failed.includes(n) ? "Down" : "Up",
                    rows: [
                      {
                        label: "Next hops",
                        value:
                          data.links
                            .filter((l) => l.from === n)
                            .map((l) => l.to)
                            .join(" → ") || "None",
                      },
                    ],
                  }}
                  key={n}
                  transform={`translate(${x},${y})`}
                >
                  <circle
                    r={31}
                    fill="var(--background)"
                    stroke={data.failed.includes(n) ? "var(--warning)" : "var(--primary)"}
                    strokeWidth={3}
                  />
                  <text textAnchor="middle" y={4} fill="currentColor" fontSize={12}>
                    {n.slice(0, 8)}
                  </text>
                </TipTarget>
              );
            })}
          </svg>
          <div className="studio-actions">
            {data.nodes.map((n) => (
              <button
                key={n}
                aria-pressed={data.failed.includes(n)}
                onClick={() =>
                  edit(
                    JSON.stringify(
                      {
                        ...data,
                        failed: data.failed.includes(n)
                          ? data.failed.filter((m) => m !== n)
                          : [...data.failed, n],
                      },
                      null,
                      2,
                    ),
                  )
                }
              >
                {n} · {data.failed.includes(n) ? "down" : "up"}
              </button>
            ))}
          </div>
        </div>
      </div>
      {paths.map((p) => (
        <div className="studio-path" key={p.source}>
          <strong>{p.source}</strong>
          <code>
            {p.before.path.join(" → ")}
            <br />
            {p.after.path.join(" → ")}
          </code>
          <strong>
            {p.after.state}
            {p.changed ? " *" : ""}
          </strong>
        </div>
      ))}
      <p>Top line is baseline. An asterisk marks a changed path or outcome.</p>
      <ChrLab graph={data} />
      <h3>Containerlab · physical topology</h3>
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
          Download CHR topology ↓
        </a>
      ) : (
        <p role="alert">Supply an image name and tag.</p>
      )}
    </section>
  );
}

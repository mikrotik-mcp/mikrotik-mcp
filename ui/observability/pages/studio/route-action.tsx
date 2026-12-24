import { useEffect, useState } from "react";
import { Field, Select, Switch } from "../../kit";
import { api, postOperation } from "../../services/api";
import type { Flow } from "../../../../src/automation/flows";
import type { RoutingPolicy } from "../../../../src/service-routing/model";

export function RouteAction({
  device,
  revision,
  flow,
  change,
  saved,
}: {
  device: string;
  revision: number;
  flow: Flow;
  change: (route: Flow["route"]) => void;
  saved: boolean;
}) {
  const [policies, set] = useState<RoutingPolicy[]>([]),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [approval, consent] = useState("");
  const path = `/api/service-routing`,
    scope = `?device=${encodeURIComponent(device)}`;
  useEffect(() => {
    const c = new AbortController();
    void api<{ policies: RoutingPolicy[] }>(path + scope, c.signal)
      .then((data) => set(data.policies))
      .catch(() => {
        if (!c.signal.aborted) fail("Could not load service policies.");
      });
    return () => c.abort();
  }, [scope, path]);
  const choices = policies.filter((p) => p.target && p.state === "active" && p.tables.length > 1);
  const p = choices.find((v) => v.id === flow.route?.policyId);
  const exits = p?.tables.filter((t) => t !== p.activeTable) ?? [];
  const table = flow.route?.table;
  const signature = JSON.stringify([device, revision, flow, p?.activeTable]);
  async function submit(action: "probe" | "arm" | "pause") {
    if (!p) return;
    wait(true);
    fail("");
    try {
      const result = await postOperation<RoutingPolicy>(
        `${path}/${action === "probe" ? "probe" : "arm"}${scope}`,
        action === "probe"
          ? { id: p.id }
          : action === "pause"
            ? { id: p.id, minutes: 0, confirm: true }
            : {
                id: p.id,
                minutes: 30,
                confirm: true,
                workflow: { name: flow.name, revision, table },
              },
      );
      set((items) => items.map((v) => (v.id === p.id ? result : v)));
    } catch (e) {
      fail(e instanceof Error ? e.message : "Cannot update routing authorization.");
    } finally {
      wait(false);
      consent("");
    }
  }
  return (
    <div className="grid gap-3">
      <div className="studio-pair">
        <Field label="Active service policy">
          <Select
            label="Active service policy"
            disabled={busy}
            value={p?.id}
            options={choices.map((v) => ({ label: v.name, value: v.id }))}
            onChange={(id) => {
              const target = choices.find((v) => v.id === id);
              change({
                policyId: id,
                table: target?.tables.find((t) => t !== target.activeTable) ?? "",
              });
              consent("");
            }}
          />
        </Field>
        <Field label="Destination VRF">
          <Select
            label="Destination VRF"
            disabled={!p || busy}
            value={table}
            options={exits.map((value) => ({ value, label: value }))}
            onChange={(v) => {
              if (p) change({ policyId: p.id, table: v });
              consent("");
            }}
          />
        </Field>
      </div>
      {!choices.length && (
        <p>Apply a policy with an approved HTTPS target and two exits in Service Routing first.</p>
      )}
      {p && (
        <>
          <div className="studio-path">
            <strong>{p.activeTable}</strong>
            <code>
              {p.host} · {p.sources.join(", ")}
            </code>
            <strong>→ {table}</strong>
          </div>
          {p.tables.map((t) => (
            <div key={t} className="flex justify-between gap-2">
              <span>{t}</span>
              <b>{p.samples.findLast((s) => s.table === t)?.state ?? "Unchecked"}</b>
            </div>
          ))}
          {p.armedUntil && (
            <p>
              Last reported authorization until {new Date(p.armedUntil).toLocaleTimeString()} ·{" "}
              {p.workflow?.name ?? "Periodic failover"}
            </p>
          )}
          <p>
            Enable and save this rule, then check every exit. A new authorization replaces the
            existing monitor. Roll back a completed switch in Service Routing.
          </p>
          <Switch
            label={`Allow one switch on ${device} to ${table ?? "the selected VRF"} within 30 minutes`}
            checked={approval === signature}
            disabled={busy || !saved || !flow.enabled || !exits.includes(table ?? "")}
            onCheckedChange={(v) => consent(v ? signature : "")}
          />
          <div className="studio-actions">
            <button disabled={busy} onClick={() => void submit("probe")}>
              Check exits
            </button>
            <button
              disabled={busy || !saved || !flow.enabled || approval !== signature}
              className="studio-go"
              onClick={() => void submit("arm")}
            >
              Authorize once
            </button>
            {p.armedUntil && (
              <button disabled={busy} onClick={() => void submit("pause")}>
                Pause policy
              </button>
            )}
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

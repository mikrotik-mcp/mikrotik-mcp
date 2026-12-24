import { Field, TextInput, TextArea, NumberInput } from "../../kit";
import type { auditLeases } from "../../../../src/automation/leases";
import { api, postJson } from "../../services/api";
import { useEffect, useState } from "react";
import { RouterPicker } from "../../components/monitoring-ui";
import { planAddresses } from "../../../../src/automation/ipam";
export function Ipam() {
  const [pool, P] = useState("10.20.0.0/24"),
    [hosts, H] = useState<number | null>(50),
    [occupied, O] = useState("10.20.0.0/26\n10.20.0.129"),
    [netbox, N] = useState("[]");
  const [device, setDevice] = useState(""),
    [devices, setDevices] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    const c = new AbortController();
    void api<{ devices: { name: string }[] }>("/api/devices", c.signal)
      .then((data) => setDevices(data.devices.map((d) => d.name)))
      .catch(() => {
        if (!c.signal.aborted) setError("Unable to load devices.");
      });
    return () => c.abort();
  }, []);
  const [origin, source] = useState("");
  async function load() {
    setBusy(true);
    setError("");
    try {
      const response = await postJson<{ netbox: { address: string }[] }>(
        `/api/automation/netbox?device=${encodeURIComponent(device)}`,
        {
          pool,
          hosts,
          occupied: occupied
            .trim()
            .split(/[,\s]+/)
            .filter(Boolean),
        },
      );
      if (response) {
        N(JSON.stringify(response.netbox));
        source(device);
      }
    } catch {
      setError(
        "NetBox unavailable. Check the device, inventory and server configuration. The previous input is unchanged.",
      );
    } finally {
      setBusy(false);
    }
  }
  const [audit, setAudit] = useState<ReturnType<typeof auditLeases>>();
  async function readLeases() {
    setBusy(true);
    setError("");
    setAudit(undefined);
    try {
      setAudit(
        await postJson<ReturnType<typeof auditLeases>>(
          `/api/automation/leases?device=${encodeURIComponent(device)}`,
          { days: 180 },
        ),
      );
    } catch {
      setError("Could not read the lease and ARP tables. Check access and table size.");
    } finally {
      setBusy(false);
    }
  }
  let result;
  try {
    result = planAddresses({
      pool,
      hosts: hosts ?? 0,
      occupied: occupied
        .trim()
        .split(/[,\s]+/)
        .filter(Boolean),
      netbox: JSON.parse(netbox),
    });
  } catch {
    result = null;
  }
  return (
    <section>
      <h2>Carve out an address block</h2>
      <div className="studio-actions">
        <RouterPicker
          value={device}
          routers={devices}
          onChange={(d) => {
            setDevice(d);
            setAudit(undefined);
          }}
          disabled={busy}
        />
        <button disabled={busy || !device} onClick={() => void load()}>
          Replace NetBox input from server
        </button>
      </div>
      <div className="studio-actions">
        <button disabled={busy || !device} onClick={() => void readLeases()}>
          Read live DHCP and ARP
        </button>
        {audit && (
          <button
            disabled={busy}
            onClick={() =>
              O(
                [...new Set([...occupied.split(/[,\s]+/).filter(Boolean), ...audit.occupied])].join(
                  "\n",
                ),
              )
            }
          >
            Merge {audit.occupied.length} observed addresses
          </button>
        )}
      </div>
      {audit && (
        <details open>
          <summary>
            {audit.stale.length} stale reservations · {audit.conflicts.length} possible conflicts
          </summary>
          <p>Review across routing domains. Existing leases remain reserved.</p>
          {audit.stale.map((v, i) => (
            <div key={i} className="studio-path">
              {v.address} · {v.mac} · last seen {v.days} days ago
            </div>
          ))}
          {audit.conflicts.map((v) => (
            <div key={v.ip} className="studio-path">
              {v.ip} · {v.owners.join(" / ")}
            </div>
          ))}
        </details>
      )}
      {origin && <p>Last loaded from {origin}</p>}
      {error && <p role="alert">{error}</p>}
      <p>
        Replace the sample with all known reservations and routed subnets. Candidates require
        independent verification.
      </p>
      <div className="studio-pair">
        <Field label="Parent network">
          <TextInput label="Parent network" value={pool} onChange={P} />
        </Field>
        <Field label="Hosts required">
          <NumberInput label="Hosts required" value={hosts} onChange={H} min={1} max={65534} />
        </Field>
        <Field label="Occupied IPs or entire CIDRs">
          <TextArea
            mono
            label="Occupied IPs or entire CIDRs"
            value={occupied}
            onChange={O}
            maxLength={100000}
          />
        </Field>
        <Field label="NetBox IP results array">
          <TextArea
            mono
            label="NetBox IP results array"
            value={netbox}
            onChange={(value) => {
              source("");
              N(value);
            }}
            disabled={busy}
            maxLength={500000}
          />
        </Field>
      </div>
      {result ? (
        <>
          <h3>
            {result.used} / {result.total} addresses covered
          </h3>
          <meter
            className="w-full"
            aria-label="Address coverage"
            value={result.used}
            max={result.total}
          />
          <h3>Allocation candidates</h3>
          <div className="studio-actions">
            {result.candidates.map((c) => (
              <code className="rounded-md border p-3" key={c}>
                {c}
              </code>
            ))}
            {!result.candidates.length && "No contiguous space fits."}
          </div>
          {[
            ["Overlapping entries", result.overlaps.map((p) => p.join(" ↔ "))],
            ["Only in NetBox", result.onlyInNetBox],
            ["Only in inventory", result.onlyInInventory],
          ].map(([label, items]) => (
            <details key={String(label)}>
              <summary>
                {label} · {items.length}
              </summary>
              <code className="break-all">{Array.isArray(items) && items.join(", ")}</code>
            </details>
          ))}
        </>
      ) : (
        <p role="alert">Check the IPv4 ranges, host count and NetBox JSON array.</p>
      )}
    </section>
  );
}

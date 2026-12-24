import { useState } from "react";
import { TextInput, TextArea, NumberInput } from "../../kit";
import { planAddresses } from "../../../../src/automation/ipam";
export function Ipam() {
  const [pool, P] = useState("10.20.0.0/24"),
    [hosts, H] = useState<number | null>(50),
    [occupied, O] = useState("10.20.0.0/26\n10.20.0.129"),
    [netbox, N] = useState("[]");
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
      <p>
        Replace the sample with all known reservations and routed subnets. Candidates require
        independent verification.
      </p>
      <div className="studio-pair">
        <TextInput label="Parent network" value={pool} onChange={P} />
        <NumberInput label="Hosts required" value={hosts} onChange={H} min={1} max={65534} />
        <TextArea
          mono
          label="Occupied IPs or entire CIDRs"
          value={occupied}
          onChange={O}
          maxLength={100000}
        />
        <TextArea
          mono
          label="NetBox IP results array"
          value={netbox}
          onChange={N}
          maxLength={500000}
        />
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

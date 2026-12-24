import { useState } from "react";
import { CopyButton } from "../../kit";
import { formatIp, parseCidr } from "../../../../src/sim/ip";
import type { planAddresses } from "../../../../src/automation/ipam";

export function AddressMap({
  pool,
  ranges,
  result,
}: {
  pool: string;
  ranges: string[];
  result: ReturnType<typeof planAddresses>;
}) {
  const [picked, pick] = useState("");
  const candidate = result.candidates.includes(picked) ? picked : result.candidates[0];
  const { network } = parseCidr(pool)!;
  const count = Math.min(256, result.total);
  const step = result.total / count;
  const cells = new Set<number>();
  function mark(range: string, target: Set<number>) {
    const block = parseCidr(range);
    if (!block) return;
    const start = block.network - network;
    const end = start + 2 ** (32 - block.prefix);
    for (
      let i = Math.max(0, Math.floor(start / step));
      i < Math.min(count, Math.ceil(end / step));
      i++
    )
      target.add(i);
  }
  for (const r of ranges) mark(r, cells);
  const choice = new Set<number>();
  if (candidate) mark(candidate, choice);
  const prefix = 32 - Math.log2(step);
  return (
    <div className="studio-card studio-stack address-map">
      <div className="studio-line">
        <div>
          <div className="studio-kicker">Address coverage</div>
          <h2>
            {result.used.toLocaleString()} <span>/ {result.total.toLocaleString()}</span>
          </h2>
        </div>
        <div className="address-key">
          <span>Reserved</span>
          <span>Candidate</span>
          <span>Free</span>
        </div>
      </div>
      <div>
        <div
          className="address-matrix"
          role="img"
          aria-label={`${result.used} of ${result.total} covered. Selected block ${candidate ?? "none"}.`}
          style={{ gridTemplateColumns: `repeat(${Math.min(32, count)},1fr)` }}
        >
          {Array.from({ length: count }, (_, i) => (
            <i
              key={i}
              title={`${formatIp(network + i * step)}/${prefix}`}
              data-used={cells.has(i)}
              data-selected={choice.has(i)}
            />
          ))}
        </div>
        <div className="studio-line">
          <code>{formatIp(network)}</code>
          <span>/{prefix} per cell</span>
          <code>{formatIp(network + result.total - 1)}</code>
        </div>
        {step > 1 && (
          <p>
            Each cell represents {step.toLocaleString()} addresses. A split cell contains
            reservations and part of the candidate.
          </p>
        )}
      </div>
      <div className="studio-line">
        <b>Allocation candidates</b>
        {candidate && <CopyButton text={candidate} label="Copy selected CIDR" />}
      </div>
      <div className="studio-actions">
        {result.candidates.map((c) => (
          <button key={c} aria-pressed={candidate === c} onClick={() => pick(c)}>
            <code>{c}</code>
          </button>
        ))}
        {!candidate && (
          <p>No contiguous space fits. Reduce the host count or check a larger network.</p>
        )}
      </div>
    </div>
  );
}

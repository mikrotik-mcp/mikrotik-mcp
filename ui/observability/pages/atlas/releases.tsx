import { JsonView } from "../../components/highlight";
import { useState } from "react";
import { ArrowLeftRight, ChevronRight, GitBranch, ListChecks } from "lucide-react";
import { Checkbox, CopyButton } from "../../kit";
import type { Results } from "./catalog";

export function ReleaseRange({
  versions,
  from,
  to,
  change,
}: {
  versions: string[];
  from: string;
  to: string;
  change: (from: string, to: string) => void;
}) {
  const stable = versions.filter((v) => /^\d+\.\d+(\.\d+)?$/.test(v));
  const recent = stable.slice(0, 9).reverse();
  return (
    <section className="ax-range">
      <div className="ax-trip">
        <div>
          <small className="ax-kicker">Baseline</small>
          <strong>{from || "—"}</strong>
        </div>
        <div>
          <button type="button" onClick={() => change(to, from)} aria-label="Swap versions">
            <ArrowLeftRight size={18} />
          </button>
        </div>
        <div>
          <small className="ax-kicker">Target</small>
          <strong>{to || "—"}</strong>
        </div>
      </div>
      {recent.length > 0 && (
        <>
          <div className="ax-summary">
            <span className="ax-kicker">Choose a recent stable target</span>
            <span>
              {stable.length} stable · {versions.length} indexed
            </span>
          </div>
          <div className="ax-track" aria-label="Recent stable releases">
            {recent.map((v) => (
              <button
                type="button"
                key={v}
                aria-pressed={to === v}
                disabled={v === from}
                onClick={() => change(from, v)}
              >
                {v}
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export function UpgradeSteps({ device, to, data }: { device: string; to: string; data?: Results }) {
  const [checks, setChecks] = useState<string[]>([]);
  const steps = [
    "Verify the source version",
    "Save a recovery copy",
    "Check packages and architecture",
  ];
  return (
    <section className="ax-plan">
      <div>
        <span className="ax-kicker">
          <GitBranch size={16} />
          Upgrade path
        </span>
        <div className="ax-itinerary">
          <strong>{device || "Select a router"}</strong>
          <ChevronRight />
          <strong>{to || "Target version"}</strong>
        </div>
        <p>
          {data?.snapshot
            ? `Snapshot · ${data.snapshot}`
            : "Uses the latest saved export. No changes are applied."}
        </p>
        <a className="ax-link" href="#/snapshots">
          Capture a fresh snapshot →
        </a>
      </div>
      <div>
        <span className="ax-kicker">
          <ListChecks size={16} />
          Preparation · {checks.length} / {steps.length}
        </span>
        {steps.map((s) => (
          <Checkbox
            key={s}
            label={s}
            checked={checks.includes(s)}
            onCheckedChange={(checked) =>
              setChecks(checked ? [...checks, s] : checks.filter((k) => k !== s))
            }
          />
        ))}
      </div>
    </section>
  );
}

export function Draft({ body, tool }: { body: object; tool: string }) {
  const text = JSON.stringify(body, null, 2);
  return (
    <section className="ax-draft">
      <div className="ax-summary">
        <span className="ax-kicker">MCP arguments · draft</span>
        <CopyButton text={text} label="Copy arguments" />
      </div>
      <code>{tool}</code>
      <JsonView value={body} maxHeight={300} />
    </section>
  );
}

import { tabTrack } from "../../kit/tab-track";
import { useState } from "react";
import { ArrowRight, BadgeCheck, Timer, UserRound, ShieldCheck } from "lucide-react";
import { needsApproval } from "../../../../src/core/approval-policy";
import type { AtlasSettings } from "../../../../src/observability/atlas-settings";

export function PolicyPreview({
  policy,
  dual,
}: {
  policy: AtlasSettings["policy"];
  dual: boolean;
}) {
  const [same, setSame] = useState(false);
  const risks = ["READ", "WRITE", "WRITE_IDEMPOTENT", "DESTRUCTIVE", "DANGEROUS"] as const;
  return (
    <article className="ax-policy">
      <div className="ax-summary">
        <span className="ax-kicker">
          {dual ? "Two-person rule · example" : "Draft policy coverage"}
        </span>
        <Timer size={16} /> <b>{policy.ttlMinutes} min</b>
      </div>
      {dual ? (
        <>
          <div className="ax-people">
            <div>
              <UserRound />
              <strong>Admin A</strong>
              <small>Requester</small>
            </div>
            <ArrowRight size={22} />
            <div data-same={same}>
              <BadgeCheck />
              <strong>{same ? "Admin A" : "Admin B"}</strong>
              <small>Reviewer</small>
            </div>
          </div>
          <div ref={tabTrack} className="ax-tabs">
            {["Different admin", "Same admin"].map((label, i) => (
              <button
                type="button"
                aria-pressed={same === !!i}
                key={label}
                onClick={() => setSame(!!i)}
              >
                {label}
              </button>
            ))}
          </div>
          <p>
            {same
              ? "A requester cannot approve their own request."
              : "A different administrator can review the exact request with a valid admin token."}{" "}
            This example never submits a decision.
          </p>
        </>
      ) : (
        <>
          <div className="ax-scale">
            {risks.map((risk, i) => {
              const gate = needsApproval(policy, risk);
              return (
                <div key={risk} data-gated={gate}>
                  <span aria-hidden="true">
                    {risks.map((v, j) => (
                      <i key={v} data-fill={j <= i} />
                    ))}
                  </span>
                  <b>{risk}</b>
                  <small>{gate ? "Wait for review" : "No review"}</small>
                </div>
              );
            })}
          </div>
          <p>
            {policy.enabled
              ? policy.fourEyes
                ? "A second administrator must review each protected request."
                : "Reviewers inspect the redacted arguments before a retry."
              : "Enable approvals to preview the threshold."}{" "}
            Access rules still apply.
          </p>
        </>
      )}
      <a className="ax-link" href="#/access">
        <ShieldCheck size={16} />
        Inspect access scope
      </a>
    </article>
  );
}

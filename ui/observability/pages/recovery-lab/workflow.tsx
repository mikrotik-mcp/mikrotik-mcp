import { StepTrail } from "../config/config-charts";
import "./workflow.css";

/** Persistent context for workflows which may pause between steps. */
export function Workflow({
  labels,
  active,
  hint,
}: {
  labels: string[];
  active: number;
  hint: string;
}) {
  return (
    <section className="recovery-workflow" aria-label="Progress">
      <StepTrail labels={labels} active={active} />
      <div role="status" aria-atomic="true">
        <strong>
          {active < labels.length ? `Step ${active + 1} of ${labels.length}` : "Cleanup complete"}
        </strong>
        <span>{hint}</span>
      </div>
    </section>
  );
}

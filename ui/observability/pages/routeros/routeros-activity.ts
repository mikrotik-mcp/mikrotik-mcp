import type { ToolEvent } from "../../types";

/** Summarize the newest-first feed for one router without counting approvals as executions. */
export function routerosActivity(events: ToolEvent[], device: string, tools: ReadonlySet<string>) {
  let reads = 0;
  let changes = 0;
  let errors = 0;
  const latest: ToolEvent[] = [];
  const failures: ToolEvent[] = [];
  for (const event of events) {
    if (event.device !== device || !tools.has(event.tool)) continue;
    if (event.risk === "READ") reads++;
    else changes++;
    if (event.isError) {
      errors++;
      if (failures.length < 3) failures.push(event);
    }
    if (latest.length < 3) latest.push(event);
  }
  return { reads, changes, errors, latest, failures };
}

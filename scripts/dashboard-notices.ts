import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../src/paths";

/** Both packaging paths ship identical attribution alongside the dashboard. */
export function writeDashboardNotices(directory: string) {
  // Keep the license texts alongside packaged HTML, separate from executable code.
  const licenses = join(PROJECT_ROOT, "third-party/memory-dashboard");
  writeFileSync(
    join(directory, "NOTICE"),
    readdirSync(licenses)
      .sort()
      .map((name) => `${name}\n${readFileSync(join(licenses, name), "utf8")}`)
      .concat(
        readFileSync(join(PROJECT_ROOT, "third-party/GEIST-LICENSE"), "utf8"),
        readFileSync(join(PROJECT_ROOT, "third-party/unslop-dashboard.LICENSE"), "utf8"),
        readFileSync(join(PROJECT_ROOT, "ui/observability/components/ui/cult-ui.LICENSE"), "utf8"),
      )
      .join("\n\n"),
  );
}

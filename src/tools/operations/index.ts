import type { ToolModule } from "../../core/registry";
import { auditRouterosCoverage } from "./audit-routeros-coverage";
import { diffRouterosCapabilities } from "./diff-routeros-capabilities";
export const operations: ToolModule = [auditRouterosCoverage, diffRouterosCapabilities];

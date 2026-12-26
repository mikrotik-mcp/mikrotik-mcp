import type { ToolModule } from "../../core/registry";
import { auditRouterosCoverage } from "./audit-routeros-coverage";
export const operations: ToolModule = [auditRouterosCoverage];

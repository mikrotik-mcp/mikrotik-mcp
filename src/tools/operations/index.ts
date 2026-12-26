import type { ToolModule } from "../../core/registry";
import { auditRouterosCoverage } from "./audit-routeros-coverage";
import { diffRouterosCapabilities } from "./diff-routeros-capabilities";
import { auditVlanPath } from "./audit-vlan-path";
import { preflightManagementAccess } from "./preflight-management-access";
import { explainRouteSelection } from "./explain-route-selection";
export const operations: ToolModule = [
  auditRouterosCoverage,
  diffRouterosCapabilities,
  auditVlanPath,
  preflightManagementAccess,
  explainRouteSelection,
];

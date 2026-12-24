import { analyzeFailure, topology } from "../automation/topology";
import { extract, extraction } from "../automation/extract";
import { defineTool, READ } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { planAddresses, ipamInput } from "../automation/ipam";
export const automationTools: ToolModule = [
  defineTool({
    name: "analyze_failure_impact",
    title: "Rehearse network failures",
    description:
      "Trace ordered directed next hops toward a declared exit before and after specified node outages. Detect loops, stranded nodes and changed paths. Offline topology model only, no protocol convergence or firewall inference.",
    annotations: READ,
    inputSchema: topology.shape,
    handler(a) {
      return JSON.stringify(analyzeFailure(a));
    },
  }),
  defineTool({
    name: "parse_routeros_output",
    title: "Extract structured RouterOS rows",
    description:
      "Apply a reusable JSON filter, projection or aggregation to supplied sanitized RouterOS print text (key-value, columnar or detail). Remove credentials before submission. No router I/O.",
    annotations: READ,
    inputSchema: extraction.shape,
    handler(a) {
      return JSON.stringify(extract(a));
    },
  }),
  defineTool({
    name: "plan_ip_allocation",
    title: "Reconcile IPv4 space",
    annotations: READ,
    description:
      "Plan aligned IPv4 candidates from supplied occupied ranges and NetBox IP results. Use hosts=1 for individual addresses. Reports union coverage and overlap witnesses. An omitted reservation can invalidate the plan. No writes.",
    inputSchema: ipamInput.shape,
    handler(a) {
      return JSON.stringify(planAddresses(a));
    },
  }),
];

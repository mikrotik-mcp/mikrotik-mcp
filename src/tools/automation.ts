import { defineTool, READ } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { planAddresses, ipamInput } from "../automation/ipam";
export const automationTools: ToolModule = [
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

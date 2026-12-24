import { z } from "zod";
import { rows } from "../home/read";
import { auditLeases } from "../automation/leases";
import { reconciliation, compareNetBox } from "../automation/netbox";
import { assertDeviceAccess } from "../core/scoped-access";
import { resolveDeviceName } from "../core/runtime";
import { analyzeFailure, topology } from "../automation/topology";
import { extract, extraction } from "../automation/extract";
import { defineTool, READ } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { planAddresses, ipamInput } from "../automation/ipam";
export const automationTools: ToolModule = [
  defineTool({
    name: "find_orphan_reservations",
    title: "Audit DHCP reservations and ARP conflicts",
    annotations: READ,
    description:
      "Read live DHCP leases and IPv4 ARP. Report non-bound static reservations older than the threshold and IPs observed with multiple MACs. A stale record or overlapping VRFs can explain a finding. Never releases an address.",
    inputSchema: { days: z.number().int().min(1).max(3650).default(180) },
    async handler(a, ctx) {
      assertDeviceAccess([resolveDeviceName(ctx.device)], "find_orphan_reservations", "READ");
      const leases = await rows(
        "/ip dhcp-server lease",
        "address,mac-address,dynamic,status,last-seen",
        ctx,
      );
      const arp = await rows("/ip arp", "address,mac-address", ctx);
      return JSON.stringify(auditLeases(leases, arp, a.days));
    },
  }),
  defineTool({
    name: "compare_netbox_inventory",
    title: "Read NetBox IPv4 inventory",
    annotations: READ,
    description:
      "Fetch the server-configured device-specific NetBox IPv4 selection and reconcile supplied host addresses and occupied ranges. Requires a scoped read token on the server. Returns IPs and a candidate plan without reserving addresses.",
    inputSchema: reconciliation.shape,
    async handler(a, ctx) {
      const device = resolveDeviceName(ctx.device);
      assertDeviceAccess([device], "compare_netbox_inventory", "READ");
      return JSON.stringify(await compareNetBox(a, device));
    },
  }),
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

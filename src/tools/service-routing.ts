import { z } from "zod";
import { defineTool, READ, WRITE } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { routingInput } from "../service-routing/model";
import {
  listRouting,
  createRouting,
  routingInventory,
  routingAddressPage,
  routingTraffic,
  probeRouting,
  probeRouterHttps,
  previewRouting,
  applyRouting,
  armRouting,
  rollbackRouting,
} from "../service-routing/service";

export const serviceRoutingTools: ToolModule = [
  defineTool({
    name: "probe_router_https",
    title: "Check an HTTPS Endpoint from the Router",
    annotations: READ,
    description:
      "Run one HTTPS HEAD fetch from the selected router's main routing context, optionally bound to a source IP. " +
      "Select an HTTPS alias from serviceProbes.targets. The request uses an approved resolved IP, verifies TLS, " +
      "disables redirects and stores no file or body. Requires no saved routing policy. For VRF comparisons use " +
      "probe_service_routing. For TCP-only monitoring of a SOCKS or VPN listener use add_netwatch with type=tcp-conn.",
    inputSchema: {
      target: z.string().min(1).max(64).describe("Administrator-configured HTTPS target alias"),
      src_address: z.union([z.ipv4(), z.ipv6()]).optional(),
    },
    async handler(a, ctx) {
      return JSON.stringify(await probeRouterHttps(a.target, a.src_address, ctx));
    },
  }),
  defineTool({
    name: "list_service_routing",
    title: "List Service Routing Policies",
    annotations: READ,
    description:
      "Read persistent domain routing policies, path evidence, primary exit, history and authorization expiry for this router. No probes or router changes.",
    inputSchema: {},
    async handler(_, ctx) {
      return JSON.stringify(await listRouting(ctx));
    },
  }),
  defineTool({
    name: "service_routing_inventory",
    title: "Inspect Router Routing Configuration",
    annotations: READ,
    description:
      "Read live IPv4/IPv6 routes, ordered mangle and routing rules, address lists, tables, VRFs and filter rules independently of saved MCP policies. Includes dynamic/disabled entries, per-section failures and observation timestamps; bounded reads, 20-second cache. Missing data is not zero. Also lists enabled FIB exits and approved HTTPS aliases. Table presence is not path health; HTTPS exit probes require a matching VRF. No router changes.",
    inputSchema: {},
    async handler(_, ctx) {
      return JSON.stringify(await routingInventory(ctx));
    },
  }),
  defineTool({
    name: "service_routing_address_page",
    title: "Read Routing Address List Page",
    annotations: READ,
    description:
      "Read the next bounded page of this router's IPv4 or IPv6 address-list members. Use nextOffset from service_routing_inventory or the preceding page. At most 200 rows per request; live lists may change between pages. Read-only, no router changes.",
    inputSchema: {
      family: z.enum(["ipv4", "ipv6"]),
      offset: z.number().int().min(0).max(1_000_000).default(0),
    },
    async handler(a, ctx) {
      return JSON.stringify(await routingAddressPage(a.family, a.offset, ctx));
    },
  }),
  defineTool({
    name: "service_routing_traffic",
    title: "Read Service Routing Traffic",
    annotations: READ,
    description:
      "Read the exact active MCP-owned routing mark's client-to-service byte and packet counters for one saved policy. Decimal strings preserve 64-bit totals. Four-second cache; missing, disabled or modified rules are unavailable, not zero. Excludes return/download traffic and does not prove delivery, DNS coverage or billing usage. No reset or router change.",
    inputSchema: { id: z.uuid() },
    async handler(a, ctx) {
      return JSON.stringify(await routingTraffic(a.id, ctx));
    },
  }),
  defineTool({
    name: "create_service_routing",
    title: "Create Service Routing Draft",
    annotations: WRITE,
    description:
      "Save a single-family exact domain or *.example.com route for explicit client subnets. The wildcard excludes the apex and requires client DNS through this router, existing remote DNS, RouterOS 7.17+ and dnsLearningConfirmed. Wildcard FWD bypasses adlists for matching DNS queries. HTTPS target is optional for manual routing, required for health probes/failover; when domain is absent use the approved target's host (legacy). Shared CDN IPs can affect other services. No router change until preview and explicit apply. Never infer authorization from a draft.",
    inputSchema: routingInput.shape,
    async handler(a, ctx) {
      return JSON.stringify(await createRouting(a, ctx));
    },
  }),
  defineTool({
    name: "probe_service_routing",
    title: "Probe Service Exits",
    annotations: READ,
    description:
      "Run bounded, IP-approved HTTPS HEAD fetches from the router through matching VRFs, certificate validation on, redirects off. No files/bodies stored. Table-only exits remain UNKNOWN. SSH overhead is included; not end-client reachability or throughput proof.",
    inputSchema: { id: z.uuid() },
    async handler(a, ctx) {
      return JSON.stringify(await probeRouting(a.id, ctx));
    },
  }),
  defineTool({
    name: "preview_service_routing",
    title: "Preview Service Routing Change",
    annotations: READ,
    description:
      "Read router state and save a two-minute state-bound preview for applying/switching or removing owned rules. Reject FastTrack, overlapping wildcard DNS and foreign routing conflicts unless before-existing precedence was explicitly selected. Wildcard plans add an owned DNS FWD learner, not DNS interception. Does not create exits, NAT or change the router until apply.",
    inputSchema: {
      id: z.uuid(),
      table: z.string().min(1).max(64),
      remove: z.boolean().default(false),
    },
    async handler(a, ctx) {
      return JSON.stringify(await previewRouting(a.id, a.table, a.remove, ctx));
    },
  }),
  defineTool({
    name: "apply_service_routing",
    title: "Apply Approved Service Routing Preview",
    annotations: WRITE,
    description:
      "After explicit user confirmation, apply the exact fresh preview with a backup, exclusive Safe Mode and read-back. Router DNS maintains the owned destination list. Does not touch output/input chains. An ambiguous write is never retried; inspect router state. An apply pauses automatic failover.",
    inputSchema: { id: z.uuid(), planId: z.uuid(), confirm: z.boolean().default(false) },
    async handler(a, ctx) {
      return JSON.stringify(await applyRouting(a.id, a.planId, a.confirm, ctx));
    },
  }),
  defineTool({
    name: "rollback_service_routing",
    title: "Restore the previous verified service exit",
    annotations: WRITE,
    description:
      "With explicit confirmation of the current rollback ID from list_service_routing, switch one owned policy back. Requires unchanged router facts, healthy previous VRF, snapshot, Safe Mode and read-back. Pauses automation.",
    inputSchema: { id: z.uuid(), rollbackId: z.uuid(), confirm: z.boolean() },
    async handler(a, ctx) {
      return JSON.stringify(await rollbackRouting(a.id, a.rollbackId, a.confirm, ctx));
    },
  }),
  defineTool({
    name: "arm_service_routing",
    title: "Authorize Time-Limited Service Failover",
    annotations: WRITE,
    description:
      "Explicitly authorize automatic switching between saved exits for 1-60 minutes, or pause with 0. Requires fresh passing VRF evidence for every exit and cooldown. For a one-shot event switch provide workflow name, saved revision and destination table with separate explicit consent. This disables periodic switching. Defaults to repeated definite failures. Only set optimizeLatency after separate explicit consent to switch healthy routes when three consecutive paired HTTPS probes are at least 25% and 30 ms faster; UNKNOWN never triggers a switch. Expiry stops automation but retains the current route. No new exits or global policy rewrites.",
    inputSchema: {
      id: z.uuid(),
      minutes: z.number().int().min(0).max(60),
      optimizeLatency: z.boolean().optional(),
      workflow: z
        .object({
          name: z.string().min(1).max(64),
          revision: z.number().int().positive(),
          table: z.string().min(1).max(64),
        })
        .optional(),
      confirm: z.boolean().default(false),
    },
    async handler(a, ctx) {
      return JSON.stringify(
        await armRouting(a.id, a.minutes, a.confirm, ctx, a.optimizeLatency, a.workflow),
      );
    },
  }),
];

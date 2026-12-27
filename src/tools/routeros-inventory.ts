/** Fixed read projections from the RouterOS 7.25.3 and 7.26 trees and model-specific CLI reference.
 * Keep CLI fields and scope local. Do not select secrets, scripts or payloads.
 */
import { routerOSVersion, isRouterOS6, legacyProjection, legacyRows } from "../core/routeros-v6";
import { z } from "zod";
import { Cmd, looksLikeError, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { READ, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";

import { settingsFields, inventoryFields } from "../core/routeros-menus";
export { inventoryFields };

// On CHR 7.25.3 these tables reject from= or interrupt populated reads.
// Filter by the already bounded set of internal IDs instead.
const filterById = new Set<string>([
  "/ip/proxy/cache-contents",
  "/routing/route",
  "/routing/stats/memory",
  "/routing/stats/pcap",
  "/tool/traffic-generator/stats/latency-distribution",
]);
type Menu = keyof typeof inventoryFields;
const legacyFields: Partial<Record<Menu, string>> = {
  "/system/resource/hardware":
    "name,owner,speed,type,category,device-name,location,parent,ports,usb-version,vendor",
  "/interface/ethernet/pon": "name,status",
  "/routing/stats/memory": "name,object-size,objects,pages,procid,unused,used",
};

const menus = Object.keys(inventoryFields) as [Menu, ...Menu[]];

const selection = z
  .array(z.string().min(1))
  .min(1)
  .max(64)
  .optional()
  .describe("Subset of the menu's public field names. Omit for all allowed fields.");
const inventoryInput = {
  fields: selection,
  id: z
    .string()
    .regex(/^\*[0-9a-fA-F]+$/)
    .optional()
    .describe("Match one stable .id before pagination"),
  filters: z
    .array(z.object({ field: z.string().min(1), value: z.string().max(512) }).strict())
    .min(1)
    .max(8)
    .optional()
    .describe("Exact matches on public fields, joined by AND before pagination"),
  order_by: z
    .string()
    .min(1)
    .optional()
    .describe("Sort this page ascending by one selected field. Offset follows router order."),
  menu: z.enum(menus),
  offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(25),
  count_only: z.boolean().default(false),
};
const settingsInput = {
  fields: selection,
  menu: z.enum(
    Object.keys(settingsFields) as [
      keyof typeof settingsFields,
      ...(keyof typeof settingsFields)[],
    ],
  ),
};
const metadataFields = {
  "/user/ssh-keys/private/print": "user,key-type,bits",
  "/container/log/print": "container,time",
  "/iot/mqtt/subscriptions/monitor-data": "broker,time",
  "/system/ntp/monitor-peers": "address,delay,offset,jitter,stratum",
} as const;
const metadataInput = {
  action: z.enum([
    "/user/ssh-keys/private/print",
    "/container/log/print",
    "/iot/mqtt/subscriptions/monitor-data",
    "/system/ntp/monitor-peers",
  ]),
  limit: z.number().int().min(1).max(50).default(10),
  count_only: z
    .boolean()
    .default(false)
    .describe("Return just the total for a print action, without reading key or log details."),
};
export const inventoryTools: ToolModule = [
  defineTool({
    name: "read_routeros_table",
    title: "Read a RouterOS Inventory Table",
    annotations: READ,
    description:
      "Read one page of selected, non-secret fields and .id values from a supported RouterOS v7 table. Includes User Manager payments, routing tables, DNS cache metadata, Dude inventory, bridge MST, VXLAN VTEPs, DNS adlists and forwarders, HotSpot, DHCP options, routing, Wi-Fi, container layers, switch host/VLAN tables, switch QoS ports and profiles, powerline, PTP, BFD key metadata, EVPN and optional packages. Use the exact slash-separated menu enum. Results are projections, not full configurations. Missing package or device support returns an error.",
    inputSchema: inventoryInput,
    async handler(input, ctx) {
      const a = z.object(inventoryInput).parse(input);
      const previous = legacyFields[a.menu];
      const version = previous ? await routerOSVersion(ctx.device) : null;
      const older = version && (version.major < 7 || (version.major === 7 && version.minor < 26));
      const available = (previous && older ? previous : inventoryFields[a.menu]).split(",");
      const selected = [...new Set(a.fields ?? available)];
      if (
        selected.some((k) => !available.includes(k)) ||
        a.filters?.some(({ field }) => !available.includes(field)) ||
        (a.order_by && !selected.includes(a.order_by))
      )
        return "Error: Select only public fields of this menu and sort by a selected field.";
      const fields = selected.join(",");
      const conditions = (a.filters ?? []).map(({ field, value }) => `${field}=${quoted(value)}`);
      if (a.id) conditions.push(`.id=${a.id}`);
      const where = conditions.length ? ` where ${conditions.join(" and ")}` : "";
      const path = a.menu.replaceAll("/", " ").trimStart();
      const base = `/${path}`;
      if (a.count_only) {
        const count = await executeMikrotikCommand(
          new Cmd(`${base} print count-only${where}`).build(),
          ctx,
          { maxMs: 10000 },
        );
        if (!/^\d+$/.test(count.trim()))
          return "Error: Count unavailable. Check menu support and permissions.";
        return count.trim();
      }
      const end = a.offset + a.limit;
      const find = new Cmd(`${base} find${where}`).build();
      // Limit rows on the router. An empty "from" needs a guard because it can select all records.
      const read = (columns: string) =>
        new Cmd(`${base} print as-value`)
          // CHR emits .id implicitly for as-value. Listing it as a CLI value-name rejects nonempty pages.
          .set("proplist", columns)
          .raw(filterById.has(a.menu) ? "where .id in $page" : "from=$page")
          .build();
      // overcurrent requires usb-hub even on 7.26. Only the default projection can omit it.
      const fallback =
        a.menu === "/system/resource/hardware" &&
        !a.fields &&
        a.order_by !== "overcurrent" &&
        !a.filters?.some((f) => f.field === "overcurrent") &&
        selected.includes("overcurrent");
      const assign = `:set rows [${read(fields)}]`;
      const fetch = fallback
        ? `:do { ${assign} } on-error={ :set rows [${read(selected.filter((k) => k !== "overcurrent").join(","))}]; :set reduced true }`
        : assign;
      const command = new Cmd(
        `:do { :local ids [${find}]; :local page [:pick $ids ${a.offset} ${end}]; :local rows [:toarray ""]; ${fallback ? ":local reduced false; " : ""}:if ([:len $page]>0) do={ ${fetch} }; :put [:serialize to=json options=json.no-string-conversion value={"rows"=$rows;"total"=[:len $ids]${fallback ? ';"reduced"=$reduced' : ""}}] }`,
      ).build();
      const legacy = await isRouterOS6(ctx);
      const keys = [".id", ...fields.split(",")];
      const request = legacy
        ? new Cmd(
            `:local ids [${find}]; :put [:len $ids]; :local page [:pick $ids ${a.offset} ${end}]; :if ([:len $page]>0) do={ :foreach row in=[${base} print as-value from=$page] do={ ${legacyProjection(keys)} } }`,
          ).build()
        : command;
      const raw = await executeMikrotikCommand(request, ctx, { maxMs: 15000 });
      if (raw.trim() === "interrupted")
        return a.menu === "/system/backup/cloud"
          ? "Error: RouterOS interrupted the cloud backup listing. Check cloud service availability and the router license."
          : "Error: RouterOS interrupted this inventory read. Check menu support and router logs.";
      if (looksLikeError(raw))
        return "Error: Inventory unavailable. Verify RouterOS version, package and access.";
      try {
        const result = z
          .object({
            reduced: z.boolean().optional(),
            total: z.coerce.number().int().nonnegative(),
            rows: z.array(z.record(z.string(), z.unknown())).max(a.limit),
          })
          .parse(
            legacy
              ? {
                  total: raw.split(/\r?\n/, 1)[0],
                  rows: legacyRows(raw.replace(/^\d+(?:\r?\n|$)/, ""), keys),
                }
              : JSON.parse(raw),
          );
        const allowed = new Set([".id", ...fields.split(",")]);
        if (fallback && result.reduced) allowed.delete("overcurrent");
        const rows = result.rows.map((row) =>
          Object.fromEntries(Object.entries(row).filter(([k]) => allowed.has(k))),
        );
        if (
          rows.some((row) => !Object.keys(row).length) ||
          (!rows.length && result.total > a.offset)
        )
          return "Error: Inventory fields unavailable or table changed. Refresh before continuing.";
        const order = a.order_by;
        if (order) {
          const collator = new Intl.Collator("en", { numeric: true });
          const key = (v: unknown) => (typeof v === "string" ? v : (JSON.stringify(v ?? "") ?? ""));
          rows.sort((left, right) => collator.compare(key(left[order]), key(right[order])));
        }
        return JSON.stringify({
          menu: a.menu,
          total: result.total,
          offset: a.offset,
          next: a.offset + rows.length < result.total ? a.offset + rows.length : null,
          fields: [...allowed],
          rows,
        });
      } catch {
        return "Error: Unrecognized inventory reply. Check RouterOS JSON support.";
      }
    },
  }),
  defineTool({
    name: "read_routeros_settings",
    title: "Read one RouterOS settings menu",
    annotations: READ,
    description:
      "Read selected properties and status of a supported singleton, including DHCP server defaults, IPsec settings, User Manager database usage, proxy statistics, clock, Wi-Fi, EasyMesh, CMR, PoE power limits, hardware routing, fans, RouterBOARD boot settings and button status. No button event scripts. No table selector. Passwords and credentials are omitted.",
    inputSchema: settingsInput,
    async handler(input, ctx) {
      const { menu, fields: requested } = z.object(settingsInput).parse(input);
      const path = `/${menu.slice(1).replaceAll("/", " ")}`;
      const available = settingsFields[menu].split(",");
      const fields = [...new Set(requested ?? available)];
      if (fields.some((k) => !available.includes(k)))
        return "Error: Select only public settings of this menu.";
      // Project on the device so unselected settings never cross the transport.
      const names = fields.map((k) => `"${k}"`).join(";");
      const read = new Cmd(`${path} print as-value`).build();
      const command = new Cmd(
        `:do { :local values [${read}]; :local selected [:toarray ""]; :foreach field in={${names}} do={ :if ([:typeof ($values->$field)]!="nil") do={ :set ($selected->$field) ($values->$field) } }; :put [:serialize to=json options=json.no-string-conversion value=$selected] }`,
      );
      const legacy = await isRouterOS6(ctx);
      const raw = await executeMikrotikCommand(
        legacy
          ? new Cmd(`:local row [${read}]; ${legacyProjection(fields)}`).build()
          : command.build(),
        ctx,
        { maxMs: 10000 },
      );
      if (raw.trim() === "interrupted")
        return "Error: RouterOS interrupted this settings read. Check hardware support and router logs.";
      if (looksLikeError(raw))
        return "Error: Settings unavailable. Check router version and privileges.";
      try {
        // RouterOS serializes an empty associative projection as [] on CHR.
        const decoded: unknown = legacy ? legacyRows(raw, fields)[0] : JSON.parse(raw);
        if (Array.isArray(decoded) && decoded.length === 0)
          return "Error: No supported settings returned. Check device hardware and installed packages.";
        const result = z.record(z.string(), z.unknown()).parse(decoded);
        const values = Object.fromEntries(
          Object.entries(result).filter(([k]) => fields.includes(k)),
        );
        if (!Object.keys(values).length) return "Error: No supported settings returned.";
        return JSON.stringify({ menu, values });
      } catch {
        return "Error: Expected RouterOS JSON settings.";
      }
    },
  }),
  defineTool({
    name: "inspect_default_configuration",

    title: "Inspect default configuration script metadata",
    annotations: READ,
    description:
      "Summarize default, custom, CAPs mode or platform scripts on the router. Returns combined text length and indicators for a few literal menu names, never the source or any embedded secrets. Comments can match. No script is executed.",
    inputSchema: { view: z.enum(["default", "caps-mode-script", "custom-script", "script"]) },
    async handler(a, ctx) {
      const view = z.enum(["default", "caps-mode-script", "custom-script", "script"]).parse(a.view);
      const path =
        view === "default"
          ? "/system default-configuration"
          : `/system default-configuration ${view}`;
      const read = new Cmd(`${path} print as-value`).build();
      const legacy = await isRouterOS6(ctx);
      const summary = legacy
        ? ':put ([:len $body] . "," . ($body~"/interface bridge") . "," . ($body~"/ip firewall") . "," . ($body~"/interface wifi") . "," . ($body~"/ip dhcp-server"))'
        : ':put [:serialize to=json value={"length"=[:len $body];"bridge"=($body~"/interface bridge");"firewall"=($body~"/ip firewall");"wifi"=($body~"/interface wifi");"dhcp"=($body~"/ip dhcp-server")}]';
      const cmd = new Cmd(
        `:do { :local cfg [${read}]; :local body ""; :foreach k,v in=$cfg do={ :if ([:typeof $v]="str") do={ :set body ($body . $v) } }; ${summary} }`,
      );
      const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 10000 });
      if (!looksLikeError(result)) {
        try {
          const decoded: unknown = legacy
            ? Object.fromEntries(
                ["length", "bridge", "firewall", "wifi", "dhcp"].map((key, i) => [
                  key,
                  JSON.parse(result.split(",")[i]!),
                ]),
              )
            : JSON.parse(result);
          const metadata = z
            .object({
              length: z.number().int().nonnegative(),
              bridge: z.boolean(),
              firewall: z.boolean(),
              wifi: z.boolean(),
              dhcp: z.boolean(),
            })
            .parse(decoded);
          return JSON.stringify({ view, ...metadata });
        } catch {
          /* Never expose a malformed response. */
        }
      }
      return "Error: Default configuration metadata unavailable.";
    },
  }),
  defineTool({
    name: "inspect_routeros_metadata",

    title: "Inspect restricted log, key and peer metadata",
    annotations: READ,
    description:
      "Return up to 50 records from container log timestamps, SSH private key inventory (user, key type and bits only), MQTT broker timestamps or NTP peer metrics. Keys, message text, topics and payloads are omitted. MQTT samples once. Peer monitoring lasts three seconds.",
    inputSchema: metadataInput,
    async handler(input, ctx) {
      const { action, limit, count_only } = z.object(metadataInput).parse(input);
      const fields = metadataFields[action];
      const cmd = new Cmd(`/${action.slice(1).replaceAll("/", " ")}`);
      if (count_only) {
        if (!action.endsWith("/print"))
          return { isError: true, text: "Count requires a print action." };
        const count = (
          await executeMikrotikCommand(cmd.raw("count-only").build(), ctx, { maxMs: 10000 })
        ).trim();
        return /^\d+$/.test(count) ? count : { isError: true, text: "Metadata count unavailable." };
      }
      if (action.endsWith("/print") && (await isRouterOS6(ctx))) {
        const keys = fields.split(",");
        const request = new Cmd(
          `:local rows [${cmd.build()} as-value]; :foreach row in=[:pick $rows 0 ${limit}] do={ ${legacyProjection(keys)} }`,
        );
        return JSON.stringify(
          legacyRows(await executeMikrotikCommand(request.build(), ctx, { maxMs: 10000 }), keys),
        );
      }
      cmd.raw("as-value").set("proplist", fields);
      if (action.endsWith("monitor-data")) cmd.raw("once");
      if (action.endsWith("monitor-peers")) cmd.set("duration", "3s");
      // CHR returns a single NTP peer as an associative array. Picking it
      // directly would limit properties (sometimes just .id), not peers.
      const normalizePeer = action.endsWith("monitor-peers")
        ? ':if ([:typeof ($rows->0)]!="array") do={ :set rows {$rows} }; '
        : "";
      // :pick on an empty RouterOS array serializes as null, not [].
      const sample = new Cmd(
        `:local rows [${cmd.build()}]; :if ([:len $rows]=0) do={ :put "[]" } else={ ${normalizePeer}:put [:serialize to=json options=json.no-string-conversion value=[:pick $rows 0 ${limit}]] }`,
      );
      const raw = await executeMikrotikCommand(sample.build(), ctx, { maxMs: 10000 });
      try {
        if (!looksLikeError(raw)) {
          const rows = z.array(z.record(z.string(), z.unknown())).max(limit).parse(JSON.parse(raw));
          const keep = new Set(fields.split(","));
          const data = rows.map((row) =>
            Object.fromEntries(
              Object.entries(row).filter(
                ([k, v]) => keep.has(k) && ["string", "number", "boolean"].includes(typeof v),
              ),
            ),
          );
          if (data.every((row) => Object.keys(row).length)) return JSON.stringify(data);
        }
      } catch {
        /* Drop raw key and log output. */
      }
      return "Error: Metadata unavailable or unexpected fields.";
    },
  }),
];

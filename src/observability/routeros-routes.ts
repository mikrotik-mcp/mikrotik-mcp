import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { registerTools, toolAccess } from "../core/registry";
import { inventoryFields, settingsFields } from "../core/routeros-menus";
import { getConfig } from "../core/runtime";
import { riskOf } from "./event";
import { moduleCatalog, selectToolModules } from "../tools";
import { DashboardInputError, readOperationBody } from "./bounded-request";

const inventory = new Set(["read_routeros_table", "read_routeros_settings"]);
// Only explicitly reviewed tools are reachable through this dashboard surface.
const inspections = new Set([
  "inspect_routeros_command",
  "inspect_default_configuration",
  "inspect_routeros_metadata",
  "monitor_routeros_item",
  "diagnose_routeros_item",
  "inspect_lte_modem",
  "get_wifi_radio_reg_info",
  "get_legacy_wireless_info",
  "list_ipv6_firewall_connections",
  "list_dhcp_networks",
  "query_rpki_prefix",
  "monitor_ovpn_client",
  "list_user_manager_profile_limitations",
  "decode_bluetooth_sensor_sample",
  "list_script_jobs",
  "preview_router_file",
]);
const labels = new Map(
  moduleCatalog.flatMap((m) => m.tools.map((t) => [t.name, m.label] as const)),
);

const requestSchema = z.strictObject({
  device: z.string().min(1),
  tool: z.string(),
  args: z.record(z.string(), z.unknown()),
});

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Keep dashboard calls inside the same policy, approval and audit path as MCP clients. */
export async function routerosRoutes(req: Request, url: URL): Promise<Response> {
  try {
    const cfg = getConfig();
    const routers = Object.keys(cfg.devices).filter((name) => !cfg.devices[name]?.disabled);
    const tools = selectToolModules(cfg.tools)
      .flat()
      .filter(
        (t) =>
          t.annotations.readOnlyHint &&
          (inventory.has(t.name) || inspections.has(t.name)) &&
          (cfg.dashboard.files !== false || t.name !== "preview_router_file"),
      );
    function bind(name: string) {
      const def = tools.find((t) => t.name === name);
      if (!def) return;
      // Register only this request's operation with the current configuration.
      const server = new McpServer({ name: "mikrotik-dashboard", version: "1.0.0" });
      registerTools(server, [[def]], {
        deviceNames: routers,
        readOnly: cfg.readOnly,
        appViews: false,
      });
      return toolAccess(server, "full");
    }
    if (url.pathname === "/api/routeros/schema" && req.method === "GET") {
      const name = url.searchParams.get("tool") ?? "";
      const schema = bind(name)?.schema(name);
      return schema ? reply(schema) : reply({ error: "Operation unavailable." }, 403);
    }
    if (url.pathname === "/api/routeros/catalog" && req.method === "GET") {
      return reply({
        routers,
        operations: tools
          .filter((t) => !inventory.has(t.name))
          .map((t) => ({
            name: t.name,
            title: t.title,
            description: t.description,
            risk: riskOf(t.annotations),
            module: labels.get(t.name),
          })),
        defaultRouter: cfg.defaultDevice,
        tables: tools.some((t) => t.name === "read_routeros_table")
          ? Object.keys(inventoryFields).sort()
          : [],
        settings: tools.some((t) => t.name === "read_routeros_settings")
          ? Object.keys(settingsFields).sort()
          : [],
      });
    }
    if (url.pathname !== "/api/routeros/run" || req.method !== "POST")
      return reply({ error: "Unknown RouterOS operation." }, 404);
    if (
      req.headers.get("sec-fetch-site") === "cross-site" ||
      req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json"
    )
      return reply({ error: "Use a same-origin JSON request." }, 403);
    const raw = await readOperationBody(req, 65536);
    let input: unknown;
    try {
      input = JSON.parse(raw);
    } catch {
      return reply({ error: "Invalid JSON." }, 400);
    }
    const request = requestSchema.safeParse(input);
    if (!request.success) return reply({ error: "Invalid RouterOS request." }, 400);
    const { device, tool, args } = request.data;
    const access = bind(tool);
    if (!access || !routers.includes(device))
      return reply({ error: "Tool or router unavailable." }, 403);
    const shape = access.shape(tool);
    if (!shape) return reply({ error: "Operation unavailable on this router." }, 403);
    const parsed = z.strictObject(shape as z.ZodRawShape).safeParse(args);
    if (!parsed.success || Object.hasOwn(args, "device")) {
      const field = parsed.success ? "device" : parsed.error.issues[0]?.path.join(".");
      return reply(
        {
          error: field ? `Check the value of ${field}.` : "Invalid parameters for this operation.",
        },
        400,
      );
    }
    const result = await access.run(tool, { ...parsed.data, device });
    const first = result?.content[0];
    if (!result || first?.type !== "text") return reply({ error: "No RouterOS result." }, 502);
    return reply(
      {
        [result.isError ? "error" : "text"]: first.text,
        callId: result._meta?.["mikrotik/toolCallId"],
        recorded: result._meta?.["mikrotik/recorded"],
      },
      result.isError ? 422 : 200,
    );
  } catch (error) {
    if (error instanceof DashboardInputError) return reply({ error: error.message }, error.status);
    return reply(
      { error: "RouterOS request failed. Check the activity feed before retrying." },
      500,
    );
  }
}

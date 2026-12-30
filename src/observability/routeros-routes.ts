import { createHash, randomUUID } from "node:crypto";
import {
  rowEditFields,
  credentialClearTarget,
  rowAddFields,
  globalSetFields,
  editableCredentials,
} from "../core/routeros-config-fields";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ToolModule } from "../core/registry";
import { registerTools, toolAccess } from "../core/registry";
import {
  inventoryFields,
  settingsFields,
  monitorMenus,
  stateMenus,
  counterMenus,
  moveMenus,
  removableMenus,
} from "../core/routeros-menus";
import { getConfig } from "../core/runtime";
import { auditArguments, riskOf } from "./event";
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
const changes = new Set([
  "set_routeros_item_enabled",
  "move_routeros_item",
  "reset_routeros_counters",
  "remove_routeros_item",
  "run_routeros_item_action",
  "run_routeros_service_action",
  "run_routeros_hardware_task",
  "sample_routeros_radio",
  "pause_routeros_policy",
  "rename_managed_cap",
  "manage_radio_association",
  "check_qkd_provider",
  "apply_routeros_row_operation",
  "check_snmp_health",
  "check_local_link_health",
  "configure_routeros_settings",
  "edit_routeros_item",
  "add_routeros_item",
  "provision_routeros_credential",
  "configure_routeros_list_source",
  "prepare_routeros_app",
  "stage_routeros_service",
  "reset_interface_counters",
  "update_interface",
  "manage_lte_esim",
  "provision_lte_profile",
  "test_wireless_alignment_audio",
  "measure_legacy_radio_counters",
  "measure_legacy_channel_load",
  "save_lab_radio_headers",
  "manage_poe_port",
  "manage_zerotier_member",
  "remove_firewall_connections",
  "add_dhcp_alert",
  "update_dhcp_alert",
  "update_hotspot_user",
  "redeem_hotspot_voucher",
  "update_ipv6_route",
  "review_routing_filter",
  "manage_bgp_session",
  "reset_firewall_rule_counters",
  "export_certificate",
  "request_certificate_operation",
  "manage_local_certificate_access",
  "update_ipsec_policy",
  "disconnect_ipsec_peer",
  "disconnect_all_ipsec_peers",
  "update_ipsec_identity",
  "manage_ipsec_key_material",
  "update_ovpn_client",
  "add_user_manager_profile_limitation",
  "save_user_manager_database",
  "prepare_user_manager_output",
  "schedule_routeros_package",
  "apply_routeros_package_changes",
  "cycle_usb_bus_power",
  "apply_routeros_history_step",
  "run_routeros_health_check",
  "manage_chr_license",
  "request_routeros_installation",
  "maintain_routerboard_state",
  "manage_iot_mqtt_session",
  "manage_bluetooth_peripheral",
  "read_modbus_holding_registers",
  "test_lora_lab_transmitter",
  "fetch_from_router",
  "send_routeros_https_request",
  "transfer_router_file",
  "update_netwatch",
  "quick_sniffer",
  "copy_lab_traffic_template",
  "test_local_generator_fixture",
  "stop_script_job",
  "maintain_router_user",
  "pin_router_ssh_host",
  "update_logging_rule",
  "reset_diagnostic_log_fixture",
  "create_router_file",
  "manage_router_file",
  "manage_cloud_backup",
  "transfer_routeros_database",
  "transfer_local_vpn_profile",
  "save_back_to_home_profile",
  "manage_btrfs_filesystem",
  "check_router_storage",
  "update_container_mount",
  "maintain_container",
  "exec_container_command",
  "update_container_env",
]);
const fileTools = new Set([
  "preview_router_file",
  "manage_router_file",
  "create_router_file",
  "fetch_from_router",
  "send_routeros_https_request",
  "transfer_router_file",
]);
const credentialMenus = new Map<string, Record<string, string[]>>();
for (const [tool, fields] of [
  ["configure_routeros_settings", globalSetFields],
  ["edit_routeros_item", rowEditFields],
] as const) {
  const inputs: Record<string, string[]> = {};
  for (const menu of Object.keys(fields))
    for (const input of Object.values(editableCredentials[menu] ?? {}))
      (inputs[input] ??= []).push(menu);
  credentialMenus.set(tool, inputs);
}

const configMaps = new Map([
  ["add_routeros_item", rowAddFields],
  ["edit_routeros_item", rowEditFields],
  ["configure_routeros_settings", globalSetFields],
]);

// A review authorizes one exact submission for two minutes, never a later edit.
// Keep only a digest, not a second copy of the input or device credentials.
const reviews = new Map<string, { digest: string; expires: number }>();
function review(digest: string) {
  const token = randomUUID();
  for (const [key, item] of reviews)
    if (item.expires <= Date.now() || reviews.size >= 256) reviews.delete(key);
  reviews.set(token, { digest, expires: Date.now() + 120000 });
  return token;
}

// Only offer actions where the inventory and the operation agree on the menu.
const actionMenus = new Map<string, readonly string[]>([
  ["monitor_routeros_item", monitorMenus],
  ["reset_routeros_counters", counterMenus],
  ["move_routeros_item", moveMenus],
  ["set_routeros_item_enabled", stateMenus],
  ["remove_routeros_item", removableMenus],
  ["edit_routeros_item", Object.keys(rowEditFields)],
  ["add_routeros_item", Object.keys(rowAddFields)],
  ["configure_routeros_settings", Object.keys(globalSetFields)],
]);

const labels = new Map(
  moduleCatalog.flatMap((m) => m.tools.map((t) => [t.name, m.label] as const)),
);

const requestSchema = z.strictObject({
  device: z.string().min(1),
  confirmation: z.string().optional(),
  tool: z.string(),
  args: z.record(z.string(), z.unknown()),
});

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Bind only the operations selected for this dashboard request. */
export function bindDashboardTools(definitions: ToolModule, routers: string[], readOnly: boolean) {
  const server = new McpServer({ name: "mikrotik-dashboard", version: "1.0.0" });
  registerTools(server, [definitions], { deviceNames: routers, readOnly, appViews: false });
  return toolAccess(server, "full");
}

export function dashboardInspection(name: string, files: boolean) {
  return (inventory.has(name) || inspections.has(name)) && (files || !fileTools.has(name));
}

/** Keep dashboard calls inside the same policy, approval and audit path as MCP clients. */
export async function routerosRoutes(req: Request, url: URL): Promise<Response> {
  try {
    const cfg = getConfig();
    const routers = Object.keys(cfg.devices).filter((name) => !cfg.devices[name]?.disabled);
    const tools = selectToolModules(cfg.tools)
      .flat()
      .filter((t) =>
        t.annotations.readOnlyHint
          ? dashboardInspection(t.name, cfg.dashboard.files !== false)
          : !cfg.readOnly &&
            changes.has(t.name) &&
            (cfg.dashboard.files !== false || !fileTools.has(t.name)),
      );
    function bind(name: string) {
      const def = tools.find((t) => t.name === name);
      if (!def) return;
      // Register only this request's operation with the current configuration.
      return bindDashboardTools([def], routers, cfg.readOnly);
    }
    if (url.pathname === "/api/routeros/schema" && req.method === "GET") {
      const name = url.searchParams.get("tool") ?? "";
      const schema = bind(name)?.schema(name);
      return schema
        ? reply({
            ...schema,
            menuFields: configMaps.get(name),
            credentialMenus: credentialMenus.get(name),
          })
        : reply({ error: "Operation unavailable." }, 403);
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
            menus: actionMenus
              .get(t.name)
              ?.filter((menu) =>
                Object.hasOwn(
                  t.name === "configure_routeros_settings" ? settingsFields : inventoryFields,
                  menu,
                ),
              ),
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
    const reviewing = url.pathname === "/api/routeros/review";
    if ((!reviewing && url.pathname !== "/api/routeros/run") || req.method !== "POST")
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
    if (cfg !== getConfig())
      return reply({ error: "Configuration changed. Reopen this page." }, 409);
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
    // The configuration tools also support menu-only field discovery. Their
    // confirmations become mandatory once a request includes changed fields.
    const inputs = credentialMenus.get(tool) ?? {};
    const credentials = Object.keys(inputs).filter((key) => args[key] !== undefined);
    if (credentials.some((key) => !inputs[key]!.includes(String(args.menu))))
      return reply({ error: "Select credentials for this settings menu." }, 400);
    if (
      configMaps.has(tool) &&
      (args.properties !== undefined || args.unset !== undefined || credentials.length)
    ) {
      if (
        args.properties !== undefined &&
        !Object.keys(args.properties as Record<string, unknown>).length
      )
        return reply({ error: "Choose at least one property and enter its value." }, 400);
      if (tool === "edit_routeros_item") {
        const target =
          typeof args.id === "string" && Array.isArray(args.unset)
            ? credentialClearTarget(String(args.menu), args.id, args.unset)
            : undefined;
        if (
          target !== undefined &&
          (!target || target !== args.confirm_target || args.properties || credentials.length)
        )
          return reply(
            {
              error:
                "Confirm only the credential names after the menu and row ID, separated by spaces.",
            },
            400,
          );
        if (
          typeof args.id !== "string" ||
          args.confirm_target !== (target ?? [args.menu, args.id].join(" "))
        )
          return reply({ error: "Confirm the exact menu and row ID, separated by a space." }, 400);
      } else if (args.confirm_menu !== args.menu)
        return reply({ error: "Confirm the exact menu before reviewing changes." }, 400);
    }
    if (changes.has(tool)) {
      if ("reason" in shape && (typeof args.reason !== "string" || !args.reason.trim()))
        return reply({ error: "Explain the reason for this operation." }, 400);
      // A router name can be reassigned to another endpoint between review and execution.
      const digest = createHash("sha256")
        .update(JSON.stringify([device, cfg.devices[device], tool, args]))
        .digest("hex");
      if (reviewing)
        return reply({
          confirmation: review(digest),
          summary: auditArguments(tool, parsed.data, true),
        });
      const token = request.data.confirmation ?? "";
      const issued = reviews.get(token);
      reviews.delete(token);
      if (!issued || issued.expires <= Date.now() || issued.digest !== digest)
        return reply({ error: "Review the current operation again before confirming." }, 409);
    } else if (reviewing) return reply({ error: "This operation does not require review." }, 400);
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

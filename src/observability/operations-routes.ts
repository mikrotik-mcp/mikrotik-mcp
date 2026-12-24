import { automationTools } from "../tools/automation";
import { z } from "zod";
import { createContext } from "../core/context";
import { serviceRoutingTools } from "../tools/service-routing";
import { addressSetTools } from "../tools/address-sets";
import { flightRecorderTools } from "../tools/flight-recorder";
import { recoveryLabTools } from "../tools/recovery-lab";
import { readOperationBody, DashboardInputError } from "./bounded-request";

const routing: Record<string, string> = {
  "POST /api/automation/leases": "find_orphan_reservations",
  "POST /api/automation/netbox": "compare_netbox_inventory",
  "GET /api/address-sets": "list_address_sets",
  "POST /api/address-sets": "create_address_set",
  "POST /api/address-sets/compose": "compose_address_set",
  "POST /api/address-sets/preview": "preview_address_set",
  "POST /api/address-sets/apply": "apply_address_set",
  "POST /api/recovery-lab/multi/start": "run_lab_regression",
  "POST /api/recovery-lab/multi/status": "get_lab_regression",
  "POST /api/recovery-lab/multi/stop": "stop_lab_regression",
  "GET /api/recovery-lab": "get_recovery_lab",
  "GET /api/recovery-lab/inventory": "recovery_lab_inventory",
  "POST /api/recovery-lab/prepare": "prepare_recovery_lab",
  "POST /api/recovery-lab/start": "start_recovery_lab",
  "POST /api/recovery-lab/poll": "poll_recovery_lab",
  "POST /api/recovery-lab/destroy": "destroy_recovery_lab",
  "GET /api/flight-recorder": "get_flight_recorder",
  "POST /api/flight-recorder/workflows": "save_event_workflows",
  "POST /api/flight-recorder/intent": "create_network_intent",
  "POST /api/flight-recorder/configure": "configure_flight_recorder",
  "POST /api/flight-recorder/freeze": "freeze_network_incident",
  "POST /api/flight-recorder/export": "export_network_incident",
  "GET /api/service-routing": "list_service_routing",
  "GET /api/service-routing/inventory": "service_routing_inventory",
  "GET /api/service-routing/addresses": "service_routing_address_page",
  "GET /api/service-routing/traffic": "service_routing_traffic",
  "POST /api/service-routing": "create_service_routing",
  "POST /api/service-routing/probe": "probe_service_routing",
  "POST /api/service-routing/preview": "preview_service_routing",
  "POST /api/service-routing/apply": "apply_service_routing",
  "POST /api/service-routing/rollback": "rollback_service_routing",
  "POST /api/service-routing/arm": "arm_service_routing",
};
export async function operationsRoutes(req: Request, url: URL): Promise<Response | null> {
  if (
    ![
      "/api/automation/leases",
      "/api/automation/netbox",
      "/api/address-sets",
      "/api/service-routing",
      "/api/flight-recorder",
      "/api/recovery-lab",
    ].some((p) => url.pathname.startsWith(p))
  )
    return null;
  const tool = [
    ...automationTools,
    ...addressSetTools,
    ...serviceRoutingTools,
    ...flightRecorderTools,
    ...recoveryLabTools,
  ].find((t) => t.name === routing[`${req.method} ${url.pathname}`]);
  if (!tool) return Response.json({ error: "Unsupported workspace operation" }, { status: 405 });
  try {
    const input =
      req.method === "POST"
        ? JSON.parse(
            await readOperationBody(
              req,
              url.pathname === "/api/automation/netbox" ||
                url.pathname.startsWith("/api/address-sets")
                ? 512_000
                : 8192,
            ),
          )
        : url.pathname === "/api/service-routing/addresses"
          ? {
              family: url.searchParams.get("family"),
              offset: Number(url.searchParams.get("offset") ?? "0"),
            }
          : url.pathname === "/api/service-routing/traffic"
            ? { id: url.searchParams.get("id") }
            : {};
    const device = url.searchParams.get("device");
    if (!device) throw new DashboardInputError(400, "Select an explicit router first.");
    const result = await tool.handler(
      z.object(tool.inputSchema).parse(input),
      createContext(undefined, device),
    );
    return new Response(result as string, {
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Workspace operation failed" },
      { status: error instanceof DashboardInputError ? error.status : 400 },
    );
  }
}

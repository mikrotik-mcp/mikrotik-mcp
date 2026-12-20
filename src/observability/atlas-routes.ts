import { z } from "zod";
import { getConfig, listDevices, resolveDeviceName } from "../core/runtime";
import { bindDashboardTools, dashboardInspection } from "./routeros-routes";
import { atlasSettings } from "./atlas-settings";
import { libraryStatus } from "../atlas/rosetta";
import { knowledgeUpdates } from "../atlas/rosetta-sync";
import { credentialStatus } from "../atlas/credentials";
import { fleetEligible } from "../atlas/fleet";
import { selectToolModules } from "../tools";
import { DashboardInputError, readOperationBody } from "./bounded-request";

// The dashboard exposes reviewed device reads. MCP users retain their configured catalog.
const fleetReads = new Set([
  "get_system_resources",
  "get_system_identity",
  "get_system_cpu",
  "get_system_health",
  "get_routerboard",
  "list_interfaces",
  "list_ip_addresses",
  "list_routes",
  "list_wireguard_peers",
  "get_dns_settings",
  "list_firewall_connections",
  "get_device_capabilities",
  "analyze_upgrade_compatibility",
]);
const actions = new Map([
  ["library", "search_routeros_library"],
  ["upgrade", "analyze_upgrade_compatibility"],
  ["fleet", "read_fleet"],
]);

export async function atlasRoutes(req: Request, url: URL, running = getConfig().mcp) {
  if (!url.pathname.startsWith("/api/atlas/")) return null;
  if (url.pathname === "/api/atlas/settings") return atlasSettings(req, undefined, running);
  const cfg = getConfig();
  const catalog = selectToolModules(cfg.tools).flat();
  const enabled = catalog.some((t) => t.name === "search_routeros_library");
  if (req.method === "GET" && url.pathname === "/api/atlas/updates") {
    if (!enabled) return Response.json({ error: "Atlas is disabled." }, { status: 403 });
    return Response.json(knowledgeUpdates(), { headers: { "Cache-Control": "no-store" } });
  }
  const reads = catalog.filter(
    (t) =>
      fleetEligible(t) &&
      (fleetReads.has(t.name) || dashboardInspection(t.name, cfg.dashboard.files !== false)),
  );
  if (req.method === "GET" && url.pathname === "/api/atlas/status") {
    const tools = reads.map(({ name, title }) => ({ name, title }));
    return Response.json({
      ...libraryStatus(),
      enabled,
      devices: credentialStatus(cfg),
      tools,
    });
  }
  const action = url.pathname.slice("/api/atlas/".length);
  const name = actions.get(action);
  if (!name || req.method !== "POST")
    return Response.json({ error: "Unknown Atlas action." }, { status: 405 });
  try {
    const body = JSON.parse(await readOperationBody(req, 32768));
    const definitions = catalog.filter((t) => t.name === name);
    if (action === "fleet") {
      const target = reads.find((t) => t.name === body?.tool);
      if (!target) throw new DashboardInputError(403, "Choose a dashboard read tool.");
      definitions.push(target);
    }
    const tools = bindDashboardTools(definitions, listDevices().names, true);
    const shape = tools.shape(name);
    if (!shape)
      throw new DashboardInputError(403, "Atlas is disabled by the server tool selection.");
    const schema = z.strictObject(shape as z.ZodRawShape);
    let args;
    if (action === "upgrade") {
      const { device, ...rest } = z.looseObject({ device: z.string().min(1) }).parse(body);
      args = { ...schema.parse(rest), device: resolveDeviceName(device) };
    } else args = schema.parse(body);
    const result = await tools.run(name, args);
    if (!result || result.isError || !result.structuredContent) {
      const message = result?.content.find((part) => part.type === "text")?.text;
      throw new DashboardInputError(400, message?.slice(0, 600) ?? "Read unavailable.");
    }
    return Response.json(result.structuredContent);
  } catch (error) {
    if (error instanceof DashboardInputError)
      return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof z.ZodError)
      return Response.json({ error: error.issues[0]?.message }, { status: 400 });
    return Response.json(
      { error: "Unable to run this read. Check the request and device selection." },
      { status: 400 },
    );
  }
}

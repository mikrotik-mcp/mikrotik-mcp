import { nativePortalDecision } from "./portal-access";
import { z } from "zod";
import { listSocksAccess, setSocksAccess, SocksAccessError, setInput } from "../socks5/access";
import { createContext } from "../core/context";
import { parseKeyValues, parseRecords } from "../core/routeros-parse";
import { getDevice, resolveDeviceName } from "../core/runtime";
import { invoke, permitted, readProxyContainer } from "./proxy-service";
import { DashboardInputError, readOperationBody } from "./bounded-request";
import { errorResponse } from "./http-error";
import { recordToolCall } from "./recorder";

const settings = z
  .object({
    action: z.literal("settings"),
    startOnBoot: z.boolean().optional(),
    logging: z.boolean().optional(),
    memoryMax: z
      .string()
      .regex(/^(?:unlimited|[1-9]\d{0,7}(?:[KMG](?:i?B)?)?)$/i)
      .optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 1, "Select a setting to change.");
const mutation = z.union([z.object({ action: z.enum(["start", "stop"]) }).strict(), settings]);
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

async function routingFor(device: string, iface: string) {
  if (
    !iface ||
    !permitted(device, "list_veth_interfaces") ||
    !permitted(device, "list_mangle_rules")
  )
    return undefined;
  const links = parseRecords(
    await invoke(device, "list_veth_interfaces", { name: iface, detail: true }),
  ).rows;
  const address = links
    .find((row) => row.name === iface)
    ?.address?.split(/[\s,]/)[0]
    ?.split("/")[0];
  if (!address) return [];
  const rules = parseRecords(
    await invoke(device, "list_mangle_rules", { chain_filter: "prerouting" }),
  ).rows;
  return rules
    .filter(
      (row) =>
        row["src-address"] === address &&
        row.action === "mark-routing" &&
        !row.flags?.includes("X"),
    )
    .map((row) => ({
      comment: row.comment || "",
      action: row.action,
      table: row["new-routing-mark"],
      destinationList: row["dst-address-list"],
    }));
}

export async function socksRoutes(req: Request, url: URL) {
  if (url.pathname !== "/api/socks/service" && url.pathname !== "/api/socks/access") return null;
  try {
    const id = url.searchParams.get("device");
    if (!id) throw new DashboardInputError(400, "Select a router.");
    let device: string;
    try {
      device = resolveDeviceName(id);
    } catch {
      return json({ error: "Unknown or disabled router." }, 404);
    }
    if (url.pathname === "/api/socks/access") {
      const ctx = createContext(undefined, device);
      if (req.method === "GET") return json(await listSocksAccess(ctx));
      if (req.method !== "POST") return json({ error: "Use GET or POST." }, 405);
      if (
        req.headers.get("sec-fetch-site") === "cross-site" ||
        req.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !==
          "application/json"
      )
        return json({ error: "A same-origin JSON request is required." }, 403);
      const input = setInput.parse(JSON.parse(await readOperationBody(req)));
      if ((await nativePortalDecision(device, "socks5", input.username)) !== undefined)
        return json(
          {
            error:
              "Manage this account under RADIUS & UM → Protocol access in Proxy portal access.",
          },
          409,
        );
      let ok = false;
      const start = Date.now();
      try {
        const result = await setSocksAccess(ctx, input);
        ok = true;
        return json(result);
      } finally {
        recordToolCall({
          device,
          tool: "set_socks5_user_access",
          title: "Set Per-User SOCKS5 Access",
          risk: "WRITE_IDEMPOTENT",
          ts: start,
          durationMs: Date.now() - start,
          isError: !ok,
          args: { ...input, source: "dashboard" },
          output: ok ? "SOCKS user access verified." : "SOCKS user access not confirmed.",
          hasStructured: false,
        });
      }
    }
    if (!permitted(device, "get_container"))
      throw new DashboardInputError(403, "Outside the current device access scope.");
    const config = getDevice(device).socks5;
    if (req.method === "GET") {
      const capabilities = {
        start: !!config && permitted(device, "start_container"),
        stop: !!config && permitted(device, "stop_container"),
        settings: !!config && permitted(device, "update_container"),
      };
      const native = permitted(device, "get_socks_settings")
        ? await invoke(device, "get_socks_settings")
            .then(parseKeyValues)
            .catch(() => undefined)
        : undefined;
      if (!config) return json({ configured: false, capabilities, native });
      const container = await readProxyContainer(device, config.containerName);
      const [routing, radius] = await Promise.all([
        routingFor(device, container.interface).catch(() => undefined),
        permitted(device, "get_socks5_radius_endpoint")
          ? invoke(device, "get_socks5_radius_endpoint", { name: config.containerName }).catch(
              () => undefined,
            )
          : undefined,
      ]);
      const radiusServer = radius?.match(/^RADIUS server: ([\d.]+:\d+)$/)?.[1];
      return json({
        configured: true,
        container,
        endpoint: { host: config.publicHost, port: config.publicPort },
        capabilities,
        native,
        routing,
        radiusServer,
      });
    }
    if (req.method !== "POST") return json({ error: "Unsupported SOCKS5 operation." }, 405);
    if (!config)
      return json({ error: "Configure the SOCKS5 container for this router first." }, 409);
    if (
      req.headers.get("sec-fetch-site") === "cross-site" ||
      req.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json"
    )
      return json({ error: "A same-origin JSON request is required." }, 403);
    const data = mutation.parse(JSON.parse(await readOperationBody(req)));
    if (data.action === "settings") {
      await invoke(device, "update_container", {
        name: config.containerName,
        start_on_boot: data.startOnBoot,
        logging: data.logging,
        memory_max: data.memoryMax,
      });
    } else {
      await invoke(device, `${data.action}_container`, { name: config.containerName });
    }
    return json({ ok: true });
  } catch (e) {
    if (e instanceof z.ZodError || e instanceof SyntaxError)
      return json({ error: "Invalid SOCKS5 service settings." }, 400);
    if (e instanceof DashboardInputError || e instanceof SocksAccessError)
      return json({ error: e.message }, e.status);
    return errorResponse(e);
  }
}

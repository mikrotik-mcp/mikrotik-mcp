import { z } from "zod";
import { listSocksAccess, setSocksAccess, SocksAccessError, setInput } from "../socks5/access";
import { createContext } from "../core/context";
import { parseFlagLegend, parseKeyValues, parseRecords } from "../core/routeros-parse";
import { getDevice, resolveDeviceName } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { containerTools } from "../tools/container";
import { firewallMangleTools } from "../tools/firewall-mangle";
import { socksTools } from "../tools/socks";
import { DashboardInputError, readOperationBody } from "./bounded-request";
import { riskOf } from "./event";
import { errorResponse } from "./http-error";
import { recordToolCall } from "./recorder";

const tools = new Map(
  [...containerTools, ...firewallMangleTools, ...socksTools].map((t) => [t.name, t]),
);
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

function permitted(device: string, name: string) {
  try {
    assertDeviceAccess([device], name, riskOf(tools.get(name)!.annotations));
    return true;
  } catch {
    return false;
  }
}

async function invoke(device: string, name: string, args: Record<string, unknown> = {}) {
  const tool = tools.get(name)!;
  const risk = riskOf(tool.annotations);
  if (!permitted(device, name))
    throw new DashboardInputError(403, "Outside the current device access scope.");
  const ctx = createContext(undefined, device);
  ctx.risk = risk;
  const started = Date.now();
  let ok = false;
  try {
    const result = await tool.handler(z.object(tool.inputSchema ?? {}).parse(args), ctx);
    if (typeof result !== "string" && result.isError)
      throw new Error("The router could not complete this operation.");
    ok = true;
    return typeof result === "string" ? result : result.text;
  } finally {
    if (risk !== "READ")
      recordToolCall({
        tool: name,
        title: tool.title,
        device,
        risk,
        ts: started,
        durationMs: Date.now() - started,
        isError: !ok,
        args: { ...args, source: "dashboard" },
        output: ok ? "SOCKS5 container operation accepted." : "SOCKS5 container operation failed.",
        hasStructured: false,
      });
  }
}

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
      const raw = await invoke(device, "get_container", { name: config.containerName });
      const row = parseRecords(raw).rows.find((r) => r.name === config.containerName);
      if (!row) throw new Error("The configured SOCKS5 container could not be identified.");
      const legend = parseFlagLegend(raw);
      const state =
        row.status ||
        (row.flags ?? "")
          .split("")
          .map((f) => legend[f]?.toLowerCase())
          .filter(Boolean)
          .join(", ") ||
        "unknown";
      const container = {
        name: row.name,
        state,
        startOnBoot: row["start-on-boot"] === "yes",
        logging: row.logging === "yes",
        memoryMax: row["memory-max"] ?? "",
        memoryCurrent: row["memory-current"] ?? "",
        interface: row.interface ?? "",
        comment: row.comment ?? "",
      };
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

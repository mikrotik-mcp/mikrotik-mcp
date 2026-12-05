import { nativePortalDecision } from "./portal-access";
import { createContext } from "../core/context";
import {
  listWhatsAppAccess,
  setWhatsAppAccess,
  verifyManagedWhatsAppImage,
  whatsappAccessInput,
} from "../whatsapp/access";
import { recordToolCall } from "./recorder";
import { ProxyFileError } from "../core/proxy-files";
import { z } from "zod";
import { getDevice, resolveDeviceName } from "../core/runtime";
import { readWhatsAppService } from "../whatsapp/service";
import { assertWhatsAppUsageAccess } from "../whatsapp/usage";
import { DashboardInputError, readOperationBody } from "./bounded-request";
import { errorResponse } from "./http-error";
import { invoke, permitted } from "./proxy-service";
import type { ProxyUsageStore } from "./proxy-usage-history";

export type { WhatsAppService } from "../whatsapp/service";
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const action = z.strictObject({ action: z.enum(["start", "stop"]) });

export async function whatsAppRoutes(req: Request, url: URL, store?: ProxyUsageStore) {
  const usage = url.pathname === "/api/whatsapp/usage";
  const access = url.pathname === "/api/whatsapp/access";
  if (!access && !usage && url.pathname !== "/api/whatsapp/service") return null;
  const requested = url.searchParams.get("device");
  if (!requested) return json({ error: "Select a router." }, 400);
  let device: string;
  try {
    device = resolveDeviceName(requested);
  } catch {
    return json({ error: "Unknown or disabled router." }, 404);
  }
  try {
    if (!permitted(device, "get_container"))
      return json({ error: "Outside the current device access scope." }, 403);
    const config = getDevice(device).whatsapp;
    if (usage) {
      if (req.method !== "GET") return json({ error: "Use GET." }, 405);
      try {
        assertWhatsAppUsageAccess(device);
      } catch {
        return json({ error: "WhatsApp usage is outside the current access scope." }, 403);
      }
      const period = url.searchParams.get("days") ?? "7";
      const channel = url.searchParams.get("channel") ?? "all";
      if (
        !["1", "7", "30", "90", "all"].includes(period) ||
        (channel !== "all" && channel !== "chat" && channel !== "media")
      )
        return json({ error: "Select a supported reporting period and channel." }, 400);
      if (!store) return json({ error: "Proxy usage storage is unavailable." }, 503);
      return json(
        store.whatsAppReport(
          device,
          period === "all" ? "all" : Number(period),
          channel === "all" ? null : channel,
          !!config?.usageDirectory,
        ),
      );
    }
    const ctx = createContext(undefined, device);
    if (req.method === "GET")
      return json(access ? await listWhatsAppAccess(ctx) : await readWhatsAppService(device));
    if (req.method !== "POST") return json({ error: "Use GET or POST." }, 405);
    if (!config)
      return json({ error: "Configure the WhatsApp container for this router first." }, 409);
    if (
      req.headers.get("sec-fetch-site") === "cross-site" ||
      req.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json"
    )
      return json({ error: "A same-origin JSON request is required." }, 403);
    const raw: unknown = JSON.parse(await readOperationBody(req));
    if (access) {
      const input = whatsappAccessInput.parse(raw);
      if ((await nativePortalDecision(device, "whatsapp", input.username)) !== undefined)
        return json(
          {
            error:
              "Manage this account under RADIUS & UM → Protocol access in Proxy portal access.",
          },
          409,
        );
      const started = Date.now();
      let ok = false;
      try {
        const result = await setWhatsAppAccess(ctx, input);
        ok = true;
        return json(result);
      } finally {
        recordToolCall({
          device,
          tool: "set_whatsapp_user_access",
          title: "Set WhatsApp Portal Access",
          risk: "WRITE_IDEMPOTENT",
          ts: started,
          durationMs: Date.now() - started,
          isError: !ok,
          args: { ...input, source: "dashboard" },
          output: ok
            ? "WhatsApp portal eligibility verified."
            : "Eligibility change not confirmed.",
          hasStructured: false,
        });
      }
    }
    const input = action.parse(raw);
    if (input.action === "start") {
      if (!permitted(device, "start_container"))
        return json({ error: "Outside the current device access scope." }, 403);
      await verifyManagedWhatsAppImage(device);
    }
    if (getDevice(device).whatsapp !== config)
      return json({ error: "The device configuration changed. Refresh the service." }, 409);
    await invoke(device, `${input.action}_container`, { name: config.containerName });
    return json({ ok: true });
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof z.ZodError)
      return json({ error: "Invalid WhatsApp service operation." }, 400);
    if (error instanceof DashboardInputError || error instanceof ProxyFileError)
      return json({ error: error.message }, error.status);
    return errorResponse(error);
  }
}

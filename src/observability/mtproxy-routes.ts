import { nativePortalDecision } from "./portal-access";
import { z } from "zod";
import { createContext } from "../core/context";
import { resolveDeviceName } from "../core/runtime";
import { listMtproxy, MtproxyError, mutateMtproxy, operations } from "../mtproxy/service";
import type { MtproxyAction } from "../mtproxy/service";
import { emptyMtproxySync } from "../mtproxy/reconciliation";
import type { MtproxyReconciler } from "../mtproxy/reconciliation";
import { DashboardInputError, readOperationBody } from "./bounded-request";
import { recordToolCall } from "./recorder";

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });

export async function mtproxyRoutes(
  req: Request,
  url: URL,
  sync?: MtproxyReconciler,
): Promise<Response | null> {
  const base = "/api/mtproxy/";
  if (!url.pathname.startsWith(base)) return null;
  try {
    const requested = url.searchParams.get("device");
    if (!requested) return json({ error: "Select a router." }, 400);
    let device: string;
    try {
      device = resolveDeviceName(requested);
    } catch {
      return json({ error: "Unknown or disabled router." }, 404);
    }
    const ctx = createContext(undefined, device);
    const path = url.pathname.slice(base.length);
    if (!Object.hasOwn(operations, path)) return json({ error: "Unknown MTProxy operation." }, 404);
    const action = path as MtproxyAction;
    if (action === "users") {
      if (req.method !== "GET") return json({ error: "Use GET." }, 405);
      return json({ ...(await listMtproxy(ctx)), sync: sync?.state(device) ?? emptyMtproxySync() });
    }
    if (req.method !== "POST") return json({ error: "Use POST." }, 405);
    if (
      req.headers.get("sec-fetch-site") === "cross-site" ||
      req.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json"
    )
      return json({ error: "A same-origin JSON request is required." }, 403);
    const body: unknown = JSON.parse(await readOperationBody(req));
    if (
      action !== "revoke" &&
      typeof body === "object" &&
      body !== null &&
      "username" in body &&
      typeof body.username === "string" &&
      (await nativePortalDecision(device, "mtproxy", body.username)) === false
    )
      return json(
        { error: "Allow Telegram MTProxy for this RADIUS account in Proxy portal access first." },
        409,
      );
    const started = Date.now();
    let ok = false;
    try {
      const result = await mutateMtproxy(ctx, action, body);
      ok = true;
      return json(result, result.pending ? 202 : 200);
    } finally {
      const { name, risk } = operations[action];
      recordToolCall({
        device,
        risk,
        tool: name,
        title: "Manage MTProxy credential",
        ts: started,
        durationMs: Date.now() - started,
        isError: !ok,
        args: { source: "dashboard" },
        output: ok ? "Telemt accepted the operation." : "Operation failed.",
        hasStructured: false,
      });
    }
  } catch (e) {
    if (e instanceof MtproxyError || e instanceof DashboardInputError)
      return json({ error: e.message }, e.status);
    if (e instanceof z.ZodError || e instanceof SyntaxError)
      return json({ error: "Invalid MTProxy username or expiration." }, 400);
    return json({ error: "Unable to manage MTProxy credentials." }, 502);
  }
}

import { z } from "zod";
import { getConfig } from "../core/runtime";
import { resourceDb } from "../proxy-portal/resource-store";
import { DashboardInputError } from "./bounded-request";

type Settings = { publicUrl: string | null; revision: number };
export type PortalBridgeBinding = { device: string; port: number; transport: "https" | "http" };
const httpsOrigin = z
  .url({ protocol: /^https$/ })
  .max(512)
  .transform((value, ctx) => {
    const url = new URL(value);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      ctx.addIssue({ code: "custom", message: "Use the HTTPS origin of the portal." });
      return z.NEVER;
    }
    return url.origin;
  });
export const portalGatewayEdit = z.strictObject({
  publicUrl: httpsOrigin.nullable(),
  revision: z.number().int().nonnegative().safe(),
});

export async function portalAtlasGateway(device: string, binding?: PortalBridgeBinding) {
  const settings = await resourceDb((db) =>
    db
      .query<Settings, [string]>(
        "SELECT publicUrl, revision FROM portal_atlas_settings WHERE device=?",
      )
      .get(device),
  );
  const bound = binding?.device === device ? binding : null;
  const configured =
    !!process.env.PROXY_PORTAL_BRIDGE_HOST &&
    (process.env.PROXY_PORTAL_DEVICE ?? getConfig().defaultDevice) === device;
  return {
    device,
    publicUrl: settings?.publicUrl ?? null,
    revision: settings?.revision ?? 0,
    bridge: {
      configured: !!bound || configured,
      listening: !!bound,
      transport: bound?.transport ?? null,
      port: bound?.port ?? null,
    },
  };
}

/** Store the operator's dashboard shortcut. Network deployment is configured on the gateway host. */
export async function savePortalAtlasGateway(
  device: string,
  edit: z.infer<typeof portalGatewayEdit>,
) {
  await resourceDb((db) =>
    db
      .transaction(() => {
        const row = db
          .query<{ revision: number }, [string]>(
            "SELECT revision FROM portal_atlas_settings WHERE device=?",
          )
          .get(device);
        if ((row?.revision ?? 0) !== edit.revision)
          throw new DashboardInputError(409, "The portal address changed. Refresh before saving.");
        db.query(
          "INSERT INTO portal_atlas_settings(device,publicUrl,revision) VALUES(?,?,?) ON CONFLICT(device) DO UPDATE SET publicUrl=excluded.publicUrl, revision=excluded.revision",
        ).run(device, edit.publicUrl, edit.revision + 1);
      })
      .immediate(),
  );
}

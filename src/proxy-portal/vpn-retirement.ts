import { X509Certificate } from "node:crypto";
import { isIP } from "node:net";
import { Cmd } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { createContext } from "../core/context";
import { assertDeviceAccess } from "../core/scoped-access";
import { AccountError } from "./account-storage";
import { resourceDb } from "./resource-store";
import type { VpnProtocol } from "./account-storage";
export const checksRetirement = (p: string): p is VpnProtocol =>
  p === "openvpn" || p === "wireguard";
function certId(content: string) {
  const match =
    /<cert>\s*(-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----)\s*<\/cert>/i.exec(
      content,
    );
  if (!match) return "radius-only";
  try {
    return new X509Certificate(match[1]!).fingerprint256.replaceAll(":", "").toLowerCase();
  } catch {
    return "radius-only";
  }
}
export function assignedIdentity(device: string, user: string, protocol: VpnProtocol) {
  return resourceDb((db) => {
    const row = db
      .query<{ peer: string | null; content: string }, [string, string, string]>(
        "SELECT content,peer FROM portal_vpn_profile WHERE device=? AND username=? AND protocol=?",
      )
      .get(device, user, protocol);
    if (!row)
      throw new AccountError(409, "Ask the administrator to assign your VPN profile first.");
    const id = protocol === "wireguard" ? row.peer : certId(row.content);
    if (!id) throw new AccountError(409, "The assigned VPN identity cannot be verified.");
    return id;
  });
}
async function read(device: string, cmd: Cmd) {
  return (
    await executeMikrotikCommand(cmd.build(), { ...createContext(undefined, device), risk: "READ" })
  ).trim();
}
/** Prove this router cannot fall back to a local PPP password or another RADIUS endpoint. */
export async function assertOpenVpnForwarder(device: string, user: string) {
  const target = process.env.PROXY_PORTAL_OVPN_RADIUS_TARGET;
  const m = target?.match(/^(?:\[([a-fA-F0-9:]+)\]|([0-9.]+)):([0-9]+)$/);
  const host = m?.[1] ?? m?.[2],
    port = m && Number(m[3]);
  if (device !== process.env.PROXY_PORTAL_DEVICE || !host || !isIP(host) || !port || port > 65535)
    throw new AccountError(
      409,
      "Configure the private OpenVPN RADIUS policy endpoint to confirm reconnection blocking.",
    );
  assertDeviceAccess([device], "list_radius_servers", "READ");
  assertDeviceAccess([device], "list_ppp_secrets", "READ");
  const ctx = { ...createContext(undefined, device), risk: "READ" as const };
  const [radius, aaa, local] = await Promise.all([
    executeMikrotikCommand(
      new Cmd(
        "/radius print as-value proplist=address,authentication-port,service,disabled",
      ).jsonResult(true),
      ctx,
    ),
    executeMikrotikCommand(":put [/ppp aaa get use-radius]", ctx),
    read(
      device,
      new Cmd("/ppp secret print count-only where")
        .set("name", user)
        .raw("and")
        .bool("disabled", false),
    ),
  ]);
  let servers: Record<string, unknown>[] = [];
  try {
    const rows = JSON.parse(radius.trim());
    if (!Array.isArray(rows)) throw new TypeError("Unsupported RADIUS inventory format.");
    servers = rows.filter(
      (r) =>
        typeof r === "object" &&
        r !== null &&
        ["false", "no"].includes(String(r.disabled)) &&
        (Array.isArray(r.service) ? r.service : String(r.service).split(",")).includes("ppp"),
    );
  } catch {
    throw new AccountError(409, "The OpenVPN RADIUS targets could not be verified.");
  }
  if (
    !["true", "yes"].includes(aaa.trim()) ||
    local !== "0" ||
    servers.length !== 1 ||
    servers[0]?.address !== host ||
    Number(servers[0]?.["authentication-port"]) !== port
  )
    throw new AccountError(
      409,
      "The OpenVPN NAS has an alternate authentication path or a different policy endpoint.",
    );
}
export async function ensureReplacement(
  device: string,
  user: string,
  protocol: VpnProtocol,
  identity: string,
) {
  const previous = await resourceDb((db) =>
    db
      .query<{ identity: string }, [string, string, string]>(
        "SELECT DISTINCT COALESCE(identity,'unverified') AS identity FROM portal_resource WHERE device=? AND username=? AND protocol=? AND state IN ('revoked','expired')",
      )
      .all(device, user, protocol),
  );
  if (!previous.length) return;
  if (previous.some((x) => x.identity === "unverified"))
    throw new AccountError(
      409,
      "A legacy VPN revocation has no verifiable client identity. Enrol a distinct RADIUS account.",
    );
  if (previous.some((x) => x.identity === identity))
    throw new AccountError(
      409,
      "Assign a new client key or certificate before issuing another VPN connection.",
    );
  if (protocol === "wireguard") return;
  if (previous.some((x) => x.identity === "radius-only") || identity === "radius-only")
    throw new AccountError(
      409,
      "This username had a password-only VPN profile. Enrol a distinct RADIUS identity to preserve revocation.",
    );
  assertDeviceAccess([device], "list_certificates", "READ");
  assertDeviceAccess([device], "get_ovpn_server", "READ");
  const ctx = { ...createContext(undefined, device), risk: "READ" as const };
  const [crl, servers, rows] = await Promise.all([
    executeMikrotikCommand(":put [/certificate/settings get crl-use]", ctx),
    executeMikrotikCommand(
      new Cmd(
        "/interface ovpn-server server print as-value proplist=disabled,require-client-certificate",
      ).jsonResult(true),
      ctx,
    ),
    executeMikrotikCommand(
      new Cmd("/certificate print as-value proplist=fingerprint,revoked").jsonResult(true),
      ctx,
    ),
  ]);
  const live = (JSON.parse(servers) as Record<string, unknown>[]).filter((s) =>
    ["false", "no"].includes(String(s.disabled)),
  );
  const revoked = new Set(
    (JSON.parse(rows) as Record<string, unknown>[])
      .filter((s) => typeof s.revoked === "string" && /\d{4}/.test(s.revoked))
      .map((s) => String(s.fingerprint).replaceAll(":", "").toLowerCase()),
  );
  if (
    !["true", "yes"].includes(crl.trim()) ||
    !live.length ||
    !live.every((s) => ["true", "yes"].includes(String(s["require-client-certificate"]))) ||
    !previous.every((x) => revoked.has(x.identity))
  )
    throw new AccountError(
      409,
      "Confirm previous client certificate revocation and required CRL verification on the OpenVPN server before issuing a replacement.",
    );
}

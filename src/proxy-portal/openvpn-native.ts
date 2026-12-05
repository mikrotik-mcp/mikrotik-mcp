import { randomBytes } from "node:crypto";
import type { ToolContext } from "../core/context";
import { createContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { getDevice } from "../core/runtime";
import { Cmd, looksLikeError } from "../core/routeros";
import { assertDeviceAccess } from "../core/scoped-access";
import { AccountError } from "./account-storage";
import { resourceDb, resourceStoreMayExist } from "./resource-store";
import { assertOpenVpnForwarder } from "./vpn-retirement";

type Block = { marker: string; password: string; rowId: string | null };
function registry(device: string, user: string, create = false) {
  return resourceDb((db) =>
    db
      .transaction(() => {
        if (create)
          db.query(
            "INSERT OR IGNORE INTO portal_ovpn_block(device,username,marker,password) VALUES(?,?,?,?)",
          ).run(
            device,
            user,
            `portal-deny-${randomBytes(16).toString("hex")}`,
            randomBytes(32).toString("base64url"),
          );
        return db
          .query<Block, [string, string]>(
            "SELECT marker,password,rowId FROM portal_ovpn_block WHERE device=? AND username=?",
          )
          .get(device, user);
      })
      .immediate(),
  );
}
function managedMatch(command: string, user: string, block: Block) {
  const query = new Cmd(command)
    .set("name", user)
    .raw("and")
    .set("service", "ovpn")
    .raw("and")
    .bool("disabled", false)
    .raw("and")
    .set("comment", block.marker)
    .raw("and")
    .set("password", block.password);
  if (block.rowId) query.raw("and").set(".id", block.rowId);
  return query.build();
}
async function invoke(code: string, ctx: ToolContext) {
  const raw = (await executeMikrotikCommand(code, ctx)).trim();
  if (looksLikeError(raw))
    throw new AccountError(409, "RouterOS could not verify the OpenVPN login block.");
  return raw;
}
/** Local PPP secrets take precedence over RADIUS. Only use this technique on an OpenVPN-only NAS. */
async function singleService(device: string, ctx: ToolContext) {
  for (const tool of [
    "list_ovpn_servers",
    "get_l2tp_server",
    "get_pptp_server",
    "get_sstp_server",
    "list_interfaces",
    "list_ppp_secrets",
  ])
    assertDeviceAccess([device], tool, "READ");
  const [ovpn, pppoe, l2tp, pptp, sstp, types] = await Promise.all(
    [
      "/interface ovpn-server server print count-only where disabled=no",
      "/interface pppoe-server server print count-only where disabled=no",
      ":put [/interface l2tp-server server get enabled]",
      ":put [/interface pptp-server server get enabled]",
      ":put [/interface sstp-server server get enabled]",
      new Cmd("/interface print as-value proplist=type,disabled").jsonResult(true),
    ].map((cmd) => invoke(cmd, ctx)),
  );
  const serial = JSON.parse(types!) as unknown;
  if (
    !Array.isArray(serial) ||
    !serial.every(
      (r) =>
        typeof r?.type === "string" &&
        !(
          ["async-in", "isdn-in", "ppp-in", "serial-in", "isdn-server", "ppp-server"].includes(
            r.type,
          ) && !["true", "yes"].includes(String(r.disabled))
        ),
    ) ||
    !/^\d+$/.test(ovpn!) ||
    Number(ovpn) < 1 ||
    pppoe !== "0" ||
    ![l2tp, pptp, sstp].every((v) => v === "false" || v === "no")
  )
    throw new AccountError(
      409,
      "A dedicated OpenVPN NAS or a verified OpenVPN RADIUS policy endpoint is required.",
    );
}
async function secretRows(ctx: ToolContext, user: string) {
  const rows = JSON.parse(
    await invoke(
      new Cmd("/ppp secret print as-value proplist=name,service,comment,disabled where")
        .set("name", user)
        .jsonResult(true),
      ctx,
    ),
  );
  if (
    !Array.isArray(rows) ||
    !rows.every(
      (r) => r.name === user && typeof r[".id"] === "string" && /^\*[a-f0-9]+$/i.test(r[".id"]),
    )
  )
    throw new AccountError(409, "Cannot verify the exact local PPP identity.");
  return rows as Array<Record<string, string>>;
}
async function blockLogin(device: string, user: string) {
  let block = resourceStoreMayExist() ? await registry(device, user) : null;
  if (
    !block &&
    process.env.PROXY_PORTAL_OVPN_RADIUS_TARGET &&
    process.env.PROXY_PORTAL_DEVICE === device
  ) {
    await assertOpenVpnForwarder(device, user);
    return;
  }
  const target = getDevice(device),
    ctx = { ...createContext(undefined, device), risk: "READ" as const };
  const scope = () => {
    if (getDevice(device) !== target) throw new AccountError(409, "Device configuration changed.");
    assertDeviceAccess([device], "create_ppp_secret", "WRITE");
  };
  scope();
  await singleService(device, ctx);
  const rows = await secretRows(ctx, user);
  if (rows.length && (!block || rows.length !== 1 || rows[0]?.comment !== block.marker))
    throw new AccountError(
      409,
      "An existing PPP account has another owner. Its settings were preserved.",
    );
  block ??= await registry(device, user, true);
  if (!block) throw new AccountError(503, "Cannot reserve the local PPP block.");
  if (!rows.length) {
    // A previous deletion during maintenance is repaired; a replacement administrative account is never modified.
    const check = new Cmd("/ppp secret find where").set("name", user).build();
    const add = new Cmd("/ppp secret add")
      .set("name", user)
      .set("service", "ovpn")
      .set("comment", block.marker)
      .set("password", block.password)
      .bool("disabled", false)
      .build();
    scope();
    try {
      await invoke(`:if ([:len [${check}]] = 0) do={ ${add} }`, { ...ctx, risk: "WRITE" });
    } catch {
      /* Router may have applied the write before disconnect. */
    }
    block = { ...block, rowId: null };
  }
  scope();
  const confirmed = await secretRows(ctx, user);
  if (
    confirmed.length !== 1 ||
    confirmed[0]?.comment !== block.marker ||
    (block.rowId && confirmed[0][".id"] !== block.rowId) ||
    (await invoke(managedMatch("/ppp secret print count-only where", user, block), ctx)) !== "1"
  )
    throw new AccountError(409, "The native OpenVPN login block could not be verified.");
  await resourceDb((db) =>
    db
      .query("UPDATE portal_ovpn_block SET rowId=? WHERE device=? AND username=? AND marker=?")
      .run(confirmed[0]![".id"]!, device, user, block!.marker),
  );
}
async function releaseLogin(device: string, user: string) {
  if (!resourceStoreMayExist()) return;
  const block = await registry(device, user);
  if (!block) return;
  const target = getDevice(device),
    ctx = { ...createContext(undefined, device), risk: "READ" as const };
  const scope = () => {
    if (target !== getDevice(device)) throw new AccountError(409, "Device configuration changed.");
    assertDeviceAccess([device], "remove_ppp_secret", "DESTRUCTIVE");
    assertDeviceAccess([device], "list_ppp_secrets", "READ");
  };
  scope();
  const rows = await secretRows(ctx, user);
  if (rows.length) {
    if (
      rows.length !== 1 ||
      (block.rowId !== null && rows[0]?.[".id"] !== block.rowId) ||
      rows[0]?.comment !== block.marker
    )
      throw new AccountError(
        409,
        "The local PPP record changed. Inspect it before releasing this block.",
      );
    const match = managedMatch("/ppp secret find where", user, {
      ...block,
      rowId: rows[0]![".id"]!,
    });
    scope();
    await invoke(`:local item [${match}]; :if ([:len $item] = 1) do={ /ppp secret remove $item }`, {
      ...ctx,
      risk: "DESTRUCTIVE",
    });
  }
  scope();
  if ((await secretRows(ctx, user)).length)
    throw new AccountError(
      409,
      "The local block or an administrative PPP record is still present.",
    );
  await resourceDb((db) =>
    db
      .query("DELETE FROM portal_ovpn_block WHERE device=? AND username=? AND marker=?")
      .run(device, user, block.marker),
  );
}

/** Both dashboard instances may reconcile a device. Pin native mutations to one durable lease per owner. */
async function withOpenVpnLock(device: string, user: string, action: () => Promise<void>) {
  const owner = randomBytes(16).toString("hex"),
    now = Date.now();
  const locked = await resourceDb(
    (db) =>
      db
        .query(
          `INSERT INTO portal_ovpn_lock VALUES(?,?,?,?) ON CONFLICT(device,username) DO UPDATE SET owner=excluded.owner,expires=excluded.expires WHERE expires<=?`,
        )
        .run(device, user, owner, now + 180000, now).changes,
  );
  if (!locked) throw new AccountError(409, "Another OpenVPN gateway operation is in progress.");
  try {
    await action();
  } finally {
    await resourceDb((db) =>
      db
        .query("DELETE FROM portal_ovpn_lock WHERE device=? AND username=? AND owner=?")
        .run(device, user, owner),
    );
  }
}
export function blockNativeOpenVpn(device: string, user: string) {
  return withOpenVpnLock(device, user, () => blockLogin(device, user));
}
export async function releaseNativeOpenVpn(device: string, user: string) {
  if (resourceStoreMayExist() && (await registry(device, user)))
    await withOpenVpnLock(device, user, () => releaseLogin(device, user));
}

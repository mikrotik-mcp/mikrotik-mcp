import { isManagedWhatsAppImage } from "./images";
import { withDeviceSftp } from "../core/connector";
import { createContext } from "../core/context";
import { Cmd } from "../core/routeros";
import { getDevice } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { ProxyFileError, readProxyRows, verifiedDirectoryEntries } from "../core/proxy-files";
import { accountPolicy, setInput } from "../core/proxy-policy";

export const whatsappAccessInput = setInput.extend({
  username: setInput.shape.username.refine(
    (name) => Buffer.byteLength(name) <= 253,
    "RADIUS usernames must fit in 253 UTF-8 bytes.",
  ),
});
export const {
  list: listWhatsAppAccess,
  set: updateAccess,
  verify: verifyWhatsAppAccess,
} = accountPolicy("whatsapp");

export function setWhatsAppAccess(ctx: Parameters<typeof updateAccess>[0], input: unknown) {
  return updateAccess(ctx, whatsappAccessInput.parse(input));
}

/** A protected service must not start a relay explicitly configured for standalone public access. */
export async function verifyManagedWhatsAppImage(device: string) {
  try {
    for (const name of [
      "get_container",
      "list_container_envs",
      "list_container_mounts",
      "download_file",
    ])
      assertDeviceAccess([device], name, "READ");
  } catch {
    throw new ProxyFileError(
      403,
      "Managed WhatsApp verification is outside the current access scope.",
    );
  }
  const config = getDevice(device).whatsapp;
  if (!config?.accessDirectory)
    throw new ProxyFileError(409, "Configure the dedicated WhatsApp portal policy first.");
  const ctx = createContext(undefined, device);
  ctx.risk = "READ";
  const [containers, modes] = await Promise.all([
    readProxyRows(
      new Cmd(
        "/container print as-value proplist=name,envlists,tag,image-id,entrypoint,cmd,root-dir where",
      ).set("name", config.containerName),
      ctx,
    ),
    readProxyRows(
      new Cmd("/container envs print as-value proplist=list,value where").set(
        "key",
        "WA_ACCESS_MODE",
      ),
      ctx,
    ),
    verifyWhatsAppAccess(device),
  ]);
  const row = containers[0];
  const noOverride = (value: unknown) =>
    value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
  if (
    containers.length !== 1 ||
    row.name !== config.containerName ||
    !isManagedWhatsAppImage(row.tag, row["image-id"]) ||
    !noOverride(row.entrypoint) ||
    !noOverride(row.cmd)
  )
    throw new ProxyFileError(
      409,
      "Managed start requires a verified WhatsApp image with its original entrypoint and command.",
    );
  const refs = containers[0]?.envlists;
  const lists = typeof refs === "string" ? refs.split(",") : Array.isArray(refs) ? refs : [];
  const selected = modes.filter((row) => lists.includes(row.list));
  if (selected.length !== 1 || selected[0].value !== "radius")
    throw new ProxyFileError(
      409,
      "Set WA_ACCESS_MODE=radius explicitly on this container before using the managed start control.",
    );
  if (config !== getDevice(device).whatsapp)
    throw new ProxyFileError(409, "Device configuration changed.");
  return row["root-dir"];
}

/** The live marker belongs to this container root, outside the durable usage volume.
 * Require that the collector published after this run's TLS startup and portal readiness checks. */
export async function verifyWhatsAppReady(device: string, root: unknown, sampledAt: number) {
  if (
    typeof root !== "string" ||
    root.length > 512 ||
    !/^\/?(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)+[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(root)
  )
    return false;
  const dir = `/${root.replace(/^\//, "")}/run`;
  return withDeviceSftp(device, "read", async (sftp) => {
    assertDeviceAccess([device], "download_file", "READ");
    const entries = await verifiedDirectoryEntries(sftp, dir);
    function timestamp(name: string) {
      const match = entries.filter((e) => e.filename === name);
      return match.length === 1 &&
        match[0].attrs.isFile() &&
        Number.isSafeInteger(match[0].attrs.mtime)
        ? match[0].attrs.mtime
        : null;
    }
    const ready = timestamp("whatsapp-portal.ready");
    const boot = timestamp("whatsapp-chat.pem");
    if (boot === null || ready === null || ready < boot || sampledAt < ready * 1000) return false;
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of sftp.createReadStream(`${dir}/whatsapp-portal.ready`, { end: 6 })) {
      size += chunk.length;
      if (size > 6) return false;
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString("ascii") === "ready\n";
  });
}

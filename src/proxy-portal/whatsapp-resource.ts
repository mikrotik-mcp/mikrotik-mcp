import { readProxyContainer } from "../observability/proxy-service";
import { createHash, randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { withDeviceSftp } from "../core/connector";
import { createContext } from "../core/context";
import { verifiedDirectoryEntries, verifyProxyMount, readProxyRows } from "../core/proxy-files";
import { getDevice } from "../core/runtime";
import { assertDeviceAccess } from "../core/scoped-access";
import { AccountError } from "./account-storage";

/** A WhatsApp grant is checked by the relay for network renewals and established sockets. */
export async function publishWhatsAppResource(
  device: string,
  user: string,
  id: string,
  enable: boolean,
) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
    throw new AccountError(400, "Invalid connection reference.");
  const target = getDevice(device).whatsapp;
  if (!target?.accessDirectory)
    throw new AccountError(409, "WhatsApp access storage is unavailable.");
  const dir = target.accessDirectory;
  function guard() {
    assertDeviceAccess([device], "set_whatsapp_user_access", "WRITE_IDEMPOTENT");
    assertDeviceAccess([device], "get_container", "READ");
    assertDeviceAccess([device], "list_container_mounts", "READ");
    if (target !== getDevice(device).whatsapp)
      throw new AccountError(409, "WhatsApp configuration changed.");
  }
  guard();
  await verifyProxyMount(
    target.containerName,
    createContext(undefined, device),
    "/run/whatsapp-access",
    "ro",
    dir,
  );
  const ctx = createContext(undefined, device);
  const [status, roots] = await Promise.all([
    readProxyContainer(device, target.containerName),
    readProxyRows({ kind: "managedContainer", name: target.containerName }, ctx),
  ]);
  const root = roots[0]?.["root-dir"];
  if (
    status?.state !== "running" ||
    roots.length !== 1 ||
    typeof root !== "string" ||
    !/^\/?(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)+[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(root)
  )
    throw new AccountError(409, "Start the WhatsApp relay with portal network grants enabled.");
  await withDeviceSftp(device, "read", async (sftp) => {
    assertDeviceAccess([device], "download_file", "READ");
    const run = `/${root.replace(/^\//, "")}/run`;
    const files = await verifiedDirectoryEntries(sftp, run);
    const flag = files.find((f) => f.filename === "portal-resource-grants-v1");
    const boot = files.find((f) => f.filename === "whatsapp-chat.pem");
    const ready = files.find((f) => f.filename === "whatsapp-portal.ready");
    if (
      !flag?.attrs.isFile() ||
      flag.attrs.size !== 2 ||
      !ready?.attrs.isFile() ||
      !boot?.attrs.isFile() ||
      !Number.isSafeInteger(flag.attrs.mtime) ||
      !Number.isSafeInteger(boot.attrs.mtime) ||
      flag.attrs.mtime < boot.attrs.mtime ||
      ready.attrs.mtime < boot.attrs.mtime
    )
      throw new AccountError(409, "This relay does not confirm individual network grant support.");
    const chunks: Buffer[] = [];
    for await (const b of sftp.createReadStream(`${run}/portal-resource-grants-v1`, { end: 2 }))
      chunks.push(Buffer.from(b));
    if (Buffer.concat(chunks).toString("ascii") !== "1\n")
      throw new AccountError(409, "Unsupported WhatsApp network grant marker.");
  });
  const filename = `resource-${id}`;
  const path = `${dir}/${filename}`;
  const owner = createHash("sha256").update(user, "utf8").digest("hex");
  await withDeviceSftp(device, "write", async (sftp) => {
    const files = await verifiedDirectoryEntries(sftp, dir);
    if (!files.some((entry) => entry.filename === "policy-v1" && entry.attrs.isFile()))
      throw new AccountError(409, "WhatsApp policy volume is unavailable.");
    const entry = files.find((v) => v.filename === filename);
    guard();
    if (entry) {
      if (!entry.attrs.isFile() || entry.attrs.size !== 64)
        throw new AccountError(409, "Invalid grant marker.");
      const chunks: Buffer[] = [];
      for await (const buf of sftp.createReadStream(path, { end: 64 }))
        chunks.push(Buffer.from(buf));
      if (Buffer.concat(chunks).toString("ascii") !== owner)
        throw new AccountError(409, "Grant owner differs.");
      if (!enable) {
        guard();
        await promisify(sftp.unlink.bind(sftp))(path);
      }
    } else if (enable) {
      const staging = `${path}.pending-${randomUUID()}`;
      try {
        await new Promise<void>((ok, fail) =>
          sftp.writeFile(staging, owner, { flag: "wx", mode: 0o600 }, (e) => (e ? fail(e) : ok())),
        );
        guard();
        await promisify(sftp.rename.bind(sftp))(staging, path);
      } finally {
        await promisify(sftp.unlink.bind(sftp))(staging).catch(() => {});
      }
    }
  });
}

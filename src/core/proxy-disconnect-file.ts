import { createHash, randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { FileEntryWithStats, SFTPWrapper } from "ssh2";
import { withDeviceSftp } from "./connector";
import { createContext } from "./context";
import { getDevice } from "./runtime";
import { assertDeviceAccess } from "./scoped-access";
import { ProxyFileError, verifiedDirectoryEntries, verifyProxyMount } from "./proxy-files";

const sentinel = "disconnect-v1";
export function hasDisconnectHeartbeat(entries: FileEntryWithStats[], now = Date.now()) {
  const match = entries.filter((row) => row.filename === sentinel);
  if (match.length !== 1) return false;
  const { attrs } = match[0];
  const age = now - attrs.mtime * 1000;
  return attrs.isFile() && attrs.size === 32 && age >= -30_000 && age <= 90_000;
}
async function bootId(sftp: SFTPWrapper, dir: string) {
  const entries = await verifiedDirectoryEntries(sftp, dir);
  if (!hasDisconnectHeartbeat(entries))
    throw new ProxyFileError(
      409,
      "The running proxy does not advertise current per-account disconnect support.",
    );
  let value = "";
  for await (const chunk of sftp.createReadStream(`${dir}/${sentinel}`, { end: 32 })) {
    value += Buffer.from(chunk).toString("latin1");
    if (value.length > 32) break;
  }
  if (!/^[a-f0-9]{32}$/.test(value))
    throw new ProxyFileError(409, "Invalid proxy control generation.");
  return value;
}

function callback(action: (done: (error?: Error | null) => void) => void) {
  return new Promise<void>((resolve, reject) => action((err) => (err ? reject(err) : resolve())));
}

/** The filename carries only a username digest. Stage its boot ID before atomic publication:
 * the gate never reads a partial command and a previous process cannot kick later clients. */
export async function disconnectFileSessions(
  device: string,
  protocol: "socks5" | "whatsapp",
  username: string,
) {
  const target = getDevice(device)[protocol];
  const dir =
    protocol === "socks5"
      ? target?.accessDirectory && `${target.accessDirectory}-usage`
      : getDevice(device).whatsapp?.usageDirectory;
  if (!target || !dir) throw new ProxyFileError(409, "Configure the accounting mount first.");
  const guard = () => {
    try {
      assertDeviceAccess([device], "disconnect_proxy_user", "WRITE");
      for (const tool of [
        "get_container",
        "list_container_mounts",
        "download_file",
        `list_${protocol}_user_access`,
      ])
        assertDeviceAccess([device], tool, "READ");
    } catch {
      throw new ProxyFileError(403, "Proxy disconnect is outside the current access scope.");
    }
    if (target !== getDevice(device)[protocol])
      throw new ProxyFileError(409, "Proxy configuration changed.");
  };
  guard();
  const ctx = createContext(undefined, device);
  await verifyProxyMount(
    target.containerName,
    ctx,
    protocol === "socks5" ? "/run/socks-usage" : "/run/whatsapp-usage",
    "rw",
    dir,
  );
  await withDeviceSftp(device, "write", async (sftp) => {
    guard();
    const boot = await bootId(sftp, dir);
    const nonce = randomBytes(16).toString("hex");
    const digest = createHash("sha256").update(username, "utf8").digest("hex");
    const tmp = `${dir}/.disconnect-${nonce}`;
    const path = `${dir}/disconnect-${Date.now()}-${nonce}-${digest}`;
    guard();
    await callback((done) => sftp.writeFile(tmp, boot, { flag: "wx", mode: 0o644 }, done));
    try {
      guard();
      await callback((done) => sftp.rename(tmp, path, done));
    } catch (error) {
      await callback((done) => sftp.unlink(tmp, done)).catch(() => {});
      throw error;
    }
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      guard();
      const consumed = await new Promise<boolean>((resolve, reject) =>
        sftp.lstat(path, (err) => {
          if (!err) return resolve(false);
          if ("code" in err && err.code === 2) return resolve(true);
          reject(err);
        }),
      );
      if (consumed) {
        if ((await bootId(sftp, dir)) !== boot)
          throw new ProxyFileError(
            409,
            "The proxy restarted before the disconnect could be confirmed.",
          );
        guard();
        return;
      }
      await delay(150);
    }
    throw new ProxyFileError(
      504,
      "Disconnect acknowledgement timed out. Refresh the connected users before retrying.",
    );
  });
}

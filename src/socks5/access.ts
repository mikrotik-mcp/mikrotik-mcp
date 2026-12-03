import type { DeviceConfig } from "../config";
import type { ToolContext } from "../core/context";
import { verifyProxyMount } from "../core/proxy-files";
import { accountPolicy } from "../core/proxy-policy";

export { setInput } from "../core/proxy-policy";
export { ProxyFileError as SocksAccessError, verifiedDirectoryEntries } from "../core/proxy-files";
type Target = NonNullable<DeviceConfig["socks5"]> & { accessDirectory: string };
export function verifySocksMount(
  target: Target,
  ctx: ToolContext,
  mountPoint = "/run/socks-access",
  mode: "ro" | "rw" = "ro",
  source = target.accessDirectory,
) {
  return verifyProxyMount(target.containerName, ctx, mountPoint, mode, source);
}
export const { list: listSocksAccess, set: setSocksAccess } = accountPolicy("socks5");

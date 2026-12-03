import { z } from "zod";
import { setInput } from "./proxy-policy";
import { disconnectFileSessions } from "./proxy-disconnect-file";
import { assertDeviceAccess } from "./scoped-access";
import { ProxyFileError } from "./proxy-files";
import { disconnectMtproxySessions } from "../mtproxy/service";

export const proxyProtocols = z.enum(["socks5", "mtproxy", "whatsapp"]);
export const disconnectInput = z.strictObject({
  protocol: proxyProtocols,
  username: setInput.shape.username,
});
export type DisconnectProtocol = z.infer<typeof proxyProtocols>;
export function canDisconnect(device: string) {
  try {
    assertDeviceAccess([device], "disconnect_proxy_user", "WRITE");
    return true;
  } catch {
    return false;
  }
}
export async function disconnectProxyUser(device: string, raw: unknown) {
  const { protocol, username } = disconnectInput.parse(raw);
  if (!canDisconnect(device))
    throw new ProxyFileError(403, "Proxy disconnect is outside the current access scope.");
  if (protocol === "mtproxy") await disconnectMtproxySessions(device, username);
  else await disconnectFileSessions(device, protocol, username);
  return { ok: true };
}

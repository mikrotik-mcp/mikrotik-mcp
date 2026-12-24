import { z } from "zod";
import { ipamInput, planAddresses } from "./ipam";
const page = z.object({
  count: z.number().int().min(0).max(4096),
  results: ipamInput.shape.netbox.unwrap(),
  next: z.string().nullable(),
});
export async function readNetBox(
  endpoint: string,
  authorization: string,
  request: (url: string, options: RequestInit) => Promise<Response> = fetch,
) {
  const url = new URL(endpoint);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    !url.pathname.endsWith("/api/ipam/ip-addresses/") ||
    !/^(Bearer|Token) [!-~]+$/.test(authorization)
  )
    throw new Error("Configure an HTTPS NetBox IP endpoint and read-only authorization.");
  const addresses: { address: string }[] = [];
  const signal = AbortSignal.timeout(20000);
  let total: number | undefined;
  for (let i = 0; i < 50; i++) {
    url.searchParams.set("limit", "100");
    url.searchParams.set("offset", String(addresses.length));
    const response = await request(url.href, {
      redirect: "error",
      headers: { authorization, accept: "application/json" },
      signal,
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error("NetBox read failed.");
    }
    const reader = response.body.getReader();
    let bytes = 0,
      text = "";
    const decoder = new TextDecoder();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > 2000000) {
        await reader.cancel();
        throw new Error("Narrow the NetBox selection.");
      }
      text += decoder.decode(value, { stream: true });
    }
    const p = page.safeParse(JSON.parse(text + decoder.decode()));
    if (!p.success)
      throw new Error("Expected a complete IPv4 NetBox selection of up to 4096 addresses.");
    const { results, next, count } = p.data;
    total ??= count;
    if (total !== count) break;
    addresses.push(...results);
    if (!next && addresses.length === total) return addresses;
    if (!next || !results.length || addresses.length >= total) break;
  }
  throw new Error("Incomplete NetBox selection.");
}
export const reconciliation = ipamInput.omit({ netbox: true });
export async function compareNetBox(a: z.input<typeof reconciliation>, device: string) {
  const {
    MIKROTIK_NETBOX_URL: url,
    MIKROTIK_NETBOX_AUTH: auth,
    MIKROTIK_NETBOX_DEVICE: scope,
  } = process.env;
  if (!url || !auth || scope !== device)
    throw new Error("NetBox is not configured for this device.");
  const netbox = await readNetBox(url, auth).catch(() => {
    throw new Error("Unable to read complete IPv4 inventory. Check NetBox settings and scope.");
  });
  return { netbox, plan: planAddresses({ ...a, netbox }) };
}

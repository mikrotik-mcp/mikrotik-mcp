import { isIP } from "node:net";

function loopbackHost(value: string) {
  const host = value.toLowerCase();
  return (
    host === "localhost" ||
    host === "localhost." ||
    host === "::1" ||
    host === "[::1]" ||
    (isIP(host) === 4 && host.startsWith("127."))
  );
}

/** A DNS name can resolve to loopback without belonging to the local dashboard. */
export function localDashboardOriginAllowed(
  req: Request,
  url: URL,
  bindHost: string,
  token?: string,
) {
  if (token || !loopbackHost(bindHost)) return true;
  if (!loopbackHost(url.hostname)) return false;
  const origin = req.headers.get("origin");
  return origin === null || origin === url.origin;
}

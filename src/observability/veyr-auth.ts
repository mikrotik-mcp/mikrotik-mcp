import { timingSafeEqual } from "node:crypto";
import { readFileSync, statSync } from "node:fs";

/** A configured file replaces legacy dashboard credentials, even when unreadable. */
export function loadVeyrBearer(path?: string, legacy?: string): string | undefined {
  if (path === undefined) return legacy;
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > 4096 || (process.platform !== "win32" && stat.mode & 0o077))
      return;
    const token = readFileSync(path, "utf8").trim();
    return /^[!-~]{32,4096}$/.test(token) ? token : undefined;
  } catch {
    return undefined;
  }
}

/** Evidence is only available to a local client presenting the bearer in a header. */
export function authorizeVeyr(req: Request, host: string, peer?: string, token?: string) {
  if (
    !token ||
    !["localhost", "127.0.0.1", "::1"].includes(host) ||
    !peer ||
    !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peer)
  )
    return false;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${token}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

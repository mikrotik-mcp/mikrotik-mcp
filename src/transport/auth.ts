/**
 * HTTP Transport Security: OAuth 2.1 / OIDC Bearer JWT verification,
 * role-based access control (RBAC), and per-client sliding-window rate limiting.
 *
 * Uses Node's built-in `node:crypto` for HS256 / RS256 / ES256 signature
 * verification — zero external JWT dependencies required.
 */
import { createHmac, createPublicKey, createVerify, timingSafeEqual } from "node:crypto";
import { logger } from "../logger";

type JwkKey = Record<string, unknown> & { kid?: string; alg?: string };

export type RbacRole = "viewer" | "vpn-operator" | "firewall-admin" | "operator" | "admin";

export interface HttpAuthConfig {
  /** Enable OAuth 2.1 / Bearer JWT enforcement on `/mcp`. Default false. */
  enabled?: boolean;
  /** Expected JWT `iss` (issuer) claim. */
  issuer?: string;
  /** Expected JWT `aud` (audience) claim. */
  audience?: string;
  /** Remote JWKS URI (e.g. `https://idp.example.com/.well-known/jwks.json`). */
  jwksUri?: string;
  /** Shared HMAC secret for HS256 tokens (alternative to JWKS for self-hosted setups). */
  hs256Secret?: string;
  /** Authorization server URL advertised in `/.well-known/oauth-protected-resource`. */
  authorizationServer?: string;
  /** Public resource URL advertised in `/.well-known/oauth-protected-resource`. */
  resourceUrl?: string;
  /** JWT claim name carrying role(s). Default: "roles" (falls back to "role" and "scope"). */
  roleClaim?: string;
  /** Default role assigned when token has no explicit role claim. Default: "viewer". */
  defaultRole?: RbacRole;
  /** Maximum requests per window per client/subject. 0 disables rate limiting. */
  rateLimitMax?: number;
  /** Rate-limit window in milliseconds. Default: 60_000 (1 minute). */
  rateLimitWindowMs?: number;
}

export interface VerifiedPrincipal {
  subject: string;
  roles: RbacRole[];
  scopes: string[];
  claims: Record<string, unknown>;
}

export interface AuthVerificationResult {
  ok: boolean;
  principal?: VerifiedPrincipal;
  error?: string;
  status?: number;
}

const VALID_ROLES = new Set<RbacRole>([
  "viewer",
  "vpn-operator",
  "firewall-admin",
  "operator",
  "admin",
]);

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64");
}

function parseJsonSafe(buf: Buffer): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(buf.toString("utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

interface JwksCacheEntry {
  keys: JwkKey[];
  fetchedAt: number;
}
const jwksCache = new Map<string, JwksCacheEntry>();
const JWKS_TTL_MS = 5 * 60_000;

async function fetchJwksKey(jwksUri: string, kid?: string): Promise<JwkKey | null> {
  const now = Date.now();
  let entry = jwksCache.get(jwksUri);
  if (!entry || now - entry.fetchedAt > JWKS_TTL_MS) {
    const res = await fetch(jwksUri, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`JWKS fetch failed (${res.status})`);
    const body = (await res.json()) as {
      keys?: JwkKey[];
    };
    entry = { keys: Array.isArray(body.keys) ? body.keys : [], fetchedAt: now };
    jwksCache.set(jwksUri, entry);
  }
  if (kid) {
    return entry.keys.find((k) => k.kid === kid) ?? null;
  }
  return entry.keys[0] ?? null;
}

/** Clear cached JWKS keys (for tests). */
export function clearJwksCache(): void {
  jwksCache.clear();
}

function extractRoles(
  claims: Record<string, unknown>,
  roleClaim: string,
  defaultRole: RbacRole,
): RbacRole[] {
  const raw = claims[roleClaim] ?? claims.roles ?? claims.role;
  const found: RbacRole[] = [];
  const push = (v: unknown) => {
    if (typeof v !== "string") return;
    const norm = v.trim().toLowerCase() as RbacRole;
    if (VALID_ROLES.has(norm) && !found.includes(norm)) found.push(norm);
  };
  if (Array.isArray(raw)) {
    for (const item of raw) push(item);
  } else if (typeof raw === "string") {
    for (const part of raw.split(/[\s,]+/)) push(part);
  }
  if (found.length === 0) found.push(defaultRole);
  return found;
}

function extractScopes(claims: Record<string, unknown>): string[] {
  const s = claims.scope ?? claims.scp;
  if (Array.isArray(s)) return s.filter((x): x is string => typeof x === "string");
  if (typeof s === "string") return s.split(/\s+/).filter(Boolean);
  return [];
}

/**
 * Verify a Bearer JWT against configured HS256 secret or JWKS URI, checking
 * signature, `exp`, `nbf`, `iss`, and `aud`.
 */
export async function verifyBearerToken(
  authHeader: string | null,
  cfg: HttpAuthConfig,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<AuthVerificationResult> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return { ok: false, status: 401, error: "Missing Bearer token" };
  }
  const token = authHeader.slice("Bearer ".length).trim();
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, status: 401, error: "Malformed JWT" };
  }
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
  const header = parseJsonSafe(base64UrlDecode(headerB64));
  const payload = parseJsonSafe(base64UrlDecode(payloadB64));
  if (!header || !payload) {
    return { ok: false, status: 401, error: "Invalid JWT encoding" };
  }

  const alg = typeof header.alg === "string" ? header.alg : "";
  if (alg === "none" || !alg) {
    return { ok: false, status: 401, error: "Unsupported JWT algorithm" };
  }

  const signingInput = `${headerB64}.${payloadB64}`;
  const sigBuf = base64UrlDecode(sigB64);

  if (alg === "HS256") {
    if (!cfg.hs256Secret) {
      return { ok: false, status: 401, error: "HS256 secret is not configured" };
    }
    const expected = createHmac("sha256", cfg.hs256Secret).update(signingInput).digest();
    if (expected.length !== sigBuf.length || !timingSafeEqual(expected, sigBuf)) {
      return { ok: false, status: 401, error: "Invalid JWT signature" };
    }
  } else if (alg === "RS256" || alg === "ES256") {
    if (!cfg.jwksUri) {
      return { ok: false, status: 401, error: "JWKS URI is not configured" };
    }
    let jwk: JwkKey | null = null;
    try {
      jwk = await fetchJwksKey(
        cfg.jwksUri,
        typeof header.kid === "string" ? header.kid : undefined,
      );
    } catch (e) {
      logger.warn(`JWKS fetch error: ${e instanceof Error ? e.message : String(e)}`);
      return { ok: false, status: 503, error: "Unable to fetch JWKS keys" };
    }
    if (!jwk) {
      return { ok: false, status: 401, error: "Matching signing key not found in JWKS" };
    }
    const pubKey = createPublicKey({ key: jwk as never, format: "jwk" });
    const verifier = createVerify("SHA256");
    verifier.update(signingInput);
    verifier.end();
    const ok =
      alg === "ES256"
        ? verifier.verify({ key: pubKey, dsaEncoding: "ieee-p1363" }, sigBuf)
        : verifier.verify(pubKey, sigBuf);
    if (!ok) {
      return { ok: false, status: 401, error: "Invalid JWT signature" };
    }
  } else {
    return { ok: false, status: 401, error: `Unsupported JWT algorithm: ${alg}` };
  }

  // Standard claim validation
  if (typeof payload.exp === "number" && nowSec >= payload.exp) {
    return { ok: false, status: 401, error: "JWT token expired" };
  }
  if (typeof payload.nbf === "number" && nowSec < payload.nbf) {
    return { ok: false, status: 401, error: "JWT token not yet valid" };
  }
  if (cfg.issuer && payload.iss !== cfg.issuer) {
    return { ok: false, status: 401, error: "JWT issuer mismatch" };
  }
  if (cfg.audience) {
    const aud = payload.aud;
    const matches = Array.isArray(aud) ? aud.includes(cfg.audience) : aud === cfg.audience;
    if (!matches) {
      return { ok: false, status: 401, error: "JWT audience mismatch" };
    }
  }

  const subject = typeof payload.sub === "string" && payload.sub.trim() ? payload.sub : "anonymous";
  const roles = extractRoles(payload, cfg.roleClaim ?? "roles", cfg.defaultRole ?? "viewer");
  const scopes = extractScopes(payload);

  return {
    ok: true,
    principal: { subject, roles, scopes, claims: payload },
  };
}

/**
 * Build RFC 9728 OAuth 2.0 Protected Resource Metadata document served at
 * `/.well-known/oauth-protected-resource`.
 */
export function buildProtectedResourceMetadata(
  cfg: HttpAuthConfig,
  fallbackOrigin: string,
): Record<string, unknown> {
  return {
    resource: cfg.resourceUrl || `${fallbackOrigin}/mcp`,
    authorization_servers: cfg.authorizationServer
      ? [cfg.authorizationServer]
      : cfg.issuer
        ? [cfg.issuer]
        : [],
    bearer_methods_supported: ["header"],
    scopes_supported: ["mikrotik:read", "mikrotik:write", "mikrotik:admin"],
  };
}

/**
 * Evaluate whether a principal's RBAC roles allow calling a tool of a given
 * risk level and name.
 */
export function evaluateRbac(
  roles: RbacRole[],
  toolName: string,
  risk: "READ" | "WRITE" | "WRITE_IDEMPOTENT" | "DESTRUCTIVE" | "DANGEROUS",
): { allowed: boolean; reason?: string } {
  if (roles.includes("admin")) return { allowed: true };
  if (risk === "READ") return { allowed: true };
  if (roles.includes("operator")) {
    if (risk === "DANGEROUS") {
      return { allowed: false, reason: "Role 'operator' cannot run DANGEROUS tools" };
    }
    return { allowed: true };
  }
  if (roles.includes("firewall-admin")) {
    if (
      /(?:firewall|filter|nat|mangle|raw|address_list|layer7|bridge_filter|bridge_nat|safe_mode|snapshot)/.test(
        toolName,
      ) &&
      risk !== "DANGEROUS"
    ) {
      return { allowed: true };
    }
  }
  if (roles.includes("vpn-operator")) {
    if (
      /(?:wireguard|openvpn|ovpn|ipsec|gre|ipip|eoip|vxlan|l2tp|pptp|sstp|ppp|route|bgp|ospf|mpls|vrf|zerotier|back_to_home|safe_mode|snapshot)/.test(
        toolName,
      ) &&
      risk !== "DANGEROUS"
    ) {
      return { allowed: true };
    }
  }
  return {
    allowed: false,
    reason: `Roles [${roles.join(", ")}] are not permitted to run ${risk} tool '${toolName}'`,
  };
}

/**
 * Fixed-window / sliding-bucket rate limiter keyed by client IP or JWT subject.
 */
export class HttpRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
  ) {}

  check(
    key: string,
    now = Date.now(),
  ): { allowed: boolean; remaining: number; retryAfterSec: number } {
    if (this.maxRequests <= 0) {
      return { allowed: true, remaining: Number.POSITIVE_INFINITY, retryAfterSec: 0 };
    }
    const cutoff = now - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (list.length >= this.maxRequests) {
      const oldest = list[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.hits.set(key, list);
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    list.push(now);
    this.hits.set(key, list);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - list.length),
      retryAfterSec: 0,
    };
  }

  /** Periodic cleanup for idle keys so memory stays bounded. */
  prune(now = Date.now()): void {
    const cutoff = now - this.windowMs;
    for (const [key, list] of this.hits.entries()) {
      const active = list.filter((ts) => ts > cutoff);
      if (active.length === 0) this.hits.delete(key);
      else this.hits.set(key, active);
    }
  }
}

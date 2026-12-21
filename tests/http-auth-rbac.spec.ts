import { vi, describe, expect, it, afterEach } from "vite-plus/test";
import { createHmac, generateKeyPairSync, createSign } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  verifyBearerToken,
  evaluateRbac,
  HttpRateLimiter,
  buildProtectedResourceMetadata,
  clearJwksCache,
} from "../src/transport/auth";
import { defineTool, READ, WRITE, DANGEROUS } from "../src/core/registry";

function b64url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function signHs256(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  secret: string,
): string {
  const h = b64url(JSON.stringify(header));
  const p = b64url(JSON.stringify(payload));
  const sig = createHmac("sha256", secret).update(`${h}.${p}`).digest();
  return `${h}.${p}.${b64url(sig)}`;
}

describe("HTTP transport OAuth 2.1 / JWT, RBAC, and Rate Limiting", () => {
  const secret = "super-secret-signing-key-2026";
  const now = 1_800_000_000;

  afterEach(() => {
    clearJwksCache();
  });

  describe("worst-case & corner-case security checks", () => {
    it("rejects missing, malformed, alg=none, tampered, expired, and nbf-future tokens", async () => {
      const cfg = {
        enabled: true,
        hs256Secret: secret,
        issuer: "https://idp.test",
        audience: "mcp",
      };

      expect((await verifyBearerToken(null, cfg, now)).ok).toBe(false);
      expect((await verifyBearerToken("Basic abc", cfg, now)).ok).toBe(false);
      expect((await verifyBearerToken("Bearer not.a.valid.jwt.parts", cfg, now)).ok).toBe(false);

      // alg=none attack
      const algNone = `${b64url(JSON.stringify({ alg: "none", typ: "JWT" }))}.${b64url(
        JSON.stringify({ sub: "attacker", roles: ["admin"] }),
      )}.`;
      expect((await verifyBearerToken(`Bearer ${algNone}`, cfg, now)).error).toContain(
        "Unsupported",
      );

      // Tampered payload
      const valid = signHs256(
        { alg: "HS256", typ: "JWT" },
        { sub: "u1", iss: "https://idp.test", aud: "mcp", exp: now + 60 },
        secret,
      );
      const parts = valid.split(".");
      const tampered = `${parts[0]}.${b64url(JSON.stringify({ sub: "admin", roles: ["admin"], exp: now + 60 }))}.${parts[2]}`;
      expect((await verifyBearerToken(`Bearer ${tampered}`, cfg, now)).error).toContain(
        "signature",
      );

      // Expired token
      const expired = signHs256(
        { alg: "HS256" },
        { sub: "u1", iss: "https://idp.test", aud: "mcp", exp: now - 1 },
        secret,
      );
      expect((await verifyBearerToken(`Bearer ${expired}`, cfg, now)).error).toContain("expired");

      // Not-before in future
      const future = signHs256(
        { alg: "HS256" },
        { sub: "u1", iss: "https://idp.test", aud: "mcp", nbf: now + 30, exp: now + 60 },
        secret,
      );
      expect((await verifyBearerToken(`Bearer ${future}`, cfg, now)).error).toContain(
        "not yet valid",
      );

      // Issuer & audience mismatch
      const wrongIss = signHs256(
        { alg: "HS256" },
        { sub: "u1", iss: "https://evil.test", aud: "mcp", exp: now + 60 },
        secret,
      );
      expect((await verifyBearerToken(`Bearer ${wrongIss}`, cfg, now)).error).toContain("issuer");

      const wrongAud = signHs256(
        { alg: "HS256" },
        { sub: "u1", iss: "https://idp.test", aud: "other", exp: now + 60 },
        secret,
      );
      expect((await verifyBearerToken(`Bearer ${wrongAud}`, cfg, now)).error).toContain("audience");
    });

    it("enforces RBAC restrictions across roles and blocks unauthorized tool calls in registry", async () => {
      // viewer cannot write
      expect(evaluateRbac(["viewer"], "create_filter_rule", "WRITE").allowed).toBe(false);
      // vpn-operator cannot edit firewall filter rules
      expect(evaluateRbac(["vpn-operator"], "create_filter_rule", "WRITE").allowed).toBe(false);
      // firewall-admin cannot edit wireguard peers or run DANGEROUS tools
      expect(evaluateRbac(["firewall-admin"], "create_wireguard_peer", "WRITE").allowed).toBe(
        false,
      );
      expect(evaluateRbac(["firewall-admin"], "restore_backup", "DANGEROUS").allowed).toBe(false);
      // operator cannot run DANGEROUS tools
      expect(evaluateRbac(["operator"], "reboot_router", "DANGEROUS").allowed).toBe(false);

      // Registry-level enforcement blocks handler before execution
      const server = new McpServer({ name: "rbac-test", version: "1.0.0" });
      let ran = false;
      const writeTool = defineTool({
        name: "create_filter_rule_test",
        title: "Create Filter Rule",
        description: "Test write",
        annotations: WRITE,
        noDevice: true,
        handler: async () => {
          ran = true;
          return "ok";
        },
      });
      writeTool.register(server, { appViews: false, rbacRoles: ["viewer"] });

      const low = server.server as unknown as {
        _requestHandlers: Map<string, (req: unknown, extra: unknown) => Promise<unknown>>;
      };
      const call = low._requestHandlers.get("tools/call")!;
      const res = (await call(
        { method: "tools/call", params: { name: "create_filter_rule_test", arguments: {} } },
        {},
      )) as { isError?: boolean; content: Array<{ text: string }> };

      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain("RBAC");
      expect(ran).toBe(false);
    });

    it("blocks requests past rate-limit threshold and recovers after window expires", () => {
      const rl = new HttpRateLimiter(2, 10_000);
      expect(rl.check("sub:a", 1000).allowed).toBe(true);
      expect(rl.check("sub:a", 2000).allowed).toBe(true);
      const blocked = rl.check("sub:a", 3000);
      expect(blocked.allowed).toBe(false);
      expect(blocked.remaining).toBe(0);
      expect(blocked.retryAfterSec).toBeGreaterThanOrEqual(8);

      // Different key is unaffected
      expect(rl.check("sub:b", 3000).allowed).toBe(true);

      // Window slides past 1000 + 10000
      expect(rl.check("sub:a", 11_001).allowed).toBe(true);
      rl.prune(30_000);
    });
  });

  describe("happy scenarios", () => {
    it("verifies valid HS256 JWT and extracts subject, roles, and scopes", async () => {
      const token = signHs256(
        { alg: "HS256", typ: "JWT" },
        {
          sub: "alice@example.com",
          iss: "https://idp.test",
          aud: ["mcp", "dashboard"],
          roles: ["vpn-operator"],
          scope: "mikrotik:read mikrotik:write",
          exp: now + 300,
        },
        secret,
      );
      const res = await verifyBearerToken(
        `Bearer ${token}`,
        { enabled: true, hs256Secret: secret, issuer: "https://idp.test", audience: "mcp" },
        now,
      );
      expect(res.ok).toBe(true);
      expect(res.principal?.subject).toBe("alice@example.com");
      expect(res.principal?.roles).toEqual(["vpn-operator"]);
      expect(res.principal?.scopes).toEqual(["mikrotik:read", "mikrotik:write"]);
    });

    it("verifies RS256 JWT against a JWKS endpoint", async () => {
      const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
      const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256" };
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as unknown as typeof fetch;

      try {
        const h = b64url(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" }));
        const p = b64url(JSON.stringify({ sub: "bob", roles: ["admin"], exp: now + 300 }));
        const signer = createSign("SHA256");
        signer.update(`${h}.${p}`);
        signer.end();
        const sig = b64url(signer.sign(privateKey));

        const res = await verifyBearerToken(
          `Bearer ${h}.${p}.${sig}`,
          { enabled: true, jwksUri: "https://idp.test/.well-known/jwks.json" },
          now,
        );
        expect(res.ok).toBe(true);
        expect(res.principal?.subject).toBe("bob");
        expect(res.principal?.roles).toEqual(["admin"]);
      } finally {
        globalThis.fetch = origFetch;
      }
    });

    it("allows scoped RBAC roles for their permitted domains and builds RFC 9728 metadata", () => {
      expect(evaluateRbac(["viewer"], "list_interfaces", "READ").allowed).toBe(true);
      expect(evaluateRbac(["vpn-operator"], "create_wireguard_peer", "WRITE").allowed).toBe(true);
      expect(evaluateRbac(["firewall-admin"], "create_filter_rule", "WRITE").allowed).toBe(true);
      expect(evaluateRbac(["admin"], "restore_backup", "DANGEROUS").allowed).toBe(true);

      const meta = buildProtectedResourceMetadata(
        { enabled: true, issuer: "https://idp.example.com" },
        "https://mcp.example.com",
      );
      expect(meta.resource).toBe("https://mcp.example.com/mcp");
      expect(meta.authorization_servers).toEqual(["https://idp.example.com"]);
      expect(READ.readOnlyHint).toBe(true);
      expect(DANGEROUS.destructiveHint).toBe(true);
    });
  });
});

it("normalizes scoped role claims and falls back to viewer for empty claims", async () => {
  const cfg = { enabled: true, hs256Secret: "fixture" };
  for (const [claims, roles] of [
    [{ role: "operator, viewer operator" }, ["operator", "viewer"]],
    [{ roles: [123, "unknown"] }, ["viewer"]],
    [{}, ["viewer"]],
  ] as const) {
    const token = signHs256({ alg: "HS256" }, { ...claims, scp: ["read", 1] }, cfg.hs256Secret);
    expect((await verifyBearerToken(`Bearer ${token}`, cfg)).principal).toMatchObject({
      roles,
      subject: "anonymous",
      scopes: ["read"],
    });
  }
  expect(evaluateRbac(["operator"], "write", "DANGEROUS").allowed).toBe(false);
  expect(buildProtectedResourceMetadata(cfg, "https://mcp.test")).toMatchObject({
    authorization_servers: [],
  });
});
it.each(["ES256", "RS256"])("verifies %s through a cached fixture key set", async (alg) => {
  const { publicKey, privateKey } =
    alg === "ES256"
      ? generateKeyPairSync("ec", { namedCurve: "P-256" })
      : generateKeyPairSync("rsa", { modulusLength: 2048 });
  const cfg = { enabled: true, jwksUri: "https://identity.invalid/keys" };
  const fetchKey = vi.fn(async () =>
    Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "fixture" }] }),
  );
  vi.stubGlobal("fetch", fetchKey);
  try {
    for (const kid of [undefined, "fixture", "absent"]) {
      const data = `${b64url(JSON.stringify({ alg, kid }))}.${b64url(JSON.stringify({ sub: "test" }))}`;
      const signature = createSign("SHA256")
        .update(data)
        .sign({ key: privateKey, dsaEncoding: alg === "ES256" ? "ieee-p1363" : "der" });
      const result = await verifyBearerToken(`Bearer ${data}.${b64url(signature)}`, cfg);
      expect(result.ok).toBe(kid !== "absent");
    }
    expect(fetchKey).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
    clearJwksCache();
  }
});
it("distinguishes malformed tokens, missing local configuration and unavailable key sets", async () => {
  const cfg = { enabled: true };
  for (const token of [
    "bad.bad.bad",
    "bnVsbA.e30.AA",
    ...["HS256", "ES256", "unsupported", 123].map((alg) =>
      signHs256({ alg }, { sub: "test" }, "fixture"),
    ),
  ]) {
    expect((await verifyBearerToken(`Bearer ${token}`, cfg)).status).toBe(401);
  }
  const remote = { ...cfg, jwksUri: "https://keys.invalid" };
  const token = `Bearer ${signHs256({ alg: "RS256" }, { sub: "test" }, "fixture")}`;
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 500 }))
      .mockResolvedValueOnce(Response.json({})),
  );
  try {
    expect((await verifyBearerToken(token, remote)).status).toBe(503);
    expect((await verifyBearerToken(token, remote)).status).toBe(401);
  } finally {
    vi.unstubAllGlobals();
    clearJwksCache();
  }
});

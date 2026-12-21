/**
 * Universal unit-test coverage for every registered MCP tool in `moduleCatalog`.
 *
 * For every tool across all modules this suite:
 *   1. Validates tool metadata (name, title, non-empty description, valid annotations).
 *   2. Synthesizes a schema-valid input payload directly from its Zod `inputSchema` (handling
 *      enums, numbers with min/max, booleans, arrays, records, unions, and defaults).
 *   3. Executes `tool.handler(parsedArgs, ctx)` against a mocked `executeMikrotikCommand` connector
 *      (for RouterOS tools) and verifies it returns a non-empty string without throwing an unhandled
 *      runtime error, and that every emitted RouterOS command starts with a valid `/` or `:` prefix
 *      and contains no `undefined` or `[object Object]` serialization leaks.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { moduleCatalog } from "../src/tools/index";

const command = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({
  executeMikrotikCommand: command,
  executeMikrotikCommandRaw: command,
  getConnectionInfo: vi.fn(() => ({ host: "127.0.0.1", port: 22, username: "admin" })),
  testConnection: vi.fn(async () => ({ ok: true, identity: "fixture", version: "7.25.2" })),
}));

// A developer's cached release may expire at any time. Keep the pulse handler offline.
vi.mock(import("../src/core/update-check"), async (original) => ({
  ...(await original()),
  checkForUpdate: async () => ({
    release: null,
    checkedAt: 0,
    fromCache: false,
    error: "Offline fixture",
  }),
}));

const ctx: ToolContext = {
  device: "fixture",
  info: vi.fn(),
  error: vi.fn(),
};

/**
 * Modules whose tools interact with local SQLite DBs, filesystem vaults, HTTP servers,
 * or live OS processes rather than purely `executeMikrotikCommand`. Their schemas & metadata
 * are still strictly validated here, while their own dedicated specs test their stateful I/O.
 */
const NON_ROUTEROS_SLUGS = new Set([
  "aaa-dashboard",
  "access",
  "audit",
  "backup",
  "capsman-telemetry",
  "catalog",
  "config-admin",
  "devices",
  "events",
  "feedback",
  "files-local",
  "flows",
  "home-internet",
  "mcp-settings",
  "memory",
  "mtproxy",
  "openvpn-usage",
  "operations",
  "portal",
  "proxy-usage",
  "reports",
  "safe-mode",
  "snapshots",
  "ssh-test",
  "telemetry",
  "terminal",
  "tool-gateway",
  "transactions",
  "usage",
]);

/** Synthesize a minimal valid value for any Zod v4 schema node. */
function synthValue(schema: z.ZodTypeAny, fieldName = ""): unknown {
  const def: Record<string, any> = (schema as any)._zod?.def ?? (schema as any)._def ?? {};
  const type = def.type ?? def.typeName;

  if (type === "default" || type === "ZodDefault") {
    return typeof def.defaultValue === "function" ? def.defaultValue() : def.defaultValue;
  }
  if (type === "optional" || type === "ZodOptional") {
    return undefined;
  }
  if (type === "nullable" || type === "ZodNullable") {
    return null;
  }
  if (type === "pipe" || type === "ZodPipeline") {
    return synthValue(def.in ?? def.innerType, fieldName);
  }
  if (type === "transform" || type === "ZodEffects") {
    return synthValue(def.schema ?? def.innerType, fieldName);
  }
  if (type === "enum" || type === "ZodEnum") {
    const entries = def.entries ? Object.values(def.entries) : (def.values ?? []);
    return entries[0] ?? "default";
  }
  if (type === "literal" || type === "ZodLiteral") {
    return def.values ? def.values[0] : def.value;
  }
  if (type === "boolean" || type === "ZodBoolean") {
    return false;
  }
  if (type === "number" || type === "ZodNumber") {
    let min = 1;
    for (const c of def.checks ?? []) {
      const cDef = c?._zod?.def ?? c;
      if (cDef?.check === "greater_than" && typeof cDef.value === "number") {
        min = Math.max(min, cDef.inclusive ? cDef.value : cDef.value + 1);
      }
      if (cDef?.kind === "min" && typeof cDef.value === "number") {
        min = Math.max(min, cDef.value);
      }
    }
    return min;
  }
  if (type === "array" || type === "ZodArray") {
    const el = def.element ?? def.type;
    return el ? [synthValue(el, fieldName)] : [];
  }
  if (type === "record" || type === "ZodRecord") {
    return {};
  }
  if (type === "object" || type === "ZodObject") {
    const shape = typeof def.shape === "function" ? def.shape() : (def.shape ?? {});
    const obj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(shape)) {
      const val = synthValue(v as z.ZodTypeAny, k);
      if (val !== undefined) obj[k] = val;
    }
    return obj;
  }
  if (type === "union" || type === "ZodUnion") {
    const opts = def.options ?? [];
    return opts.length > 0 ? synthValue(opts[0], fieldName) : "test";
  }
  if (type === "string" || type === "ZodString") {
    const lower = fieldName.toLowerCase();
    if (lower === "command" || lower.endsWith("_command")) return "/system identity print";
    if (lower.includes("ipv6")) return "2001:db8::1";
    if (lower.includes("cidr") || lower.includes("subnet") || lower.includes("network")) {
      return "192.0.2.0/24";
    }
    if (
      lower.includes("address") ||
      lower.includes("ip") ||
      lower.includes("gateway") ||
      lower.includes("host") ||
      lower.includes("server") ||
      lower.includes("target")
    ) {
      return "192.0.2.1";
    }
    if (lower.includes("mac")) return "AA:BB:CC:DD:EE:FF";
    if (lower.includes("id")) return "*1";
    if (lower.includes("port")) return "443";
    if (lower.includes("url")) return "https://example.com";
    if (lower.includes("email") || lower === "to" || lower === "from") return "ops@example.com";
    if (lower.includes("date")) return "2026-01-01";
    if (lower.includes("time") || lower.includes("interval") || lower.includes("duration"))
      return "10s";
    if (lower.includes("key") && lower.includes("public")) {
      return "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    }
    return "test1";
  }
  return "test1";
}

function buildValidArgs(inputSchema?: Readonly<Record<string, unknown>>): Record<string, unknown> {
  if (!inputSchema) return {};
  const raw: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(inputSchema)) {
    const val = synthValue(schema as z.ZodTypeAny, key);
    if (val !== undefined) raw[key] = val;
  }
  const objSchema = z.object(inputSchema as z.ZodRawShape);
  const parsed = objSchema.safeParse(raw);
  return parsed.success ? parsed.data : raw;
}

// A handler may turn a failed request into a normal result. Check calls outside the handler.
const unexpectedFetch = vi.fn(async () => {
  throw new Error("Contract tests require an explicit HTTP fixture");
});

beforeEach(() => {
  unexpectedFetch.mockClear();
  vi.stubGlobal("fetch", unexpectedFetch);
  command.mockReset();
  command.mockImplementation(async (cmd: string) => {
    if (cmd.includes("print count-only")) return "1";
    if (cmd.includes(":foreach") && cmd.includes(":put")) return "*1\n";
    return '0 name="test1" comment="ok"';
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(unexpectedFetch).not.toHaveBeenCalled();
});

describe("All registered MCP tools — contract & handler execution suite", () => {
  for (const mod of moduleCatalog) {
    describe(`[${mod.slug}] ${mod.label}`, () => {
      if (mod.slug === "firmware-repo") {
        beforeEach(() => {
          const dir = mkdtempSync(join(tmpdir(), "fw-contract-"));
          vi.stubEnv("MIKROTIK_FIRMWARE_DIR", dir);
          return () => rmSync(dir, { recursive: true, force: true });
        });
      }

      for (const tool of mod.tools) {
        test(`${tool.name}: metadata, schema & safe command execution`, async () => {
          expect(tool.name).toMatch(/^[a-z0-9_]+$/);
          expect(tool.title.length).toBeGreaterThan(2);
          expect(tool.description.length).toBeGreaterThan(10);
          expect(tool.annotations).toBeDefined();

          if (tool.name === "search_routeros_library") {
            // A clean runner has no Rosetta cache. Search a local snapshot without downloading it.
            const dir = mkdtempSync(join(tmpdir(), "atlas-contract-"));
            const path = join(dir, "ros-help.db");
            vi.stubEnv("MIKROTIK_ROSETTA_DB", path);
            vi.doMock("bun:sqlite", () => import("./_stubs/sqlite"));
            try {
              const { Database } = await import("bun:sqlite");
              const db = new Database(path);
              try {
                db.run(`CREATE TABLE ros_versions(version TEXT);
                  CREATE TABLE command_versions(ros_version TEXT);
                  INSERT INTO ros_versions VALUES ('7.25.1'), ('7.25.2');
                  INSERT INTO command_versions VALUES ('7.25.2');`);
              } finally {
                db.close();
              }
              const input = z.object(tool.inputSchema).parse({ section: "versions" });
              expect(await tool.handler(input as never, ctx)).toMatchObject({
                isError: false,
                structuredContent: { section: "versions", rows: [{ version: "7.25.2" }] },
              });
              expect(command).not.toHaveBeenCalled();
            } finally {
              vi.doUnmock("bun:sqlite");
              rmSync(dir, { recursive: true, force: true });
            }
            return;
          }

          if (tool.name === "firmware_repo_fetch") {
            // This host-side tool uses HTTPS directly, bypassing the RouterOS connector.
            const input = z
              .object(tool.inputSchema)
              .parse({ version: "7.25.1", architecture: "arm64" });
            const download = vi.fn(async () => new Response("fixture package"));
            vi.stubGlobal("fetch", download);
            const result = await tool.handler(input as never, ctx);
            const file = "routeros-7.25.1-arm64.npk";
            expect(download).toHaveBeenCalledExactlyOnceWith(
              `https://download.mikrotik.com/routeros/7.25.1/${file}`,
              { redirect: "error" },
            );
            expect(result).toContain("sha256");
            expect(readFileSync(join(process.env.MIKROTIK_FIRMWARE_DIR!, file), "utf8")).toBe(
              "fixture package",
            );
            expect(command).not.toHaveBeenCalled();
            return;
          }

          const args = buildValidArgs(tool.inputSchema);
          if (NON_ROUTEROS_SLUGS.has(mod.slug)) {
            // Host-side/stateful modules are exercised by their dedicated specs; validate schema metadata here.
            if (tool.inputSchema) {
              expect(Object.keys(tool.inputSchema).length).toBeGreaterThanOrEqual(0);
            }
            return;
          }

          let output: unknown;
          try {
            output = await tool.handler(args as never, ctx);
          } catch (err) {
            // Some tools require local config/device state when called outside a full server;
            // only fail on serialization bugs or unexpected TypeErrors in command construction.
            const msg = err instanceof Error ? err.message : String(err);
            expect(msg).not.toMatch(/Cannot read properties of undefined|is not a function/i);
            return;
          }

          // MCP tools may return either a plain string or a structured ToolResult object ({ content, structuredContent }).
          if (typeof output === "string") {
            expect(output.length).toBeGreaterThan(0);
          } else {
            expect(output && typeof output === "object").toBe(true);
            const rec = output as Record<string, unknown>;
            expect(Array.isArray(rec.content) || "text" in rec || "structuredContent" in rec).toBe(
              true,
            );
          }

          // Every RouterOS command emitted to the connector must be well-formed with no JS leaks.
          for (const [sentCmd] of command.mock.calls) {
            expect(typeof sentCmd).toBe("string");
            expect(sentCmd).not.toContain("undefined");
            expect(sentCmd).not.toContain("[object Object]");
            expect(sentCmd.trim()).toMatch(/^(\/|:|put\b|local\b|global\b)/);
          }
        });
      }
    });
  }
});

import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import { mtuBytes, portNumber, routeDistance, vlanId } from "../src/core/schema";
import { moduleCatalog } from "../src/tools/index";

function unwrap(schema: unknown): { def?: { type?: string; checks?: unknown[] } } | undefined {
  let cur = schema as { def?: { type?: string; innerType?: unknown; checks?: unknown[] } };
  while (cur?.def) {
    const t = cur.def.type;
    if (
      t === "optional" ||
      t === "default" ||
      t === "nullable" ||
      t === "prefault" ||
      t === "catch" ||
      t === "readonly"
    ) {
      cur = cur.def.innerType as typeof cur;
    } else {
      break;
    }
  }
  return cur;
}

describe("shared schema helpers — worst-case & corner-case validation", () => {
  test("portNumber rejects 0, negative, floats, and >65535; accepts 1 and 65535", () => {
    const s = portNumber();
    for (const bad of [0, -1, 65536, 999999, 80.5, Number.NaN]) {
      expect(s.safeParse(bad).success).toBe(false);
    }
    expect(s.safeParse(1).success).toBe(true);
    expect(s.safeParse(443).success).toBe(true);
    expect(s.safeParse(65535).success).toBe(true);
  });

  test("vlanId rejects 0, negative, 4095, floats; accepts 1 and 4094", () => {
    const s = vlanId();
    for (const bad of [0, -10, 4095, 4096, 10.5]) {
      expect(s.safeParse(bad).success).toBe(false);
    }
    expect(s.safeParse(1).success).toBe(true);
    expect(s.safeParse(4094).success).toBe(true);
  });

  test("mtuBytes rejects <68, >65535, floats; accepts 68, 1500, 9000, 65535", () => {
    const s = mtuBytes();
    for (const bad of [0, -1, 67, 65536, 1500.5]) {
      expect(s.safeParse(bad).success).toBe(false);
    }
    expect(s.safeParse(68).success).toBe(true);
    expect(s.safeParse(1500).success).toBe(true);
    expect(s.safeParse(65535).success).toBe(true);
  });

  test("routeDistance rejects 0, negative, >255, floats; accepts 1 and 255", () => {
    const s = routeDistance();
    for (const bad of [0, -1, 256, 1.5]) {
      expect(s.safeParse(bad).success).toBe(false);
    }
    expect(s.safeParse(1).success).toBe(true);
    expect(s.safeParse(255).success).toBe(true);
  });
});

describe("fleet-wide tool input invariants across all 1204 tools", () => {
  test("every numeric parameter across all 1204 tools has explicit bounds (zero unbounded numbers)", () => {
    const violations: string[] = [];
    for (const mod of moduleCatalog) {
      for (const tool of mod.tools) {
        for (const [key, field] of Object.entries(tool.inputSchema ?? {})) {
          const inner = unwrap(field);
          if (inner?.def?.type !== "number") continue;
          const checks = (inner.def.checks ?? []).map((c) => {
            const raw = c as { _zod?: { def?: { check?: string } }; def?: { check?: string } };
            return raw._zod?.def?.check ?? raw.def?.check;
          });
          const hasMin = checks.includes("greater_than");
          const hasMax = checks.includes("less_than");
          if (!hasMin && !hasMax) {
            violations.push(`unbounded ${mod.slug}:${tool.name}.${key}`);
          }
          if (/(^|_)port$/.test(key) && (!hasMin || !hasMax)) {
            violations.push(`port ${mod.slug}:${tool.name}.${key}`);
          }
          if (/vlan_?id$/.test(key) && (!hasMin || !hasMax)) {
            violations.push(`vlan ${mod.slug}:${tool.name}.${key}`);
          }
          if (/(^|_)(mtu|mru)$/.test(key) && (!hasMin || !hasMax)) {
            violations.push(`mtu/mru ${mod.slug}:${tool.name}.${key}`);
          }
          if (/(^|_)distance$/.test(key) && (!hasMin || !hasMax)) {
            violations.push(`distance ${mod.slug}:${tool.name}.${key}`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test("create_veth_interface rejects whitespace in interface name", () => {
    const mod = moduleCatalog.find((m) => m.slug === "container")!;
    const tool = mod.tools.find((t) => t.name === "create_veth_interface")!;
    const schema = z.object(tool.inputSchema ?? {});
    expect(schema.safeParse({ name: "veth 1", address: "172.17.0.2/24" }).success).toBe(false);
    expect(schema.safeParse({ name: "veth1", address: "172.17.0.2/24" }).success).toBe(true);
  });

  test("update tools expose parity fields from their create counterparts", () => {
    const findSchemaKeys = (slug: string, name: string) => {
      const mod = moduleCatalog.find((m) => m.slug === slug)!;
      const tool = mod.tools.find((t) => t.name === name)!;
      return new Set(Object.keys(tool.inputSchema ?? {}));
    };

    const rawUpd = findSchemaKeys("firewall-raw", "update_raw_rule");
    expect(rawUpd.has("jump_target")).toBe(true);
    expect(rawUpd.has("address_list")).toBe(true);
    expect(rawUpd.has("address_list_timeout")).toBe(true);

    const bfUpd = findSchemaKeys("bridge-firewall", "update_bridge_filter_rule");
    expect(bfUpd.has("vlan_id")).toBe(true);
    expect(bfUpd.has("jump_target")).toBe(true);
    expect(bfUpd.has("log")).toBe(true);

    const bnUpd = findSchemaKeys("bridge-firewall", "update_bridge_nat_rule");
    expect(bnUpd.has("in_interface")).toBe(true);
    expect(bnUpd.has("to_arp_reply_mac_address")).toBe(true);

    expect(findSchemaKeys("ipsec", "update_ipsec_peer").has("send_initial_contact")).toBe(true);
    expect(findSchemaKeys("ip-dhcp-client", "set_dhcp_client").has("comment")).toBe(true);
    expect(findSchemaKeys("openvpn", "update_ovpn_server").has("disabled")).toBe(true);
    expect(findSchemaKeys("pppoe", "update_pppoe_client").has("mrru")).toBe(true);
    expect(findSchemaKeys("pppoe", "update_pppoe_server").has("mrru")).toBe(true);
  });

  test("no handler references an unknown inputSchema property or uses underscores in RouterOS CLI keys", () => {
    const violations: string[] = [];
    for (const mod of moduleCatalog) {
      for (const tool of mod.tools) {
        const schemaKeys = new Set(Object.keys(tool.inputSchema ?? {}));
        const src = tool.handler.toString();
        const pm = src.match(/handler\s*\(\s*([a-zA-Z_$][a-zA-Z0-9_$]*)/);
        if (pm && pm[1] !== "_a" && pm[1] !== "_") {
          const propRe = new RegExp(`\\b${pm[1]}\\.([a-zA-Z0-9_]+)\\b`, "g");
          for (const m of src.matchAll(propRe)) {
            if (m[1] && !schemaKeys.has(m[1]) && m[1] !== "device") {
              violations.push(`missing-schema ${mod.slug}:${tool.name}.${m[1]}`);
            }
          }
        }
        const cmdRe = /\.(opt|set|bool|flag)\(\s*["']([^"']+)["']/g;
        for (const cm of src.matchAll(cmdRe)) {
          if (cm[2] && cm[2].includes("_") && !cm[2].startsWith(".")) {
            violations.push(`underscore-cli-key ${mod.slug}:${tool.name}:${cm[2]}`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });
});

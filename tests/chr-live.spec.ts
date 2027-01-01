/// <reference types="node" />
import { checkExtended, power } from "./chr-extended";
import { uuid } from "./chr-remaining";
import { checkPair } from "./chr-pair";
import { checkOperations } from "./chr-operations";
import { named, indexed, settings } from "./chr-cases";
import {
  version,
  isV6,
  requiresV7,
  limitations,
  supportedReads,
  requiredCalls,
  reportDir,
} from "./chr-version";
import { allToolModules } from "../src/tools/index";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { executeMikrotikCommand, uploadFileToDevice } from "../src/core/connector";
import { resetFeedbackStore } from "../src/feedback/accessor";
import { createContext } from "../src/core/context";
import { parseItemId } from "../src/core/routeros";
import { mkdirSync, writeFileSync, realpathSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { decode } from "@toon-format/toon";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { StartedTestContainer } from "testcontainers";
import { MikrotikConfigSchema } from "../src/config";
import { getConfig, setConfig } from "../src/core/runtime";
import { createServer } from "../src/server";

// Keep the test guest's snapshots, template state and transaction log out of the user's database.
const lab = vi.hoisted(() => ({ dir: "" }));
vi.mock("../src/config", async (importOriginal) => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  if (process.env.CHR_TEST === "1") lab.dir = mkdtempSync(join(tmpdir(), "chr-data-"));
  return {
    ...(await importOriginal<typeof import("../src/config")>()),
    getConfigSource: () => {
      if (!lab.dir) throw new Error("Missing isolated CHR config");
      return { path: join(lab.dir, "devices.json"), fromFile: false };
    },
    // Migration undo reopens the pre-change snapshot through a separate connection.
    DEFAULT_SNAPSHOT_DB: lab.dir ? join(lab.dir, "snapshots.db") : ":memory:",
    DEFAULT_DASHBOARD_DB: ":memory:",
  };
});

describe.runIf(process.env.CHR_TEST === "1")("RouterOS CHR over SSH", () => {
  const v7Test = it.skipIf(isV6);
  let guest: StartedTestContainer | undefined;
  const client = new Client({ name: "chr-test", version: "1" });
  let server: ReturnType<typeof createServer>["server"] | undefined;

  const catalog = new Map(allToolModules.flat().map((t) => [t.name, t]));
  const exercised = new Set<string>();
  async function call(name: string, args: Record<string, unknown> = {}) {
    const result = await client.callTool({ name, arguments: args });
    const output = JSON.stringify(
      Array.isArray(result.content) ? result.content[0] : result.content,
    );
    expect(result.isError, output).toBeFalsy();
    exercised.add(name);
    return output;
  }

  const query = async (command: string) =>
    (await executeMikrotikCommand(command, createContext(undefined, "chr"))).trim();

  async function queryInternalId(command: string) {
    const id = parseItemId(await query(command));
    if (!id?.startsWith("*")) throw new Error("Expected one internal RouterOS item ID");
    return id;
  }

  const image = `localhost/chr-test:${crypto.randomUUID()}`;
  async function boot(pair = false, runnerToken?: string) {
    const { GenericContainer, Wait } = await import("testcontainers");
    // CHR starts with a blank admin password. Never publish SSH on the LAN.
    class ChrContainer extends GenericContainer {
      constructor(image: string) {
        super(image);
        const ports = runnerToken ? [8787] : pair ? [2222, 2223] : [2222];
        if (pair) this.withEnvironment({ CHR_PAIR: "1" });
        this.withExposedPorts(...ports);
        this.hostConfig.PortBindings = Object.fromEntries(
          ports.map((port) => [`${port}/tcp`, [{ HostIp: "127.0.0.1", HostPort: "0" }]]),
        );
      }
    }

    const container = new ChrContainer(image).withBindMounts([
      {
        source: realpathSync(process.env.CHR_IMAGE || `.cache/chr-test/chr-${version}.img`),
        target: "/chr.img",
        mode: "ro",
      },
    ]);
    if (runnerToken)
      return container
        .withEnvironment({ MIKROTIK_CHR_RUNNER_TOKEN: runnerToken })
        .withEntrypoint(["bun", "/runner.js"])
        .withCopyFilesToContainer([
          { source: realpathSync(".cache/chr-lab/runner.js"), target: "/runner.js" },
        ])
        .withWaitStrategy(Wait.forHttp("/", 8787).forStatusCode(401))
        .start();
    return container
      .withWaitStrategy(
        Wait.forSuccessfulCommand(
          "grep -q Login: /tmp/console && (sleep 2 | timeout 3 nc 127.0.0.1 2200 | grep -q ^SSH-)",
        ),
      )
      .withStartupTimeout(120000)
      .start();
  }
  async function startGuest(pair = false) {
    guest = await boot(pair);
    setConfig(
      MikrotikConfigSchema.parse({
        devices: {
          chr: {
            host: "127.0.0.1",
            port: guest.getMappedPort(2222),
            username: "admin",
            password: "",
          },
        },
        defaultDevice: "chr",
        disableUpdateCheck: true,
        feedback: { enabled: true, dbPath: ":memory:" },
        flows: { db: ":memory:" },
        memory: { enabled: false },
        mcp: { toolSurface: "full" },
      }),
    );
  }
  beforeAll(async () => {
    vi.doMock("bun:sqlite", () => import("./_stubs/sqlite"));
    const { GenericContainer } = await import("testcontainers");
    await GenericContainer.fromDockerfile("deployments/chr-lab", "Dockerfile.test").build(image);
    await startGuest();
    server = createServer().server;
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    await client.connect(ct);
    await vi.waitFor(
      async () => {
        expect(await call("get_system_resources")).toMatch(/\bCHR\b/i);
      },
      { timeout: 75000, interval: 1500 },
    );
    const actual = await query(":put [/system resource get version]");
    expect(actual.split(" ")[0]).toBe(version);
    if (isV6) {
      // The bundled IPv6 package ships disabled on CHR 6. Changes stay on the QEMU overlay.
      for (const [pkg, sha] of Object.entries({
        ntp: "6f5728622e846485e78e3e1f2236a5c16f921b88ac88211fd7dab29e215fe70e",
        multicast: "5924a3038ab4425434a72b8e6b311fda4e453d3c20033c84ff21a68fc2ee6dc0",
      })) {
        const filename = `${pkg}-${version}.npk`;
        const bytes = await readFile(`.cache/chr-test/${filename}`);
        expect(createHash("sha256").update(bytes).digest("hex")).toBe(sha);
        await uploadFileToDevice("chr", filename, bytes);
      }
      await query("/system package enable ipv6");
      await query("/system reboot").catch(() => undefined);
      await vi.waitFor(
        async () => {
          expect(await query("/ipv6 address print count-only")).toMatch(/^\d+$/);
        },
        { timeout: 120000, interval: 3000 },
      );

      const packages = await query("/system package print");
      for (const pkg of ["ipv6", "ntp", "multicast"]) expect(packages).toContain(pkg);
    }
  }, 330000);

  afterAll(async () => {
    try {
      await client.close();
      await server?.close();
    } finally {
      resetFeedbackStore();
      await guest?.stop();
      if (lab.dir) (await import("node:fs")).rmSync(lab.dir, { recursive: true, force: true });
      const names = [...exercised].sort();
      mkdirSync(reportDir, { recursive: true });
      writeFileSync(`${reportDir}/exercised.json`, `${JSON.stringify(names, null, 2)}\n`);
    }
    if (process.env.CHR_CHECK_COVERAGE === "1") {
      const required = requiredCalls(new Set(catalog.keys()));
      expect(
        [...required].filter((name) => !exercised.has(name)),
        "Missing live tool calls",
      ).toEqual([]);
    }
  }, 30000);

  it.each(Object.entries(limitations))(
    "%s reports the CHR limitation",
    async (name, message) => {
      const args =
        name === "inspect_routeros_command"
          ? { path: "/ip/address/print" }
          : { reason: "Verify isolated CHR limitation" };
      const result = await client.callTool({ name, arguments: args });
      expect(JSON.stringify(result.content)).toContain(message);
    },
    30000,
  );
  it("list_ovpn_sessions returns the fresh router's empty session list", async () => {
    const sessions = catalog
      .get("list_ovpn_sessions")!
      .handler({}, createContext(undefined, "chr"));

    expect(await sessions).toContain('"sessions":[]');
    exercised.add("list_ovpn_sessions");
  });
  it.each(supportedReads)(
    "%s reads RouterOS",
    async (name) => {
      const output = await call(name);
      expect(output).not.toMatch(
        /bad command name|syntax error|expected end of command|unknown parameter|no such command|failed to |not supported|unsupported|not available/i,
      );
      expect(output).toMatch(/"text":"[^"]+/);
    },
    30000,
  );

  for (const [i, [kind, [defaultMenu, defaults]]] of Object.entries(named).entries()) {
    const peer = isV6 && kind === "bgp_connection";
    const menu = peer ? "/routing bgp peer" : defaultMenu;
    const fields = peer
      ? { remote_address: "192.0.2.9", remote_as: 64513, disabled: true }
      : defaults;
    it.skipIf(requiresV7(kind))(
      `lifecycle ${kind}`,
      async () => {
        const key = { name: `chrlab${i}` };
        const create = catalog.has(`create_${kind}`) ? `create_${kind}` : `add_${kind}`;
        const find = `:put [${menu} find where name="${key.name}"]`;
        expect(await query(find)).toBe("");
        await call(create, { ...key, ...fields });
        expect(await query(find)).toMatch(/^\*[0-9A-F]+$/i);
        await exercise(kind, key, menu, `name="${key.name}"`);
        await call(`remove_${kind}`, key);
        expect(await query(find)).toBe("");
      },
      60000,
    );
  }
  for (const [kind, [defaultMenu, idField, fields]] of Object.entries(indexed)) {
    const menus: Record<string, string> = {
      routing_rule: "/ip route rule",
      routing_filter_rule: "/routing filter",
      bfd_configuration: "/routing bfd interface",
    };
    const menu = isV6 ? (menus[kind] ?? defaultMenu) : defaultMenu;
    it.skipIf(requiresV7(kind))(
      `lifecycle ${kind}`,
      async () => {
        const create = catalog.has(`create_${kind}`) ? `create_${kind}` : `add_${kind}`;
        const find =
          isV6 && kind === "ipv6_nd_prefix"
            ? ":put [/ipv6 nd prefix find where prefix=2001:db8:3::/64]"
            : kind === "ipv6_nd"
              ? ":put [/ipv6 nd find where interface=ether1]"
              : `:put [${menu} find where comment="fixture"]`;
        await call(create, { ...fields, comment: "fixture" });
        const id = await queryInternalId(find);
        const key = { [idField]: id };
        await exercise(kind, key, menu, `.id=${id}`);
        await call(`remove_${kind}`, key);
        expect(await query(`:put [${menu} find where .id=${id}]`)).toBe("");
      },
      60000,
    );
  }
  async function exercise(
    kind: string,
    key: Record<string, string>,
    menu: string,
    selector: string,
  ) {
    const read = kind === "routing_table" ? "get_routing_table_def" : `get_${kind}`;
    if (catalog.has(read)) expect(await call(read, key)).not.toMatch(/not found|no such item/i);
    const update = `update_${kind}`;
    if (kind === "ip_dhcp_relay") {
      await call(update, { ...key, delay_threshold: "5s" });
      expect(await call("list_ip_dhcp_relays")).toMatch(/5s|00:00:05/);
    } else if (kind === "queue_type") {
      await call(update, { ...key, pcq_rate: "72M" });
      expect(await call(read, key)).toContain("72");
    } else if (kind === "ipsec_profile" || kind === "ipsec_proposal") {
      await call(update, { ...key, lifetime: "2h" });
      expect(await call(read, key)).toMatch(/2h|02:00:00/);
    } else if (kind === "ipv6_nd") {
      await call(update, { ...key, mtu: 1400 });
      expect(await query(":put [/ipv6 nd get [find interface=ether1] mtu]")).toBe("1400");
    } else if (kind === "rip_instance") {
      await call(update, { ...key, disabled: true });
      expect(await query(`:put [${menu} get [find where ${selector}] disabled]`)).toBe("true");
    } else if (catalog.get(update)?.inputSchema?.comment) {
      const target =
        kind === "ipv6_route"
          ? { id: key.route_id, confirm: true, reason: "Update isolated CHR test route" }
          : kind === "ovpn_client"
            ? { ...key, confirm: true }
            : key;
      await call(update, { ...target, comment: "changed" });
      expect(await query(`:put [${menu} get [find where ${selector}] comment]`)).toBe("changed");
    }
    const toggle = `set_${kind}_enabled`;
    if (catalog.has(`disable_${kind}`) || catalog.has(toggle)) {
      for (const enabled of [false, true]) {
        if (catalog.has(toggle)) await call(toggle, { ...key, enabled });
        else await call((enabled ? "enable_" : "disable_") + kind, key);
        expect(await query(`:put [${menu} get [find where ${selector}] disabled]`)).toBe(
          String(!enabled),
        );
      }
    }
  }
  it("returns an empty MAC session list with or without IDs when the client is absent", async () => {
    const src_address = "02:00:00:00:55:01";
    expect(
      await query("/tool mac-server sessions print count-only where src-address=02:00:00:00:55:01"),
    ).toBe("0");
    for (const show_ids of [false, true])
      expect(await call("list_mac_server_sessions", { src_address, show_ids })).toContain(
        "No active MAC-server sessions.",
      );
  }, 30000);

  it("persists identity across SSH connections", async () => {
    await call("set_system_identity", { name: "mcp-chr-test" });
    expect(await call("get_system_identity")).toContain("mcp-chr-test");
  }, 30000);

  it("creates, updates and removes a bridge", async () => {
    const bridge = { name: "br-test" };
    await call("create_bridge", { ...bridge, comment: "first comment" });
    expect(await call("get_bridge", bridge)).toContain("first comment");
    await call("update_bridge", { ...bridge, comment: "updated comment" });
    expect(await call("list_bridges")).toContain("updated comment");
    await call("remove_bridge", bridge);
    expect(await call("list_bridges")).not.toContain(bridge.name);
    expect(await call("get_bridge", bridge)).toContain("not found");
  }, 60000);

  it("adds and removes a secondary IPv4 address by CIDR", async () => {
    const address = "192.0.2.1/24";
    await call("add_ip_address", { address, interface: "ether1" });
    expect(await call("list_ip_addresses")).toContain(address);
    await call("remove_ip_address", { address_id: address });
    expect(await call("list_ip_addresses")).not.toContain(address);
  }, 45000);

  it("stores a static DNS record", async () => {
    await call("add_dns_static", { name: "router.test", address: "192.0.2.2", ttl: "1d" });
    const record = { menu: "/ip/dns/static", fields: ["name", "address", "ttl"] };
    expect(await call("read_routeros_table", { ...record, where: "ttl=24h" })).toContain(
      "192.0.2.2",
    );
    expect(await call("read_routeros_table", { ...record, where: "ttl<24h" })).not.toContain(
      "192.0.2.2",
    );
    // v6 abbreviates names in tabular output.
    expect(await call("list_dns_static", { name_filter: "^router[.]test$" })).toContain(
      "192.0.2.2",
    );
    expect(await query(':put [/ip dns static get [find where name="router.test"] address]')).toBe(
      "192.0.2.2",
    );
  }, 30000);

  it("stores an address-list entry with literal RouterOS punctuation", async () => {
    await call("add_address_list_entry", {
      list: "chr-test",
      address: "198.51.100.1",
      comment: "price $five; test",
    });
    const entries = await call("list_address_lists", { detail: true });
    expect(entries).toContain("198.51.100.1");
    expect(entries).toContain("price $five; test");
  }, 30000);

  it.each(settings)(
    "settings %s",
    async (name, args, read, pattern) => {
      await call(name, args);
      expect(await call(read, read === "get_ip_service" ? { name: "ftp" } : {})).toMatch(pattern);
    },
    30000,
  );
  it("additional bridge ports, VLAN membership and interface state", async () => {
    const bridge = "chrbr";
    const name = "chrport";
    await call("create_bridge", { name: bridge });
    await call("create_vlan_interface", { name, interface: "ether1", vlan_id: 333 });
    await call("update_interface", { name, comment: "porttest", confirm: true });
    expect(await call("get_interface", { name })).toContain("porttest");
    await call("disable_interface", { name });
    expect(await query(":put [/interface get [find name=chrport] disabled]")).toBe("true");
    await call("enable_interface", { name });
    expect(await query(":put [/interface get [find name=chrport] disabled]")).toBe("false");
    await call("add_bridge_port", { bridge, interface: name });
    expect(await call("list_bridge_ports")).toContain(name);
    await call("add_bridge_vlan", { bridge, vlan_ids: "333", tagged: name });
    expect(await call("list_bridge_vlans")).toContain("333");
    await call("remove_bridge_port", { interface: name });
    expect(await call("list_bridge_ports")).not.toContain(name);
    await call("remove_vlan_interface", { name });
    await call("remove_bridge", { name: bridge });
  }, 60000);
  it("additional DHCP dependencies and pool expansion", async () => {
    const name = "clients";
    expect(await call("create_ip_pool", { name, ranges: "192.0.2.10-192.0.2.20" })).toContain(
      "created successfully",
    );
    await call("expand_ip_pool", { name, additional_ranges: "192.0.2.21-192.0.2.30" });
    expect(await call("get_ip_pool", { name })).toContain("192.0.2.30");
    await call("create_dhcp_server", {
      name,
      interface: "ether1",
      address_pool: name,
      disabled: true,
    });
    expect(await call("get_dhcp_server", { name })).toContain(name);
    const blocked = await client.callTool({ name: "remove_ip_pool", arguments: { name } });
    expect(JSON.stringify(blocked.content)).toMatch(/DHCP server/i);
    await call("remove_dhcp_server", { name });
    expect(await call("remove_ip_pool", { name })).toContain("removed successfully");
    expect(await call("remove_ip_pool", { name })).toContain("not found");
    expect(await call("list_ip_pools")).not.toContain(name);
  }, 60000);
  it("additional isolated DHCP client", async () => {
    const key = { interface: "dhcp333" };
    await call("create_vlan_interface", { name: key.interface, interface: "ether1", vlan_id: 399 });
    await call("add_dhcp_client", { ...key, add_default_route: false, disabled: true });
    await call("set_dhcp_client", { ...key, comment: "chr-dhcp" });
    expect(await call("get_dhcp_client", key)).toContain("chr-dhcp");
    await call("remove_dhcp_client", key);
    expect(await call("list_dhcp_clients")).not.toContain(key.interface);
    await call("remove_vlan_interface", { name: key.interface });
  }, 60000);
  it("additional local netwatch probe", async () => {
    const key = { host: "127.0.0.1" };
    await call("add_netwatch", {
      ...key,
      type: "simple",
      interval: "3s",
      timeout: isV6 ? "15ms" : "150ms",
      disabled: true,
    });
    await call("update_netwatch", { ...key, comment: "labnet" });
    const details = await call("get_netwatch", key);
    expect(details).toContain("labnet");
    if (isV6) {
      expect(details).toContain("disabled=true");
      expect(details).toContain("timeout=00:00:00.015");
      expect(await call("list_netwatch", { host_filter: "127" })).toContain("disabled=true");
    }
    await call("remove_netwatch", key);
    expect(await call("list_netwatch")).not.toContain("labnet");
  }, 30000);
  it("additional backup and export files", async () => {
    await call("create_backup", { name: "chrtest", dont_encrypt: true });
    expect(await call("list_backups")).toContain("chrtest");
    expect(await call("backup_info", { filename: "chrtest.backup" })).toContain("chrtest");
    await call("create_export", { name: "chrexport" });
    await expect.poll(() => call("list_files"), { timeout: 10000 }).toContain("chrexport.rsc");
    for (const filename of ["chrtest.backup", "chrexport.rsc"]) {
      await call("remove_file", { filename, reason: "Remove isolated CHR test file" });
      expect(await call("list_files")).not.toContain(filename);
    }
  }, 60000);
  it("additional traffic flow target", async () => {
    const target = { dst_address: "192.0.2.44" };
    await call("add_traffic_flow_target", target);
    expect(await call("list_traffic_flow_targets")).toContain(target.dst_address);
    await call("remove_traffic_flow_target", target);
    expect(await call("list_traffic_flow_targets")).not.toContain(target.dst_address);
  }, 30000);
  it.each(["interface", "queue", "resource"])(
    "additional graphing %s",
    async (kind) => {
      await call(`add_graphing_${kind}`, { allow_address: "192.0.2.0/24", disabled: true });
      expect(await call("list_graphing", { kind })).toContain("192.0.2.0");
      const id = await query(`:put [/tool graphing ${kind} find]`);
      expect(id).toMatch(/^\*[0-9A-F]+$/i);
      await call("remove_graphing", { kind, entry_id: id });
      expect(await call("list_graphing", { kind })).not.toContain("192.0.2.0");
    },
    30000,
  );
  it.each([
    ["ping", { address: "127.0.0.1", count: 2 }],
    ["monitor_ethernet_interface", { name: "ether1" }],
    ["monitor_interface_traffic", { interfaces: ["ether1"] }],
    ["get_logs_by_topic", { topic: "system" }],
    ["get_logs_by_severity", { severity: "info" }],
    ["search_logs", { search_term: "login" }],
    ["get_firewall_rule_counters", { table: "filter" }],
    ["get_dhcp_client", { interface: "ether1" }],
    ["export_section", { section: "system identity", name: "chrsection" }],
    ["test_ssh_to_device", {}],
    ["safe_mode_status", {}],
    ["read_routeros_table", { menu: "/ip/dhcp-server/option" }],
  ] as const)(
    "additional %s",
    async (name, args) => {
      expect(await call(name, args)).not.toMatch(
        /failed to|unsupported|invalid argument|not found|syntax error/i,
      );
    },
    30000,
  );
  for (const [kind, [menu, , fields]] of Object.entries(indexed)) {
    if (!catalog.has(`move_${kind}`)) continue;
    it.skipIf(requiresV7(kind))(
      `order ${kind}`,
      async () => {
        const ids: string[] = [];
        for (const comment of ["firstentry", "secondentry"]) {
          await call(catalog.has(`create_${kind}`) ? `create_${kind}` : `add_${kind}`, {
            ...fields,
            comment,
          });
          const id = await query(`:put [${menu} find where comment="${comment}"]`);
          expect(id).toMatch(/^\*[0-9A-F]+$/i);
          ids.push(id);
        }
        const destination = kind === "raw_rule" ? ids[0] : 0;
        await call(`move_${kind}`, { rule_id: ids[1], destination });
        const order = await query(`:put [${menu} find]`);
        expect(order.split(";")).toEqual([ids[1], ids[0]]);
        if (
          [
            "nat_rule",
            "mangle_rule",
            "ipv6_nat_rule",
            "ipv6_mangle_rule",
            "ipv6_raw_rule",
          ].includes(kind)
        ) {
          await call(`move_${kind}`, { rule_id: ids[1], destination: 1 });
          expect((await query(`:put [${menu} find]`)).split(";")).toEqual(ids);
        }
        for (const rule_id of ids) await call(`remove_${kind}`, { rule_id });
      },
      60000,
    );
  }
  it("related OSPF area with a disabled template and range", async () => {
    await call("add_ospf_instance", { name: "ospflab" });
    await call("add_ospf_area", { instance: "ospflab", name: "labarea", area_id: "0.0.0.1" });
    expect(await call("list_ospf_areas")).toContain("labarea");
    await call("add_ospf_area_range", { area: "labarea", prefix: "192.0.2.0/24" });
    if (!isV6)
      await call("add_ospf_interface_template", {
        area: "labarea",
        interfaces: "ether1",
        disabled: true,
      });
    const range_id = await query(":put [/routing ospf area range find]");

    expect(range_id).toMatch(/^\*[0-9A-F]+$/i);
    if (!isV6) {
      const template_id = await query(":put [/routing ospf interface-template find]");
      expect(template_id).toMatch(/^\*[0-9A-F]+$/i);
      await call("remove_ospf_interface_template", { template_id });
    }
    await call("remove_ospf_area_range", { range_id });
    await call("remove_ospf_area", { name: "labarea" });
    await call("remove_ospf_instance", { name: "ospflab" });
    expect(await call("list_ospf_instances")).not.toContain("ospflab");
  }, 60000);
  v7Test(
    "related WireGuard peer lifecycle using a second CHR interface's public key",
    async () => {
      for (const name of ["wgchr1", "wgchr2"]) await call("create_wireguard_interface", { name });
      const public_key = await query(
        ":put [/interface wireguard get [find name=wgchr2] public-key]",
      );
      expect(public_key).toHaveLength(44);
      await call("add_wireguard_peer", {
        interface: "wgchr1",
        public_key,
        allowed_address: "192.0.2.1/32",
      });
      const peer_id = await queryInternalId(":put [/interface wireguard peers find]");
      await exercise("wireguard_peer", { peer_id }, "/interface wireguard peers", `.id=${peer_id}`);
      await call("remove_wireguard_peer", { peer_id });
      expect(await query(":put [/interface wireguard peers find]")).toBe("");
      for (const name of ["wgchr1", "wgchr2"]) await call("remove_wireguard_interface", { name });
    },
    60000,
  );
  it("related logging rule", async () => {
    await call("add_logging_rule", { topics: "info", prefix: "fixturelog" });
    const id = await query(':put [/system logging find where prefix="fixturelog"]');
    expect(id).toMatch(/^\*[0-9A-F]+$/i);
    await call("update_logging_rule", {
      id,
      confirm: true,
      prefix: "updatedlog",
      reason: "Set isolated CHR log prefix",
    });
    expect(await call("list_logging_rules")).toContain("updatedlog");
    await call("remove_logging_rule", { rule_id: id });
    expect(await call("list_logging_rules")).not.toContain("updatedlog");
  }, 30000);
  it("dependent IPv6 server and pool", async () => {
    const name = "lab6";
    await call("create_ipv6_pool", { name, prefix: "2001:db8:33::/48", prefix_length: 64 });
    await call("create_ipv6_dhcp_server", {
      name,
      interface: "ether1",
      address_pool: name,
      disabled: true,
    });
    expect(await call("get_ipv6_dhcp_server", { name })).toContain(name);
    await call("add_ipv6_dhcp_binding", {
      server: name,
      duid: "0x00030001020000000002",
      iaid: "1",
      prefix: "2001:db8:33:1::/64",
      comment: "lab6binding",
    });
    const binding_id = await query(
      ":put [/ipv6 dhcp-server binding find where comment=lab6binding]",
    );
    expect(binding_id).toMatch(/^\*[0-9A-F]+$/i);
    await call("remove_ipv6_dhcp_binding", { binding_id });
    expect(await call("list_ipv6_dhcp_bindings")).not.toContain("lab6binding");
    await call("remove_ipv6_dhcp_server", { name });
    expect(await call("list_ipv6_dhcp_servers")).not.toContain(name);
    await call("remove_ipv6_pool", { name });
  }, 30000);
  it("dependent PPPoE server", async () => {
    const key = { service_name: "labpppoe" };
    await call("create_pppoe_server", { ...key, interface: "ether1", disabled: true });
    await call("update_pppoe_server", { ...key, max_mtu: 1400 });
    expect(await call("list_pppoe_servers")).toContain("1400");
    await call("remove_pppoe_server", key);
    expect(await call("list_pppoe_servers")).not.toContain(key.service_name);
  }, 30000);
  it("dependent GRE over IPv6", async () => {
    const key = { name: "labgre6", type: "gre6" };
    await call("create_ipv6_tunnel", { ...key, remote_address: "2001:db8::8", disabled: true });
    await call("update_ipv6_tunnel", { ...key, comment: "gre6fixture" });
    expect(await call("list_ipv6_tunnels")).toContain("gre6fixture");
    await call("remove_ipv6_tunnel", key);
    expect(await call("list_ipv6_tunnels")).not.toContain(key.name);
  }, 30000);
  it("dependent VRF with a dedicated VLAN", async () => {
    await call("create_vlan_interface", { name: "vrfport", vlan_id: 3001, interface: "ether1" });
    const name = "labvrf";
    await call("create_ip_vrf", { name, interfaces: "vrfport" });
    await call("update_ip_vrf", { name, comment: "vrffixture" });
    expect(await call("list_ip_vrfs")).toContain("vrffixture");
    if (isV6) {
      await call("add_route", {
        dst_address: "198.51.100.0/25",
        gateway: "ether1",
        routing_table: name,
        disabled: true,
      });
      expect(await call("get_routing_table", { table_name: name, active_only: false })).toContain(
        "198.51.100.0/25",
      );
      const route_id = await query(
        ':put [/ip route find where routing-mark="labvrf" and dst-address=198.51.100.0/25]',
      );
      expect(route_id).toMatch(/^\*[0-9A-F]+$/i);
      await call("remove_route", { route_id });
    }
    await call("remove_ip_vrf", { name });
    expect(await call("list_ip_vrfs")).not.toContain(name);
    await call("remove_vlan_interface", { name: "vrfport" });
  }, 30000);
  it("dependent IPsec peer, identity and policy", async () => {
    const name = "chrpeer";
    await call("create_ipsec_peer", { name, address: "192.0.2.15", disabled: true });
    await call("create_ipsec_identity", {
      peer: name,
      secret: "temporary-CHR-fixture",
      disabled: true,
    });
    const id = await query(":put [/ip ipsec identity find where peer=chrpeer]");
    expect(id).toMatch(/^\*[0-9A-F]+$/i);
    const audit = { confirm: true, reason: "Update isolated CHR test entry", comment: "testentry" };
    await call("update_ipsec_identity", { ...audit, id });
    expect(await call("list_ipsec_identities")).toContain("testentry");
    await call("create_ipsec_policy", {
      peer: name,
      tunnel: true,
      src_address: "192.0.2.0/24",
      dst_address: "198.51.100.0/24",
      disabled: true,
      comment: "chrpolicy",
    });
    const policy_id = await query(":put [/ip ipsec policy find where comment=chrpolicy]");
    expect(policy_id).toMatch(/^\*[0-9A-F]+$/i);
    await call("update_ipsec_policy", { ...audit, id: policy_id });
    expect(await call("list_ipsec_policies")).toContain("testentry");
    await call("remove_ipsec_policy", { policy_id });
    await call("remove_ipsec_identity", { identity_id: id });
    await call("remove_ipsec_peer", { name });
    expect(await call("list_ipsec_peers")).not.toContain(name);
  }, 60000);
  it("extended DNS regexp, DHCP network and pool", async () => {
    await call("add_dns_regexp", { regexp: "^fixture[.]test$", address: "192.0.2.56" });
    expect(await call("list_dns_static")).toContain("192.0.2.56");
    await call("create_dhcp_network", { network: "198.51.100.0/24", gateway: "198.51.100.1" });
    const networks = await call("list_dhcp_networks");
    expect(networks).toContain("198.51.100.1");
    await call("create_dhcp_pool", { name: "dhcpfixture", ranges: "198.51.100.2-198.51.100.20" });
    expect(await call("get_ip_pool", { name: "dhcpfixture" })).toContain("198.51.100.20");
    await call("remove_ip_pool", { name: "dhcpfixture" });
  }, 30000);
  it("extended stored script verification and execution", async () => {
    const name = "chrscript";
    await call("add_script", { name, source: ':log info "chr-run-marker"' });
    expect(await call("count_script_references", { pattern: "chr-run-marker" })).toContain("1");
    expect(await call("check_stored_script", { name })).not.toMatch(/invalid|syntax error/i);
    await call("run_script", { name, reason: "Run isolated CHR logging fixture" });
    expect(await call("search_logs", { search_term: "chr-run-marker" })).toContain(
      "chr-run-marker",
    );
    await call("remove_script", { name });
  }, 30000);
  it("extended isolated MPLS and IGMP interfaces", async () => {
    const key = { interface: "ether1" };
    await call("add_mpls_interface", { ...key, disabled: true });
    expect(await call("list_mpls_interfaces")).toContain("ether1");
    await call("remove_mpls_interface", key);

    await call("add_igmp_proxy_interface", { ...key, disabled: true });
    await call("update_igmp_proxy_interface", { ...key, comment: "igmpfixture" });
    expect(await call("list_igmp_proxy_interfaces")).toContain("igmpfixture");
    await call("set_igmp_proxy_interface_enabled", { ...key, enabled: false });
    await call("remove_igmp_proxy_interface", key);
    expect(await call("list_igmp_proxy_interfaces")).not.toContain("igmpfixture");
  }, 30000);
  it("extended blackhole route", async () => {
    const dst_address = "198.51.100.0/24";
    await call("add_blackhole_route", { dst_address });
    expect(await call("list_routes")).toContain(dst_address);
    const route_id = await query(':put [/ip route find where dst-address="198.51.100.0/24"]');
    expect(route_id).toMatch(/^\*[0-9A-F]+$/i);
    await call("remove_route", { route_id });
  }, 30000);
  it("extended certificate signing and public export", async () => {
    const name = "labca";
    await call("create_certificate", { name, common_name: "ca.test", days_valid: 2 });
    await call("sign_certificate", { name, reason: "Sign isolated test CA" });
    await expect
      .poll(() => call("get_certificate", { name }), { timeout: 30000 })
      .toMatch(/fingerprint|serial-number/);
    await call("export_certificate", {
      name,
      file_name: "publiclab",
      reason: "Export disposable public certificate",
    });
    await expect.poll(() => call("list_files")).toContain("publiclab.crt");
    if (!isV6) {
      vi.stubEnv("MIKROTIK_CERT_EXPORT_PASSPHRASE_CHR", crypto.randomUUID());
      try {
        const request = {
          id: await queryInternalId(":put [/certificate find where name=labca]"),
          file_name: "encryptedlab",
          type: "pem",
          export_passphrase_ref: "env:MIKROTIK_CERT_EXPORT_PASSPHRASE_CHR",
          reason: "Back up only the disposable CHR certificate",
        };
        const preview = decode(JSON.parse(await call("backup_certificate", request)).text) as {
          fingerprint: string;
          confirm_target: string;
        };
        expect(preview.fingerprint).toMatch(/^[a-f0-9]{64}$/i);
        expect(
          await call("backup_certificate", { ...request, confirm_target: preview.confirm_target }),
        ).toContain("Encrypted key header verified");
      } finally {
        vi.unstubAllEnvs();
      }
    }
    await call("remove_certificate", { name });
    await call("import_certificate", {
      file_name: "publiclab.crt",
      name: "chr-public",
      reason: "Import disposable public certificate",
    });
    expect(await query("/certificate print count-only where name=chr-public")).toBe("1");
    await call("remove_certificate", { name: "chr-public" });
  }, 60000);
  it("projects a populated DHCP option page without its value", async () => {
    await query("/ip dhcp-server option add name=chroption code=224 value=0x112233");
    const page = await call("read_routeros_table", { menu: "/ip/dhcp-server/option", limit: 1 });
    expect(page).toContain("chroption");
    expect(page).not.toContain("112233");
  }, 30000);
  it("generic interface lists, member state and stable IDs", async () => {
    const menu = "/interface/list";
    const reason = "Verify disposable CHR interface list";
    await call("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { name: "chrlist" },
      reason,
    });
    const id = await query(":put [/interface list find where name=chrlist]");
    expect(id).toMatch(/^\*[0-9A-F]+$/i);
    await call("edit_routeros_item", {
      menu,
      id,
      confirm_target: `${menu} ${id}`,
      properties: { comment: "membertest" },
      reason,
    });
    expect(await call("list_interface_lists")).toContain("membertest");
    const member = `${menu}/member`;
    await call("add_routeros_item", {
      menu: member,
      confirm_menu: member,
      properties: { interface: "ether1", list: "chrlist" },
      reason,
    });
    const row = await query(":put [/interface list member find where list=chrlist]");
    expect(row).toMatch(/^\*[0-9A-F]+$/i);
    await call("set_routeros_item_enabled", {
      menu: member,
      id: row,
      enabled: false,
      confirm: true,
    });
    expect(await query(":put [/interface list member get [find list=chrlist] disabled]")).toBe(
      "true",
    );
    for (const [path, key] of [
      [member, row],
      [menu, id],
    ]) {
      await call("remove_routeros_item", {
        menu: path,
        id: key,
        confirm_target: `${path} ${key}`,
        reason,
      });
    }
    expect(await call("list_interface_lists")).not.toContain("chrlist");
  }, 60000);
  it("generic clock settings", async () => {
    const menu = "/system/clock/manual";
    await call("configure_routeros_settings", {
      menu,
      confirm_menu: menu,
      properties: { "time-zone": "+03:00" },
      reason: "Set manual clock offset on isolated CHR",
    });
    expect(await call("read_routeros_settings", { menu })).toContain("10800");
  }, 30000);
  it("generic inventory", async () => {
    expect(await call("inspect_default_configuration", { view: "default" })).not.toContain(
      "failed",
    );
    expect(
      await call("inspect_routeros_metadata", { action: "/user/ssh-keys/private/print" }),
    ).not.toContain("failed");
  }, 30000);
  it("services Wi-Fi access list returns implicit IDs without a radio", async () => {
    const mac = "02:00:00:00:00:01";
    await call("create_wireless_access_list", {
      mac,
      action: "reject",
      disabled: true,
      time: "08:00-17:30",
      days: "tue,mon",
    });
    const result = await call("list_wireless_access_list", { mac });
    expect(result).toContain(mac);
    expect(result).toContain("time=8h-17h30m");
    expect(result).toContain("mon");
    expect(result).toContain("tue");
    const entry_id = result.match(/\.id=(\*[0-9a-f]+)/i)?.[1];
    expect(entry_id).toBeTruthy();
    await call("remove_wireless_access_list_entry", { entry_id });
    expect(await call("list_wireless_access_list", { mac })).not.toContain(mac);
  }, 30000);
  it("services Wi-Fi distinguishes an unrestricted MAC from an exact client", async () => {
    const mac = "02:00:00:00:5A:52";
    const ids: string[] = [];
    try {
      for (const address of [mac, "any"]) {
        const created = await call("create_wireless_access_list", {
          mac: address,
          action: "reject",
          disabled: true,
          confirm_group: address === "any",
        });
        const id = created.match(/created: (\*[0-9a-f]+)/i)?.[1];
        if (!id) throw new Error("Missing access rule ID");
        ids.push(id.toUpperCase());
      }
      const allClients = await call("list_wireless_access_list", { mac: "any" });
      const found = [...allClients.matchAll(/\.id=(\*[0-9a-f]+)/gi)].map((match) =>
        match[1]!.toUpperCase(),
      );
      expect(found).toContain(ids[1]);
      expect(found).not.toContain(ids[0]);
      expect((await call("list_wireless_access_list", { mac })).toUpperCase()).toContain(
        `.ID=${ids[0]}`,
      );
    } finally {
      for (const entry_id of ids) await call("remove_wireless_access_list_entry", { entry_id });
    }
  }, 45000);
  it("services DNS lookup and file export", async () => {
    await call("add_dns_static", { name: "fixture.lan", address: "192.0.2.61" });
    expect(await call("test_dns_query", { name: "fixture.lan" })).toContain("192.0.2.61");
    expect(await call("resolve_dns", { name: "fixture.lan" })).toContain("192.0.2.61");
    await call("flush_dns_cache");
    await call("export_dns_config", { filename: "dnsfixture" });
    await expect.poll(() => call("list_files"), { timeout: 10000 }).toContain("dnsfixture.rsc");
  }, 30000);
  it("services OpenVPN server lifecycle", async () => {
    if (isV6) {
      await call("set_ovpn_server", { port: 21194, enabled: false });
      expect(await call("get_ovpn_server")).toContain("21194");
      expect(await call("list_ovpn_servers")).toMatch(/enabled[:=]\s*no/);
      return;
    }
    const noListener = await client.callTool({
      name: "set_ovpn_server",
      arguments: { enabled: false },
    });
    expect(noListener.isError).toBe(true);
    expect(JSON.stringify(noListener.content)).toContain("exactly one OpenVPN server");
    const name = "labovpn";
    await call("add_ovpn_server", { name, port: 11194, disabled: true });
    expect(await call("set_ovpn_server", { port: 21193, enabled: false })).toContain("21193");
    await call("update_ovpn_server", { name, port: 21194 });
    expect(await call("list_ovpn_servers")).toContain("21194");
    await call("enable_ovpn_server", { name });
    expect(
      await query(":put [/interface ovpn-server server get [find name=labovpn] disabled]"),
    ).toBe("false");
    await call("disable_ovpn_server", { name });
    expect(
      await query(":put [/interface ovpn-server server get [find name=labovpn] disabled]"),
    ).toBe("true");
    await call("remove_ovpn_server", { name });
    expect(await call("list_ovpn_servers")).not.toContain(name);
  }, 30000);
  it("services disabled SMB share", async () => {
    const name = "chrshare";
    await call("add_smb_share", { name, directory: "skins", read_only: !isV6, disabled: true });
    expect(await query(":put [/ip smb shares find where name=chrshare]")).toMatch(/^\*[0-9A-F]+$/i);
    await call("remove_smb_share", { name });
    expect(await query(":put [/ip smb shares find where name=chrshare]")).toBe("");
  }, 30000);
  it("services DHCP alert", async () => {
    await call("add_dhcp_alert", { interface: "ether1", disabled: true, comment: "alertlab" });
    const id = await query(":put [/ip dhcp-server alert find where interface=ether1]");
    expect(id).toMatch(/^\*[0-9A-F]+$/i);
    await call("update_dhcp_alert", {
      id,
      confirm: true,
      comment: "changed",
      reason: "Change isolated test alert",
    });
    expect(await query(":put [/ip dhcp-server alert get [find interface=ether1] comment]")).toBe(
      "changed",
    );
  }, 30000);
  it("services counters on isolated interface and filter", async () => {
    const id = await query(":put [/interface find where name=ether1]");
    expect(id).toMatch(/^\*[0-9A-F]+$/i);
    await call("reset_interface_counters", {
      id,
      confirm: true,
      reason: "Reset disposable VM counters",
    });
    await call("reset_routeros_counters", {
      menu: "/interface/ethernet",
      id,
      scope: "item",
      confirm: true,
    });
    await call("create_filter_rule", {
      chain: "forward",
      action: "accept",
      comment: "counterfixture",
    });

    const rule_id = await query(":put [/ip firewall filter find where comment=counterfixture]");
    expect(rule_id).toMatch(/^\*[0-9A-F]+$/i);
    expect(await call("preview_filter_selector", { comment: "counterfixture" })).toContain(rule_id);
    await call("reset_firewall_rule_counters", { family: "ipv4", table: "filter", rule_id });
    expect(
      await query(":put [/ip firewall filter get [find comment=counterfixture] packets]"),
    ).toBe("0");
    await call("remove_filter_rule", { rule_id });
  }, 30000);
  it("services isolated bonding", async () => {
    for (const vlan_id of [3601, 3602])
      await call("create_vlan_interface", {
        name: `slave${vlan_id}`,
        interface: "ether1",
        vlan_id,
      });
    const name = "labbond";
    await call("create_bonding_interface", {
      name,
      slaves: "slave3601,slave3602",
      mode: "active-backup",
      disabled: true,
    });
    await call("update_bonding_interface", { name, comment: "bondfixture" });
    expect(await call("list_bonding_interfaces")).toContain("bondfixture");
    await call("remove_bonding_interface", { name });
    expect(await call("list_bonding_interfaces")).not.toContain(name);
    for (const vlan_id of [3601, 3602])
      await call("remove_vlan_interface", { name: `slave${vlan_id}` });
  }, 30000);
  it.each([
    ["set_l2tp_server", { enabled: false }, "get_l2tp_server", /enabled[:=]\s*no/],
    ["set_pptp_server", { enabled: false }, "get_pptp_server", /enabled[:=]\s*no/],
    ["set_sstp_server", { enabled: false }, "get_sstp_server", /enabled[:=]\s*no/],
    ["update_smb_settings", { domain: "CHRLAB" }, "get_smb_settings", /CHRLAB/],
    [
      "set_ssh_settings",
      { strong_crypto: true, reason: "Validate CHR strong crypto" },
      "get_ssh_settings",
      /strong-crypto[:=]\s*yes/,
    ],
  ] as const)(
    "services %s",
    async (name, args, read, pattern) => {
      await call(name, args);
      expect(await call(read)).toMatch(pattern);
    },
    30000,
  );
  it.each([
    "explain_device",
    "refresh_device_capabilities",
    "get_device_capabilities",
    "check_wireless_support",
    "run_capsman_audit",
    "audit_capsman_coverage",
    "report_weak_signal_clients",
    "audit_capsman_load",
    "audit_capsman_ft",
    "audit_capsman_ha",
    "firewall_audit",
    "audit_firewall_default_deny",
    "audit_address_list_enforcement",
    "audit_kernel_ip_hardening",
    "audit_ipv6_firewall_baseline",
    "audit_ssh_hardening",
    "audit_ip_service_exposure",
    "audit_connection_tracking_helpers",
    "audit_management_plane_exposure",
    "audit_account_hygiene",
    "audit_certificate_hygiene",
    "audit_network_segmentation",
    "audit_dns_resolver_exposure",
    "run_security_hardening_audit",
    "audit_certificate_expiry",
    "monitor_web_proxy",
    "explain_rule_reachability",

    "check_policy_snapshot",
    "run_policy_check",
    "map_l2_fabric",
    "list_connected_devices",
    "get_flow_collector_health",
    "packet_capture_status",
    "correlate_events",
    "list_wireguard_users",
  ])(
    "inspection %s",
    async (name) => {
      expect(await call(name)).not.toMatch(
        /failed to |no such item|bad command name|syntax error|could not read|not configured|not supported|not available/i,
      );
    },
    90000,
  );
  it.each(
    (
      [
        ["validate_routeros_command", { command: "/system identity print" }],
        ["inspect_routeros_command", { path: "/ip/address/print" }],
        ["check_route_path", { destination: "10.0.2.2" }],

        ["get_device_traffic", { ip: "10.0.2.2" }],
        ["get_queue_interface", { interface_id: "ether1" }],
        ["list_user_ssh_keys", { username: "admin" }],
        [
          "simulate_packet",
          { src_address: "192.0.2.1", dst_address: "198.51.100.2", in_interface: "ether1" },
        ],
        ["traceroute", { address: "127.0.0.1", count: 1, use_dns: false }],
        ["profile_cpu", { duration: 1 }],
        ["torch_interface", { interface: "ether1", duration_seconds: 1 }],
      ] as const
    ).filter(([name]) => !isV6 || name !== "inspect_routeros_command"),
  )(
    "inspection with inputs %s",
    async (name, args) => {
      expect(await call(name, args)).not.toMatch(
        /failed to |not found|bad command name|syntax error|could not read|not configured|not supported|not available/i,
      );
    },
    60000,
  );
  it("inspection compliance report includes completed checks", async () => {
    expect(await call("run_compliance_audit")).toMatch(/Score: [0-9]+\/100.*[1-9][0-9]* checks:/);
  }, 30000);
  it("inspection TCP count for an unused address", async () => {
    expect(
      await call("count_established_tcp_connections", { address: "192.0.2.5", port: 443 }),
    ).toContain("Established TCP connections: 0");
  }, 30000);
  v7Test(
    "protocol IS-IS template",
    async () => {
      const name = "labisis";
      await call("create_isis_instance", {
        name,
        system_id: "1921.6800.1001",
        areas: "49.0001",
        disabled: true,
      });
      await call("update_isis_instance", { name, comment: "isisfixture" });
      expect(await call("list_isis_instances")).toContain("isisfixture");
      await call("add_isis_interface_template", {
        levels: "l1",
        instance: name,
        interfaces: "ether1",
        disabled: true,
      });
      expect(await query("/routing isis interface-template print count-only")).toBe("1");
      await call("remove_isis_instance", { name });
      expect(await call("list_isis_instances")).not.toContain(name);
    },
    30000,
  );
  it.each(["rip", "pimsm"])(
    "protocol %s interface templates",
    async (kind) => {
      const name = isV6 ? "default" : `lab${kind}`;
      if (!isV6) await call(`add_${kind}_instance`, { name, disabled: true });
      await call(`add_${kind}_interface_template`, {
        instance: name,
        interfaces: "ether1",
        disabled: true,
      });
      expect(await call(`list_${kind}_interface_templates`)).toContain("ether1");
      const menu = isV6
        ? kind === "rip"
          ? "/routing rip interface"
          : "/routing pim interface"
        : `/routing ${kind} interface-template`;
      const template_id = await query(`:put [${menu} find]`);
      expect(template_id).toMatch(/^\*[0-9A-F]+$/i);
      await call(`remove_${kind}_interface_template`, { template_id });
      if (kind === "rip") {
        await call("add_rip_static_neighbor", {
          instance: name,
          address: "192.0.2.9",
          disabled: true,
        });
        const neighbor_id = await query(
          isV6 ? ":put [/routing rip neighbor find]" : ":put [/routing rip static-neighbor find]",
        );
        expect(neighbor_id).toMatch(/^\*[0-9A-F]+$/i);
        await call("remove_rip_static_neighbor", { neighbor_id });
      }
      if (isV6) {
        expect(await query(`:put [${menu} find]`)).toBe("");
        return;
      }
      await call(`remove_${kind}_instance`, { name });
      expect(await call(`list_${kind}_instances`)).not.toContain(name);
    },
    30000,
  );
  it("protocol MPLS LDP", async () => {
    if (!isV6) {
      await call("create_mpls_ldp_instance", {
        lsr_id: "192.0.2.1",
        transport_addresses: "192.0.2.1",
        disabled: true,
      });
      expect(await call("list_mpls_ldp")).toContain("192.0.2.1");
    }
    await call("add_mpls_ldp_interface", { interface: "ether1", disabled: true });
    expect(await query("/mpls ldp interface print count-only")).toBe("1");
    await call("update_mpls_settings", { propagate_ttl: false });
    expect(
      await query(
        isV6 ? ":put [/mpls get propagate-ttl]" : ":put [/mpls settings get propagate-ttl]",
      ),
    ).toBe("no");
  }, 30000);
  it("protocol dual-stack backup default routes", async () => {
    for (const family of ["ip", "ipv6"]) {
      const prefix = family === "ip" ? "" : "ipv6_";
      await call(`add_${prefix}default_route`, {
        gateway: family === "ip" ? "10.0.2.2" : "ether1",
        distance: 245,
        comment: "routefixture",
        disabled: true,
      });
      const route_id = await query(`:put [/${family} route find where comment=routefixture]`);
      expect(route_id).toMatch(/^\*[0-9A-F]+$/i);
      await call(`remove_${prefix}route`, { route_id });
      expect(await query(`:put [/${family} route find where comment=routefixture]`)).toBe("");
    }
  }, 30000);
  it("protocol temporary rule group", async () => {
    const group = "chrgroup";
    const entry = { list: "chrdest", address: "192.0.2.63" };
    await call("add_address_list_group", { group, entries: [entry] });
    const id = await query(":put [/ip firewall address-list find where comment=chrgroup]");
    expect(id).toMatch(/^\*[0-9A-F]+$/i);
    expect(
      await call("preview_address_list_cleanup", {
        group,
        targets: [{ ...entry, id, table: "address-list" }],
      }),
    ).toContain(id);
    await call("create_filter_rule", {
      chain: "forward",
      action: "accept",
      dst_address_list: entry.list,
      comment: "labcopy",
    });
    const copy_from = await query(":put [/ip firewall filter find where comment=labcopy]");
    expect(copy_from).toMatch(/^\*[0-9A-F]+$/i);
    await call("copy_firewall_rule", {
      table: "filter",
      copy_from,
      placement: "before",
      group,
      dst_address_list: "copydest",
    });
    expect(await call("list_filter_rules")).toContain("copydest");
  }, 30000);
  it("protocol local file upload, download, preview and rename", async () => {
    const filename = "fixture.txt";
    const reason = "Exercise temporary file transfer in isolated CHR";
    await call("upload_file", { filename, content_base64: "dGVzdGNocg==", reason });
    expect(await call("download_file", { filename })).toContain("dGVzdGNocg==");
    expect(await call("preview_router_file", { mode: "read", filename })).toContain("testchr");
    expect(
      await call("preview_router_file", {
        mode: "read",
        filename,
        offset: 4,
        bytes: 3,
        as_value: true,
      }),
    ).toContain("chr");
    for (const mode of ["head", "tail"]) {
      expect(
        await call("preview_router_file", {
          mode,
          filename,
          lines: 1,
          numbered: true,
          as_value: true,
        }),
      ).toContain("1: testchr");
    }
    await call("manage_router_file", {
      action: "rename",
      source: filename,
      destination: "copy.txt",
      confirm_target: "rename fixture.txt copy.txt",
      reason,
    });
    expect(await call("list_files")).toContain("copy.txt");
    await call("create_router_file", { name: "chrdir", type: "directory", reason });
    expect(await call("list_files")).toContain("chrdir");
  }, 60000);
  it("protocol helper commands", async () => {
    await call("update_igmp_proxy_settings", { quick_leave: true });
    expect(await call("get_igmp_proxy_settings")).toMatch(/quick-leave[:=]\s*yes/);
    await call("set_watchdog", {
      automatic_supout: false,
      reason: "Disable test dump generation",
    });
    expect(await call("get_watchdog")).toMatch(/automatic-supout[:=]\s*no/);
    await call("reset_radius_counters");
    expect(
      await call("run_routeros_command", {
        command: ":put (41+1)",
        reason: "Verify CHR expression evaluation",
        fallback_reason: "No dedicated arithmetic expression tool",
        check_syntax: true,
      }),
    ).toContain("42");
  }, 30000);
  it("extended Safe Mode commit and rollback", async () => {
    // A pristine CHR interrupts interactive SSH with a mandatory password prompt.
    const password = crypto.randomUUID();
    await call("add_user", { name: "chrsafe", group: "full", password });
    const config = getConfig();
    setConfig(
      MikrotikConfigSchema.parse({
        ...config,
        devices: { chr: { ...config.devices.chr, username: "chrsafe+ct", password } },
      }),
    );
    await call("set_safe_mode_timeout", { commandTimeoutMs: 60000, idleTimeoutMs: 15000 });
    for (const action of ["commit_safe_mode", "rollback_safe_mode"]) {
      await call("enable_safe_mode");
      await call("set_system_identity", {
        name: action === "commit_safe_mode" ? "kept" : "temporary",
      });
      expect(await call("get_system_identity")).toContain(
        action === "commit_safe_mode" ? "kept" : "temporary",
      );
      await call(action);
      await expect.poll(() => call("get_system_identity"), { timeout: 20000 }).toContain("kept");
    }
  }, 90000);

  it("checks all 40 network operations against isolated CHR guests", async () => {
    const peer = await boot();
    try {
      const names = await checkOperations(client, query, peer.getMappedPort(2222));
      for (const name of names) exercised.add(name);
    } finally {
      await peer.stop();
    }
  }, 300000);

  it.runIf(process.env.CHR_EXTENDED === "1")(
    "linked CHR pair",
    async () => {
      await guest?.stop();
      await startGuest(true);
      const names = await checkPair(query, guest!.getMappedPort(2223));
      for (const name of names) exercised.add(name);
    },
    600000,
  );

  it.runIf(process.env.CHR_EXTENDED === "1")(
    "multi-router CHR runner verifies outage evidence and cleans up on cancellation",
    async () => {
      await guest?.stop();
      const token = crypto.randomUUID();
      guest = await boot(false, token);
      vi.stubEnv("MIKROTIK_CHR_RUNNER_TOKEN", token);
      vi.stubEnv("MIKROTIK_CHR_RUNNER_URL", `http://127.0.0.1:${guest.getMappedPort(8787)}`);
      const graph = {
        nodes: ["edge", "exit"],
        links: [{ from: "edge", to: "exit" }],
        exit: "exit",
        failed: ["exit"],
      };
      try {
        for (const stop of [true, false]) {
          const id = uuid(await call("run_lab_regression", { graph, confirm: true }));
          if (stop) await call("stop_lab_regression", { id, confirm: true });
          await expect
            .poll(() => call("get_lab_regression", { id }), { timeout: 480000, interval: 3000 })
            .toContain("cleaned: true");
          const final = await call("get_lab_regression", { id });
          expect(final).toContain(stop ? "state: stopped" : "state: passed");
          if (!stop) {
            expect(final).toContain("baseline");
            expect(final).toContain("outage");
          }
        }
      } finally {
        vi.unstubAllEnvs();
      }
    },
    550000,
  );

  it.runIf(process.env.CHR_EXTENDED === "1")(
    "extended catalog with optional packages",
    async () => {
      // Preserve all stock-image checks, including negative package tests.
      await guest?.stop();
      await startGuest();
      await vi.waitFor(
        async () => expect(await query(":put [/system resource get version]")).toContain(version),
        { timeout: 75000, interval: 1500 },
      );
      const names = await checkExtended(client, query);
      for (const name of names) exercised.add(name);
      const { getContainerRuntimeClient } = await import("testcontainers");
      const runtime = await getContainerRuntimeClient();
      const container = runtime.container.getById(guest!.getId());
      await power(client, "shutdown_system");
      await expect
        .poll(async () => (await container.inspect()).State, { timeout: 60000, interval: 1000 })
        .toMatchObject({ Status: "exited", ExitCode: 0 });
      exercised.add("shutdown_system");
    },
    1200000,
  );
});

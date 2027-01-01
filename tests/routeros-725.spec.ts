import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import type { ToolContext } from "../src/core/context";
import type { ToolModule } from "../src/core/registry";
import { bridgeTools } from "../src/tools/bridge";
import { dhcpTools } from "../src/tools/dhcp";
import { dot1xServerTools } from "../src/tools/dot1x-server";
import { ipv6DhcpServerTools } from "../src/tools/ipv6-dhcp-server";
import { routingBgpTools } from "../src/tools/routing-bgp";
import { vlanTools } from "../src/tools/vlan";
import { openvpnTools } from "../src/tools/openvpn";
import { wireguardTools } from "../src/tools/wireguard";

const command = vi.hoisted(() => vi.fn<(text: string) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "fixture", info: vi.fn(), error: vi.fn() };

function invoke(module: ToolModule, name: string, args: Record<string, unknown>) {
  const tool = module.find((entry) => entry.name === name);
  if (!tool) throw new Error(`Missing tool ${name}`);
  return Promise.resolve(tool.handler(args as never, ctx));
}

beforeEach(() => {
  command.mockReset();
  command.mockImplementation(async (text) =>
    text.includes(" print count-only where .id=") ? "1" : "0 name=fixture",
  );
});

describe("RouterOS 7.25 command compatibility", () => {
  test("802.1X accepts the new period but rejects both period names", async () => {
    await invoke(dot1xServerTools, "add_dot1x_server", {
      interface: "ether2",
      reauth_period: "1h",
      disabled: false,
    });
    expect(command.mock.calls[0][0]).toContain("reauth-period=1h");
    command.mockClear();
    expect(
      await invoke(dot1xServerTools, "add_dot1x_server", {
        interface: "ether2",
        reauth_period: "1h",
        reauth_timeout: "2h",
      }),
    ).toContain("either");
    expect(command).not.toHaveBeenCalled();
  });

  test("WireGuard peer inventory requests health fields and reads the implicit item ID", async () => {
    command.mockResolvedValue("");
    expect(
      await invoke(wireguardTools, "list_wireguard_peers", {
        interface_filter: "wg-home",
        disabled_only: true,
      }),
    ).toBe("No WireGuard peers found.");
    const read = command.mock.calls[0][0];
    const fields = read.match(/proplist=([^ ]+)/)?.[1].split(",");
    expect(fields).toEqual(
      expect.arrayContaining([
        "public-key",
        "allowed-address",
        "endpoint-address",
        "endpoint-port",
        "current-endpoint-address",
        "current-endpoint-port",
        "last-handshake",
        "rx",
        "tx",
      ]),
    );
    // RouterOS returns .id implicitly and rejects it as a requested property.
    expect(fields).not.toContain(".id");
    expect(fields).not.toContain("preshared-key");
    expect(read).toContain('".id"');
    expect(read).toContain("where interface=wg-home disabled=yes");
    expect(read).toContain('"unavailable"');
  });

  test.each(["abc+/=", " \tabc+/=\r\n"])(
    "WireGuard uses the same canonical public key for add, lookup and rekey (%j)",
    async (public_key) => {
      await invoke(wireguardTools, "add_wireguard_peer", {
        interface: "wg0",
        allowed_address: "10.0.0.1/32",
        public_key,
      });
      expect(command.mock.calls[0][0]).toContain('public-key="abc+/="');
      expect(command.mock.calls[1][0]).toContain('public-key="abc+/="');
      command.mockClear();
      await invoke(wireguardTools, "update_wireguard_peer", { peer_id: "*A", public_key });
      expect(command.mock.calls.some(([cmd]) => cmd.includes('public-key="abc+/="'))).toBe(true);
    },
  );

  test("WireGuard sends client MTU and can unset the generated client listen port", async () => {
    await invoke(wireguardTools, "update_wireguard_peer", {
      peer_id: "*A",
      client_mtu: 1380,
      client_listen_port: "",
    });
    expect(
      command.mock.calls.some(
        ([text]) => text.includes("client-mtu=1380") && text.includes("!client-listen-port"),
      ),
    ).toBe(true);
  });

  test("bridge security controls require explicit disruption acknowledgement", async () => {
    expect(
      await invoke(bridgeTools, "update_bridge", { name: "bridge1", arp_inspection: true }),
    ).toContain("confirm_security_disruption=true");
    expect(command).not.toHaveBeenCalled();
    await invoke(bridgeTools, "update_bridge", {
      name: "bridge1",
      arp_inspection: true,
      confirm_security_disruption: true,
    });
    expect(command.mock.calls[0][0]).toContain("arp-inspection=yes");
  });

  test("BGP MED update verifies instance before changing path selection", async () => {
    command.mockResolvedValueOnce("0");
    expect(
      await invoke(routingBgpTools, "update_bgp_instance_med_comparison", {
        name: "main",
        always_compare_med: true,
        confirm_routing_change: true,
      }),
    ).toContain("not found");
    expect(command).toHaveBeenCalledTimes(1);
  });

  test("new VLAN and DHCP settings reach the corresponding RouterOS properties", async () => {
    command.mockResolvedValueOnce("1");
    await invoke(vlanTools, "create_vlan_interface", {
      name: "vlan20",
      interface: "ether1",
      vlan_id: 20,
      forced_mac_address: "02:00:00:00:00:20",
      disabled: false,
      use_service_tag: false,
      arp: "enabled",
    });
    expect(command.mock.calls[1][0]).toContain("forced-mac-address=02:00:00:00:00:20");
    command.mockClear();
    command.mockResolvedValueOnce("1");
    await invoke(dhcpTools, "create_dhcp_server", {
      name: "dhcp1",
      interface: "bridge1",
      address_pool: "pool1",
      ipv6_only_preferred: true,
    });
    expect(command.mock.calls[1][0]).toContain("ipv6-only-preferred=yes");
    command.mockClear();
    command.mockResolvedValueOnce("1");
    await invoke(ipv6DhcpServerTools, "create_ipv6_dhcp_server", {
      name: "v6",
      interface: "bridge1",
      address_pool: "pool6",
      lease_time: "3d",
      add_dns_entries: true,
      add_dns_entries_suffix: "lan.example",
    });
    expect(command.mock.calls[1][0]).toContain("add-dns-entries=yes");
    expect(command.mock.calls[1][0]).toContain("add-dns-entries-suffix=lan.example");
  });
});

test("static OpenVPN interfaces are unique and never touch listeners", async () => {
  const args = { name: "in-ops", user: "ops" };
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("1");
  expect(await invoke(openvpnTools, "add_ovpn_binding", args)).toMatchObject({ isError: true });
  expect(command).toHaveBeenCalledTimes(2);
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await invoke(openvpnTools, "add_ovpn_binding", args)).toContain("created");
  expect(command.mock.calls[4][0]).toBe("/interface ovpn-server add name=in-ops user=ops");
  command.mockResolvedValueOnce("*A name=in-ops");
  await invoke(openvpnTools, "list_ovpn_bindings", { user: "ops" });
  expect(command.mock.calls.at(-1)?.[0]).toContain("!dynamic and user=ops");
  for (const [cmd] of command.mock.calls) expect(cmd).not.toContain("ovpn-server server");
});
test("key-free peer inventory projects identity without requesting keys", async () => {
  command.mockResolvedValueOnce("name=ops\ncomment=management");
  expect(await invoke(wireguardTools, "list_wireguard_peers", { key_free: true })).toContain(
    "management",
  );
  expect(command.mock.calls[0][0]).toContain("proplist=name,comment,interface");
  expect(command.mock.calls[0][0]).not.toContain("key");
});

test("key-free peer reads preserve reported false, zero, configured and missing values by ID", async () => {
  const rows = [
    ".id=*8\nresponder=true\npersistent-keepalive=00:00:25",
    ".id=*2\nresponder=false\npersistent-keepalive=00:00:00",
    ".id=*F\nresponder=unavailable\npersistent-keepalive=unavailable",
  ].join("\n\n");
  command.mockResolvedValueOnce(rows);
  expect(await invoke(wireguardTools, "list_wireguard_peers", { key_free: true })).toContain(rows);
  const read = command.mock.calls[0][0];
  expect(read).toContain("persistent-keepalive,responder]");
  expect(read).toContain('"persistent-keepalive";"responder"');
  expect(read).toContain("[:len $value]=0");
  expect(read).not.toContain("key");
});
test.each([true, false])(
  "unsupported WireGuard columns keep the same filters and no keys (throws=%s)",
  async (throws) => {
    const error = "input does not match any value of value-name";
    if (throws) command.mockRejectedValueOnce(new Error(error));
    else command.mockResolvedValueOnce(error);
    command.mockResolvedValueOnce(
      ".id=*1\nresponder=unavailable\npersistent-keepalive=unavailable",
    );
    expect(
      await invoke(wireguardTools, "list_wireguard_peers", {
        key_free: true,
        interface_filter: "lab",
      }),
    ).toContain("responder=unavailable");
    const fallback = command.mock.calls[1][0];
    expect(fallback).toContain("where interface=lab");
    expect(fallback.split(" where")[0]).not.toMatch(/responder|persistent-keepalive/);
    expect(fallback).toContain('"persistent-keepalive";"responder"');
    expect(fallback).not.toContain("key");
  },
);
test("key-free peer read suppresses unexpected key fields", async () => {
  command.mockResolvedValueOnce("public-key=privateFixture");
  expect(await invoke(wireguardTools, "list_wireguard_peers", { key_free: true })).toContain(
    "Error:",
  );
  expect(command).toHaveBeenCalledTimes(1);
});

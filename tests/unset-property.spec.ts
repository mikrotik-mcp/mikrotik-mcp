/**
 * `update_*` tools can UNSET a property (RouterOS `!prop`), not only set one.
 * Offline: the connector is mocked and only the issued commands are checked.
 */
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { Cmd, unsetFragments } from "../src/core/routeros";
import { unsetProperties } from "../src/core/schema";
import { allToolModules } from "../src/tools/index";

const command = vi.hoisted(() => vi.fn<(text: string) => Promise<string>>());
vi.mock("../src/core/connector", () => ({
  executeMikrotikCommand: command,
  executeMikrotikJson: vi.fn(),
}));

const ctx: ToolContext = { device: "unset", info: vi.fn(), error: vi.fn() };
const tools = allToolModules.flat();
const issued = () => command.mock.calls.map(([text]) => text);
function run(name: string, args: Record<string, unknown>) {
  const tool = tools.find((item) => item.name === name);
  if (!tool) throw new Error(`Missing tool ${name}`);
  return tool.handler(args as never, ctx);
}

beforeEach(() => {
  command.mockReset();
  // Existence checks answer "1 item"; every other command succeeds silently.
  command.mockImplementation(async (text) => (text.includes("count-only") ? "1" : ""));
});

describe("unsetFragments / Cmd.unset", () => {
  test("clear comments with an empty string even when combined with other unset keys", () => {
    expect(unsetFragments(["comment", "src_address"])).toEqual(['comment=""', "!src-address"]);
    expect(
      new Cmd("/ip address set *A").unset(["label"], new Map([["label", "comment"]])).build(),
    ).toBe('/ip address set *A comment=""');
  });
  test("builds `!prop` and accepts snake_case", () => {
    expect(unsetFragments(["dst-address", "src_address_list"])).toEqual([
      "!dst-address",
      "!src-address-list",
    ]);
    expect(new Cmd("/ip firewall filter set *1").unset(["dst_address"]).build()).toBe(
      "/ip firewall filter set *1 !dst-address",
    );
    expect(new Cmd("/x set *1").unset(undefined).build()).toBe("/x set *1");
  });

  test.each(["a=b", "x y", "a;/system reset-configuration", "", "[find]", 'a"b'])(
    "rejects %j instead of sending it to the device",
    (name) => {
      expect(() => unsetFragments([name])).toThrow("Invalid property name");
      expect(z.object({ unset: unsetProperties }).safeParse({ unset: [name] }).success).toBe(false);
    },
  );
});

describe("update_* tools", () => {
  test("update_filter_rule unsets a matcher without setting anything", async () => {
    const out = await run("update_filter_rule", { rule_id: "*1", unset: ["dst_address"] });
    const set = issued().find((text) => text.startsWith("/ip firewall filter set"));
    expect(set).toMatch(/^\/ip firewall filter set \S+ !dst-address$/);
    expect(out).not.toContain("No updates specified");
  });

  test("update_filter_rule can set one property and unset another in one call", async () => {
    await run("update_filter_rule", { rule_id: "*1", dst_port: "8080", unset: ["dst-address"] });
    const set = issued().find((text) => text.startsWith("/ip firewall filter set"));
    expect(set).toContain("!dst-address");
    expect(set).toContain("dst-port=8080");
  });

  test("simple queues use native time and paired burst clears", async () => {
    command.mockResolvedValueOnce("*A");
    await run("update_simple_queue", { name: "q1", unset: ["burst-limit", "time"] });
    expect(issued()).toContain("/queue simple set burst-limit=0/0 !time numbers=*A");
  });

  test("every RouterOS item update tool exposes `unset`", () => {
    // Not RouterOS items, or single-instance settings menus where `!prop` does
    // not apply. Adding an update tool? It must take `unset` or be listed here.
    const exempt = new Set([
      "update_alert_rule",
      "update_feedback",
      "update_mcp_settings",
      "update_ip_database_settings",
      "update_device_mode_features",
      "update_bgp_instance_med_comparison",
      "update_container",
      "update_user",
      "update_user_group",
      "update_ppp_aaa",
      "update_ip_settings",
      "update_webserver_settings", // CHR 7.26rc4 rejects !rest-plain on the singleton menu.
      "update_sstp_client", // CHR 7.26rc4 rejects both !port and !ciphers.
      "update_mpls_settings", // CHR 6.49.18 through 7.26rc4 rejected !prop for all three settings.
      "update_connection_tracking_settings",
      "update_email_settings",
      "update_user_aaa",
      "update_detect_internet",
      "update_smb_settings",
      "update_media_settings",
      "update_system_gps",
      "update_dude_settings",
      "update_tr069_client",
      "update_system_lcd",
      "update_ipv6_settings",
      "update_routing_settings",
      "update_igmp_proxy_settings",
      "update_bandwidth_server",
      "update_mac_server",
      "update_mac_winbox",
      "update_mac_ping",
      "update_romon",
      "update_sms_settings",
      "update_sniffer_settings",
      "update_web_proxy",
      "update_mtproxy_user_expiry", // Updates a Telemt credential through its HTTP API.
    ]);
    const missing = tools
      .filter((tool) => tool.name.startsWith("update_") && !exempt.has(tool.name))
      .filter((tool) => !("unset" in (tool.inputSchema ?? {})))
      .map((tool) => tool.name);
    expect(missing).toEqual([]);
  });
});

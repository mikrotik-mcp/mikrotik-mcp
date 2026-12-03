import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { quoted } from "../src/core/routeros";
import { firewallFilterTools } from "../src/tools/firewall-filter";
import { firewallNatTools } from "../src/tools/firewall-nat";
import { firewallRawTools } from "../src/tools/firewall-raw";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "inspection-test", info: vi.fn(), error: vi.fn() };
const tools = [...firewallFilterTools, ...firewallNatTools, ...firewallRawTools];
const run = (name: string, args: Record<string, unknown>) => {
  const tool = tools.find((entry) => entry.name === name)!;
  return tool.handler(z.object(tool.inputSchema!).parse(args), ctx);
};
beforeEach(() => command.mockReset());

test("exact-comment lookup retains duplicate stable IDs and full-precision counters", async () => {
  const comment = 'rule "$example"; $[:time]';
  const output = [
    `.id=*5B chain=input action=accept packets=2 bytes=9007199254740993 comment=${comment}`,
    `.id=*9C chain=input action=drop packets=0 bytes=0 comment=${comment}`,
  ].join("\r\n");
  command.mockResolvedValue(output);
  expect(
    await run("get_firewall_rule_counters", { family: "ipv6", table: "filter", comment }),
  ).toBe(output);
  expect(command.mock.calls[0][0]).toContain(
    `[/ipv6 firewall filter print stats as-value where comment=${quoted(comment)}]`,
  );
  expect(command.mock.calls[0][0]).toContain('($row->".id")');
});

test("substring matches are literal and can be narrowed to one NAT ID", async () => {
  command.mockResolvedValue("");
  expect(
    await run("get_firewall_rule_counters", {
      table: "nat",
      rule_id: "*1F",
      comment_contains: "case.[a]*",
    }),
  ).toBe("No matching firewall rules.");
  expect(command.mock.calls[0][0]).toContain(
    `/ip firewall nat print stats as-value where .id="*1F" comment~${quoted("case\\.\\[a\\]\\*")}`,
  );
  expect(() => run("get_firewall_rule_counters", { table: "nat", rule_id: "8" })).toThrow();
  expect(() => run("get_firewall_rule_counters", { table: "nat; print" })).toThrow();
  expect(command).toHaveBeenCalledTimes(1);
});

test("IPv4 raw inspection can be limited to a chain and NAT to a port expression", async () => {
  command.mockResolvedValueOnce("chain=prerouting action=drop").mockResolvedValueOnce("");
  expect(await run("list_raw_rules", { chain_filter: "prerouting" })).toContain("action=drop");
  expect(command.mock.calls[0][0]).toBe("/ip firewall raw print terse where chain=prerouting");
  expect(await run("list_nat_rules", { dst_port_filter: "1080" })).toContain("No NAT rules");
  expect(command.mock.calls[1][0]).toBe('/ip firewall nat print where dst-port~"1080"');
});

test("counts the translated TCP endpoint and preserves unknown connection state", async () => {
  const tool = "count_established_tcp_connections";
  const args = { address: "172.20.1.2", port: 1080 };
  command.mockResolvedValueOnce("2\r\n").mockResolvedValueOnce("unknown").mockResolvedValueOnce("");
  expect(await run(tool, args)).toMatchObject({ structuredContent: { count: 2 } });
  expect(command.mock.calls[0][0]).toContain("reply-src-port=1080");
  expect(command.mock.calls[0][0]).toContain("172.20.1.2:1080");
  expect(await run(tool, args)).toMatchObject({ isError: true });
  expect(await run(tool, args)).toMatchObject({ isError: true });
  expect(() => run(tool, { ...args, port: 0 })).toThrow();
});

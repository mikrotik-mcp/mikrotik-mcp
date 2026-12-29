import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { ipsecTools } from "../src/tools/ipsec";
import { romonTools } from "../src/tools/tool-romon";
import type { ToolContext } from "../src/core/context";

const command = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "lab", info: vi.fn(), error: vi.fn() };
async function run(name: string, input: Record<string, unknown> = {}) {
  const tool = [...romonTools, ...ipsecTools].find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
}
const encode = (...items: string[]) =>
  items.map((s) => `${Buffer.byteLength(s)}:${s},`).join("\r\n");
beforeEach(() => command.mockReset());
test("global settings omit shared secrets before crossing SSH", async () => {
  command.mockResolvedValueOnce(encode("yes", "configured", "current"));
  expect(await run("get_romon")).toContain("enabled=yes;id=configured;current-id=current");
  expect(command.mock.calls[0]?.[0]).not.toContain("secrets");
});
test("port reads preserve UTF-8 fields and exclude shared secrets", async () => {
  command.mockResolvedValueOnce(encode("*A", "ether1", "100", "no", "no", "آزمایش;test"));
  expect(await run("list_romon_ports", { interface_filter: "ether1" })).toContain(
    "comment=آزمایش;test",
  );
  const cmd = command.mock.calls[0]?.[0];
  expect(cmd).toContain("where interface=ether1");
  expect(cmd).not.toContain("secrets");
});
test("SA counters and algorithms are read without key material", async () => {
  command.mockResolvedValueOnce(
    encode("1", "mature", "192.0.2.1", "192.0.2.2", "sha256", "aes-gcm", "5m", "1234", "10"),
  );
  expect(await run("get_ipsec_installed_sa")).toContain("current-bytes=1234");
  expect(command.mock.calls[0]?.[0]).not.toMatch(/auth-key|enc-key/);
  expect(command.mock.calls[0]?.[0]).toContain(
    "proplist=spi,state,src-address,dst-address,auth-algorithm,enc-algorithm,expires-in,current-bytes,current-packets",
  );
});
test("IPsec table filters preserve negative flags, address literals and the full SPI range", async () => {
  command.mockResolvedValue("");
  await run("get_ipsec_installed_sa", {
    src_address: "192.0.2.2",
    state: "mature",
    spi: 4294967295,
    seen_traffic: false,
  });
  expect(command.mock.calls[0]?.[0]).toContain(
    'where src-address="192.0.2.2" and state="mature" and spi="4294967295" and !seen-traffic',
  );
  await run("get_ipsec_active_peers", {
    stats: true,
    remote_address: "2001:db8::1",
    side: "initiator",
    natt_peer: false,
  });
  expect(command.mock.calls[1]?.[0]).toContain("print as-value stats proplist=id,local-address");
  expect(command.mock.calls[1]?.[0]).toContain(
    'spii,spir,rx-bytes,rx-packets,tx-bytes,tx-packets where remote-address="2001:db8::1" and side="initiator" and !natt-peer',
  );
  await expect(run("get_ipsec_installed_sa", { spi: 4294967296 })).rejects.toThrow();
});
test.each(["get_romon", "list_romon_ports", "get_ipsec_installed_sa"])(
  "never echoes invalid %s rows",
  async (name) => {
    command.mockResolvedValueOnce("auth-key=private-value secrets=private-value");
    expect(await run(name)).not.toContain("private-value");
  },
);
test.each(["update_romon", "add_romon_port"])(
  "%s suppresses device and transport echoes",
  async (name) => {
    command
      .mockRejectedValueOnce(new Error("command private-value"))
      .mockResolvedValueOnce("failure: private-value");
    for (let i = 0; i < 2; i++) {
      const result = await run(name, { secrets: "private-value" });
      expect(result).toMatch(/^Failed/);
      expect(result).not.toContain("private-value");
    }
    expect(command).toHaveBeenCalledTimes(2);
  },
);
test("ambiguous port selector cannot remove more than one row", async () => {
  command.mockResolvedValueOnce("2");
  expect(await run("remove_romon_port", { port_id: "ether1" })).toContain("No changes");
  expect(command).toHaveBeenCalledTimes(1);
});

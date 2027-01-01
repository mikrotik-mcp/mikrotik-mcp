import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { setupDhcpServer } from "../src/tools/_dhcp-setup";
import { cliToolForQuery } from "../src/core/tool-search";
import { bindings } from "../src/tools/operations/coverage";

const command = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx = { device: "lab", info: vi.fn(), error: vi.fn() };
const base = {
  name: "lan",
  interface: "guest bridge",
  network: "192.0.2.0/24",
  gateway: "192.0.2.1",
  ippool: "192.0.2.10-192.0.2.20,192.0.2.30-192.0.2.50",
  send_dns: false,
};
const run = (input: Record<string, unknown> = {}) =>
  setupDhcpServer.handler(
    z.object(setupDhcpServer.inputSchema!).parse({ ...base, ...input }) as never,
    ctx,
  );
beforeEach(() => command.mockReset());

test("routes the interactive setup questions to a local non-interactive preview", async () => {
  expect(cliToolForQuery("/ip dhcp-server setup")).toBe("setup_dhcp_server");
  expect(bindings("/ip/dhcp-server/setup", [])[0]?.fields).toEqual([
    "interface",
    "network",
    "gateway",
    "relay",
    "ippool",
    "send-dns",
    "dns-servers",
    "lease-time",
  ]);
  const plan = await run();
  expect(plan).toContain(
    "/ip pool add name=lan-pool ranges=192.0.2.10-192.0.2.20,192.0.2.30-192.0.2.50",
  );
  expect(plan).toContain(
    "/ip dhcp-server network add address=192.0.2.0/24 gateway=192.0.2.1 dns-none=yes",
  );
  expect(plan).toContain(
    '/ip dhcp-server add name=lan interface="guest bridge" address-pool=lan-pool lease-time=30m disabled=yes',
  );
  expect(await run({ send_dns: true })).toContain("dns-none=no");
  expect(command).not.toHaveBeenCalled();
});
test.each([
  { network: "192.0.2.1/24" },
  { gateway: "192.0.2.0" },
  { gateway: "192.0.2.255" },
  { relay: "192.0.2.15" },
  { ippool: "192.0.2.1-192.0.2.50" },
  { ippool: "192.0.2.2-192.0.2.255" },
  { ippool: "192.0.2.2-192.0.3.2" },
  { ippool: "192.0.2.2-192.0.2.5,192.0.2.5-192.0.2.6" },
  { ippool: "192.0.2.4-192.0.2.3" },
  { ippool: "192.0.2.2/31" },
  { dns_servers: ["192.0.2.2"] },
])("refuses contradictory or unusable network data %j", async (input) => {
  expect(await run({ ...input, apply: true })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});
test("creates disabled first, checks the pool and compensates only returned IDs in reverse order", async () => {
  command.mockResolvedValueOnce("created\r\n");
  expect(
    await run({
      apply: true,
      relay: "192.0.2.2",
      send_dns: true,
      dns_servers: ["192.0.2.1", "192.0.2.3"],
      lease_time: "1h",
    }),
  ).toContain("enabled DHCP server lan");
  expect(command).toHaveBeenCalledTimes(1);
  const script = command.mock.calls[0][0];
  expect(script).not.toMatch(/[\n\r]/);
  expect(script).toContain("dns-none=no dns-server=192.0.2.1,192.0.2.3");
  expect(script).toContain("lease-time=1h relay=192.0.2.2 disabled=yes");
  expect(script).toContain('[:tostr [/ip dhcp-server get $newServer interface]] != "guest bridge"');
  expect(script).toContain("/ip dhcp-server enable numbers=$newServer");
  expect(script.match(/remove numbers=\$\w+/g)).toEqual([
    "remove numbers=$newServer",
    "remove numbers=$newNet",
    "remove numbers=$newPool",
  ]);
});
test("preserves device outcomes and never retries ambiguous writes", async () => {
  for (const [reply, message] of [
    ["conflict", "No changes"],
    ["reserved", "assigned to the router"],
    ["interface", "Missing interface"],
    ["failed", "Removed rows"],
    ["", "unconfirmed"],
    ["failure: interrupted", "unconfirmed"],
  ]) {
    command.mockResolvedValueOnce(reply);
    expect(await run({ apply: true })).toContain(message);
  }
  command.mockRejectedValueOnce(new Error("lost"));
  expect(await run({ apply: true })).toContain("unconfirmed");
  expect(command.mock.calls[0][0]).toContain(
    '/ip address find where ([:tostr $"interface"]="guest bridge") and network=192.0.2.0 and !disabled',
  );
  expect(command.mock.calls[0][0]).toContain(
    '/ip dhcp-server network find where address="192.0.2.0/24"',
  );
  expect(command.mock.calls[0][0]).toContain("[/ip address print as-value]");
  expect(command).toHaveBeenCalledTimes(7);
});

test("DHCP setup requires a positive whole-second lease within the RouterOS range", async () => {
  for (const lease_time of ["0s", "1500ms", "4294967296s"])
    expect(() => run({ lease_time })).toThrow();
  expect(await run({ lease_time: "4294967295s" })).toContain("lease-time=4294967295s");
  expect(command).not.toHaveBeenCalled();
});

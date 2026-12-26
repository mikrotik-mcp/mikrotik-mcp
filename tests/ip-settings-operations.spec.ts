import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => command.mockReset());

test.each(["ipv4", "ipv6"])("projects IDs and explicit negative filters for %s", async (family) => {
  command.mockResolvedValueOnce(" 0 .id=*A protocol=tcp");
  const tool = family === "ipv6" ? "list_ipv6_firewall_connections" : "list_firewall_connections";
  expect(
    await run(tool, { seen_reply: false, assured: true, show_ids: true, tcp_state: "established" }),
  ).toContain("*A");
  expect(command.mock.calls[0]?.[0]).toBe(
    `${family === "ipv6" ? "/ipv6" : "/ip"} firewall connection print terse show-ids where tcp-state="established" seen-reply=no assured=yes`,
  );
});
test("rejects malformed or denied connection counts", async () => {
  command.mockResolvedValueOnce("failure: no permission").mockResolvedValueOnce("unknown");
  for (const name of ["list_firewall_connections", "list_ipv6_firewall_connections"])
    expect(await run(name, { count_only: true })).toContain("Error:");
});

test.each(["ipv4", "ipv6"])("removes exactly one verified %s session", async (family) => {
  const input = { family, connection_id: "*2A", confirm: true };
  await expect(
    run("remove_firewall_connections", { ...input, connection_id: "*1,*2" }),
  ).rejects.toThrow();
  expect(await run("remove_firewall_connections", { ...input, confirm: false })).toContain(
    "Error:",
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("remove_firewall_connections", input)).toContain("absent");
  expect(command.mock.calls[1]?.[0]).toBe(
    `${family === "ipv6" ? "/ipv6" : "/ip"} firewall connection remove numbers=*2A`,
  );
});
test("rechecks a stale entry without issuing a second removal", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0");
  expect(
    await run("remove_firewall_connections", {
      family: "ipv4",
      connection_id: "*A",
      confirm: true,
    }),
  ).toContain("absent");
  expect(command.mock.calls.filter(([cmd]) => String(cmd).includes(" remove "))).toHaveLength(1);
});
test("ignores an expired connection ID", async () => {
  command.mockResolvedValueOnce("0");
  expect(
    await run("remove_firewall_connections", {
      family: "ipv4",
      connection_id: "*F",
      confirm: true,
    }),
  ).toContain("expired");
  expect(command).toHaveBeenCalledTimes(1);
});

import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/capability-cache", () => ({
  getCapabilities: async () => ({ version: { major: 7, minor: 25 } }),
}));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => command.mockReset());

test("update_ipv6_route scopes a patch to the confirmed ID without defaults", async () => {
  const input = { id: "*B", confirm: true };
  expect(await run("update_ipv6_route", input)).toMatch(/^Error/);
  expect(await run("update_ipv6_route", { ...input, comment: "x", confirm: false })).toMatch(
    /^Error/,
  );
  expect(await run("update_ipv6_route", { ...input, comment: "x", unset: ["comment"] })).toMatch(
    /^Error/,
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("update_ipv6_route", { ...input, distance: 22, disabled: false })).toContain(
    "accepted",
  );
  expect(command.mock.calls[1]?.[0]).toBe("/ipv6 route set numbers=*B distance=22 disabled=no");
  expect(command.mock.calls[0]?.[0]).toBe(command.mock.calls[2]?.[0]);
});
test("IPv6 checks each cleared override and rejects conflicting values", async () => {
  const input = { id: "*B", confirm: true, unset: ["distance", "target-scope"] };
  expect(await run("update_ipv6_route", { ...input, target_scope: 1 })).toMatch(/^Error/);
  expect(await run("update_ipv6_route", { ...input, unset: ["distance", "distance"] })).toMatch(
    /^Error/,
  );
  await expect(run("update_ipv6_route", { ...input, unset: ["routing-table"] })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("update_ipv6_route", { ...input, comment: "keep" })).toContain("unconfirmed");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/ipv6 route set numbers=*B comment=keep !distance !target-scope",
  );
  expect(command.mock.calls[2]?.[0]).toBe(
    "/ipv6 route print count-only where .id=*B and static=yes and (!distance or distance=1) and (!target-scope or target-scope=10)",
  );
});

test("update_ipv6_route stops on missing targets and RouterOS rejection", async () => {
  const input = { id: "*B", confirm: true, unset: ["comment"] };
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("failure: no permissions");
  expect(await run("update_ipv6_route", input)).toMatch(/^Error/);
  expect(await run("update_ipv6_route", input)).toContain("rejected");
  expect(command.mock.calls[2]?.[0]).toBe('/ipv6 route set numbers=*B comment=""');
});

test.each([
  ["blackhole", "blackhole", true],
  ["unicast", "!blackhole", false],
] as const)(
  "verifies static route type %s and hardware suppression",
  async (type, flag, suppress_hw_offload) => {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
    expect(
      await run("update_ipv6_route", { id: "*A", confirm: true, type, suppress_hw_offload }),
    ).toContain("accepted");
    expect(command.mock.calls[0]?.[0]).toBe(
      "/ipv6 route print count-only where .id=*A and static=yes",
    );
    expect(command.mock.calls[1]?.[0]).toBe(
      `/ipv6 route set numbers=*A ${flag} suppress-hw-offload=${suppress_hw_offload ? "yes" : "no"}`,
    );
    expect(command.mock.calls[2]?.[0]).toContain(
      `and static=yes and ${flag} and ${suppress_hw_offload ? "" : "!"}suppress-hw-offload`,
    );
  },
);
test("does not claim success after a failed route type readback", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("update_ipv6_route", { id: "*A", confirm: true, type: "blackhole" })).toContain(
    "unconfirmed",
  );
  expect(command).toHaveBeenCalledTimes(3);
});

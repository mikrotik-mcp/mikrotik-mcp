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

test("ZeroTier public reads and update checks exclude the instance secret", async () => {
  const row = JSON.stringify([
    { ".id": "*1", name: "zt1", "identity.public": "public", identity: "secret" },
  ]);
  command.mockResolvedValueOnce(row).mockResolvedValueOnce("");
  const list = await run("list_zerotier", { include_peers: false });
  expect(list).toContain("identity.public=public");
  expect(list).not.toContain("secret");
  expect(command.mock.calls[0]?.[0]).not.toMatch(/[,=]identity[,"]/);
  command.mockResolvedValueOnce("").mockResolvedValueOnce(row);
  const result = await run("update_zerotier_instance", { backup_priorities: "ether1:1" });
  expect(command.mock.calls[2]?.[0]).toContain("backup-priorities=ether1:1");
  expect(result).not.toContain("secret");
  expect(result).toContain(".id=*1");
  command.mockResolvedValueOnce("").mockResolvedValueOnce("identity=secret");
  expect(await run("update_zerotier_instance", { disabled: false })).toContain("unconfirmed");
});

test("ZeroTier controller creation accepts both IPv6 modes, routes and an explicit ID", async () => {
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  await run("manage_zerotier_controller", {
    action: "add",
    name: "office",
    instance: "zt1",
    private: true,
    network: "abcdef0123456789",
    ip6_rfc4193: false,
    ip6_6plane: true,
    routes: "192.0.2.0/24",
    confirm: true,
  });
  const cmd = command.mock.calls[0]?.[0];
  expect(cmd).toContain("network=abcdef0123456789");
  expect(cmd).toContain("ip6-rfc4193=no ip6-6plane=yes routes=192.0.2.0/24");
});

test("ZeroTier binds authorization to one network and node, then checks the result", async () => {
  const input = {
    network: "abcdef0123456789",
    address: "0123456789",
    authorized: false,
    confirm_target: "revoke abcdef0123456789 0123456789",
  };
  expect(await run("manage_zerotier_member", { ...input, authorized: true })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await run("manage_zerotier_member", input)).toMatch(/^Error/);
  expect(await run("manage_zerotier_member", input)).toContain("verified");
  expect(command.mock.calls[2]?.[0]).toBe(
    "/zerotier controller member set [find where network=[/zerotier controller find where network=abcdef0123456789] and zt-address=0123456789] authorized=no",
  );
  expect(command.mock.calls[3]?.[0]).toContain("and authorized=no");
});

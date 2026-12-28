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

test("update_ipsec_policy scopes a patch to the confirmed ID without defaults", async () => {
  const input = { id: "*B", confirm: true };
  expect(await run("update_ipsec_policy", input)).toMatch(/^Error/);
  expect(await run("update_ipsec_policy", { ...input, comment: "x", confirm: false })).toMatch(
    /^Error/,
  );
  expect(await run("update_ipsec_policy", { ...input, comment: "x", unset: ["comment"] })).toMatch(
    /^Error/,
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(
    await run("update_ipsec_policy", { ...input, dst_address: "192.0.2.0/24", tunnel: false }),
  ).toContain("accepted");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/ip ipsec policy set numbers=*B dst-address=192.0.2.0/24 tunnel=no",
  );
  expect(command.mock.calls[0]?.[0]).toBe(command.mock.calls[2]?.[0]);
});
test("update_ipsec_policy stops on missing targets and RouterOS rejection", async () => {
  const input = { id: "*B", confirm: true, unset: ["comment"] };
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("failure: no permissions");
  expect(await run("update_ipsec_policy", input)).toMatch(/^Error/);
  expect(await run("update_ipsec_policy", input)).toContain("rejected");
  expect(command.mock.calls[2]?.[0]).toBe('/ip ipsec policy set numbers=*B comment=""');
});

test("IPsec disconnection requires full-scope confirmation and the reviewed peer count", async () => {
  const input = { expected_count: 2, confirm_all: true };
  await expect(
    run("disconnect_all_ipsec_peers", { ...input, confirm_all: false }),
  ).rejects.toThrow();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("2").mockResolvedValueOnce("");
  expect(await run("disconnect_all_ipsec_peers", input)).toContain("differs");
  expect(command).toHaveBeenCalledTimes(1);
  expect(await run("disconnect_all_ipsec_peers", input)).toContain("all IPsec peers");
  expect(command.mock.calls[2]?.[0]).toBe("/ip ipsec active-peers kill-connections");
});

test("update_ipsec_identity scopes a patch to the confirmed ID without defaults", async () => {
  const input = { id: "*B", confirm: true };
  expect(await run("update_ipsec_identity", input)).toMatch(/^Error/);
  expect(await run("update_ipsec_identity", { ...input, comment: "x", confirm: false })).toMatch(
    /^Error/,
  );
  expect(
    await run("update_ipsec_identity", { ...input, comment: "x", unset: ["comment"] }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(
    await run("update_ipsec_identity", {
      ...input,
      peer: "office",
      generate_policy: "port-strict",
    }),
  ).toContain("accepted");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/ip ipsec identity set numbers=*B peer=office generate-policy=port-strict",
  );
  expect(command.mock.calls[0]?.[0]).toBe(command.mock.calls[2]?.[0]);
});
test("update_ipsec_identity stops on missing targets and RouterOS rejection", async () => {
  const input = { id: "*B", confirm: true, unset: ["comment"] };
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("failure: no permissions");
  expect(await run("update_ipsec_identity", input)).toMatch(/^Error/);
  expect(await run("update_ipsec_identity", input)).toContain("rejected");
  expect(command.mock.calls[2]?.[0]).toBe('/ip ipsec identity set numbers=*B comment=""');
});

test.each([
  [
    { action: "generate", name: "vpn" },
    "generate vpn",
    ["0"],
    "rsa generate-key name=vpn key-size=4096",
  ],
  [
    { action: "import", name: "vpn", file: "vpn.pem", passphrase: "hidden" },
    "import vpn vpn.pem",
    ["0", "1"],
    "rsa import name=vpn file-name=vpn.pem",
  ],
  [
    { action: "export-public", name: "vpn", file: "vpn.pub" },
    "export-public vpn vpn.pub",
    ["1", "0"],
    "rsa export-pub-key key=vpn file-name=vpn.pub",
  ],
  [
    { action: "generate-psk", peer: "edge" },
    "generate-psk edge",
    ["1"],
    "psk generate peer=edge count=1",
  ],
] as const)(
  "IPsec %j restricts target and drops key output",
  async (request, confirm_target, checks, commandText) => {
    expect(await run("manage_ipsec_key_material", { request, confirm_target: "other" })).toMatch(
      /^Error/,
    );
    expect(command).not.toHaveBeenCalled();
    for (const count of checks) command.mockResolvedValueOnce(count);
    command.mockResolvedValueOnce("key=hidden");
    const result = await run("manage_ipsec_key_material", { request, confirm_target });
    expect(result).toContain("submitted");
    expect(result).not.toContain("hidden");
    expect(command.mock.calls.at(-1)?.[0]).toContain(`/ip ipsec key ${commandText}`);
  },
);

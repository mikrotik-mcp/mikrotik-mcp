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

test.each([
  ["profile", { name: "site" }, "dh-group=modp2048 hash-algorithm=sha256", "name=site"],
  [
    "proposal",
    { name: "site", disabled: true },
    "auth-algorithms=sha256 enc-algorithms=aes-256-cbc pfs-group=modp2048",
    "name=site disabled=yes",
  ],
  [
    "peer",
    { name: "site", address: "192.0.2.1", disabled: true },
    "exchange-mode=ike2",
    'name=site address=192.0.2.1 disabled=yes ppk-secret=""',
  ],
] as const)(
  "IPsec %s uses creation defaults only for fresh rows",
  async (kind, input, defaults, expected) => {
    const name = `create_ipsec_${kind}`;
    command.mockResolvedValueOnce("").mockResolvedValueOnce("");
    await run(name, input);
    expect(command.mock.calls[0]?.[0]).toContain(defaults);
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1");
    expect(await run(name, { ...input, copy_from: "*A" })).toContain("verified *F");
    expect(command.mock.calls[2]?.[0]).toBe(
      `:put [/ip ipsec ${kind} add ${expected} copy-from=*A]`,
    );
  },
);
test("IPsec copies require staged destinations and a replacement PSK for static identities", async () => {
  const input = { peer: "remote", copy_from: "*A", disabled: true };
  expect(await run("create_ipsec_identity", input)).toMatch(/^Error/);
  expect(await run("create_ipsec_policy", { copy_from: "*A" })).toMatch(/^Error/);
  expect(await run("create_ipsec_peer", { name: "test", copy_from: "*A", disabled: true })).toMatch(
    /^Error/,
  );
  expect(command).not.toHaveBeenCalled();
  const copy = () => run("create_ipsec_identity", { ...input, secret: "fixture" });
  command.mockResolvedValueOnce("0");
  expect(await copy()).toMatch(/static/);
  expect(command.mock.calls[0]?.[0]).toContain("dynamic=no and auth-method=pre-shared-key");
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockRejectedValueOnce(new Error("secret=fixture"));
  const result = await copy();
  expect(command.mock.calls[3]?.[0]).toContain("secret=fixture disabled=yes copy-from=*A");
  expect(result).toMatch(/^Error/);
  expect(result).not.toContain("fixture");
});
test("policy copies preserve action and tunnel mode and verify placement", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F\n*B");
  expect(
    await run("create_ipsec_policy", {
      copy_from: "*A",
      place_before: "*B",
      disabled: true,
      src_port: 0,
      dst_port: "any",
    }),
  ).toContain("directly before *B");
  expect(command.mock.calls[3]?.[0]).toBe(
    ":put [/ip ipsec policy add src-port=0 dst-port=any disabled=yes copy-from=*A place-before=*B]",
  );
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  await run("update_ipsec_policy", { confirm: true, id: "*A", src_port: "any", dst_port: 0 });
  expect(command.mock.calls[1]?.[0]).toContain("src-port=any dst-port=0");
});

test.each(["create_ipsec_proposal", "update_ipsec_proposal"])(
  "%s emits explicit empty auth only for authenticated encryption",
  async (name) => {
    const args = { name: "site", enc_algorithms: "aes-128-gcm,aes-256-gcm" };
    expect(await run(name, { ...args, auth_algorithms: "sha256" })).toMatch(/^Error/);
    expect(
      await run(name, { ...args, enc_algorithms: "aes-256-cbc", auth_algorithms: "" }),
    ).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    for (const input of [
      args,
      { ...args, enc_algorithms: "chacha20poly1305", auth_algorithms: "" },
    ]) {
      command.mockClear().mockResolvedValueOnce("").mockResolvedValueOnce("");
      await run(name, input);
      expect(command.mock.calls[0]?.[0]).toContain(
        `auth-algorithms="" enc-algorithms=${input.enc_algorithms}`,
      );
    }
  },
);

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

test("Both peer hint editors retain addresses on the device unless replaced", async () => {
  const menu = "/zerotier/peer/hint";
  const id = "*A";
  for (const fields of [{ comment: "keep" }, { disabled: true }, { addresses: "192.0.2.1/9993" }]) {
    for (const [name, args] of [
      ["manage_zerotier_peer_hint", { action: "set", confirm: true, id, ...fields }],
      ["edit_routeros_item", { menu, id, confirm_target: `${menu} ${id}`, properties: fields }],
    ] as const) {
      command
        .mockClear()
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce("1");
      expect(await run(name, args)).toContain("verified");
      const write = command.mock.calls[1]![0];
      if (fields.addresses) {
        expect(write).toContain("addresses=192.0.2.1/9993");
        expect(write).not.toContain("$hints");
      } else {
        expect(write).toContain("get number=*A value-name=addresses");
        expect(write).toContain("addresses=$hints");
        expect(write).toContain("$hints!=[");
      }
    }
  }
});

test("ZeroTier public reads and update checks exclude the instance secret", async () => {
  const row = JSON.stringify([
    { ".id": "*1", name: "zt1", "identity.public": "public", identity: "secret" },
  ]);
  command.mockResolvedValueOnce(row).mockResolvedValueOnce("");
  const list = await run("list_zerotier", { include_peers: false });
  expect(list).toContain("identity.public=public");
  expect(list).not.toContain("secret");
  expect(command.mock.calls[0]?.[0]).not.toMatch(/[,=]identity[,"]/);
  command.mockResolvedValueOnce("*1").mockResolvedValueOnce("").mockResolvedValueOnce(row);
  const result = await run("update_zerotier_instance", { backup_priorities: "ether1:1", port: 0 });
  expect(command.mock.calls[3]?.[0]).toContain("port=0 backup-priorities=ether1:1 numbers=*1");
  expect(result).not.toContain("secret");
  expect(result).toContain(".id=*1");
  command
    .mockResolvedValueOnce("*1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("identity=secret");
  expect(await run("update_zerotier_instance", { disabled: false })).toContain("unconfirmed");
});

const publicId = `a123456789:0:${"c".repeat(128)}`;
const privatePart = "e".repeat(128);
const credential = { zerotier_identity_secret: `${publicId}:${privatePart}` };
const menu = "/zerotier";
const destination = { name: "offline", disabled: true };
const addInstance = (properties: Record<string, unknown>, args = {}) =>
  run("add_routeros_item", { menu, confirm_menu: menu, properties, ...args });
test("instance writes require a unique selector and identity restores bind an exact disabled ID", async () => {
  const edit = (patch = {}) =>
    run("update_zerotier_instance", {
      ...destination,
      ...credential,
      confirm_identity_id: "*1",
      ...patch,
    });
  for (const patch of [
    { disabled: false },
    { confirm_identity_id: undefined },
    { new_name: "changed" },
    { unset: ["identity"] },
    { port: 0 },
  ])
    expect(await edit(patch)).toMatch(/^Error:/);
  await expect(edit({ zerotier_identity_secret: publicId })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*1;*2");
  expect(await run("update_zerotier_instance", { name: "dup", comment: "avoid" })).toContain(
    "one matching",
  );
  command.mockResolvedValueOnce("0");
  expect(await edit()).toContain("disabled instance");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await edit()).toContain("Duplicate");
  expect(command.mock.calls.every(([c]) => !c.includes(" set "))).toBe(true);
  for (const response of ["1", "0", "", "1"]) command.mockResolvedValueOnce(response);
  expect(await edit()).toContain("Verified the public identity");
  expect(command.mock.calls.at(-4)?.[0]).toContain(".id=*1 and name=offline and disabled=yes");
  expect(command.mock.calls.at(-3)?.[0]).toContain('identity.public~"^[aA]123456789:"');
  expect(command.mock.calls.at(-2)?.[0]).toContain("set numbers=*1 identity=");
  expect(command.mock.calls.at(-1)?.[0]).toContain(publicId);
  expect(command.mock.calls.filter(([c]) => c.includes(privatePart))).toHaveLength(1);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockRejectedValueOnce(new Error(privatePart));
  expect(await edit()).toMatch(/^Error: Identity change unconfirmed/);
});
test("ZeroTier copies clear identities, use free ports and check the returned row", async () => {
  const props = { ...destination, "copy-from": "*A" };
  for (const patch of [
    { disabled: false },
    { name: "" },
    { port: 65536 },
    { "route-distance": 256 },
    { identity: "untrusted" },
  ])
    expect(await addInstance({ ...props, ...patch })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  for (const result of ["0", "1", "*B", "1", "1"]) command.mockResolvedValueOnce(result);
  expect(await addInstance(props)).toContain("verified *B");
  expect(command.mock.calls[2]?.[0]).toContain('identity="" port=0 copy-from=*A');
  expect(command.mock.calls[4]?.[0]).toContain(
    'where .id=*B and disabled=yes and name=offline and port>0 and !identity.public and identity=""',
  );
  for (const result of ["0", "1", "*C", "1", "0"]) command.mockResolvedValueOnce(result);
  expect(await addInstance({ ...props, port: 24002 })).toContain("unconfirmed");
  expect(command.mock.calls.at(-1)?.[0]).toContain("port=24002");
});
test("ZeroTier restore credentials stay out of public hints, preview, memory and logs", async () => {
  const { auditArguments, redactAuditText } = await import("../src/observability/event");
  const { redactSecrets } = await import("../src/utils/redact-secrets");
  const { assertMemorySafe } = await import("../src/memory/knowledge");
  for (const operation of ["add", "set"]) {
    const meta = JSON.parse(
      z
        .string()
        .parse(await run("describe_routeros_fields", { menu, operation, field: "identity" })),
    );
    expect(meta.fields).toMatchObject([{ sensitive: true, input_key: "zerotier_identity_secret" }]);
  }
  expect(await addInstance({ name: "active" }, credential)).toMatch(/^Error/);
  expect(
    await addInstance(destination, {
      ...credential,
      menu: "/ip/socksify",
      confirm_menu: "/ip/socksify",
    }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  for (const result of ["0", "*B", "1", "1"]) command.mockResolvedValueOnce(result);
  expect(await addInstance({ ...destination, port: "0" }, credential)).toContain("verified *B");
  const write = command.mock.calls[1]![0];
  expect(write).toContain(privatePart);
  expect(command.mock.calls.at(-1)?.[0]).toContain(publicId);
  expect(redactSecrets(write)).not.toContain(privatePart);
  expect(redactSecrets(`identity=${publicId}`)).toContain(publicId);
  expect(
    redactAuditText(JSON.stringify({ identity: credential.zerotier_identity_secret })),
  ).not.toContain(privatePart);
  expect(JSON.stringify(auditArguments("add_routeros_item", credential, false))).not.toContain(
    privatePart,
  );
  expect(() => assertMemorySafe(write)).toThrow("credential vault");
  command.mockResolvedValueOnce("0").mockRejectedValueOnce(new Error(privatePart));
  expect(await addInstance(destination, credential)).toMatch(
    /^Error: ZeroTier creation unconfirmed/,
  );
});
test("Controller settings accept RouterOS uint32 limits and clear existing ranges and routes explicitly", async () => {
  const manage = (fields: Record<string, unknown>) =>
    run("manage_zerotier_controller", { action: "set", confirm: true, id: "*1", ...fields });
  for (const invalid of [
    { mtu: 4294967296 },
    { multicast_limit: 4294967296 },
    { routes: "192.0.2.0/24@fd00::1" },
    { ip_range: "fd00::1" },
    { ip6_range: "192.0.2.1" },
  ])
    await expect(manage(invalid)).rejects.toThrow();
  await expect(
    run("update_zerotier_instance", { backup_priorities: "ether1:4294967296" }),
  ).rejects.toThrow();
  await expect(
    run("update_zerotier_interface", { name: "overlay", arp_timeout: "123ms" }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  await manage({
    mtu: 65536,
    multicast_limit: 4294967295,
    ip_range: "",
    ip6_range: "",
    routes: "",
  });
  const write = command.mock.calls[1]?.[0];
  for (const field of [
    "mtu=65536",
    "multicast-limit=4294967295",
    'ip-range=""',
    'ip6-range=""',
    'routes=""',
  ])
    expect(write).toContain(field);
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
    .mockResolvedValueOnce("*B;*C")
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await run("manage_zerotier_member", input)).toMatch(/^Error/);
  expect(await run("manage_zerotier_member", input)).toContain("verified");
  expect(command.mock.calls[1]?.[0]).toBe(
    ":put [/zerotier controller member find where network=[/zerotier controller find where network=abcdef0123456789] and zt-address=0123456789]",
  );
  expect(command.mock.calls[2]?.[0]).toBe(
    "/zerotier controller member set numbers=*B authorized=no",
  );
  expect(command.mock.calls[3]?.[0]).toContain("and .id=*B and authorized=no");
});

test.each([
  [
    "manage_zerotier_controller",
    { action: "add", name: "lan", network: "1234567890abcdef", private: true },
  ],
  [
    "manage_zerotier_peer_hint",
    { action: "add", identity: "1234567890:0:abcd", addresses: "192.0.2.1/9993" },
  ],
  ["add_zerotier_interface", { network: "1234567890abcdef", name: "zt-lab" }],
] as const)("%s copies only from an existing ID into a disabled row", async (name, args) => {
  const input = { ...args, instance: "zt1", confirm: true, copy_from: "*B", disabled: true };
  expect(await run(name, { ...input, disabled: false })).toContain("disabled=true");
  if (name === "manage_zerotier_controller") {
    expect(await run(name, { ...input, private: false })).toContain("private");
    expect(await run(name, { ...input, network: undefined })).toContain("network ID");
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run(name, input)).toContain("missing");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(await run(name, input)).toMatch(/verified/i);
  const add = command.mock.calls[2][0];
  expect(add).toContain("copy-from=*B");
  expect(add).toContain("disabled=yes");
  expect(add).not.toContain("allow-managed=yes");
});

test("ZeroTier interface creation requires a 16-digit hex network and defaults to managed routes", async () => {
  const input = { name: "zt-lab", network: "1234567890abcdef" };
  await expect(run("add_zerotier_interface", { ...input, network: "other" })).rejects.toThrow();
  command.mockResolvedValueOnce("").mockResolvedValueOnce("name=zt-lab");
  await run("add_zerotier_interface", input);
  expect(command.mock.calls[0][0]).toContain("allow-managed=yes");
});

test("moving members verifies the original identity, privileges, assignments and replacement", async () => {
  const input = {
    action: "set",
    id: "*A",
    network: "office",
    zt_address: "0123456789",
    new_network: "lab",
    new_zt_address: "AC01234567",
    disabled: true,
    confirm: true,
  };
  const edit = (changes: Record<string, unknown> = {}) =>
    run("manage_zerotier_membership", { ...input, ...changes });
  for (const change of [
    { action: "add" },
    { disabled: false },
    { bridge: true },
    { clear_ip_address: true, ip_address: "192.0.2.1" },
  ])
    expect(await edit(change)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  const before = {
    ".id": "*A",
    network: "office",
    "zt-address": input.zt_address,
    disabled: true,
    authorized: false,
    bridge: false,
    "ip-address": ["192.0.2.1"],
  };
  const after = { ...before, network: "lab", "zt-address": "ac01234567", "ip-address": [] };
  const rows = (obj: Record<string, unknown>) => JSON.stringify([obj]);
  for (const change of [
    { disabled: false },
    { authorized: true },
    { authorized: undefined },
    { network: "changed" },
    {},
  ]) {
    command.mockResolvedValueOnce(rows({ ...before, ...change }));
    expect(await edit()).toMatch(/^Error:/);
  }
  expect(command).toHaveBeenCalledTimes(5);
  command.mockClear().mockResolvedValueOnce(rows(before)).mockResolvedValueOnce(rows(after));
  expect(await edit({ clear_ip_address: true })).toContain("already present");
  expect(command.mock.calls[1][0]).toContain("zt-address~");
  expect(command.mock.calls[1][0]).toContain("[aA][cC]01234567");
  for (const saved of [
    before,
    { ...after, bridge: true },
    { ...after, authorized: true },
    { ...after, "ip-address": ["192.0.2.1"] },
    after,
  ]) {
    command
      .mockClear()
      .mockResolvedValueOnce(rows(before))
      .mockResolvedValueOnce("[]")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(rows(saved));
    expect(await edit({ clear_ip_address: true })).toContain(
      saved === after ? "presence" : "unconfirmed",
    );
    expect(command.mock.calls[2][0]).toContain(
      'set numbers=*A network=lab zt-address=AC01234567 authorized=no ip-address="" bridge=no disabled=yes',
    );
  }
});

test("both peer hint writers accept public identities and IP/port lists only", async () => {
  const menu = "/zerotier/peer/hint";
  const edit = (properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, properties, id: "*A", confirm_target: `${menu} *A` });
  for (const invalid of [
    { identity: "0123456789:0:abcd:private" },
    { instance: " " },
    ...["192.0.2.1", "::1/0", "::1/65536", "::1/12/1", "192.0.2.1/7,bad/8"].map((addresses) => ({
      addresses,
    })),
  ]) {
    expect(await edit(invalid)).toMatch(/^Error:/);
    await expect(
      run("manage_zerotier_peer_hint", { action: "set", confirm: true, id: "*A", ...invalid }),
    ).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
  const properties = {
    instance: "zt1",
    identity: "0123456789:0:abcd",
    addresses: "192.0.2.1/9993,2001:db8::1/9993",
  };
  for (const count of ["0", "1"]) {
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(count);
    expect(await edit(properties)).toContain(count === "1" ? "verified" : "unconfirmed");
    for (const [cmd] of command.mock.calls.slice(1)) {
      expect(cmd).toContain("instance=zt1");
      expect(cmd).toContain("identity=0123456789:0:abcd");
      expect(cmd).toContain("192.0.2.1/9993,2001:db8::1/9993");
    }
  }
});

test("ZeroTier member copies check the network and IPs and never inherit authorization", async () => {
  const tool = "manage_zerotier_membership";
  const input = {
    action: "add",
    network: "office",
    zt_address: "0123456789",
    copy_from: "*C",
    disabled: true,
    confirm: true,
  };
  const source = { ".id": "*C", network: "office", "ip-address": ["2001:db8::1", "192.0.2.10"] };
  expect(await run(tool, { ...input, action: "set", id: "*D" })).toContain("only on add");
  expect(await run(tool, { ...input, confirm: false })).toContain("copy-from");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce(JSON.stringify([{ ...source, network: "other" }]));
  expect(await run(tool, input)).toContain("same network");
  for (const ip_address of [undefined, "2001:db8:0::1", ["192.0.2.10", "192.0.2.11"]]) {
    command.mockResolvedValueOnce(JSON.stringify([source]));
    expect(await run(tool, { ...input, ip_address })).toContain("different member IP");
  }
  expect(command).toHaveBeenCalledTimes(4);
  command
    .mockResolvedValueOnce(JSON.stringify([source]))
    .mockResolvedValueOnce("[]")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce('[{".id":"*F","authorized":false}]');
  expect(await run(tool, { ...input, ip_address: "192.0.2.20" })).toContain("presence");
  const add = command.mock.calls[6][0];
  for (const field of [
    "copy-from=*C",
    "authorized=no",
    "bridge=no",
    "disabled=yes",
    "ip-address=192.0.2.20",
  ])
    expect(add).toContain(field);
});

import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { auditArguments } from "../src/observability/event";
import { formatLogMessage } from "../src/logger";
import { redactSecrets } from "../src/utils/redact-secrets";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ros = vi.hoisted(() => ({ major: 7, minor: 17, patch: 2 }));
vi.mock("../src/core/capability-cache", () => ({
  getCapabilities: async () => ({ version: ros }),
}));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => {
  ros.major = 7;
  ros.minor = 17;
  command.mockReset();
});

test.each([0, 254])(
  "RIP accepts key ID %i when creating or editing a disabled key",
  async (key_id) => {
    const menu = "/routing/rip/keys";
    const request = (id: number) =>
      run("provision_routeros_credential", {
        target: { kind: "rip", chain: "lab", key_id: id },
        secret: "test-secret",
        confirm_menu: menu,
      });
    await expect(request(255)).rejects.toThrow();
    const edit = (properties: Record<string, unknown>) =>
      run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties });
    expect(await edit({ "key-id": 255 })).toMatch(/^Error:/);
    expect(await edit({ chain: "team", disabled: false })).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
    expect(await edit({ chain: "team" })).toContain("Duplicate");
    expect(command.mock.calls[1]?.[0]).toContain(
      "chain=team and key-id=[/routing rip keys get number=*A value-name=key-id]",
    );
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    expect(await edit({ "key-id": key_id })).toContain("verified");
    expect(command.mock.calls[1]?.[0]).toContain(
      `chain=[/routing rip keys get number=*A value-name=chain] and key-id=${key_id}`,
    );
    expect(command.mock.calls[2]?.[0]).toContain(` key-id=${key_id}`);
    expect(command.mock.calls[3]?.[0]).toContain(`and disabled=yes and key-id=${key_id}`);
    command.mockClear().mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
    await request(key_id);
    expect(command.mock.calls[0]?.[0]).toContain(` key-id=${key_id} `);
  },
);
test("Wi-Fi passphrase group edits require a disabled record and verified group", async () => {
  const menu = "/interface/wifi/security/multi-passphrase";
  const edit = (group: string) =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { group },
    });
  expect(await edit(" ")).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await edit("team")).toContain("Expected a disabled");
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(await edit("team")).toContain("unconfirmed");
  expect(command.mock.calls[2]?.[0]).toContain("disabled=yes and group=team");
});

test.each([
  [
    {
      kind: "wifi",
      group: "team",
      expires: "2030-01-03 02:35:10",
      isolation: false,
      vlan_id: 4095,
      comment: "lab",
    },
    "/interface/wifi/security/multi-passphrase",
    '/interface wifi security multi-passphrase add group=team disabled=yes vlan-id=4095 expires="2030-01-03 02:35:10" isolation=no comment=lab passphrase=test-secret',
  ],
  [
    { kind: "wifi", group: "lab", vlan_id: "none" },
    "/interface/wifi/security/multi-passphrase",
    "/interface wifi security multi-passphrase add group=lab disabled=yes vlan-id=none passphrase=test-secret",
  ],
  [
    {
      kind: "rip",
      chain: "lab",
      key_id: 3,
      valid_from: "2028-01-01 09:00:00",
      valid_till: "2030-01-03 02:35:10",
    },
    "/routing/rip/keys",
    '/routing rip keys add chain=lab key-id=3 disabled=yes valid-from="2028-01-01 09:00:00" valid-till="2030-01-03 02:35:10" key=test-secret',
  ],
  [
    { kind: "smb", name: "lab", read_only: false, comment: "lab" },
    "/ip/smb/users",
    "/ip smb users add name=lab disabled=yes read-only=no comment=lab password=test-secret",
  ],
  [
    { kind: "socks", name: "lab", only_one: false, rate_limit: "64000" },
    "/ip/socks/users",
    "/ip socks users add name=lab disabled=yes only-one=no rate-limit=64000 password=test-secret",
  ],
  [
    { kind: "l2tp", address: "192.0.2.1/32", comment: "lab" },
    "/ppp/l2tp-secret",
    "/ppp l2tp-secret add address=192.0.2.1/32 comment=lab secret=test-secret",
  ],
  [
    { kind: "ipsec", peer: "test", id: "office-fixture-1" },
    "/ip/ipsec/key/psk",
    `/ip ipsec key psk add peer=test id=office-fixture-1 key=${"ab".repeat(128)}`,
  ],
  [
    { kind: "ntp", key_id: 1 },
    "/system/ntp/key",
    "/system ntp key add key-id=1 key-val=test-secret",
  ],
  [
    { kind: "rip", chain: "test", key_id: 2 },
    "/routing/rip/keys",
    "/routing rip keys add chain=test key-id=2 disabled=yes key=test-secret",
  ],
  [
    { kind: "l2tp", address: "192.0.2.1/32" },
    "/ppp/l2tp-secret",
    "/ppp l2tp-secret add address=192.0.2.1/32 secret=test-secret",
  ],
  [
    { kind: "wifi", group: "team" },
    "/interface/wifi/security/multi-passphrase",
    "/interface wifi security multi-passphrase add group=team disabled=yes passphrase=test-secret",
  ],
  [
    { kind: "smb", name: "alice" },
    "/ip/smb/users",
    "/ip smb users add name=alice disabled=yes read-only=yes password=test-secret",
  ],
  [
    { kind: "socks", name: "office" },
    "/ip/socks/users",
    "/ip socks users add name=office disabled=yes only-one=yes password=test-secret",
  ],
  [
    { kind: "package_source", address: "192.0.2.1", user: "sync" },
    "/system/package/local-update/update-package-source",
    "/system package local-update update-package-source add address=192.0.2.1 user=sync password=test-secret",
  ],
  [
    { kind: "package_source", address: "2001:db8::1", user: "sync" },
    "/system/package/local-update/update-package-source",
    "/system package local-update update-package-source add address=2001:db8::1 user=sync password=test-secret",
  ],
  [
    { kind: "l2tp", address: "192.0.2.2" },
    "/ppp/l2tp-secret",
    "/ppp l2tp-secret add address=192.0.2.2 secret=test-secret",
  ],
] as const)(
  "provisioning %j checks only the ID and discards secret output",
  async (target, confirm_menu, expected) => {
    const input = {
      target,
      confirm_menu,
      secret: target.kind === "ipsec" ? "ab".repeat(128) : "test-secret",
    };
    expect(await run("provision_routeros_credential", { ...input, confirm_menu: "wrong" })).toMatch(
      /^Error/,
    );
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
    if (target.kind === "socks" && "rate_limit" in target) command.mockResolvedValueOnce("1");
    command
      .mockResolvedValueOnce(`failure: ${input.secret}`)
      .mockRejectedValueOnce(new Error(input.secret));
    expect(await run("provision_routeros_credential", input)).toContain(
      "Verified credential record *F",
    );
    expect(command.mock.calls[0]?.[0]).toBe(`:put [${expected}]`);
    for (let i = 0; i < 2; i++) {
      const result = await run("provision_routeros_credential", input);
      expect(result).toMatch(/^Error/);
      expect(result).not.toContain(input.secret);
    }
  },
);
test.each([
  [
    { kind: "ipsec", peer: "test", id: "office-fixture-1" },
    "/ip/ipsec/key/psk",
    "peer=test and id=office-fixture-1",
    "key",
  ],
  [{ kind: "ntp", key_id: 1 }, "/system/ntp/key", "key-id=1", "key-val"],
  [{ kind: "rip", chain: "lab", key_id: 2 }, "/routing/rip/keys", "chain=lab and key-id=2", "key"],
  [{ kind: "smb", name: "user" }, "/ip/smb/users", "name=user", "password"],
  [{ kind: "socks", name: "user" }, "/ip/socks/users", "name=user", "password"],
  [
    { kind: "package_source", address: "192.0.2.1", user: "sync" },
    "/system/package/local-update/update-package-source",
    "address=192.0.2.1",
    "password",
  ],
] as const)(
  "checks the source and destination before copying %j with a replacement credential",
  async (target, confirm_menu, destination, field) => {
    const secret = target.kind === "ipsec" ? "ab".repeat(128) : "test-secret";
    const copy = () =>
      run("provision_routeros_credential", {
        target: { ...target, copy_from: "*A" },
        confirm_menu,
        secret,
      });
    command.mockResolvedValueOnce("0").mockResolvedValueOnce("1").mockResolvedValueOnce("1");
    expect(await copy()).toMatch(/source missing/);
    expect(await copy()).toMatch(/destination in use/);
    expect(command).toHaveBeenCalledTimes(3);
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1");
    expect(await copy()).toContain("Verified credential record *F");
    const path = `/${confirm_menu.slice(1).replaceAll("/", " ")}`;
    expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
      `${path} print count-only where .id=*A`,
      `${path} print count-only where ${destination}`,
      expect.stringContaining(` copy-from=*A ${field}=${secret}]`),
      `${path} print count-only where .id=*F`,
    ]);
  },
);
test("rejects invalid IPsec IDs, short or malformed hexadecimal keys and oversized SOCKS passwords", async () => {
  const input = {
    target: { kind: "ipsec", peer: "test", id: "office-fixture-1" },
    confirm_menu: "/ip/ipsec/key/psk",
  };
  for (const secret of ["ab".repeat(127), "a".repeat(257), "zz".repeat(128)])
    expect(await run("provision_routeros_credential", { ...input, secret })).toMatch(/^Error/);
  await expect(
    run("provision_routeros_credential", {
      ...input,
      target: { ...input.target, id: "short" },
      secret: "ab".repeat(128),
    }),
  ).rejects.toThrow();
  expect(
    await run("provision_routeros_credential", {
      target: { kind: "socks", name: "test" },
      confirm_menu: "/ip/socks/users",
      secret: "é".repeat(128),
    }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});
test("rejects cross-service fields and wrong secret lengths", async () => {
  const input = {
    target: { kind: "wifi", group: "lab" },
    secret: "x",
    confirm_menu: "/interface/wifi/security/multi-passphrase",
  };
  expect(await run("provision_routeros_credential", input)).toMatch(/^Error/);
  await expect(
    run("provision_routeros_credential", { ...input, target: { ...input.target, peer: "x" } }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  const { auditArguments } = await import("../src/observability/event");
  for (const broad of [true, false]) {
    const audited = auditArguments(
      "provision_routeros_credential",
      { ...input, secret: "test-secret" },
      broad,
    );
    expect(JSON.stringify(audited)).not.toContain("test-secret");
  }
});

test.each(["/ip/dns/adlist/add", "/certificate/crl/add", "/certificate/crl/set"])(
  "list source %s enforces HTTPS and scope",
  async (action) => {
    const editing = action.endsWith("/set");
    const id = editing ? "*B" : undefined;
    const input = {
      action,
      id,
      confirm_target: `${action} example.org${editing ? " *B" : ""}`,
      url: "https://example.org/list",
    };
    for (const url of [
      "http://example.org/list",
      "https://u:p@example.org/",
      "https://example.org/?token=x",
    ])
      expect(await run("configure_routeros_list_source", { ...input, url })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce(editing ? "1" : "0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    expect(await run("configure_routeros_list_source", input)).toContain("verified");
    if (action.startsWith("/ip/"))
      expect(command.mock.calls[1]?.[0]).toContain("ssl-verify=yes disabled=yes");
    if (editing) expect(command.mock.calls[1]?.[0]).toContain("numbers=*B");
  },
);

test("file adlists verify source, duplicates and disabled state without fetching a URL", async () => {
  const action = "/ip/dns/adlist/add",
    file = "flash/my list.txt",
    input = { action, file, comment: "guest", confirm_target: `${action} ${file}` };
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await run("configure_routeros_list_source", input)).toContain("verified");
  expect(command.mock.calls.map(([c]) => c)).toEqual([
    '/file print count-only where name="flash/my list.txt" and type!=directory and type!=disk',
    '/ip dns adlist print count-only where file="flash/my list.txt"',
    '/ip dns adlist add file="flash/my list.txt" disabled=yes comment=guest',
    '/ip dns adlist print count-only where file="flash/my list.txt" and disabled=yes',
  ]);
});
test("adlist edits require a unique source and a disabled same-kind target", async () => {
  const action = "/ip/dns/adlist/set",
    url = "https://example.org/lists/ad",
    id = "*A",
    input = { action, id, url, confirm_target: `${action} example.org ${id}` };
  const change = () => run("configure_routeros_list_source", input);
  command.mockResolvedValueOnce("1");
  expect(await change()).toContain("Duplicate");
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0]?.[0]).toContain('and .id!="*A"');
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("skipped");
  expect(await change()).toContain("same source type");
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("changed").mockResolvedValueOnce("1");
  expect(await change()).toContain("verified");
  expect(command.mock.calls[4]?.[0]).toContain("find where .id=*A and disabled=yes and !file");
  expect(command.mock.calls[4]?.[0]).toContain("ssl-verify=yes disabled=yes");
  expect(command.mock.calls[5]?.[0]).toContain("disabled=yes and .id=*A");
});
test("adlist source errors do not reach writes", async () => {
  const action = "/ip/dns/adlist/add",
    file = "list.txt",
    confirm_target = `${action} ${file}`;
  const submit = (data: Record<string, unknown>) =>
    run("configure_routeros_list_source", { action, confirm_target, ...data });
  for (const data of [
    {},
    { file, url: "https://example.org/" },
    { file, action: "/certificate/crl/add" },
    { file, id: "*A" },
    { file, confirm_target: "other" },
  ])
    expect(await submit(data)).toMatch(/^Error:/);
  for (const bad of ["../list", "dir//file", "/etc/list", "ftp://server/list", "x\ny", "a\\b"])
    await expect(submit({ file: bad })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await submit({ file })).toContain("existing adlist file");
  expect(command).toHaveBeenCalledTimes(1);
});
test("app setup bypasses interactive prompts and reads back the three settings", async () => {
  const input = {
    request: { action: "setup", disk: "usb1", bridge: "lan", router_ip: "192.0.2.1" },
  };
  expect(await run("prepare_routeros_app", input)).toContain("Preview");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("4:usb1,3:lan,9:192.0.2.1,");
  expect(
    await run("prepare_routeros_app", { ...input, confirm_target: "setup usb1 lan 192.0.2.1" }),
  ).toContain("verified");
  expect(command.mock.calls[2]?.[0]).toBe(
    "/app settings set disk=usb1 lan-bridge=lan router-ip=192.0.2.1",
  );
});
test("app setup maps wizard prompts to settings without running the wizard", async () => {
  const { bindings } = await import("../src/tools/operations/coverage");
  const { cliToolForQuery } = await import("../src/core/tool-search");
  expect(cliToolForQuery("/app/setup")).toBe("prepare_routeros_app");
  expect(bindings("/app/setup", [])).toEqual([
    { path: "/app/setup", tool: "prepare_routeros_app", source: "dedicated", fields: [] },
  ]);
  const input = { menu: "/app", operation: "setup" };
  const describe = (args: Record<string, unknown>) =>
    run("describe_routeros_fields", { ...input, ...args });
  const result = JSON.parse(z.string().parse(await describe({})));
  expect(result.setup).toMatchObject({
    tool: "prepare_routeros_app",
    fixed_arguments: { request: { action: "setup" } },
  });
  expect(result.fields.map((f: { input_key: string }) => f.input_key)).toEqual([
    "request.disk",
    "request.bridge",
    "request.router_ip",
  ]);
  expect(await describe({ menu: "/app/settings" })).toMatch(/^Error/);
  expect(await describe({ field: "app-store-urls" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("self set cmd\nchild router-ip arg")
    .mockResolvedValueOnce("bad command name app");
  const live = JSON.parse(z.string().parse(await describe({ live: true, field: "router-ip-alt" })));
  expect(live.fields).toEqual([
    {
      name: "router-ip-alt",
      input_key: "request.router_ip",
      setting: "router-ip",
      advertised: true,
    },
  ]);
  expect(await describe({ live: true })).toMatch(/^Error/);
  expect(
    command.mock.calls.every(
      ([c]) => c.startsWith("/console inspect") && c.includes("app,settings,set"),
    ),
  ).toBe(true);
});

test("app auto address removes only the override and requires a suitable disk", async () => {
  const request = { action: "setup", disk: "usb1", bridge: "lan", router_ip: "auto" };
  const apply = (confirm_target?: string) =>
    run("prepare_routeros_app", { request, confirm_target });
  const target = "setup usb1 lan auto";
  expect(await apply()).toContain("assumed-router-ip");
  expect(await apply("setup usb1 lan 192.0.2.1")).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await apply(target)).toContain("ext4");
  expect(command.mock.calls[0]?.[0]).toContain("mounted=yes and (fs=ext4 or fs=btrfs or fs=xfs)");
  expect(command).toHaveBeenCalledTimes(1);
  for (const [saved, ok] of [
    ["4:usb1,3:lan,0:,", true],
    ["4:usb1,3:lan,9:192.0.2.1,", false],
    ["4:usb1,3:lan,", false],
    ["4:usb2,3:lan,0:,", false],
  ] as const) {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(saved);
    expect(await apply(target)).toContain(ok ? "verified" : "unconfirmed");
    expect(command.mock.calls.at(-2)?.[0]).toBe(
      "/app settings set disk=usb1 lan-bridge=lan !router-ip",
    );
    expect(command.mock.calls.at(-1)?.[0]).toContain('{"disk";"lan-bridge";"router-ip"}');
  }
  command.mockResolvedValueOnce("").mockResolvedValueOnce("4:none,4:none,0:,");
  expect(
    await run("prepare_routeros_app", {
      request: { ...request, disk: "none", bridge: "none" },
      confirm_target: "setup none none auto",
    }),
  ).toContain("verified");
});

test("app settings verify unset and preserve unrelated sources", async () => {
  const menu = "/app/settings";
  const unset = ["router-ip", "media-path", "download-path", "lan-bridge"];
  const apply = (properties?: Record<string, unknown>) =>
    run("configure_routeros_settings", { menu, confirm_menu: menu, unset, properties });
  for (const properties of [{ "router-ip": "192.0.2.1" }, { "app-store-urls": "" }]) {
    expect(await apply(properties)).toMatch(/^Error/);
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("").mockResolvedValueOnce("4:usb1,0:,0:,0:,0:,");
  expect(await apply()).toContain("verified");
  expect(command.mock.calls[0]?.[0]).toBe(
    "/app settings set !router-ip !media-path !download-path !lan-bridge",
  );
  expect(command.mock.calls[1]?.[0]).not.toMatch(/app-store-urls|registry-mirrors/);
  command.mockResolvedValueOnce("").mockResolvedValueOnce("4:usb1,0:,0:,0:,3:lan,");
  expect(await apply()).toContain("unconfirmed");
  command.mockRejectedValueOnce(new Error("private"));
  expect(await apply()).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(5);
});

test("native app generation only creates a disabled single service", async () => {
  const request = { action: "add", name: "site", image: "example/site:1" };
  await expect(
    run("prepare_routeros_app", { request: { ...request, image: "bad\\n  command: x" } }),
  ).rejects.toThrow();
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(
    await run("prepare_routeros_app", { request, confirm_target: "add site example/site:1" }),
  ).toContain("verified");
  expect(command.mock.calls[1]?.[0]).toContain("services:");
  expect(command.mock.calls[1]?.[0]).toContain("disabled=yes auto-update=no");
  expect(command.mock.calls[1]?.[0]).not.toContain("\n");
});

test.each([
  [
    {
      menu: "/file/sync",
      user: "lab",
      password: "private",
      address: "192.0.2.1",
      local: "local",
      remote: "remote",
    },
    "mode=download",
  ],
  [
    {
      menu: "/port/remote-access",
      port: "serial0",
      local_address: "192.0.2.1",
      tcp_port: 5555,
      client: "192.0.2.2",
    },
    "protocol=raw tcp-port=5555 local-address=192.0.2.1 allowed-addresses=192.0.2.2/32",
  ],
  [
    {
      menu: "/snmp/community",
      name: "manager",
      manager: "192.0.2.1",
      authentication_password: "private-auth",
      encryption_password: "private-encrypt",
    },
    "write-access=no",
  ],
  [
    {
      menu: "/tool/netinstall",
      interface: "ether1",
      mac: "02:11:22:33:44:55",
      ip: "192.0.2.2",
      version: "7.25.3",
    },
    "auto-reboot=none install-once=yes keep-old-configuration=yes",
  ],
] as const)("staged service %j cannot be created enabled", async (request, expected) => {
  const input = { request, confirm_menu: request.menu };
  await expect(
    run("stage_routeros_service", { ...input, request: { ...request, disabled: false } }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  if (request.menu === "/tool/netinstall") command.mockResolvedValueOnce("1");
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce(request.menu === "/tool/netinstall" ? "" : "*B")
    .mockResolvedValueOnce("1");
  expect(await run("stage_routeros_service", input)).toContain("verified");
  expect(command.mock.calls.at(-2)?.[0]).toContain("add disabled=yes");
  expect(command.mock.calls.at(-2)?.[0]).toContain(expected);
  expect(command.mock.calls.at(-1)?.[0]).toContain("and disabled=yes");
});

test.each([
  ["add_radius_server", { address: "192.0.2.3", service: "login", secret: "lab-never-return" }],
  ["add_tftp_rule", { req_filename: "test", real_filename: "file" }],
] as const)("%s verifies the insertion point before and after add", async (name, args) => {
  const input = { ...args, disabled: true, place_before: "*A" };
  await expect(run(name, { ...input, place_before: "0" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run(name, input)).toContain("missing");
  expect(command).toHaveBeenCalledTimes(1);
  command
    .mockReset()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F\n*A");
  const output = await run(name, input);
  expect(output).toContain("was applied");
  expect(output).not.toContain("lab-never-return");
  expect(command.mock.calls[1][0]).toContain("place-before=*A]");
});

test.each([
  [18, "name"],
  [19, "name"],
  [20, "list"],
  [21, "list"],
] as const)("container env settings follow RouterOS 7.%s", async (minor, field) => {
  ros.minor = minor;
  const input = { list: "lab", key: "LANG", value: "test" };
  if (minor < 21) {
    expect(await run("add_container_env", { ...input, disabled: false })).toContain("7.21");
    expect(
      await run("update_container_env", { ...input, confirm: true, disabled: true }),
    ).toContain("7.21");
    expect(command).not.toHaveBeenCalled();
  }
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  await run("list_container_envs", { list_filter: "lab" });
  expect(command.mock.calls[0]?.[0]).toContain(
    `proplist=${field},key${minor >= 21 ? ",disabled" : ""} where ${field}=lab`,
  );
  await run("add_container_env", { ...input, disabled: minor >= 21 ? true : undefined });
  expect(command.mock.calls[2]?.[0]).toBe(
    `/container envs add ${field}=lab key=LANG value=test${minor >= 21 ? " disabled=yes" : ""}`,
  );
  expect(command.mock.calls[3]?.[0]).toContain(
    `${field}=lab and key=LANG${minor >= 21 ? " and disabled=yes" : ""}`,
  );
});

test("RADIUS creation does not echo the shared secret on failure", async () => {
  const input = {
    address: "192.0.2.3",
    service: "login",
    secret: "lab-never-return",
    disabled: true,
  };
  command.mockResolvedValueOnce("failure: lab-never-return");
  expect(await run("add_radius_server", input)).not.toContain(input.secret);
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error(input.secret));
  const output = await run("add_radius_server", { ...input, place_before: "*A" });
  expect(output).toContain("unconfirmed");
  expect(output).not.toContain(input.secret);
});

test.each([
  ["*F\n*A", "was applied"],
  ["", "Order unconfirmed"],
])("switch rule reports placement when order is %s", async (ids, message) => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("0 switch=switch1 ports=ether3 disabled=yes")
    .mockResolvedValueOnce(ids);
  expect(
    await run("add_switch_rule", {
      switch: "switch1",
      ports: "ether3",
      disabled: true,
      place_before: "*A",
    }),
  ).toContain(message);
  expect(command.mock.calls[1][0]).toContain("place-before=*A]");
});

test("Netinstall placement preserves disabled staging and verifies the returned ID", async () => {
  const menu = "/tool/netinstall";
  const input = {
    confirm_menu: menu,
    request: {
      menu,
      interface: "bridge1",
      ip: "192.0.2.149",
      version: "7.25.3",
      mac: "02:11:22:33:44:55",
      comment: "lab",
      extra_packages: ["container", "ups"],
      place_before: "*A",
    },
  };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0").mockResolvedValueOnce("0");
  expect(await run("stage_routeros_service", input)).toContain("Error");
  expect(command).toHaveBeenCalledTimes(3);
  command
    .mockReset()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F\n*A");
  expect(await run("stage_routeros_service", input)).toContain("was applied");
  expect(command.mock.calls[3][0]).toContain(":put [/tool netinstall add disabled=yes ");
  expect(command.mock.calls[3][0]).toContain(
    "extra-packages=container,ups comment=lab auto-reboot=none install-once=yes keep-old-configuration=yes place-before=*A]",
  );
  expect(command.mock.calls[4][0]).toContain(
    "mac-address=02:11:22:33:44:55 and disabled=yes and extra-packages=container,ups and interface=bridge1 and ip-range=192.0.2.149",
  );
  expect(command.mock.calls[4][0]).toContain("and .id=*F");
});

test("credential provisioning checks expiration, VLAN and RIP date order before creating records", async () => {
  for (const extra of [
    { vlan_id: 4096 },
    { vlan_id: -1 },
    { expires: "2027-02-29 12:00:00" },
    { expires: "2030-03-04 24:00:00" },
  ]) {
    await expect(
      run("provision_routeros_credential", {
        target: { kind: "wifi", group: "lab", ...extra },
        secret: "test-secret",
        confirm_menu: "/interface/wifi/security/multi-passphrase",
      }),
    ).rejects.toThrow();
  }
  expect(
    await run("provision_routeros_credential", {
      target: {
        kind: "rip",
        chain: "lab",
        key_id: 2,
        valid_from: "2030-01-01 00:00:00",
        valid_till: "2029-01-01 00:00:00",
      },
      secret: "test-secret",
      confirm_menu: "/routing/rip/keys",
    }),
  ).toContain("valid_till");
  expect(command).not.toHaveBeenCalled();
});

test.each([18, 25, 26])(
  "7.%i selects the supported serial dialect and checks the disabled single peer",
  async (minor) => {
    ros.minor = minor;
    const menu = "/port/remote-access",
      request = {
        menu,
        port: "serial1",
        local_address: "::1",
        client: "2001:0db8::8",
        ip_port: 5581,
        protocol: "rfc2217",
        channel: 0,
      };
    if (minor === 18)
      command.mockResolvedValueOnce("child ip-port arg\nchild remote-addresses arg");
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1");
    expect(await run("stage_routeros_service", { request, confirm_menu: menu })).toContain(
      "verified",
    );
    const calls = command.mock.calls.map(([cmd]) => cmd);
    expect(calls.at(-3)).toBe("/port remote-access print count-only where ip-port=5581");
    expect(calls.at(-2)).toContain(
      "add disabled=yes port=serial1 channel=0 protocol=rfc2217 ip-port=5581 local-address=::1 remote-addresses=2001:db8::8/128",
    );
    expect(calls.at(-1)).toContain(
      "ip-port=5581 and disabled=yes and .id=*F and port=serial1 and protocol=rfc2217 and remote-addresses=2001:db8::8/128 and local-address=::1 and channel=0",
    );
  },
);
test("app sources preserve ordered lists, clear overrides and verify without returning stored URLs", async () => {
  const menu = "/app/settings";
  const edit = (properties: Record<string, unknown>) =>
    run("configure_routeros_settings", { menu, confirm_menu: menu, properties });
  const urls = "https://store.example.com/apps.yaml,https://store.example.com/more.yaml";
  const mirrors = "docker.io:mirror.example.com,ghcr.io:backup.example.com:5443";
  const available = "child app-store-urls arg\nchild registry-mirrors arg";
  const discovery = JSON.parse(
    z.string().parse(
      await run("describe_routeros_fields", {
        menu,
        operation: "edit",
        field: "registry-mirrors",
      }),
    ),
  );
  expect(discovery.fields).toMatchObject([
    {
      type: "string",
      name: "registry-mirrors",
      input_hint: expect.stringContaining("*:mirror.example.com"),
    },
  ]);
  for (const value of [
    false,
    3,
    "http://host.invalid/file",
    "https://user:pass@store.invalid/",
    "https://host.invalid/?key=pass",
    "https://host.invalid/a#secret",
    "https://a.invalid,https://A.invalid/",
    "https://host.invalid,",
    " https://host.invalid/",
    "https://host.invalid:0/",
  ])
    expect(await edit({ "app-store-urls": value })).toMatch(/^Error:/);
  for (const value of [
    "*:mirror:0",
    "*:mirror:65536",
    "*:first,*:second",
    "repo:target,REPO:example.com",
    "docker.io:https://mirror.example.com",
    "registry:mirror:3:4",
    "registry:account@host",
    "*:",
    "x:y,",
  ])
    expect(await edit({ "registry-mirrors": value })).toMatch(/^Error:/);
  expect(await edit({ "auto-update": true, "app-store-urls": urls })).toContain("before enabling");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("child disk arg");
  expect(await edit({ "registry-mirrors": mirrors })).toContain("support");
  command.mockClear().mockResolvedValueOnce(available).mockResolvedValueOnce("true");
  expect(await edit({ "registry-mirrors": mirrors })).toContain("disable automatic");
  expect(command).toHaveBeenCalledTimes(2);
  for (const answer of ["true", "false"]) {
    command
      .mockClear()
      .mockResolvedValueOnce(available)
      .mockResolvedValueOnce("false")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(answer);
    expect(await edit({ "app-store-urls": urls, "registry-mirrors": mirrors })).toContain(
      answer === "true" ? "verified" : "unconfirmed",
    );
    const calls = command.mock.calls.map(([cmd]) => cmd);
    expect(calls[2]).toContain("/app settings set");
    for (const cmd of calls.slice(2)) {
      expect(cmd).toContain(urls);
      expect(cmd).toContain(mirrors);
    }
    expect(calls[3]).toContain(":toarray");
    expect(calls[3]).not.toContain("print");
  }
  command
    .mockClear()
    .mockResolvedValueOnce(available)
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("true");
  expect(
    await edit({ "auto-update": false, "app-store-urls": "", "registry-mirrors": "" }),
  ).toContain("verified");
  expect(command.mock.calls[1][0]).toBe(
    '/app settings set auto-update=no app-store-urls="" registry-mirrors=""',
  );
  command
    .mockClear()
    .mockResolvedValueOnce(available)
    .mockRejectedValueOnce(new Error("private diagnostic"));
  expect(
    await edit({ "auto-update": false, "registry-mirrors": "*:mirror.example.com" }),
  ).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(2);
});
test("serial edits validate the disabled row, channel and unique port before verifying the stored peer", async () => {
  const menu = "/port/remote-access";
  const request = { menu, id: "*A", confirm_target: `${menu} *A` };
  const properties = {
    port: "serial0",
    channel: "0",
    protocol: "tcp-client",
    "local-address": "::1",
    "ip-port": 5234,
    "remote-addresses": "2001:0db8::8@4321",
    "log-file": "",
  };
  const edit = (changes: Record<string, unknown> = {}) =>
    run("edit_routeros_item", { ...request, properties: { ...properties, ...changes } });
  for (const changes of [
    { disabled: false },
    { channel: 4294967296 },
    { port: "" },
    { protocol: "raw" },
    { "ip-port": 0 },
    { "log-file": "session.log" },
    { "remote-addresses": "2001:db8::8" },
    { "remote-addresses": "::@12" },
    { "remote-addresses": "192.0.2.1@12" },
    { "remote-addresses": "::1@65536" },
    { protocol: "udp", "remote-addresses": "2001:db8::8/64" },
  ])
    expect(await edit(changes)).toMatch(/^Error:/);
  expect(await edit()).toContain("requires ip-port");
  expect(command).not.toHaveBeenCalled();
  ros.minor = 25;
  command.mockResolvedValueOnce("0");
  expect(await edit()).toContain("disabled serial");
  command.mockClear().mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await edit({ channel: 1 })).toContain("channel unavailable");
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1");
  expect(await edit()).toContain("Duplicate");
  expect(command.mock.calls[2]?.[0]).toContain('ip-port=5234 and .id!="*A"');
  for (const count of ["0", "1"]) {
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(count);
    expect(await edit()).toContain(count === "1" ? "verified" : "unconfirmed");
    expect(command.mock.calls[3]?.[0]).toContain("set numbers=*A");
    expect(command.mock.calls[4]?.[0]).toContain(".id=*A and disabled=yes");
    for (const [cmd] of command.mock.calls.slice(3)) {
      expect(cmd).toContain("remote-addresses=2001:db8::8@4321");
      expect(cmd).toContain('log-file=""');
    }
  }
  ros.minor = 18;
  command
    .mockClear()
    .mockResolvedValueOnce("child ip-port arg\nchild remote-addresses arg")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await edit({ protocol: "rfc2217", "remote-addresses": "2001:db8::9" })).toContain(
    "verified",
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain("remote-addresses=2001:db8::9/128");
});

test.each([6, 7])(
  "RouterOS %i legacy serial copies verify the saved peer and binding",
  async (major) => {
    ros.major = major;
    const menu = "/port/remote-access";
    const stage = (local_address: string) =>
      run("stage_routeros_service", {
        confirm_menu: menu,
        request: {
          menu,
          port: "serial0",
          local_address,
          client: "192.0.2.2",
          tcp_port: 1,
          copy_from: "*A",
        },
      });
    expect(await stage(major === 6 ? "192.0.2.1" : "unbound")).toContain("unbound");
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1");
    expect(await stage(major === 6 ? "unbound" : "192.0.2.1")).toContain("verified");
    const [, , [add], [check]] = command.mock.calls;
    expect(add).toContain('copy-from=*A log-file=""');
    expect(add).toContain("protocol=raw tcp-port=1");
    expect(check).toContain("disabled=yes and .id=*F");
    expect(check).toContain("allowed-addresses=192.0.2.2 and");
    for (const cmd of [add, check])
      expect(cmd.includes("local-address=192.0.2.1")).toBe(major === 7);
  },
);

test("serial logging needs a fresh file, approval and a disabled idle target at write time", async () => {
  const menu = "/port/remote-access";
  const confirm = { confirm_serial_logging: true };
  const edit = (file: string, target = menu) =>
    run("edit_routeros_item", {
      menu: target,
      id: "*A",
      confirm_target: `${target} *A`,
      properties: { "log-file": file },
      ...confirm,
    });
  for (const file of ["", "../trace.log", "trace.rsc", "/trace.txt"])
    expect(await edit(file)).toMatch(/^Error:/);
  expect(await edit("trace.log", "/file/sync")).toContain("confirm_serial_logging");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await edit("disk/trace.log")).toContain("directory");
  command.mockResolvedValueOnce("1");
  expect(await edit("trace.log")).toContain("exists");
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("1");
  expect(await edit("trace.log")).toContain("in use");
  expect(command.mock.calls.every(([cmd]) => cmd.includes("print count-only"))).toBe(true);
  for (const reply of ["skipped", ""]) {
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(reply);
    if (!reply) command.mockResolvedValueOnce("1");
    expect(await edit("disk/trace.log")).toContain(reply ? "rejected" : "verified");
    expect(command.mock.calls[2][0]).toContain('log-file=disk/trace.log and .id!="*A"');
    expect(command.mock.calls[4][0]).toContain(
      "[:len [/port remote-access find where .id=*A and disabled=yes and !active and !logging-active]]",
    );
    expect(command.mock.calls.at(-1)?.[0]).toContain("log-file=disk/trace.log");
  }
});

test("serial client copies clear logging and verify both ports on a disabled row", async () => {
  const menu = "/port/remote-access",
    request = {
      menu,
      port: "serial0",
      ip_port: 29911,
      client: "192.0.2.1",
      local_address: "192.0.2.2",
      protocol: "tcp-client",
      remote_port: 29912,
      copy_from: "*A",
    };
  const stage = (override = {}) =>
    run("stage_routeros_service", { confirm_menu: menu, request: { ...request, ...override } });
  expect(await stage()).toContain("modern remote-addresses");
  ros.minor = 25;
  expect(await stage({ remote_port: undefined })).toContain("requires remote_port");
  expect(await stage({ protocol: "udp" })).toContain("Omit it");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  expect(await stage()).toContain("Disabled service entry verified");
  expect(command.mock.calls[2]?.[0]).toContain(
    'add disabled=yes copy-from=*A log-file="" port=serial0 channel=0 protocol=tcp-client ip-port=29911',
  );
  expect(command.mock.calls[3]?.[0]).toContain("ip-port=29911 and disabled=yes and .id=*F");
  for (const [cmd] of command.mock.calls.slice(2)) {
    expect(cmd).toContain("192.0.2.1@29912");
    expect(cmd).toContain('log-file=""');
  }
  const log = { log_file: "new.txt" };
  command.mockClear();
  expect(await stage(log)).toContain("confirm_serial_logging");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("0");
  expect(await stage({ ...log, confirm_serial_logging: true })).toContain("unconfirmed");
  expect(command.mock.calls[4][0]).toContain("copy-from=*A log-file=new.txt");
  expect(command.mock.calls[5][0]).toContain("!active and !logging-active and log-file=new.txt");
});
test("modern serial defaults keep tcp_port as an input alias and report a mismatched client", async () => {
  ros.minor = 25;
  const menu = "/port/remote-access",
    request = {
      menu,
      port: "serial1",
      tcp_port: 5555,
      local_address: "192.0.2.1",
      client: "192.0.2.8",
    };
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("*B").mockResolvedValueOnce("0");
  expect(await run("stage_routeros_service", { request, confirm_menu: menu })).toContain(
    "unconfirmed",
  );
  expect(command.mock.calls[1]?.[0]).toContain(
    "protocol=tcp-server ip-port=5555 local-address=192.0.2.1 remote-addresses=192.0.2.8/32",
  );
  expect(command).toHaveBeenCalledTimes(3);
});
test("serial staging refuses ambiguous ports, wildcard clients and missing channels before any write", async () => {
  ros.minor = 25;
  const menu = "/port/remote-access",
    base = { menu, port: "serial1", local_address: "192.0.2.1", client: "192.0.2.8" };
  const stage = (extra: Record<string, unknown>) =>
    run("stage_routeros_service", { request: { ...base, ...extra }, confirm_menu: menu });
  for (const client of [
    "::",
    "0.0.0.0",
    "ff02::1",
    "::ffff:192.0.2.1",
    "224.0.0.1",
    "192.0.2.0/24",
  ])
    await expect(stage({ ip_port: 2222, client })).rejects.toThrow();
  for (const extra of [
    {},
    { ip_port: 2000, tcp_port: 2000 },
    { ip_port: 2000, client: "2001:db8::1" },
  ])
    expect(await stage(extra)).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await stage({ ip_port: 2222, channel: 1 })).toContain("unavailable");
  expect(await stage({ ip_port: 2222 })).toContain("Duplicate");
  expect(command).toHaveBeenCalledTimes(2);
});

test("SNMPv3 edits verify private read-only access and never read passwords", async () => {
  const menu = "/snmp/community",
    name = "edit_routeros_item";
  const properties = {
    "authentication-protocol": "SHA384",
    "encryption-protocol": "AES",
    name: "monitor",
    security: "private",
    "write-access": false,
  };
  const args = {
    menu,
    id: "*A",
    confirm_target: `${menu} *A`,
    authentication_password: "private-auth",
    encryption_password: "private-encrypt",
    properties,
  };
  const edit = (changes = {}, extra = {}) =>
    run(name, { ...args, properties: { ...properties, ...changes }, ...extra });
  const { auditArguments } = await import("../src/observability/event");
  expect(JSON.stringify(auditArguments(name, args, false))).not.toContain("private-");
  for (const bad of [
    { disabled: false },
    { security: "none" },
    { "write-access": true },
    { "authentication-protocol": "MD5" },
    { "encryption-protocol": "DES" },
    { name: "" },
    { addresses: "::/0" },
  ])
    expect(await edit(bad)).toMatch(/^Error:/);
  expect(await edit({}, { authentication_password: undefined })).toMatch(/^Error:/);
  expect(await edit({}, { encryption_password: args.authentication_password })).toContain(
    "distinct",
  );
  ros.minor = 25;
  expect(await edit({ "encryption-protocol": "AES256" })).toContain("7.26");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await edit()).toContain("private read-only");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockClear().mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("private-auth"));
  expect(await edit()).toBe("Error: Credential change unconfirmed. Verify state before retrying.");
  for (const count of ["0", "1"]) {
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(count);
    expect(await edit()).toContain(count === "1" ? "without reading" : "unconfirmed");
    const [pre, write, post] = command.mock.calls.map(([cmd]) => cmd);
    expect(pre).toContain(
      "where .id=*A and disabled=yes and !default and security=private and read-access=yes and write-access=no",
    );
    expect(write).toContain("set numbers=*A");
    expect(write).toContain(
      "authentication-password=private-auth encryption-password=private-encrypt",
    );
    expect(post).toContain(pre);
    expect(post).not.toContain("password");
    for (const expected of [
      "name=monitor",
      "authentication-protocol=SHA384",
      "encryption-protocol=AES",
      "security=private",
      "write-access=no",
    ]) {
      expect(write).toContain(expected);
      expect(post).toContain(expected);
    }
  }
});

test("SNMPv3 staging verifies one read-only private manager, excluded OIDs and both requested protocols", async () => {
  const request = {
    menu: "/snmp/community",
    name: "monitor",
    manager: "2001:0db8::8",
    authentication_protocol: "SHA384",
    encryption_protocol: "AES256",
    denied_oids: ["1.3.6.1.2.1.1.5", "1.3.6.1.2.1.1.6"],
    authentication_password: "private-auth",
    encryption_password: "private-encrypt",
  };
  const stage = (extra: Record<string, unknown> = {}) =>
    run("stage_routeros_service", {
      request: { ...request, ...extra },
      confirm_menu: request.menu,
    });
  ros.minor = 25;
  expect(await stage()).toContain("7.26");
  for (const extra of [
    { manager: "::" },
    { denied_oids: ["x;"] },
    { encryption_protocol: "DES" },
    { write_access: true },
  ])
    await expect(stage(extra)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  ros.minor = 26;
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(await stage()).toContain("verified");
  const check = command.mock.calls[2]![0];
  expect(check).toContain(
    "addresses=2001:db8::8/128 and security=private and authentication-protocol=SHA384 and encryption-protocol=AES256 and read-access=yes and write-access=no",
  );
  expect(check).toContain("denied-oids=1.3.6.1.2.1.1.5,1.3.6.1.2.1.1.6 and .id=*F");
  expect(check).not.toContain("private-");
  const { redactSecrets } = await import("../src/utils/redact-secrets");
  expect(redactSecrets(command.mock.calls[1]![0])).not.toContain("private-");
  expect(
    redactSecrets("authentication-password: private-auth\nencryption-password: private-encrypt"),
  ).not.toContain("private-");
});
test("file sync stages explicit upload to distinct peers and does not retry an uncertain create", async () => {
  const request = {
    menu: "/file/sync",
    user: "lab",
    password: "private-sync",
    local: "disk1/data.txt",
    remote: "archive/new/",
    address: ["192.0.2.10", "192.0.2.11"],
    mode: "upload",
  };
  const stage = (extra: Record<string, unknown> = {}) =>
    run("stage_routeros_service", {
      request: { ...request, ...extra },
      confirm_menu: request.menu,
    });
  for (const local of [
    "/",
    "../unsafe",
    "dir//bad",
    "folder/../a",
    "folder/auto.rsc",
    "boot.npk",
    "/absolute",
  ])
    await expect(stage({ local })).rejects.toThrow();
  expect(await stage({ address: ["::1", "0:0:0:0:0:0:0:1"] })).toContain("distinct");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("*F").mockResolvedValueOnce("0");
  expect(await stage()).toContain("unconfirmed");
  expect(command.mock.calls[1]?.[0]).toContain(
    "add disabled=yes mode=upload remote-address=192.0.2.10,192.0.2.11 local-path=disk1/data.txt remote-path=archive/new/",
  );
  expect(command.mock.calls[2]?.[0]).toContain(
    "and disabled=yes and mode=upload and remote-address=192.0.2.10,192.0.2.11 and remote-path=archive/new/ and user=lab and .id=*F",
  );
  command.mockResolvedValueOnce("0").mockRejectedValueOnce(new Error(request.password));
  expect(await stage()).not.toContain(request.password);
  expect(command).toHaveBeenCalledTimes(5);
});

test.each([
  ["add_smb_share", { name: "backup", directory: "usb1/docs" }],
  ["add_tftp_rule", { req_filename: "boot", real_filename: "disk1/boot" }],
] as const)("%s stages copies without defaulting inherited permissions", async (name, args) => {
  const input = { ...args, copy_from: "*B" };
  expect(await run(name, { ...input, disabled: false })).toContain("disabled");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(await run(name, input)).toContain("verified");
  expect(command.mock.calls[1][0]).toContain("disabled=yes copy-from=*B");
  expect(command.mock.calls[1][0]).not.toMatch(/read-only=|allow=/);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  await run(name, { ...input, read_only: false });
  expect(command.mock.calls[4][0]).toContain("read-only=no");
});

test("adlist copies guard the source kind in the add request and reject copy on set", async () => {
  const action = "/ip/dns/adlist/add",
    url = "https://example.org/new";
  const input = { action, url, copy_from: "*B", confirm_target: `${action} example.org *B` };
  const submit = (extra: Record<string, unknown> = {}) =>
    run("configure_routeros_list_source", { ...input, ...extra });
  expect(await submit({ confirm_target: `${action} example.org` })).toContain("Confirm");
  expect(
    await submit({
      action: "/ip/dns/adlist/set",
      id: "*B",
      confirm_target: "/ip/dns/adlist/set example.org *B",
    }),
  ).toContain("Confirm");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("skipped");
  expect(await submit()).toContain("same source type");
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("changed").mockResolvedValueOnce("1");
  expect(await submit()).toContain("verified");
  const add = command.mock.calls[3][0];
  expect(add).toContain("find where .id=*B and disabled=yes and !file");
  expect(add).toContain("adlist add copy-from=*B url=");
  expect(add).toContain("ssl-verify=yes disabled=yes");
  expect(command.mock.calls[4][0]).not.toContain(".id=*B");
});

test("7.26rc4 rejects unsupported CRL and SCEP operations before writing", async () => {
  Object.assign(ros, { raw: "7.26rc4", minor: 26 });
  try {
    const action = "/certificate/crl/add";
    expect(
      await run("configure_routeros_list_source", {
        action,
        url: "https://example.org/new",
        confirm_target: `${action} example.org`,
      }),
    ).toContain("requires HTTPS");
    const menu = "/certificate/scep-server/ra";
    expect(
      await run("add_routeros_item", {
        menu,
        confirm_menu: menu,
        properties: {
          name: "ra",
          template: "template",
          "server-url": "https://example.org/scep/",
          disabled: true,
        },
      }),
    ).toContain("rejects HTTPS");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("0");
    expect(
      await run("edit_routeros_item", {
        menu,
        id: "*A",
        confirm_target: `${menu} *A`,
        properties: { "on-smart-card": true },
      }),
    ).toContain("original on-smart-card");
    expect(command).toHaveBeenCalledTimes(1);
    expect(command.mock.calls[0]?.[0]).toContain("where .id=*A and on-smart-card=yes");
  } finally {
    Reflect.deleteProperty(ros, "raw");
  }
});

test("CRL copies require a source and never downgrade HTTPS on HTTP-only RouterOS", async () => {
  const action = "/certificate/crl/add";
  const submit = () =>
    run("configure_routeros_list_source", {
      action,
      url: "https://example.org/new",
      copy_from: "*A",
      confirm_target: `${action} example.org *A`,
    });
  command.mockResolvedValueOnce("0");
  expect(await submit()).toContain("unavailable");
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await submit()).toContain("verified");
  expect(command.mock.calls[3][0]).toContain("/certificate crl add copy-from=*A url=");
  ros.minor = 25;
  ros.patch = 3;
  try {
    expect(await submit()).toContain("requires HTTPS");
    expect(command).toHaveBeenCalledTimes(5);
  } finally {
    ros.patch = 2;
  }
});

test("Netinstall requires reviewed local files and checks all names on the created disabled ID", async () => {
  const menu = "/tool/netinstall";
  const stage = (patch: Record<string, unknown>) =>
    run("stage_routeros_service", {
      confirm_menu: menu,
      request: {
        menu,
        interface: "ether2",
        version: "7.26rc4",
        ip: "192.0.2.1",
        mac: "02:00:00:00:00:01",
        script_file: "default.rsc",
        mode_file: "mode.rsc",
        branding_and_custom_packages: ["brand.dpk", "extra.npk"],
        keep_old_configuration: false,
        confirm_files: true,
        ...patch,
      },
    });
  for (const patch of [
    { script_file: "../invalid.rsc" },
    { mode_file: "flash/lab.auto.rsc" },
    { branding_and_custom_packages: ["a.npk", "a.npk"] },
    { branding_and_custom_packages: ["a.rsc"] },
  ])
    await expect(stage(patch)).rejects.toThrow();
  for (const patch of [
    { confirm_files: undefined },
    { keep_old_configuration: true },
    { apply_default_configuration: true },
  ])
    expect(await stage(patch)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await stage({})).toContain("nonempty");
  expect(command.mock.calls[0][0]).toBe(
    "/file print count-only where name=default.rsc and type!=directory and type!=disk and size>0",
  );
  command
    .mockReset()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  expect(await stage({})).toContain("verified");
  expect(command.mock.calls[5][0]).toContain("mac-address=02:00:00:00:00:01");
  expect(command.mock.calls[6][0]).toContain(
    "/tool netinstall add disabled=yes script-file=default.rsc mode-file=mode.rsc branding-and-custom-packages=brand.dpk,extra.npk",
  );
  expect(command.mock.calls[7][0]).toContain(
    "disabled=yes and script-file=default.rsc and mode-file=mode.rsc and branding-and-custom-packages=brand.dpk,extra.npk",
  );
  expect(command.mock.calls[7][0]).toContain("and .id=*F");
  const data = JSON.parse(
    (await run("describe_routeros_fields", { menu, operation: "add" })) as string,
  );
  for (const name of ["mode-file", "script-file", "branding-and-custom-packages"])
    expect(data.fields).toContainEqual(
      expect.objectContaining({ name, input_key: `request.${name.replaceAll("-", "_")}` }),
    );
});

test("Netinstall edits validate disabled rules, clear files as absent and cannot activate a row", async () => {
  const menu = "/tool/netinstall";
  const edit = (properties: Record<string, unknown>, confirm_files?: boolean) =>
    run("edit_routeros_item", {
      menu,
      properties,
      confirm_files,
      id: "*F",
      confirm_target: `${menu} *F`,
    });
  for (const props of [
    { disabled: false },
    { version: "latest" },
    { "mode-file": "../x.rsc" },
    { "branding-and-custom-packages": "a.dpk,../x.npk" },
    { "script-file": "x.rsc" },
    {
      "script-file": "x.rsc",
      "keep-old-configuration": false,
      "apply-default-configuration": true,
    },
  ])
    expect(await edit(props, true)).toContain("Error:");
  const files = { "script-file": "flash/test.rsc", "keep-old-configuration": false };
  expect(await edit(files)).toContain("confirm_files");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await edit(files, true)).toContain("disabled");
  expect(command.mock.calls[1][0]).toContain("disabled=yes and apply-default-configuration=no");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(
    await edit({ "script-file": "", "mode-file": "", "branding-and-custom-packages": "" }),
  ).toContain("unconfirmed");
  expect(command.mock.calls[4][0]).toContain(
    "and disabled=yes and !script-file and !mode-file and !branding-and-custom-packages",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await edit({ disabled: true })).toContain("verified");
  expect(command.mock.calls[6][0]).toBe("/tool netinstall set numbers=*F disabled=yes");
  expect(command.mock.calls[7][0]).toBe(
    "/tool netinstall print count-only where .id=*F and disabled=yes",
  );
});

test("Netinstall stages link-local and channel defaults and resets inherited pins on copies", async () => {
  const menu = "/tool/netinstall";
  const stage = (copy_from?: string) =>
    run("stage_routeros_service", {
      confirm_menu: menu,
      request: { menu, interface: "ether1", mac: "02:11:22:33:44:55", copy_from },
    });
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await stage()).toContain("verified");
  expect(command.mock.calls[2][0]).not.toMatch(/version=|ip-range/);
  expect(command.mock.calls[3][0]).toContain("and !ip-range and !version");
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("0");
  expect(await stage("*B")).toContain("unconfirmed");
  expect(command.mock.calls[7][0]).toContain('!ip-range version=""');
  expect(command.mock.calls[8][0]).toContain("and !ip-range and !version");
  expect(command.mock.calls[8][0]).toContain("and .id=*F");
});

test("Netinstall unset checks disabled state even without properties and verifies both defaults", async () => {
  const menu = "/tool/netinstall";
  const edit = (properties?: Record<string, unknown>, unset = ["ip-range"]) =>
    run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties, unset });
  expect(await edit({ "ip-range": "192.0.2.3" })).toContain("Cannot set and unset");
  expect(await edit(undefined, ["mac-address"])).toContain("current MAC");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("0");
  expect(await edit()).toContain("disabled");
  expect(await edit({ disabled: true })).toContain("disabled");
  expect(command.mock.calls.every(([c]) => c.endsWith("and disabled=yes"))).toBe(true);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await edit({ version: "" })).toContain("verified");
  expect(command.mock.calls[3][0]).toBe('/tool netinstall set numbers=*A !ip-range version=""');
  expect(command.mock.calls[4][0]).toContain("and disabled=yes and !version and !ip-range");
});

test("Netinstall removes only the confirmed MAC while the matching rule is disabled", async () => {
  const menu = "/tool/netinstall",
    mac = "02:00:00:00:00:01";
  const input = {
    menu,
    id: "*1",
    confirm_target: `${menu} *1 ${mac}`,
    unset: ["mac-address", "ip-range"],
  };
  const edit = (extra: Record<string, unknown> = {}) =>
    run("edit_routeros_item", { ...input, ...extra });
  for (const extra of [
    { confirm_target: `${menu} *1 invalid` },
    { confirm_target: `${menu} *2 ${mac}` },
    { confirm_target: `${menu} *1 ${mac} extra` },
    { properties: { "mac-address": mac } },
    { properties: { disabled: false } },
    { unset: ["mac-address", "mac-address"] },
  ])
    expect(await edit(extra)).toMatch(/^Error:/);
  const info = JSON.parse(
    z
      .string()
      .parse(
        await run("describe_routeros_fields", { menu, operation: "unset", field: "mac-address" }),
      ),
  );
  expect(info.fields[0]).toMatchObject({
    name: "mac-address",
    can_unset: true,
    input_hint: expect.stringContaining("current MAC"),
  });
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("");
  expect(await edit()).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0][0]).toBe(
    `:local hits [/tool netinstall find where .id=*1 and disabled=yes and mac-address=${mac}]; :if ([:len $hits]=1) do={ /tool netinstall set numbers=$hits !mac-address !ip-range; :put "edited" }`,
  );
  command.mockResolvedValueOnce("edited").mockResolvedValueOnce("0");
  expect(await edit()).toContain("unconfirmed");
  command.mockResolvedValueOnce("edited").mockResolvedValueOnce("1");
  expect(await edit({ properties: { version: "" } })).toContain("without a MAC restriction");
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "and disabled=yes and !version and !ip-range and !mac-address",
  );
});
test("Netinstall rejects abbreviated interfaces before adding or editing a rule", async () => {
  const menu = "/tool/netinstall";
  command.mockResolvedValue("0");
  expect(
    await run("stage_routeros_service", {
      confirm_menu: menu,
      request: { menu, mac: "02:11:22:33:44:55", interface: "eth" },
    }),
  ).toContain("exact name");
  expect(
    await run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { interface: "eth" },
    }),
  ).toContain("exact name");
  expect(command.mock.calls.map(([c]) => c)).toEqual([
    "/interface print count-only where name=eth",
    "/interface print count-only where name=eth",
  ]);
});
test("Netinstall copies a disabled, script-free rule and verifies sparse BOOTP defaults", async () => {
  const menu = "/tool/netinstall";
  const request = {
    menu,
    interface: "ether1",
    mac: "02:11:22:33:44:55",
    ip: "192.0.2.20-192.0.2.29",
    version: "7.26rc4",
    copy_from: "*B",
    wait: false,
    allow_flashfig: true,
    allow_etherboot: false,
  };
  const submit = () => run("stage_routeros_service", { confirm_menu: menu, request });
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await submit()).toContain("without scripts");
  expect(command).toHaveBeenCalledTimes(2);
  expect(command.mock.calls[1][0]).toContain(
    ".id=*B and disabled=yes and !script-file and !mode-file and !branding-and-custom-packages",
  );
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  expect(await submit()).toContain("verified");
  expect(command.mock.calls[5][0]).toContain(
    "copy-from=*B allow-etherboot=no allow-flashfig=yes wait=no apply-default-configuration=no remove-branding=no",
  );
  expect(command.mock.calls[6][0]).toContain(
    "allow-etherboot=no and allow-flashfig!=no and wait!=yes and .id=*F",
  );
});

test("Netinstall guards configuration replacement, ranges and disabled readback", async () => {
  const menu = "/tool/netinstall";
  const submit = (extra: Record<string, unknown>) =>
    run("stage_routeros_service", {
      confirm_menu: menu,
      request: {
        menu,
        interface: "ether1",
        mac: "02:11:22:33:44:55",
        ip: "192.0.2.16/28",
        version: "7.25.3",
        ...extra,
      },
    });
  for (const ip of [
    "192.0.2.17/28",
    "192.0.2.77-192.0.2.10",
    "192.0.2.1/33",
    "::1",
    "10.0.0.1;bad",
  ])
    await expect(submit({ ip })).rejects.toThrow();
  expect(await submit({ apply_default_configuration: true })).toContain(
    "keep_old_configuration=false",
  );
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(
    await submit({
      apply_default_configuration: true,
      keep_old_configuration: false,
      wait: true,
      remove_branding: true,
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls[2][0]).toContain("ip-range=192.0.2.16/28");
  expect(command.mock.calls[2][0]).toContain(
    "keep-old-configuration=no wait=yes apply-default-configuration=yes remove-branding=yes",
  );
  for (const ip of ["192.0.2.77/32", "192.0.2.77-192.0.2.77"]) {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    expect(await submit({ ip })).toContain("verified");
    expect(command.mock.calls.at(-1)?.[0]).toContain("ip-range=192.0.2.77 and version=");
  }
});

test("app copies regenerate the image, bind approval to settings and verify YAML environment privately", async () => {
  const tool = "prepare_routeros_app";
  const request = {
    action: "add",
    name: "docs",
    image: "example/demo:2",
    copy_from: "*B",
    network: "internal",
    network_pvid: 31,
    network_outgoing_access: false,
    use_https: true,
    environment: [
      { key: "MODE", value: 'blue "sky"' },
      { key: "EMPTY", value: "" },
    ],
  };
  const preview = z.string().parse(await run(tool, { request }));
  expect(preview).not.toContain("sky");
  const confirm_target = preview.match(/confirm (add .+)\.$/)![1];
  const submit = () => run(tool, { request, confirm_target });
  expect(await run(tool, { request: { ...request, network_pvid: 32 }, confirm_target })).toContain(
    "changed",
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("0");
  expect(await submit()).toContain("without additional resources");
  expect(command.mock.calls[1][0]).toContain("and !environment and !secrets");
  command
    .mockReset()
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true");
  expect(await submit()).toContain("verified");
  const add = command.mock.calls[2][0];
  expect(add).toContain(
    'copy-from=*B network=internal network-pvid=31 network-outgoing-access=no use-https=yes container-command-lines=""',
  );
  expect(add).toContain("environment:");
  expect(command.mock.calls[3][0]).toContain("container-command-lines=main:none:example/demo:2");
  expect(command.mock.calls[4][0]).toContain(";main:EMPTY");
  for (const [text] of command.mock.calls.slice(2)) {
    expect(formatLogMessage(text)).not.toContain("sky");
    expect(redactSecrets(text)).not.toContain("sky");
  }
  expect(JSON.stringify(auditArguments(tool, { request }, false))).not.toContain("sky");
  command
    .mockReset()
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockRejectedValueOnce(new Error(add));
  expect(await submit()).toContain("unconfirmed");
});
test("app input rejects invalid PVID, placeholders, duplicate variables and malformed IDs", async () => {
  for (const bad of [
    { copy_from: "0" },
    { network_pvid: 0 },
    { network_pvid: 4095 },
    { network: "global" },
    { environment: [{ key: "APP", value: "[accessIP]" }] },
    {
      environment: [
        { key: "APP", value: "1" },
        { key: "APP", value: "2" },
      ],
    },
  ])
    await expect(
      run("prepare_routeros_app", {
        request: { action: "add", name: "docs", image: "example/demo:2", ...bad },
      }),
    ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
const appPort = { router_port: 11080, container_port: 80, protocol: "tcp" };
const appVolume = { source: "appdata/conf", target: "/etc/app", read_only: true };
const appResources = {
  ports: [appPort, { ...appPort, protocol: "udp", name: "data" }],
  volumes: [appVolume, { source: "data", target: "/data", read_only: false }],
  required_devices: ["/dev/ttyUSB0", "/dev/ttyACM0"],
};

test("disabled app additions bind redirects, local storage and serial requirements to approval and readback", async () => {
  const request = { action: "add", name: "site", image: "example/site:1", ...appResources };
  const tool = "prepare_routeros_app";
  const preview = z.string().parse(await run(tool, { request }));
  const confirm_target = preview.match(/confirm (add .+)\.$/)![1];
  for (const change of [{ ports: [] }, { volumes: [] }, { required_devices: [] }])
    expect(await run(tool, { request: { ...request, ...change }, confirm_target })).toContain(
      "changed",
    );
  expect(command).not.toHaveBeenCalled();
  for (const response of ["0", "", "1", "true", "true", "true"])
    command.mockResolvedValueOnce(response);
  expect(await run(tool, { request, confirm_target })).toContain("verified");
  const calls = command.mock.calls.map(([cmd]) => cmd);
  for (const text of [
    "11080:80/udp:data",
    "appdata/conf:/etc/app:ro",
    "data:/data:rw",
    "/dev/ttyUSB0",
    "disabled=yes auto-update=no",
  ])
    expect(calls[1]).toContain(text);
  expect(calls[1]).not.toMatch(/[\r\n]/);
  expect(calls[2]).toContain("!extra-mounts");
  expect(calls[3]).toContain("11080:80:tcp:web;11080:80:udp:data");
  expect(calls[4]).toContain("appdata-conf;data");
  expect(calls[5]).toContain("ttyUSB0:none:default;ttyACM0:none:default");
  command.mockReset();
  for (const response of ["0", "", "1", "false"]) command.mockResolvedValueOnce(response);
  expect(await run(tool, { request, confirm_target })).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(4);
});

test("app resources reject path traversal, ambiguous names, invalid ports and unreviewed host devices", async () => {
  for (const bad of [
    { ports: [appPort, appPort] },
    { ports: [{ ...appPort, router_port: 65536 }] },
    { ports: [{ ...appPort, container_port: 0 }] },
    { ports: [{ ...appPort, name: "web", protocol: "udp" }] },
    { ports: [{ ...appPort, name: "api\ncommand" }] },
    { volumes: [{ ...appVolume, source: "/disk1/data" }] },
    { volumes: [{ ...appVolume, target: "/data/../conf" }] },
    { volumes: [{ ...appVolume, source: "[routerIP]" }] },
    { volumes: [appVolume, { ...appVolume, source: "appdata-conf", target: "/other" }] },
    { volumes: [appVolume, { ...appVolume, source: "other" }] },
    { required_devices: ["/dev/sda"] },
    { required_devices: ["/dev/ttyUSB1", "/dev/ttyUSB1"] },
    { required_devices: ["/dev/ttyUSB0:/dev/sda"] },
  ])
    await expect(
      run("prepare_routeros_app", {
        request: { action: "add", name: "site", image: "example/site:1", ...bad },
      }),
    ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

const appEdit = {
  menu: "/app",
  id: "*1",
  confirm_target: "/app *1",
  app_definition: {
    name: "labdemo",
    current: { image: "example/demo:1", environment: [] },
    replacement: {
      image: "example/demo:2",
      environment: [
        { key: "MODE", value: 'blue "sky"' },
        { key: "EMPTY", value: "" },
      ],
    },
  },
};
const cacheService = { name: "cache", image: "example/cache:1" };
const appRedirect = { router_port: 8011, container_port: 8000, protocol: "tcp" };

test("app creation verifies commands and shared resources in RouterOS service order", async () => {
  const tool = "prepare_routeros_app";
  const volume = { source: "data", target: "/data", read_only: true };
  const request = {
    action: "add",
    name: "labdemo",
    image: "example/demo:1",
    depends_on: ["worker"],
    ports: [appRedirect],
    volumes: [volume],
    additional_services: [
      {
        name: "worker",
        image: "example/worker:2",
        depends_on: ["cache"],
        command: "serve now",
        volumes: [volume],
      },
      {
        ...cacheService,
        expose: [8181],
        ports: [{ ...appRedirect, router_port: 8020, container_port: 8181 }],
        environment: [{ key: "MODE", value: "private-lab" }],
      },
    ],
  };
  const preview = z.string().parse(await run(tool, { request }));
  const confirm_target = preview.match(/confirm (add .+)\.$/)![1];
  expect(
    await run(tool, { request: { ...request, depends_on: ["cache"] }, confirm_target }),
  ).toContain("changed");
  expect(command).not.toHaveBeenCalled();
  for (const v of ["0", "", "1", "true", "true", "true"]) command.mockResolvedValueOnce(v);
  expect(await run(tool, { request, confirm_target })).toContain("verified");
  const calls = command.mock.calls.map(([text]) => text);
  expect(calls[1]!.match(/depends_on:/g)).toHaveLength(2);
  expect(calls[2]).toContain(
    "cache:none:example/cache:1,main:none:example/demo:1,worker:none:example/worker:2:serve now",
  );
  expect(calls[3]).toContain("cache:MODE=private-lab");
  expect(calls[4]).toContain("8020:8181:tcp:web;8011:8000:tcp");
  expect(calls[5]).toContain('= "data"');
  for (const cmd of calls) expect(formatLogMessage(cmd)).not.toMatch(/private-lab|serve now/);
});

test("app dependencies and shared resource conflicts fail before device access", async () => {
  const add = (options: object) =>
    run("prepare_routeros_app", {
      request: { action: "add", name: "labdemo", image: "example/demo:1", ...options },
    });
  const volume = { source: "local/path", target: "/var/data", read_only: true };
  for (const values of [
    { depends_on: ["missing"] },
    { additional_services: [{ ...cacheService, name: "main" }] },
    { additional_services: [cacheService, cacheService] },
    { depends_on: ["cache"], additional_services: [{ ...cacheService, depends_on: ["main"] }] },
    { additional_services: [{ ...cacheService, depends_on: ["cache"] }] },
    { ports: [appRedirect], additional_services: [{ ...cacheService, ports: [appRedirect] }] },
    { container_name: "demo", additional_services: [{ ...cacheService, container_name: "demo" }] },
    {
      volumes: [volume],
      additional_services: [{ ...cacheService, volumes: [{ ...volume, source: "local-path" }] }],
    },
  ])
    expect(await add(values)).toContain("Error:");
  for (const value of [
    { name: "bad\n  service:" },
    { image: "untagged" },
    { depends_on: ["main", "main"] },
    { secrets: [] },
  ])
    await expect(add({ additional_services: [{ ...cacheService, ...value }] })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test("app edits check commands of surviving and added services before synchronizing", async () => {
  const current = {
    ...appEdit.app_definition.current,
    additional_services: [{ ...cacheService, name: "old" }],
  };
  const edit = (changes: object) =>
    run("edit_routeros_item", {
      ...appEdit,
      app_definition: {
        name: "labdemo",
        current,
        replacement: { image: "example/demo:2", environment: [], ...changes },
      },
    });
  expect(await edit({})).toContain("Specify replacement additional_services");
  expect(command).not.toHaveBeenCalled();
  const next = { additional_services: [cacheService] };
  for (const v of ["*1", "", "", ""]) command.mockResolvedValueOnce(v);
  expect(await edit(next)).toContain("unconfirmed");
  expect(command.mock.calls).toHaveLength(4);
  command.mockReset();
  for (const v of ["*1", "", "", "*1", "", "*1"]) command.mockResolvedValueOnce(v);
  expect(await edit(next)).toContain("verified");
  const sync = command.mock.calls[4]![0];
  expect(sync).toContain("cache:none:example/cache:1,main:none:example/demo:1");
  expect(sync).toContain('] container-command-lines="cache:example/cache:1,main:example/demo:2"');
  expect(sync).not.toContain("old:none:");
  expect(command.mock.calls[5]![0]).toContain(
    "cache:none:example/cache:1,main:none:example/demo:2",
  );
});

const appFile = {
  source: "settings",
  target: "/etc/demo/app.ini",
  content: "private-data;first\nlast=$var\n",
  mode: "0644",
};
test("native app YAML binds service settings, internal ports, probes and inline files to the preview", async () => {
  const tool = "prepare_routeros_app";
  const request = {
    action: "add",
    name: "labdemo",
    image: "example/demo:1",
    category: "Demo",
    descr: "Test service",
    page: "https://example.org/demo",
    icon: "https://example.org/icon.png",
    url_path: "/ui",
    supported_archs: ["x86"],
    compatible_boards: ["*"],
    container_name: "demo",
    hostname: "app.local",
    user: "1200:1200",
    restart: "unless-stopped",
    stop_grace_period: 0,
    shm_size: "64mb",
    command: "serve --private-argument",
    entrypoint: "/usr/bin/app",
    expose: [8080, 8443],
    healthcheck: {
      test: ["CMD", "test", "-f", "/private-probe"],
      interval: "30s",
      timeout: "5s",
      start_period: "3s",
      retries: 4,
    },
    configs: [
      { ...appFile, source: "zzz" },
      { source: "file", target: "/etc/demo/second.ini", content: "second" },
    ],
  };
  const preview = z.string().parse(await run(tool, { request }));
  const confirm_target = preview.match(/confirm (add .+)\.$/)![1];
  expect(
    await run(tool, { confirm_target, request: { ...request, configs: [appFile] } }),
  ).toContain("changed");
  expect(command).not.toHaveBeenCalled();
  for (const v of ["0", "", "1", "true"]) command.mockResolvedValueOnce(v);
  expect(await run(tool, { request, confirm_target })).toContain("verified");
  const calls = command.mock.calls.map(([text]) => text);
  const yaml = calls[1]!;
  for (const field of [
    "configs:",
    "mode: 0644",
    "restart:",
    "container_name:",
    "user:",
    "hostname:",
    "descr:",
    "url-path:",
    "supported-archs:",
    "compatible-boards:",
    "command:",
    "entrypoint:",
    "stop_grace_period: 0",
    "shm_size:",
    "expose:",
    "healthcheck:",
    "test: [",
    "interval:",
    "timeout:",
    "start_period:",
    "retries: 4",
  ])
    expect(yaml).toContain(field);
  expect(yaml).not.toContain("\n");
  expect(calls[2]).toContain("!firewall-redirects");
  expect(calls[2]).not.toContain("!configs");
  expect(calls[3]).toContain("[:len $files]=2");
  expect(calls[3]).toContain('($files->0)="file:second"');
  expect(calls[3]).toContain('($files->1)="zzz:private-data;first');
  for (const text of [
    preview,
    JSON.stringify(auditArguments(tool, { request }, false)),
    ...calls.map((c) => redactSecrets(c)),
    ...calls.map((c) => formatLogMessage(c)),
  ])
    expect(text).not.toMatch(/private-(data|argument|probe)/);
  for (const v of ["0", "", "1", "false"]) command.mockResolvedValueOnce(v);
  expect(await run(tool, { request, confirm_target })).toContain("unconfirmed");
});

test("app configs cannot shadow a mount or secret and invalid service options never reach the router", async () => {
  const add = (values: Record<string, unknown>) =>
    run("prepare_routeros_app", {
      request: { action: "add", name: "labdemo", image: "example/demo:1", ...values },
    });
  for (const values of [
    { configs: [appFile, appFile] },
    { configs: [{ ...appFile, mode: "8888" }] },
    { configs: [{ ...appFile, target: "/etc/../shadow" }] },
    { configs: [{ ...appFile, content: "a\0" }] },
    { healthcheck: { test: ["CMD"] } },
    { healthcheck: { test: ["CMD-SHELL", "test", "argument"] } },
    { healthcheck: { test: ["CMD", "true"], timeout: "later" } },
    { healthcheck: { test: ["CMD", "true"], retries: 0 } },
    { user: "bad user" },
    { entrypoint: "bad\n  next:" },
    { restart: "sometimes" },
    { expose: [10, 10] },
    { expose: [0] },
    { shm_size: "0mb" },
    { stop_grace_period: -1 },
    { url_path: "//host" },
    { page: "https://user:pass`example.org/" },
    { icon: "invalid" },
    { supported_archs: ["arm64x"] },
  ])
    await expect(add(values)).rejects.toThrow();
  for (const values of [
    { volumes: [{ source: "data", target: "/etc/demo", read_only: true }], configs: [appFile] },
    {
      extra_mounts: [{ source: "/disk1/data", target: "/etc/demo", read_only: true }],
      configs: [appFile],
    },
    { configs: [appFile, { ...appFile, source: "another" }] },
    {
      configs: [{ ...appFile, target: "/run/secrets/pass" }],
      secrets: [{ name: "pass", as_file: true }],
    },
  ])
    expect(await add(values)).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

test("a same-name app file change checks the intermediate definition before restoring the file and command", async () => {
  const current = { ...appEdit.app_definition.current, configs: [appFile] };
  const replacement = {
    image: "example/demo:2",
    environment: [],
    command: "show a,b",
    configs: [{ ...appFile, content: "new-data" }],
    healthcheck: { test: ["CMD-SHELL", "test -f /etc/demo/app.ini"] },
  };
  const edit = (next: unknown) =>
    run("edit_routeros_item", {
      ...appEdit,
      app_definition: { name: "labdemo", current, replacement: next },
    });
  expect(await edit({ ...replacement, configs: undefined })).toContain(
    "Specify replacement configs",
  );
  expect(command).not.toHaveBeenCalled();
  for (const reply of ["*1", "true", "", ""]) command.mockResolvedValueOnce(reply);
  expect(await edit(replacement)).toContain("unconfirmed");
  expect(command.mock.calls).toHaveLength(4);
  command.mockReset();
  for (const reply of ["*1", "true", "", "*1", "", "", "*1", "true", "", "*1", "true"])
    command.mockResolvedValueOnce(reply);
  expect(await edit(replacement)).toContain("verified");
  const calls = command.mock.calls.map(([text]) => text);
  expect(calls[2]!.split("] yaml=")[1]).not.toContain("configs:");
  expect(calls[3]).toContain("!configs");
  expect(calls[4]!.split("] yaml=")[1]).toContain("new-data");
  expect(calls[8]).toContain('] container-command-lines="main:example/demo:2:show a\\\\,b"');
  expect(calls[9]).toContain('container-command-lines="main:none:example/demo:2:show a\\\\,b"');
  for (const cmd of calls) {
    expect(redactSecrets(cmd)).not.toMatch(/private-data|new-data|show a/);
    expect(formatLogMessage(cmd)).not.toMatch(/private-data|new-data|show a/);
  }
});

const dbSecret = { name: "db_password", environment_keys: ["PGPASSWORD"], as_file: true };
test("RouterOS app secrets use named references and bind explicit values to the reviewed request", async () => {
  const tool = "prepare_routeros_app";
  const request = {
    action: "add",
    name: "labdemo",
    image: "example/demo:1",
    secrets: [
      { ...dbSecret, value: "private-fixture" },
      { name: "admin_key", as_file: true, value: "private-second" },
    ],
  };
  const preview = z.string().parse(await run(tool, { request }));
  const confirm_target = preview.match(/confirm (add .+)\.$/)![1];
  expect(preview).not.toContain("private-");
  expect(
    await run(tool, { request: { ...request, secrets: [dbSecret] }, confirm_target }),
  ).toContain("changed");
  expect(command).not.toHaveBeenCalled();
  for (const v of ["0", "", "1", "true"]) command.mockResolvedValueOnce(v);
  expect(await run(tool, { request, confirm_target })).toContain("verified");
  const calls = command.mock.calls.map(([cmd]) => cmd);
  expect(calls[1]).toContain("PGPASSWORD=[secret:db_password]");
  expect(calls[1]).toContain('secrets="admin_key:=private-second,db_password:=private-fixture"');
  expect(calls[1]?.split(" disabled=")[0]).not.toContain("private-");
  expect(calls[2]).toContain(
    '[:tostr $"secrets"] = "admin_key:=private-second;db_password:=private-fixture"',
  );
  expect(calls[3]).toContain("main:PGPASSWORD=[secret:db_password]");
  for (const cmd of calls) {
    expect(redactSecrets(cmd)).not.toContain("private-");
    expect(formatLogMessage(cmd)).not.toContain("private-");
  }
  expect(JSON.stringify(auditArguments(tool, { request }, false))).not.toContain("private-");
  const fields = JSON.parse(
    z
      .string()
      .parse(
        await run("describe_routeros_fields", { menu: "/app", operation: "add", field: "secrets" }),
      ),
  );
  expect(fields.fields[0]).toMatchObject({ input_key: "request.secrets", sensitive: true });
});

test("app secret lists reject duplicate keys, invalid references, mixed values and shadowed mounts", async () => {
  const submit = (secrets: unknown, extra = {}) =>
    run("prepare_routeros_app", {
      request: { action: "add", name: "labdemo", image: "example/demo:1", secrets, ...extra },
    });
  for (const secrets of [
    [dbSecret, dbSecret],
    [{ name: "unused" }],
    [{ ...dbSecret, name: "../a" }],
    [{ ...dbSecret, value: "a,b" }],
    [dbSecret, { name: "other", as_file: true, value: "fixture" }],
  ])
    await expect(submit(secrets)).rejects.toThrow();
  expect(
    await submit([dbSecret], { environment: [{ key: "PGPASSWORD", value: "test" }] }),
  ).toContain("distinct environment");
  expect(
    await submit([dbSecret], {
      volumes: [{ source: "data", target: "/run/secrets", read_only: true }],
    }),
  ).toContain("overlap");
  expect(command).not.toHaveBeenCalled();
});

test("app edits check existing secrets, stage generated slots, rotate privately and verify clearing", async () => {
  const { name, current: base } = appEdit.app_definition;
  const generated = { ...base, secrets: [dbSecret] };
  const explicit = { ...base, secrets: [{ ...dbSecret, value: "private-fixture" }] };
  const changed = { ...base, secrets: [{ ...dbSecret, value: "private-new" }] };
  const submit = (current: unknown, replacement: unknown) =>
    run("edit_routeros_item", { ...appEdit, app_definition: { name, current, replacement } });
  expect(await submit(generated, base)).toContain("Specify replacement secrets");
  expect(await submit(explicit, generated)).toContain("Remove stored secrets");
  expect(command).not.toHaveBeenCalled();
  for (const v of ["*1", "", "*1", "true", "", "*1", "true"]) command.mockResolvedValueOnce(v);
  expect(await submit(base, explicit)).toContain("verified");
  expect(command.mock.calls[1][0]).toContain("] yaml=");
  expect(command.mock.calls[1][0]).not.toContain("private-fixture");
  expect(command.mock.calls[4][0]).toContain('[:tostr $"secrets"] = "db_password:="');
  expect(command.mock.calls[4][0]).toContain('] secrets="db_password:=private-fixture"');
  command.mockReset();
  for (const v of ["*1", "true", "", "*1", "true"]) command.mockResolvedValueOnce(v);
  expect(await submit(explicit, changed)).toContain("verified");
  const write = command.mock.calls[2][0];
  expect(write).toContain('[:tostr $"secrets"] = "db_password:=private-fixture"');
  expect(write).toContain('] secrets="db_password:=private-new"');
  expect(redactSecrets(write)).not.toContain("private-");
  expect(formatLogMessage(write)).not.toContain("private-");
  command.mockReset().mockResolvedValueOnce("");
  expect(await submit(explicit, changed)).toContain("exact disabled");
  expect(command).toHaveBeenCalledOnce();
  command.mockReset();
  for (const v of ["*1", "true", "", "*1"]) command.mockResolvedValueOnce(v);
  expect(await submit(changed, { ...base, secrets: [] })).toContain("verified");
  expect(command.mock.calls.at(-1)?.[0]).toContain("!secrets");
});

const serialAppDevice = { id: "*A", location: "0000:00:05.0", port: "serial4", target: "ttyUSB5" };
test("app serial passthrough verifies a free hardware row, uses its ID and checks its location", async () => {
  const tool = "prepare_routeros_app";
  const request = {
    action: "add",
    name: "labdemo",
    image: "example/demo:1",
    devices: [serialAppDevice],
  };
  const preview = z.string().parse(await run(tool, { request }));
  const confirm_target = preview.match(/confirm (add .+)\.$/)![1];
  const submit = () => run(tool, { request, confirm_target });
  expect(await run(tool, { request: { ...request, devices: [] }, confirm_target })).toContain(
    "changed",
  );
  for (const bad of [
    { id: "0" },
    { location: "foo;bar" },
    { port: "ether1" },
    { target: "/dev/sda" },
  ])
    await expect(
      run(tool, { request: { ...request, devices: [{ ...serialAppDevice, ...bad }] } }),
    ).rejects.toThrow();
  await expect(
    run(tool, { request: { ...request, devices: [serialAppDevice, serialAppDevice] } }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await submit()).toContain("unused serial");
  command.mockReset().mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await submit()).toContain("unused serial");
  expect(command.mock.calls).toHaveLength(2);
  command.mockReset();
  for (const v of ["1", "1", "0", "", "1"]) command.mockResolvedValueOnce(v);
  expect(await submit()).toContain("verified");
  const calls = command.mock.calls.map(([cmd]) => cmd);
  expect(calls[0]).toContain(
    '.id=*A and device-name=serial4 and location=0000:00:05.0 and owner="" and !inactive',
  );
  expect(calls[1]).toContain('where name=serial4 and used-by="" and !inactive');
  expect(calls[3]).toContain("devices=*A:ttyUSB5");
  expect(calls[4]).toContain('[:tostr $"devices"] = "0000:00:05.0:ttyUSB5"');
});

test("app serial edits detach explicitly without requiring an unavailable old port", async () => {
  const { name, current: base } = appEdit.app_definition;
  const bound = { ...base, devices: [serialAppDevice] };
  const submit = (replacement: unknown) =>
    run("edit_routeros_item", {
      ...appEdit,
      app_definition: { name, current: bound, replacement },
    });
  expect(await submit(base)).toContain("Specify devices");
  expect(await submit({ ...base, image: "example/demo:2", devices: [] })).toContain(
    "Detach devices",
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*1").mockResolvedValueOnce("").mockResolvedValueOnce("*1");
  expect(await submit({ ...base, devices: [] })).toContain("verified");
  expect(command.mock.calls[1][0]).toContain('[:tostr $"devices"] = "0000:00:05.0:ttyUSB5"');
  expect(command.mock.calls[1][0]).toContain('] devices=""');
  expect(command.mock.calls[2][0]).toContain("!devices");
});
test("disabled app definition checks both YAML and the effective image on the same row", async () => {
  for (const operation of ["set", "edit"]) {
    const info = JSON.parse(
      (await run("describe_routeros_fields", { menu: "/app", operation })) as string,
    );
    expect(
      info.fields
        .filter((f: { sensitive: boolean }) => f.sensitive)
        .map((f: { input_key: string }) => f.input_key),
    ).toEqual([
      "app_definition.replacement",
      "app_definition.replacement.image",
      "app_definition.replacement.environment",
      "app_definition.replacement.ports",
      "app_definition.replacement.volumes",
      "app_definition.replacement.required_devices",
      "app_definition.replacement.extra_mounts",
      "app_definition.replacement.secrets",
      "app_definition.replacement.devices",
    ]);
  }
  // 7.26rc4 changed YAML and variables but kept the previous image.
  for (const response of ["*1", "", "", "*1", "true", "", "*1", "true"])
    command.mockResolvedValueOnce(response);
  expect(await run("edit_routeros_item", appEdit)).toContain("verified");
  const calls = command.mock.calls.map(([cmd]) => cmd);
  expect(calls[0]).toContain("and !environment");
  expect(calls[1]).toContain("] yaml=");
  expect(calls[5]).toContain('] container-command-lines="main:example/demo:2"');
  expect(calls[5]).toContain(
    "container-command-lines=main:none:example/demo:1 and !firewall-redirects",
  );
  expect(calls[7]).toContain("main:EMPTY");
  for (const cmd of calls) {
    expect(cmd).toContain(
      "/app find where .id=*1 and name=labdemo and disabled=yes and custom=yes and auto-update=no and !running",
    );
    expect(cmd).toContain("!secrets");
    expect(redactSecrets(cmd)).not.toContain("sky");
    expect(formatLogMessage(cmd)).not.toContain("sky");
  }
  expect(JSON.stringify(auditArguments("edit_routeros_item", appEdit, false))).not.toContain("sky");
});
const hostDocs = { source: "/disk1/private-docs", target: "/srv/docs", read_only: true };
const hostData = { source: "/disk1/reviewed-data", target: "/srv/data", read_only: false };
test("disabled app additions check mount source directories and match the exact ordered paths privately", async () => {
  const tool = "prepare_routeros_app";
  const request = {
    action: "add",
    name: "docs",
    image: "example/demo:1",
    extra_mounts: [hostDocs, hostData],
  };
  const preview = z.string().parse(await run(tool, { request }));
  expect(preview).not.toContain("private-docs");
  const confirm_target = preview.match(/confirm (add .+)\.$/)![1];
  expect(
    await run(tool, { request: { ...request, extra_mounts: [hostData] }, confirm_target }),
  ).toContain("changed");
  const submit = () => run(tool, { request, confirm_target });
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await submit()).toContain("unshared source directory");
  expect(command).toHaveBeenCalledTimes(2);
  command.mockReset();
  for (const r of ["1", "1", "0", "", "1"]) command.mockResolvedValueOnce(r);
  expect(await submit()).toContain("verified");
  const calls = command.mock.calls.map(([cmd]) => cmd);
  expect(calls[0]).toBe(
    "/file print count-only where type=directory and !shared and name=disk1/private-docs",
  );
  expect(calls[3]).toContain(
    "extra-mounts=main:/disk1/private-docs:/srv/docs:ro,main:/disk1/reviewed-data:/srv/data:rw",
  );
  expect(calls[4]).toContain(
    '([:tostr $"extra-mounts"] = "main:/disk1/private-docs:/srv/docs:ro;main:/disk1/reviewed-data:/srv/data:rw")',
  );
  for (const cmd of calls) {
    expect(redactSecrets(cmd)).not.toContain("private-docs");
    expect(formatLogMessage(cmd)).not.toContain("private-docs");
  }
  expect(JSON.stringify(auditArguments(tool, { request }, false))).not.toContain("private-docs");
});

const editMounts = (old: unknown, next: unknown, overrides = {}) => {
  const { name, current } = appEdit.app_definition;
  return run("edit_routeros_item", {
    ...appEdit,
    app_definition: {
      name,
      current: { ...current, extra_mounts: old },
      replacement: { ...current, extra_mounts: next, ...overrides },
    },
  });
};
test("mount changes require explicit lists, stable YAML and dedicated paths", async () => {
  for (const source of [
    "/",
    "/disk1",
    "/disk1/../etc",
    "/disk1//docs",
    "relative/path",
    "/disk1/file:name",
    "/disk1/file,other",
    "/disk1/[routerIP]",
  ])
    await expect(editMounts([], [{ ...hostDocs, source }])).rejects.toThrow();
  await expect(
    editMounts([], [{ source: hostDocs.source, target: hostDocs.target }]),
  ).rejects.toThrow();
  expect(await editMounts([hostDocs], undefined)).toContain("Specify extra_mounts");
  expect(await editMounts(undefined, [hostDocs])).toContain("Specify extra_mounts");
  expect(await editMounts([hostDocs], [], { image: "example/demo:3" })).toContain("separately");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*1");
  expect(await editMounts([], [hostDocs, { ...hostData, target: "/srv/docs/nested" }])).toContain(
    "overlap",
  );
  expect(command).toHaveBeenCalledOnce();
});
test("app mount replacements guard the old list, verify the new one and detach missing sources without a YAML write", async () => {
  command.mockResolvedValueOnce("");
  expect(await editMounts([hostDocs], [hostData])).toContain("exact disabled");
  expect(command).toHaveBeenCalledOnce();
  command.mockReset();
  for (const r of ["*1", "1", "", "*1"]) command.mockResolvedValueOnce(r);
  expect(await editMounts([hostDocs], [hostData])).toContain("verified");
  const write = command.mock.calls[2][0];
  expect(write).toContain("/app set [/app find where .id=*1");
  expect(write).toContain('[:tostr $"extra-mounts"] = "main:/disk1/private-docs:/srv/docs:ro"');
  expect(write).toContain("] extra-mounts=main:/disk1/reviewed-data:/srv/data:rw");
  expect(redactSecrets(write)).not.toContain("reviewed-data");
  expect(command.mock.calls[3][0]).toContain("reviewed-data");
  command.mockReset();
  for (const r of ["*1", "", "*1"]) command.mockResolvedValueOnce(r);
  expect(await editMounts([hostDocs], [])).toContain("verified");
  expect(command.mock.calls[1][0]).toContain('] extra-mounts=""');
  expect(command.mock.calls[2][0]).toContain("and !extra-mounts");
  command.mockReset();
  for (const r of ["*1", "1", "", ""]) command.mockResolvedValueOnce(r);
  expect(await editMounts([], [hostDocs])).toContain("unconfirmed");
  expect(command.mock.calls.filter(([cmd]) => cmd.startsWith("/app set"))).toHaveLength(1);
});

test("app replacement checks effective resources, respects explicit web and verifies clearing", async () => {
  const { name, current } = appEdit.app_definition;
  const full = {
    ...current,
    ...appResources,
    ports: [appPort, { ...appPort, router_port: 11443, name: "web" }],
  };
  const input = { ...appEdit, app_definition: { name, current: full, replacement: current } };
  command.mockResolvedValueOnce("*1").mockResolvedValueOnce("true").mockResolvedValueOnce("false");
  expect(await run("edit_routeros_item", input)).toContain("exact disabled");
  expect(command.mock.calls[1][0]).toContain("11080:80:tcp;11443:80:tcp:web");
  expect(command.mock.calls.some(([cmd]) => cmd.startsWith("/app set"))).toBe(false);
  command.mockReset();
  for (const response of ["*1", "true", "true", "true", "", "*1"])
    command.mockResolvedValueOnce(response);
  expect(await run("edit_routeros_item", input)).toContain("verified");
  expect(command.mock.calls[4][0]).toContain("] yaml=");
  expect(command.mock.calls[5][0]).toContain(
    "!firewall-redirects and !required-mounts and !required-hw-devices",
  );
});

test("app edits reject unreviewed fields, stale definitions and ambiguous writes without replay", async () => {
  const tool = "edit_routeros_item";
  for (const field of [
    "environment",
    "yaml",
    "container-command-lines",
    "firewall-redirects",
    "required-mounts",
    "required-hw-devices",
    "extra-mounts",
    "devices",
  ])
    expect(
      await run(tool, { ...appEdit, app_definition: undefined, properties: { [field]: "unsafe" } }),
    ).toContain("unavailable");
  expect(await run(tool, { ...appEdit, properties: { disabled: false } })).toContain("separately");
  expect(await run(tool, { ...appEdit, confirm_target: "/app *2" })).toContain("Confirm");
  await expect(
    run(tool, {
      ...appEdit,
      app_definition: {
        ...appEdit.app_definition,
        replacement: { image: "bad image", environment: [] },
      },
    }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*2");
  expect(await run(tool, appEdit)).toContain("exact disabled");
  command.mockResolvedValueOnce("*1").mockRejectedValueOnce(new Error("sky"));
  expect(await run(tool, appEdit)).toContain("unconfirmed");
  for (const response of ["*1", "", "", "", ""]) command.mockResolvedValueOnce(response);
  expect(await run(tool, appEdit)).toContain("unconfirmed");
  expect(command.mock.calls.filter(([cmd]) => cmd.startsWith("/app set"))).toHaveLength(2);
});
test("app edits compare existing quoted variables and skip an unnecessary image correction", async () => {
  const { name, current, replacement } = appEdit.app_definition;
  const clear = {
    ...appEdit,
    app_definition: { name, current: replacement, replacement: current },
  };
  command.mockResolvedValueOnce("*1").mockResolvedValueOnce("false");
  expect(await run("edit_routeros_item", clear)).toContain("exact disabled");
  for (const response of ["*1", "true", "", "*1"]) command.mockResolvedValueOnce(response);
  expect(await run("edit_routeros_item", clear)).toContain("verified");
  expect(command.mock.calls.at(-1)![0]).toContain("!environment");
  expect(command.mock.calls.filter(([cmd]) => cmd.startsWith("/app set"))).toHaveLength(1);
});

test("network changes require a disabled app and matching readback", async () => {
  const edit = (properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu: "/app", id: "*A", confirm_target: "/app *A", properties });
  for (const props of [
    { network: "other" },
    { "network-pvid": 4095 },
    { network: "internal", disabled: false },
  ])
    expect(await edit(props)).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  const props = { network: "internal", "network-outgoing-access": false, "network-pvid": 73 };
  command.mockResolvedValueOnce("0");
  expect(await edit(props)).toContain("disabled app");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await edit(props)).toContain("unconfirmed");
  expect(command.mock.calls[3][0]).toContain(
    "disabled=yes and network=internal and network-outgoing-access=no and network-pvid=73",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await edit(props)).toContain("verified");
});

test("Netinstall edits validate unicast targets, package choices, ranges and retention before I/O", async () => {
  const menu = "/tool/netinstall";
  const edit = (properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A`, properties });
  for (const props of [
    { "mac-address": "01:11:22:33:44:55" },
    { "mac-address": "00:00:00:00:00:00" },
    { "ip-range": "192.0.2.9/24" },
    { "extra-packages": "ups,ups" },
    { "extra-packages": "unsafe" },
    { "auto-reboot": "now" },
    { "apply-default-configuration": true },
  ])
    expect(await edit(props)).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  const target = { "mac-address": "02:11:22:33:44:55" };
  command.mockResolvedValueOnce("0");
  expect(await edit(target)).toContain("disabled");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await edit(target)).toContain("Duplicate");
  expect(command.mock.calls[2][0]).toContain('mac-address=02:11:22:33:44:55 and .id!="*A"');
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(
    await edit({
      ...target,
      "ip-range": "192.0.2.117/32",
      "extra-packages": "",
      "allow-etherboot": true,
      "allow-flashfig": false,
      wait: false,
    }),
  ).toContain("verified");
  expect(command.mock.calls[5][0]).toContain(
    'ip-range=192.0.2.117 extra-packages="" allow-etherboot=yes allow-flashfig=no wait=no',
  );
  expect(command.mock.calls[6][0]).toContain(
    "and !extra-packages and allow-etherboot!=no and allow-flashfig=no and wait!=yes",
  );
});

test("Netinstall only stages future reboot and repeat-install choices and checks both", async () => {
  const menu = "/tool/netinstall";
  const request = {
    menu,
    interface: "ether1",
    mac: "02:11:22:33:44:55",
    ip: "192.0.2.16/28",
    version: "7.25.3",
    auto_reboot: "shutdown",
    install_once: false,
  };
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(await run("stage_routeros_service", { confirm_menu: menu, request })).toContain(
    "unconfirmed",
  );
  expect(command.mock.calls[2][0]).toContain("/tool netinstall add disabled=yes");
  expect(command.mock.calls[2][0]).toContain("auto-reboot=shutdown install-once=no");
  expect(command.mock.calls[3][0]).toContain("auto-reboot=shutdown and install-once=no");
});

test.each([
  [
    "add_radius_server",
    { address: "192.0.2.3", service: "login", secret: "lab-only", accounting_backup: false },
    "accounting-backup=no",
  ],
  ["add_romon_port", { interface: "ether2", secrets: "lab-only", forbid: false }, "forbid=no"],
] as const)(
  "%s copies only disabled entries with a replacement secret",
  async (name, args, expected) => {
    const input = { ...args, copy_from: "*A", disabled: true };
    expect(await run(name, { ...input, disabled: false })).toMatch(/^Error/);
    const blank = name === "add_radius_server" ? { secret: "" } : { secrets: "" };
    expect(await run(name, { ...input, ...blank })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1");
    expect(await run(name, input)).toContain("verified *F");
    const write = command.mock.calls[2]?.[0];
    expect(write).toContain("disabled=yes copy-from=*A");
    expect(write).toContain("lab-only");
    expect(write).toContain(expected);
    expect(write).not.toMatch(/(?:accounting|authentication)-port=/);
  },
);
test("SNMP copies verify the source and stage private read-only access for one new manager", async () => {
  const request = {
    menu: "/snmp/community",
    name: "monitor",
    copy_from: "*A",
    manager: "192.0.2.3",
    authentication_password: "private-auth",
    encryption_password: "private-encrypt",
  };
  const copy = () => run("stage_routeros_service", { request, confirm_menu: request.menu });
  command.mockResolvedValueOnce("0");
  expect(await copy()).toContain("source missing");
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("1");
  expect(await copy()).toContain("verified");
  expect(command.mock.calls[2]?.[0]).toContain("copy-from=*A");
  expect(command.mock.calls[3]?.[0]).toContain("read-access=yes and write-access=no and .id=*B");
});

test("sync edits normalize peers, exclude the selected row and keep credentials out of verification", async () => {
  const menu = "/file/sync",
    input = {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      sync_password: "fixture-secret",
      properties: {
        mode: "download",
        "remote-address": "192.0.2.1, 2001:0db8::1",
        "local-path": "disk1/data/",
        "remote-path": "archive/data/",
        user: "lab",
      },
    };
  const info = JSON.parse(
    (await run("describe_routeros_fields", {
      menu,
      operation: "set",
      field: "password",
    })) as string,
  );
  expect(info.fields).toMatchObject([{ sensitive: true, input_key: "sync_password" }]);
  const edit = () => run("edit_routeros_item", input);
  command.mockResolvedValueOnce("0");
  expect(await edit()).toContain("disabled file sync");
  command.mockClear().mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await edit()).toContain("Duplicate");
  expect(command).toHaveBeenCalledTimes(2);
  for (const count of ["1", "0"]) {
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(count);
    expect(await edit()).toContain(count === "1" ? "verified" : "unconfirmed");
    const calls = command.mock.calls.map(([c]) => c);
    expect(calls[0]).toBe("/file sync print count-only where .id=*A and disabled=yes");
    expect(calls[1]).toContain('local-path=disk1/data/ and .id!="*A"');
    expect(calls[2]).toContain("set numbers=*A password=fixture-secret");
    expect(calls[2]).toContain("remote-address=192.0.2.1,2001:db8::1");
    expect(calls[3]).toContain(calls[0]);
    expect(calls[3]).toContain("remote-path=archive/data/ and user=lab");
    expect(calls[3]).not.toContain("password");
  }
  expect(JSON.stringify(auditArguments("edit_routeros_item", input, false))).not.toContain(
    "fixture-secret",
  );
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("fixture-secret"));
  expect(await run("edit_routeros_item", { ...input, properties: undefined })).toContain(
    "unconfirmed",
  );
});

test("sync edits reject unsafe paths, activation and credential reuse before device I/O", async () => {
  const menu = "/file/sync",
    args = { menu, id: "*B", confirm_target: `${menu} *B` };
  for (const properties of [{ "remote-address": "192.0.2.2" }, { user: "other" }]) {
    expect(await run("edit_routeros_item", { ...args, properties })).toContain("sync_password");
  }
  for (const properties of [
    { disabled: false },
    { password: "bad" },
    { "local-path": "../unsafe" },
    { "remote-path": "auto.rsc" },
    { "local-path": "update.npk" },
    { "remote-address": "224.0.0.1" },
    { "remote-address": "2001:db8::2,2001:0db8::2" },
    { user: "invalid name" },
  ]) {
    expect(
      await run("edit_routeros_item", { ...args, properties, sync_password: "fixture-secret" }),
    ).toMatch(/^Error:/);
  }
  expect(
    await run("edit_routeros_item", {
      menu: "/ip/pool",
      id: "*B",
      confirm_target: "/ip/pool *B",
      sync_password: "fixture-secret",
    }),
  ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test("sync copies require an existing source and verify the replacement destination without inheriting upload mode", async () => {
  const menu = "/file/sync";
  const request = {
    menu,
    copy_from: "*A",
    local: "lab-file",
    remote: "archive/new",
    address: "192.0.2.21",
    user: "lab",
    password: "replacement",
  };
  const stage = () => run("stage_routeros_service", { request, confirm_menu: menu });
  command.mockResolvedValueOnce("0");
  expect(await stage()).toContain("source missing");
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  expect(await stage()).toContain("verified");
  expect(command.mock.calls[2]?.[0]).toContain("disabled=yes copy-from=*A mode=download");
  expect(command.mock.calls[2]?.[0]).toContain("password=replacement");
  expect(command.mock.calls[3]?.[0]).toContain(
    "local-path=lab-file and disabled=yes and mode=download",
  );
});

test("MQTT copies preserve TLS and ports and clear omitted account and will fields", async () => {
  ros.minor = 25; // This branch clears last-will fields unavailable on 7.17.2.
  const args = {
    name: "new",
    client_id: "newclient",
    address: "192.0.2.22",
    copy_from: "*A",
    auto_connect: false,
  };
  const copy = () => run("add_iot_mqtt_broker", args);
  expect(await run("add_iot_mqtt_broker", { ...args, auto_connect: true })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1");
  expect(await copy()).toContain("client ID");
  command
    .mockClear()
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1");
  expect(await copy()).toContain("verified *F");
  const write = command.mock.calls[3]?.[0];
  expect(write).toContain("auto-connect=no");
  expect(write).not.toMatch(/ (?:port|ssl)=/);
  expect(write).toContain('username="" password="" will-topic="" will-message="" copy-from=*A');
  expect(command.mock.calls[6]?.[0]).toContain(
    "client-id=newclient and .id=*F and auto-connect=no and address=192.0.2.22",
  );
});

test.each([
  ["/ip/hotspot/user/profile", "on-login"],
  ["/ip/hotspot/user/profile", "on-logout"],
  ["/iot/mqtt/subscriptions", "on-message"],
])(
  "%s binds %s only to reviewed scripts and verifies the event on the router",
  async (menu, field) => {
    const mqtt = field === "on-message";
    const add = (name: unknown, confirm_scripts = true) =>
      run("add_routeros_item", {
        menu,
        confirm_menu: menu,
        confirm_scripts,
        properties: {
          ...(mqtt ? { broker: "lab", topic: "office/+" } : { name: "staff" }),
          [field]: name,
        },
      });
    for (const name of ["name;quit", ":log info test", 1, true])
      expect(await add(name)).toMatch(/^Error:/);
    expect(await add("event", false)).toContain("confirm_scripts");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("*1;*2");
    expect(await add("event")).toContain("single saved script");
    expect(command.mock.calls[0][0]).toContain("name=event and dont-require-permissions=no");
    command.mockClear().mockResolvedValueOnce("*1");
    if (mqtt) command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
    command.mockResolvedValueOnce("*2");
    if (mqtt) command.mockResolvedValueOnce("*2");
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("true");
    expect(await add("event")).toContain("verified *2");
    const write = command.mock.calls.find(([line]) => line.includes(" add "))![0];
    expect(write).toContain(
      `${field}="/system script run [/system script find where name=event and dont-require-permissions=no]"`,
    );
    expect(command.mock.calls.at(-1)?.[0]).toContain(`get number=*2 value-name=${field}`);
    const edit = (name: string) =>
      run("edit_routeros_item", {
        menu,
        id: "*2",
        confirm_target: `${menu} *2`,
        properties: { [field]: name },
        confirm_scripts: !!name,
      });
    command.mockClear().mockResolvedValueOnce("*1");
    if (mqtt) command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("false");
    expect(await edit("event")).toContain("unconfirmed");
    if (mqtt)
      expect(command.mock.calls[1][0]).toContain(
        "name=[/iot mqtt subscriptions get number=*2 value-name=broker]",
      );
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("true");
    expect(await edit("")).toContain("verified");
    expect(command.mock.calls[1][0]).toContain(`${field}=""`);
    for (const operation of ["add", "set"]) {
      const info = JSON.parse(
        (await run("describe_routeros_fields", { menu, operation, field })) as string,
      );
      expect(info.fields[0].name).toBe(field);
    }
  },
);

test("MQTT script changes require a disconnected TLS broker and prevent silent reattachment", async () => {
  const menu = "/iot/mqtt/subscriptions";
  const edit = (properties: Record<string, string>) =>
    run("edit_routeros_item", {
      menu,
      id: "*A",
      confirm_target: `${menu} *A`,
      confirm_scripts: true,
      properties,
    });
  command.mockResolvedValueOnce("false").mockResolvedValueOnce("*C").mockResolvedValueOnce("0");
  expect(await edit({ topic: "other" })).toContain("replace on-message");
  expect(await edit({ broker: "test", "on-message": "event" })).toContain("disconnected TLS");
  expect(command.mock.calls[2][0]).toContain(
    "name=test and ssl=yes and connected=no and auto-connect=no",
  );
  expect(command.mock.calls.some(([line]) => line.includes(" set "))).toBe(false);
});

test("HotSpot profile copies clear only omitted scripts and check both fields", async () => {
  const menu = "/ip/hotspot/user/profile";
  command
    .mockResolvedValueOnce("*1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*C")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("false");
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      confirm_scripts: true,
      properties: { name: "guest", "copy-from": "*A", "on-login": "check" },
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls[2][0]).toContain('on-logout="" copy-from=*A');
  expect(command.mock.calls[4][0]).toContain("number=*C value-name=on-login");
  expect(command.mock.calls[4][0]).toContain("number=*C value-name=on-logout");
});

test.each([
  ["/ip/dhcp-client", "set_dhcp_client", "script"],
  ["/interface/vrrp", "update_vrrp_interface", "on-master"],
  ["/interface/vrrp", "update_vrrp_interface", "on-backup"],
  ["/interface/vrrp", "update_vrrp_interface", "on-fail"],
  ["/ppp/profile", "update_ppp_profile", "on-up"],
  ["/ppp/profile", "update_ppp_profile", "on-down"],
])(
  "%s edits and clears %s event %s on one verified ID without returning script text",
  async (menu, tool, field) => {
    const selector = tool === "set_dhcp_client" ? "interface" : "name";
    const key = field.replaceAll("-", "_");
    const patch = (value: string) => run(tool, { [selector]: "lab", [key]: value });
    for (const operation of ["edit", "set"]) {
      const info = JSON.parse(
        (await run("describe_routeros_fields", { menu, operation, field })) as string,
      );
      expect(info.fields[0]).toMatchObject({ name: field, input_key: key });
    }
    for (const id of ["", "*A;*B"]) {
      command.mockResolvedValueOnce(id);
      expect(await patch("audit")).toContain("exactly one");
    }
    expect(command.mock.calls.every(([line]) => line.includes(" find where "))).toBe(true);
    for (const value of ["audit", ""]) {
      command
        .mockClear()
        .mockResolvedValueOnce("*F")
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce("true");
      const result = await patch(value);
      expect(result).toContain("verified on *F");
      expect(command.mock.calls[1][0]).toContain(`set numbers=*F ${field}=${value || '""'}`);
      expect(command.mock.calls[2][0]).toContain(
        selector === "interface"
          ? '.id=*F and ([:tostr $"interface"]="lab")'
          : ".id=*F and name=lab",
      );
      expect(command.mock.calls[3][0]).toContain(`get number=*F value-name=${field}`);
      expect(command.mock.calls.some(([line]) => line.includes("print detail"))).toBe(false);
    }
    command
      .mockClear()
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("false");
    const failure = await patch(':local text "private"\n:put $text');
    expect(failure).toContain("unconfirmed");
    expect(failure).not.toContain("private");
    for (const [cmd] of command.mock.calls) {
      expect(cmd).not.toContain("\n");
      expect(redactSecrets(cmd)).not.toContain("private");
    }
    const input = { name: tool, arguments: { [key]: "private" } };
    expect(JSON.stringify(auditArguments("invoke_tool", input, false))).not.toContain("private");
  },
);

test("VRRP combines rename and event changes on one ID and refuses conflicting unset", async () => {
  const tool = "update_vrrp_interface";
  const input = { name: "old", new_name: "new", on_backup: "", on_master: "notify" };
  expect(await run(tool, { ...input, unset: ["on_backup"] })).toContain("empty string");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("*9")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true");
  expect(await run(tool, input)).toContain("verified on *9");
  expect(command.mock.calls[2][0]).toContain('numbers=*9 name=new on-master=notify on-backup=""');
  expect(command.mock.calls[3][0]).toContain(".id=*9 and name=new");
  expect(command.mock.calls[4][0]).toContain("value-name=on-backup");
});

test.each([
  ["/ip/dhcp-server", "lease-script"],
  ["/ipv6/dhcp-server", "binding-script"],
  ["/ipv6/dhcp-client", "script"],
])("%s edits %s using reviewed saved scripts and can clear it", async (menu, field) => {
  const edit = (value: unknown, confirm_scripts?: boolean) =>
    run("edit_routeros_item", {
      menu,
      confirm_scripts,
      id: "*A",
      confirm_target: `${menu} *A`,
      properties: { [field]: value },
    });
  for (const value of [true, 42, ":log info test", "a;quit"])
    expect(await edit(value, true)).toMatch(/^Error:/);
  expect(await edit("audit")).toContain("confirm_scripts");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("");
  expect(await edit("audit", true)).toContain("single saved script");
  expect(command.mock.calls[0][0]).toContain("name=audit and dont-require-permissions=no");
  command
    .mockClear()
    .mockResolvedValueOnce("*C")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("true");
  expect(await edit("audit", true)).toContain("verified");
  expect(command.mock.calls[2][0]).toContain(`numbers=*A ${field}=audit`);
  expect(command.mock.calls[3][0]).toContain(`get number=*A value-name=${field}`);
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("false");
  expect(await edit("")).toContain("unconfirmed");
  expect(command.mock.calls[1][0]).toContain(`numbers=*A ${field}=""`);
});

test("MQTT subscription copies clear inherited scripts and reject duplicate targets", async () => {
  const menu = "/iot/mqtt/subscriptions";
  const args = {
    menu,
    confirm_menu: menu,
    properties: { "copy-from": "*A", broker: "lab", topic: "telemetry" },
  };
  const copy = () => run("add_routeros_item", args);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await copy()).toContain("already exists");
  expect(command.mock.calls[1]?.[0]).toContain("find where broker=lab and topic=telemetry");
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true");
  expect(await copy()).toContain("verified *F");
  expect(command.mock.calls[2]?.[0]).toContain('on-message="" copy-from=*A');
  expect(command.mock.calls[5]?.[0]).toContain("value-name=on-message");
});

test.each([
  [
    "/ip/firewall/service-port",
    { disabled: true, ports: "0,5060,5061", "sip-direct-media": false, "sip-timeout": "21m" },
    "sip-timeout=21m",
  ],
  ["/ip/hotspot/service-port", { disabled: true, ports: "21,65535" }, "ports=21,65535"],
  ["/ip/firewall/layer7-protocol", { name: "site", regexp: "^example", comment: "" }, "!comment"],
  [
    "/ip/nat-pmp/interfaces",
    { interface: "ether2", type: "external", disabled: true, "forced-ip": "192.0.2.2" },
    "forced-ip=192.0.2.2",
  ],
  [
    "/ip/upnp/interfaces",
    { interface: "ether2", type: "internal", disabled: true },
    "type=internal",
  ],
] as const)(
  "%s reset confirms the current static target and only reports matching settings",
  async (menu, properties, expected) => {
    const tool = "reset_routeros_properties",
      request = { menu, id: "*A", properties };
    const inspect = [
      "self reset cmd",
      ...["numbers", ...Object.keys(properties)].map((k) => `child ${k} arg`),
    ].join("\n");
    const read = (state = "initial") => {
      if ("sip-timeout" in properties) command.mockResolvedValueOnce("1");
      if ("interface" in properties || "name" in properties) command.mockResolvedValueOnce("0");
      if (menu === "/ip/nat-pmp/interfaces") command.mockResolvedValueOnce("0");
      return command
        .mockResolvedValueOnce(inspect)
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce(state);
    };
    read();
    const plan = JSON.parse((await run(tool, request)) as string);
    expect(plan.command).toContain("reset numbers=*A");
    if (menu.endsWith("/interfaces")) {
      expect(command.mock.calls[0]?.[0]).toContain('and .id!="*A"');
      expect(command.mock.calls.at(-2)?.[0]).toContain("and !dynamic");
    }
    const apply = () => run(tool, { ...request, confirm_target: plan.confirm_target });
    read("modified");
    expect(await apply()).toContain("Preview again");
    for (const [count, result] of [
      ["0", "unconfirmed"],
      ["1", "verified"],
    ] as const) {
      read()
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce("after")
        .mockResolvedValueOnce(count);
      expect(await apply()).toContain(result);
      const check = command.mock.calls.at(-1)?.[0];
      expect(check).toContain("print count-only where .id=*A");
      expect(check).toContain(expected);
    }
  },
);

test("service helpers enforce port limits, exact SIP durations and row identity", async () => {
  const firewall = "/ip/firewall/service-port",
    hotspot = "/ip/hotspot/service-port";
  const edit = (menu: string, properties: Record<string, unknown>) =>
    run("edit_routeros_item", { menu, id: "*A", properties, confirm_target: `${menu} *A` });
  for (const menu of [firewall, hotspot]) {
    for (const ports of [-1, 65536, "10,,20", "1,2,3,4,5,6,7,8,9"])
      expect(await edit(menu, { ports })).toContain("eight");
    expect(
      await run("reset_routeros_properties", { menu, id: "*A", properties: { ports: 21 } }),
    ).toContain("disabled");
  }
  expect(await edit(hotspot, { ports: 0 })).toContain("1..65535");
  for (const time of ["1500ms", "4294967296s", "none"])
    expect(await edit(firewall, { "sip-timeout": time })).toContain("whole seconds");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await edit(firewall, { "sip-direct-media": false })).toContain("Select the SIP helper");
  expect(command.mock.calls[0]?.[0]).toContain(".id=*A and name=sip");
  expect(command).toHaveBeenCalledTimes(1);
  for (const ports of [0, "1,2,3,4,5,6,7,65535", ""]) {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    expect(await edit(firewall, { ports, "sip-timeout": "4294967295s" })).toContain("verified");
    expect(command.mock.calls.at(-1)?.[0]).toContain(ports === "" ? "!ports" : `ports=${ports}`);
  }
});

test.each(["/ip/nat-pmp/interfaces", "/ip/upnp/interfaces"])(
  "%s requires an interface role and verifies forced-ip removal",
  async (menu) => {
    const id = "*B",
      target = { menu, id, confirm_target: `${menu} ${id}` },
      properties = { interface: "ether3", disabled: true };
    expect(await run("reset_routeros_properties", { menu, id, properties })).toContain(
      "interface, type",
    );
    expect(await run("add_routeros_item", { menu, confirm_menu: menu, properties })).toContain(
      "interface and type",
    );
    expect(
      await run("edit_routeros_item", { ...target, properties: { "forced-ip": "not-an-ip" } }),
    ).toContain("IPv4");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
    expect(await run("edit_routeros_item", { ...target, unset: ["forced-ip"] })).toContain(
      "unconfirmed",
    );
    expect(command.mock.calls[0]?.[0]).toContain("and !dynamic");
    expect(command.mock.calls.at(-1)?.[0]).toContain("and !forced-ip");
    const copy = (properties: Record<string, unknown>) =>
      run("add_routeros_item", {
        menu,
        confirm_menu: menu,
        properties: { "copy-from": id, disabled: true, ...properties },
      });
    command.mockClear();
    expect(await copy({})).toContain("new interface");
    command.mockResolvedValueOnce("1");
    expect(await copy({ interface: "ether1" })).toContain("Duplicate");
    expect(command).toHaveBeenCalledTimes(1);
    if (menu === "/ip/nat-pmp/interfaces") {
      command.mockResolvedValueOnce("0").mockResolvedValueOnce("1");
      expect(await copy({ interface: "ether4" })).toContain("only one external");
      expect(command.mock.calls.at(-1)?.[0]).toContain("type=external and .id=*B");
      command.mockResolvedValueOnce("1");
      expect(
        await run("edit_routeros_item", { ...target, properties: { type: "external" } }),
      ).toContain("only one external");
      expect(command.mock.calls.at(-1)?.[0]).toContain('type=external and .id!="*B"');
    }
  },
);

test("Layer7 reset cannot discard a missing pattern or its name", async () => {
  const menu = "/ip/firewall/layer7-protocol";
  for (const properties of [{ name: "lab" }, { regexp: "^test" }, { name: " ", regexp: "^test" }])
    expect(await run("reset_routeros_properties", { menu, id: "*1", properties })).toMatch(
      /^Error:/,
    );
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0");
  expect(
    await run("add_routeros_item", {
      menu,
      confirm_menu: menu,
      properties: { name: "lab", regexp: "^test" },
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls.at(-1)?.[0]).toContain("where .id=*F and name=lab and regexp=");
});

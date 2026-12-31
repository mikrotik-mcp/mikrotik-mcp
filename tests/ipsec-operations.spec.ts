import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { cliToolForQuery } from "../src/core/tool-search";
import { bindings } from "../src/tools/operations/coverage";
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
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true");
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

test("one IPsec disconnection guards the live ID, address and initiator SPI on-device", async () => {
  const name = "disconnect_ipsec_peer";
  const path = "/ip/ipsec/active-peers/remove";
  expect(cliToolForQuery(path)).toBe(name);
  expect(bindings(path, [])).toContainEqual(
    expect.objectContaining({ tool: name, fields: ["numbers"] }),
  );
  const input = {
    numbers: "*B",
    expected_remote_address: "192.0.2.2",
    expected_spii: "00112233445566AF",
    confirm: true,
  };
  for (const bad of [
    { numbers: "0" },
    { numbers: "*B,*C" },
    { confirm: false },
    { expected_remote_address: "" },
    { expected_spii: "00" },
  ])
    await expect(run(name, { ...input, ...bad })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("changed")
    .mockResolvedValueOnce("failure: no permissions")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0");
  expect(await run(name, input)).toContain("changed");
  expect(await run(name, input)).toContain("unconfirmed");
  expect(await run(name, input)).toContain("unconfirmed");
  expect(await run(name, input)).toContain("disconnected");
  for (const [cmd] of command.mock.calls) {
    expect(cmd).toContain(
      'find where .id=*B and remote-address="192.0.2.2" and spii="00112233445566af"',
    );
    expect(cmd).toContain(
      "[:len $ids]=1) do={ /ip ipsec active-peers remove numbers=[:pick $ids 0]",
    );
    expect(cmd).not.toContain("kill-connections");
  }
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

test("IPsec identity creation verifies the returned ID without printing credentials", async () => {
  const input = {
    peer: "branch",
    auth_method: "eap",
    eap_methods: "eap-peap,eap-ttls",
    username: "lab",
    password: "fixture-value",
    disabled: true,
  };
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1").mockResolvedValueOnce("true");
  expect(await run("create_ipsec_identity", input)).toContain("verified *F");
  expect(command.mock.calls[0]?.[0]).toContain(
    ":put [/ip ipsec identity add peer=branch auth-method=eap",
  );
  const check = command.mock.calls[2]?.[0];
  expect(check).toContain("get number=*F value-name=eap-methods as-string");
  expect(check).toContain('"eap-peap,eap-ttls"');
  expect(check).not.toMatch(/password|username|secret|fixture-value/);
  command.mockResolvedValueOnce("*E").mockResolvedValueOnce("1").mockResolvedValueOnce("false");
  expect(await run("create_ipsec_identity", input)).toContain("unconfirmed");
  expect(command.mock.calls.some(([s]) => s.includes("print detail"))).toBe(false);
});
test("IPsec authentication inputs reject ignored methods before writing", async () => {
  for (const args of [
    { auth_method: "eap" },
    { eap_methods: "eap-tls" },
    { certificate: "client" },
    { remote_certificate: "server" },
    { match_by: "certificate" },
  ]) {
    expect(await run("create_ipsec_identity", { peer: "test", ...args })).toMatch(/^Error:/);
  }
  for (const v of ["peap", "eap-peap,", "eap-peap,eap-invalid"]) {
    await expect(
      run("update_ipsec_identity", { id: "*B", confirm: true, eap_methods: v }),
    ).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("pre-shared-key");
  expect(
    await run("update_ipsec_identity", { id: "*B", confirm: true, eap_methods: "eap-tls" }),
  ).toContain("requires auth_method=eap");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    ":put [/ip ipsec identity get number=*B value-name=auth-method as-string]",
  ]);
});
test("an existing EAP identity verifies the new certificate binding and rejects an ignored write", async () => {
  command
    .mockResolvedValueOnce("eap")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("false");
  expect(
    await run("update_ipsec_identity", { id: "*F", confirm: true, remote_certificate: "new-cert" }),
  ).toContain("settings unconfirmed");
  expect(command.mock.calls[2]?.[0]).toBe(
    "/ip ipsec identity set numbers=*F remote-certificate=new-cert",
  );
  expect(command.mock.calls[4]?.[0]).toContain(
    "get number=*F value-name=remote-certificate as-string",
  );
});
test("IPsec identity verification includes disabled state and comment removal but excludes credentials", async () => {
  const input = {
    id: "*B",
    confirm: true,
    unset: ["comment"],
    disabled: true,
    secret: "fixture-secret",
  };
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true");
  expect(await run("update_ipsec_identity", input)).toContain("accepted");
  const check = command.mock.calls[3]?.[0];
  expect(check).toContain('value-name=disabled as-string]]="yes"');
  expect(check).toContain('value-name=comment as-string]]=""');
  expect(check).not.toContain("secret");
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("secret=fixture-secret"));
  const result = await run("update_ipsec_identity", input);
  expect(result).toContain("unconfirmed");
  expect(result).not.toContain("fixture-secret");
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
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true");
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
  expect(command.mock.calls[3]?.[0]).toContain(
    "get number=*B value-name=generate-policy as-string",
  );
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
    ["1"],
  ],
  [
    { action: "generate", name: "vpn", bits: "8192" },
    "generate vpn bits=8192",
    ["0"],
    "rsa generate-key name=vpn key-size=8192",
    ["1"],
  ],
  [
    { action: "import", name: "vpn", file: "vpn.pem", passphrase: "hidden" },
    "import vpn vpn.pem",
    ["0", "1"],
    "rsa import name=vpn file-name=vpn.pem passphrase=hidden",
    ["1"],
  ],
  [
    { action: "import-public", name: "vpn", file: "vpn.pub" },
    "import-public vpn vpn.pub",
    ["0", "1", "true"],
    "rsa import name=vpn file-name=vpn.pub",
    ["1"],
  ],
  [
    { action: "import-unencrypted", name: "vpn", file: "vpn.key" },
    "import-unencrypted vpn vpn.key",
    ["0", "1"],
    "rsa import name=vpn file-name=vpn.key",
    ["1"],
  ],
  [
    { action: "export-public", name: "vpn", file: "vpn.pub" },
    "export-public vpn vpn.pub",
    ["1", "0", "1"],
    "rsa export-pub-key key=vpn file-name=vpn.pub",
    ["1", "true"],
  ],
  [
    { action: "generate-psk", peer: "edge" },
    "generate-psk edge",
    ["1", "7"],
    "psk generate peer=edge count=1",
    ["8"],
  ],
  [
    { action: "generate-psk", peer: "edge", count: 3, size: 257 },
    "generate-psk edge count=3 size=257",
    ["1", "7"],
    "psk generate peer=edge count=3 size=257",
    ["10"],
  ],
] as const)(
  "IPsec %j restricts target and drops key output",
  async (request, confirm_target, checks, commandText, after) => {
    expect(
      await run("manage_ipsec_key_material", {
        request,
        confirm_target: confirm_target.includes("=")
          ? confirm_target.split(" ").slice(0, 2).join(" ")
          : "other",
      }),
    ).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    for (const value of [...checks, "key=hidden", ...after]) command.mockResolvedValueOnce(value);
    const result = await run("manage_ipsec_key_material", { request, confirm_target });
    expect(result).toContain("submitted");
    expect(result).not.toContain("hidden");
    expect(command.mock.calls[checks.length]?.[0]).toContain(`/ip ipsec key ${commandText}`);
    if (request.action === "generate")
      expect(command.mock.calls.at(-1)?.[0]).toContain(
        `name=vpn and private-key=yes and key-size=${"bits" in request ? request.bits : "4096"}`,
      );
    if (request.action === "import-public")
      expect(command.mock.calls.at(-1)?.[0]).toContain("name=vpn and private-key=no");
    if (request.action === "generate-psk")
      expect(command.mock.calls.at(-1)?.[0]).toBe(
        "/ip ipsec key psk print count-only where peer=edge",
      );
  },
);

test.each([{ count: 0 }, { count: 257 }, { count: 1.5 }, { size: 255 }, { size: 1025 }])(
  "invalid PSK batch %j is refused before SSH",
  async (options) => {
    await expect(
      run("manage_ipsec_key_material", {
        request: { action: "generate-psk", peer: "edge", ...options },
        confirm_target: "generate-psk edge",
      }),
    ).rejects.toThrow();
    expect(command).not.toHaveBeenCalled();
  },
);

test("incomplete peer count, invalid files and interrupted writes never trigger an automatic retry", async () => {
  for (const s of ["1", "8", "", "9"]) command.mockResolvedValueOnce(s);
  expect(
    await run("manage_ipsec_key_material", {
      request: { action: "generate-psk", peer: "edge", count: 2 },
      confirm_target: "generate-psk edge count=2",
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls.filter(([c]) => c.includes("psk generate"))).toHaveLength(1);
  command.mockReset();
  for (const s of ["0", "1", "false"]) command.mockResolvedValueOnce(s);
  expect(
    await run("manage_ipsec_key_material", {
      request: { action: "import-public", name: "vpn", file: "vpn.pub" },
      confirm_target: "import-public vpn vpn.pub",
    }),
  ).toMatch(/^Error/);
  expect(command.mock.calls.at(-1)?.[0]).toContain("BEGIN PUBLIC KEY");
  expect(command.mock.calls.some(([c]) => c.includes("rsa import"))).toBe(false);
  command.mockReset();
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockRejectedValueOnce(new Error("passphrase=hidden"));
  const result = await run("manage_ipsec_key_material", {
    request: { action: "import", name: "vpn", file: "vpn.pem", passphrase: "hidden" },
    confirm_target: "import vpn vpn.pem",
  });
  expect(result).toContain("unconfirmed");
  expect(result).not.toContain("hidden");
  expect(command).toHaveBeenCalledTimes(3);
});

test("a rejected encrypted file never falls back to a plain import", async () => {
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockRejectedValueOnce(new Error("failure: key import failed! passphrase=hidden"));
  const result = await run("manage_ipsec_key_material", {
    request: { action: "import", name: "vpn", file: "vpn.pem", passphrase: "hidden" },
    confirm_target: "import vpn vpn.pem",
  });
  expect(result).toContain("rejected the key file");
  expect(result).not.toContain("hidden");
  expect(command).toHaveBeenCalledTimes(3);
});

test("legacy RSA menu fallback is read-only before a single verified write", async () => {
  command
    .mockRejectedValueOnce(new Error("bad command name rsa"))
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(
    await run("manage_ipsec_key_material", {
      request: { action: "generate", name: "vpn" },
      confirm_target: "generate vpn",
    }),
  ).toContain("submitted");
  expect(command.mock.calls.map(([c]) => c)).toEqual([
    "/ip ipsec key rsa print count-only where name=vpn",
    "/ip ipsec key print count-only where name=vpn",
    "/ip ipsec key generate-key name=vpn key-size=4096",
    "/ip ipsec key print count-only where name=vpn and private-key=yes and key-size=4096",
  ]);
});

test("public RSA export guards the destination and polls only the new file after an empty receipt", async () => {
  for (const value of ["1", "0", "1", "array:0", "0", "1", "true"])
    command.mockResolvedValueOnce(value);
  expect(
    await run("manage_ipsec_key_material", {
      request: { action: "export-public", name: "vpn", file: "lab.pub", as_value: true },
      confirm_target: "export-public vpn lab.pub",
    }),
  ).toBe("[]");
  const writes = command.mock.calls.filter(([line]) => line.includes("export-pub-key"));
  expect(writes).toHaveLength(1);
  expect(writes[0]?.[0]).toContain("/file find where name=lab.pub");
  expect(writes[0]?.[0]).toContain("[:len $receipt]");
  expect(command.mock.calls.at(-1)?.[0]).toContain("BEGIN PUBLIC KEY");
});

test.each([
  ["array:0", "3", true],
  ["array:0", "2", false],
  ["array:1", "3", false],
  ["key=private", "3", false],
] as const)("PSK receipt %s requires the exact count delta (%s)", async (receipt, after, ok) => {
  for (const value of ["1", "1", receipt, after]) command.mockResolvedValueOnce(value);
  const result = await run("manage_ipsec_key_material", {
    request: { action: "generate-psk", peer: "edge", count: 2, as_value: true },
    confirm_target: "generate-psk edge count=2",
  });
  if (ok) expect(result).toBe("[]");
  else expect(result).toContain("unconfirmed");
  expect(result).not.toContain("private");
  expect(command.mock.calls[2]?.[0]).toContain("generate peer=edge count=2 as-value]");
  expect(command).toHaveBeenCalledTimes(4);
});

test("legacy public RSA import verifies the envelope and key type without JSON serialization", async () => {
  for (const value of ["bad command name rsa", "0", "1", "true", "array:0", "1"])
    command.mockResolvedValueOnce(value);
  expect(
    await run("manage_ipsec_key_material", {
      request: { action: "import-public", file: "lab.pub", name: "vpn", as_value: true },
      confirm_target: "import-public vpn lab.pub",
    }),
  ).toBe("[]");
  expect(command.mock.calls[4]?.[0]).toContain(
    "/ip ipsec key import name=vpn file-name=lab.pub as-value]",
  );
  expect(command.mock.calls[4]?.[0]).not.toContain(":serialize");
  expect(command.mock.calls[5]?.[0]).toContain("private-key=no");
});

test.each([
  ["psk/generate", "peer count size as-value"],
  ["rsa/export-pub-key", "key file-name as-value"],
  ["rsa/generate-key", "name key-size"],
  ["rsa/import", "name file-name passphrase as-value"],
])("IPsec discovery and argument coverage agree for %s", (suffix, fields) => {
  const path = `/ip/ipsec/key/${suffix}`;
  expect(cliToolForQuery(path)).toBe("manage_ipsec_key_material");
  expect(bindings(path, [])).toContainEqual(
    expect.objectContaining({ tool: "manage_ipsec_key_material", fields: fields.split(" ") }),
  );
});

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
    command.mockResolvedValueOnce("");
    await run(name, input);
    expect(command.mock.calls[0]?.[0]).toContain(defaults);
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("true");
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
    .mockResolvedValueOnce("true")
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
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true");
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
      command.mockClear();
      if (name.startsWith("update")) command.mockResolvedValueOnce("*A");
      command.mockResolvedValueOnce("");
      if (name.startsWith("update")) command.mockResolvedValueOnce("true");
      await run(name, input);
      expect(command.mock.calls.find(([text]) => / (add|set) /.test(text))?.[0]).toContain(
        `auth-algorithms="" enc-algorithms=${input.enc_algorithms}`,
      );
    }
  },
);

test.each([
  ["profile", { lifetime: "1h500ms" }],
  ["profile", { dpd_interval: "1500ms" }],
  ["profile", { dpd_interval: "3601s" }],
  ["profile", { dpd_maximum_failures: 101 }],
  ["profile", { lifebytes: 4294967296 }],
  ["proposal", { lifetime: "4294967296s" }],
  ["proposal", { lifetime: "0.001s" }],
  ["policy", { ipsec_protocols: "esp,ah" }],
  ["peer", { port: 65536 }],
] as const)("IPsec %s rejects invalid or lossy settings", async (kind, patch) => {
  for (const op of ["create", "update"])
    await expect(
      run(`${op}_ipsec_${kind}`, { name: "lab", id: "*A", confirm: true, ...patch }),
    ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("IPsec writes stop on ignored or conflicting options before device I/O", async () => {
  for (const [name, input] of [
    ["create_ipsec_policy", { template: true, src_port: 443 }],
    ["update_ipsec_policy", { confirm: true, id: "*A", action: "none", tunnel: true }],
    ["create_ipsec_peer", { name: "site", passive: true, port: 500 }],
    ["update_ipsec_peer", { name: "site", port: 500, unset: ["port"] }],
    ["create_ipsec_profile", { name: "site", dpd_interval: "0s", dpd_maximum_failures: 3 }],
  ] as const)
    expect(await run(name, input)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});
test("profile edits normalize whole seconds and verify the renamed ID", async () => {
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("").mockResolvedValueOnce("true");
  expect(
    await run("update_ipsec_profile", {
      name: "site",
      new_name: "two sites",
      lifetime: "4294967295s",
      dpd_interval: "3600000ms",
      dpd_maximum_failures: 100,
      unset: ["lifebytes", "prf_algorithm"],
    }),
  ).toContain("verified *A");
  const [lookup, write, read] = command.mock.calls.map(([text]) => text);
  expect(lookup).toBe(":put [/ip ipsec profile find where name=site]");
  expect(write).toContain(
    'name="two sites" prf-algorithm=auto lifetime=4294967295s lifebytes=0 dpd-interval=3600s dpd-maximum-failures=100 numbers=*A',
  );
  expect(read).toContain("get number=*A value-name=name as-string");
  expect(read).toContain('="two sites"');
  expect(read).toContain(':totime "4294967295s"');
});
test("peer edits clear an override without disclosing PPK values", async () => {
  command.mockResolvedValueOnce("*B").mockResolvedValueOnce("").mockResolvedValueOnce("false");
  const args = {
    name: "site",
    port: 0,
    ppk_secret: "private-test",
    unset: ["local_address", "comment"],
  };
  expect(await run("update_ipsec_peer", args)).toContain("unconfirmed");
  expect(command.mock.calls[1][0]).toContain('local-address=0.0.0.0 port=0 comment=""');
  expect(command.mock.calls[2][0]).not.toMatch(/ppk|private-test|print detail/);
  command.mockResolvedValueOnce("*B").mockRejectedValueOnce(new Error("private-test"));
  expect(await run("update_ipsec_peer", args)).toMatch(/^Error: IPsec update unconfirmed/);
});
test("IPsec edits and removals require a single stable match and confirm removal", async () => {
  command.mockResolvedValueOnce("*A;*B").mockResolvedValueOnce("*A;*B");
  expect(await run("update_ipsec_proposal", { name: "site", lifetime: "1h" })).toContain(
    "ambiguous",
  );
  expect(await run("remove_ipsec_peer", { name: "site" })).toContain("ambiguous");
  expect(command).toHaveBeenCalledTimes(2);
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("remove_ipsec_peer", { name: "site" })).toContain("unconfirmed");
  expect(command.mock.calls[3][0]).toBe("/ip ipsec peer remove numbers=*A");
});
test("new policies verify the saved selectors on the returned ID without printing unrelated rows", async () => {
  command.mockResolvedValueOnce("*D").mockResolvedValueOnce("1").mockResolvedValueOnce("false");
  expect(
    await run("create_ipsec_policy", {
      action: "discard",
      src_port: 0,
      protocol: "tcp",
      disabled: true,
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls[0][0]).not.toMatch(/tunnel|encrypt/);
  expect(command.mock.calls[2][0]).toContain('get number=*D value-name=src-port as-string]]="any"');
  expect(command.mock.calls[2][0]).not.toContain("print detail");
});

test("IPsec checks complete algorithm sets without relying on RouterOS ordering", async () => {
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1").mockResolvedValueOnce("true");
  expect(
    await run("create_ipsec_proposal", {
      name: "site",
      disabled: true,
      enc_algorithms: "aes-128-gcm,aes-256-gcm",
    }),
  ).toContain("verified *F");
  const check = command.mock.calls[2][0];
  expect(check).toContain("[:len $choices0]=2");
  for (const name of ["aes-128-gcm", "aes-256-gcm"])
    expect(check).toContain(`[:find $choices0 "${name}"]`);
  expect(check).toContain('value-name=auth-algorithms as-string]]=""');
});

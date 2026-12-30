import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { ipSshTools } from "../src/tools/ip-ssh";

const command = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx = { device: "lab", info: vi.fn() };
function call(name: string, args: Record<string, unknown> = {}) {
  const tool = ipSshTools.find((item) => item.name === name);
  if (!tool) throw new Error(name);
  return tool.handler(args as never, ctx as never);
}
beforeEach(() => {
  command.mockReset().mockResolvedValue("");
});

test("reading settings distinguishes empty output from a configured SSH server", async () => {
  expect(await call("get_ssh_settings")).toBe("No SSH server settings returned.");
  command.mockResolvedValueOnce("forwarding-enabled=local");
  expect(await call("get_ssh_settings")).toContain("forwarding-enabled=local");
  expect(command.mock.calls[0][0]).toBe("/ip ssh print");
});

test("settings update preserves explicit false values and reads back only after success", async () => {
  expect(await call("set_ssh_settings")).toContain("No settings specified");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("failure: policy locked");
  expect(await call("set_ssh_settings", { strong_crypto: false })).toContain("policy locked");
  expect(command).toHaveBeenCalledTimes(1);
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(
      "forwarding-enabled: local\nstrong-crypto: no\nallow-none-crypto: no\nhost-key-type: rsa\nhost-key-size: 4096",
    );
  expect(
    await call("set_ssh_settings", {
      forwarding_enabled: "local",
      strong_crypto: false,
      allow_none_crypto: false,
      host_key_type: "rsa",
      host_key_size: 4096,
    }),
  ).toContain("forwarding-enabled: local");
  expect(command.mock.calls[1][0]).toBe(
    "/ip ssh set forwarding-enabled=local strong-crypto=no allow-none-crypto=no host-key-type=rsa host-key-size=4096",
  );
  expect(command.mock.calls[2][0]).toBe("/ip ssh print");
});

test("SSH settings reject incompatible key sizes before connecting", async () => {
  const schema = z.object(ipSshTools.find((t) => t.name === "set_ssh_settings")!.inputSchema!);
  expect(schema.safeParse({ host_key_size: 3072 }).success).toBe(false);
  expect(schema.parse({ host_key_size: "4096" })).toMatchObject({ host_key_size: 4096 });
  expect(
    await call("set_ssh_settings", { host_key_type: "ed25519", host_key_size: 4096 }),
  ).toContain("only applies to RSA");
  expect(command).not.toHaveBeenCalled();
});

test("SSH rejects a size-only edit on a non-RSA router before writing", async () => {
  command.mockResolvedValueOnce("host-key-type: ed25519");
  expect(await call("set_ssh_settings", { host_key_size: 4096 })).toContain(
    "requires a verified RSA",
  );
  expect(command.mock.calls.map(([c]) => c)).toEqual(["/ip ssh print"]);
});
test.each([
  [{ known_hosts_validation: true }, "known-hosts-validation: no"],
  [{ password_authentication: "yes-if-no-key" }, "password-authentication: yes"],
  [{ forwarding_enabled: "no" }, "forwarding-enabled: both"],
  [
    { publickey_authentication_options: "touch-required" },
    "publickey-authentication-options: none",
  ],
  [{ strong_crypto: true }, "strong-crypto: no"],
  [{ host_key_type: "rsa", host_key_size: 4096 }, "host-key-type: rsa\nhost-key-size: 2048"],
] as const)("SSH does not report a silent mismatch as successful: %o", async (input, after) => {
  command.mockResolvedValueOnce("").mockResolvedValueOnce(after);
  expect(await call("set_ssh_settings", input)).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledTimes(2);
});

test("key regeneration reports failure or returned device output", async () => {
  command.mockResolvedValueOnce("failure: denied").mockResolvedValueOnce("new fingerprint");
  expect(await call("regenerate_ssh_host_key")).toContain("Failed to regenerate");
  expect(await call("regenerate_ssh_host_key")).toContain("new fingerprint");
  expect(command.mock.calls[0][0]).toBe("/ip ssh regenerate-host-key");
});

test("host key export verifies a new pair and confirms encryption on the router", async () => {
  const args = { key_file_prefix: "edge host", passphrase: "test;phrase" };
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("ed25519.pem\r\ned25519_pub.pem")
    .mockResolvedValueOnce("true");
  const out = await call("export_ssh_host_key", args);
  expect(out).toContain("encrypted private key material");
  expect(out).not.toContain(args.passphrase);
  expect(command.mock.calls[1][0]).toBe(
    '/ip ssh export-host-key key-file-prefix="edge host" passphrase="test;phrase"',
  );
  expect(command.mock.calls[3][0]).toContain(
    'get "edge host_ed25519.pem" contents] 0 37] = "-----BEGIN ENCRYPTED PRIVATE KEY-----"',
  );
  const { auditArguments } = await import("../src/observability/event");
  expect(JSON.stringify(auditArguments("export_ssh_host_key", args, false))).not.toContain(
    args.passphrase,
  );
});

test("host key export rejects collisions and incomplete or unverified files without exposing secrets", async () => {
  const name = "export_ssh_host_key",
    args = { key_file_prefix: "edge", passphrase: "hidden" };
  command.mockResolvedValueOnce("rsa.pem");
  expect(await call(name, args)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
  for (const pair of ["rsa.pem", "rsa.pem\ned25519_pub.pem", "rsa.pem\nrsa_pub.pem"]) {
    command
      .mockReset()
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(pair)
      .mockResolvedValueOnce("false");
    expect(await call(name, args)).toContain("unconfirmed");
  }
  for (const response of ["failure: hidden", new Error("hidden")]) {
    command.mockReset().mockResolvedValueOnce("");
    if (typeof response === "string") command.mockResolvedValueOnce(response);
    else command.mockRejectedValueOnce(response);
    const out = await call(name, args);
    expect(out).toMatch(/^Error/);
    expect(out).not.toContain("hidden");
  }
});

test("legacy SSH host key pair and import commands retain their file arguments", async () => {
  command.mockResolvedValueOnce("").mockResolvedValueOnce("").mockResolvedValueOnce("rsa\nrsa.pub");
  expect(await call("export_ssh_host_key", { key_file_prefix: "edge" })).toContain(
    "private key material",
  );
  expect(command.mock.calls[1][0]).toBe("/ip ssh export-host-key key-file-prefix=edge");
  command
    .mockReset()
    .mockResolvedValueOnce("failure: invalid key")
    .mockResolvedValueOnce("imported");
  expect(
    await call("import_ssh_host_key", {
      private_key_file: "host.key",
      public_key_file: "host.pub",
    }),
  ).toContain("only private_key_file");
  expect(command).not.toHaveBeenCalled();
  expect(
    await call("import_ssh_host_key", { private_key_file: "host.key", passphrase: "test;phrase" }),
  ).toContain("rejected");
  expect(command.mock.calls[0][0]).toBe(
    '/ip ssh import-host-key private-key-file=host.key passphrase="test;phrase"',
  );
  expect(await call("import_ssh_host_key", { private_key_file: "host.key" })).toContain("imported");
});

test("SSH host key import never returns device output or transport errors with secrets", async () => {
  const name = "import_ssh_host_key";
  const args = { private_key_file: "host.pem", passphrase: "not-a-real-secret" };
  const { auditArguments } = await import("../src/observability/event");
  expect(JSON.stringify(auditArguments(name, args, false))).not.toContain(args.passphrase);
  command
    .mockResolvedValueOnce(args.passphrase)
    .mockResolvedValueOnce(`failure: ${args.passphrase}`)
    .mockRejectedValueOnce(new Error(args.passphrase));
  for (const outcome of ["imported", "rejected", "unconfirmed"]) {
    const text = await call(name, args);
    expect(text).toContain(outcome);
    expect(text).not.toContain(args.passphrase);
  }
  expect(command).toHaveBeenCalledTimes(3);
});

test("SSH ciphers preserve ordering and verify continued print lines", async () => {
  command
    .mockResolvedValueOnce("ciphers: auto\r\nstrong-crypto: yes")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(
      "  ciphers: aes-gcm    \r\n           aes-ctr    \r\nstrong-crypto: yes",
    );
  expect(
    await call("set_ssh_settings", { ciphers: "aes-gcm,aes-ctr", strong_crypto: true }),
  ).toContain("updated");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    "/ip ssh print",
    "/ip ssh set strong-crypto=yes ciphers=aes-gcm,aes-ctr",
    "/ip ssh print",
  ]);
  const schema = z.object(ipSshTools.find((t) => t.name === "set_ssh_settings")!.inputSchema!);
  for (const ciphers of ["", "aes-gcm,auto", "aes-ctr,aes-ctr", "null", "3des-cbc", "aes-gcm;quit"])
    expect(schema.safeParse({ ciphers }).success).toBe(false);
});
test("SSH cipher changes reject incompatible or unavailable settings before mutation", async () => {
  for (const patch of [{ allow_none_crypto: true }, { strong_crypto: false }])
    expect(await call("set_ssh_settings", { ciphers: "auto", ...patch })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("ciphers: aes-gcm\nstrong-crypto: no")
    .mockResolvedValueOnce("strong-crypto: yes");
  expect(await call("set_ssh_settings", { ciphers: "auto" })).toContain("Enable strong_crypto");
  expect(await call("set_ssh_settings", { ciphers: "aes-gcm" })).toContain("Cannot verify support");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual(["/ip ssh print", "/ip ssh print"]);
});
test("SSH cipher readback detects dropped entries, ignored strong policy and loss of access", async () => {
  for (const [ciphers, result] of [
    ["aes-gcm,aes-ctr", "ciphers: aes-gcm"],
    ["auto", "ciphers: auto\nstrong-crypto: no"],
    ["aes-gcm", "failure: unavailable"],
  ]) {
    command
      .mockResolvedValueOnce("ciphers: auto")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(result);
    expect(await call("set_ssh_settings", { ciphers, strong_crypto: true })).toMatch(/^Error:/);
  }
  command
    .mockResolvedValueOnce("ciphers: aes-gcm\nstrong-crypto: yes")
    .mockResolvedValueOnce("")
    .mockRejectedValueOnce(new Error("lost"));
  expect(await call("set_ssh_settings", { ciphers: "auto" })).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(12);
});
test("SSH explicitly clears and verifies host validation exceptions", async () => {
  for (const size of ["0", "1"]) {
    command
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("known-hosts-validation: yes")
      .mockResolvedValueOnce(size);
    const result = await call("set_ssh_settings", { known_hosts_trusted_subnets: "" });
    expect(command.mock.calls.at(-3)![0]).toBe('/ip ssh set known-hosts-trusted-subnets=""');
    expect(command.mock.calls.at(-1)![0]).toBe(
      ":put [:len [/ip ssh get known-hosts-trusted-subnets]]",
    );
    expect(result).toContain(size === "0" ? "updated" : "Error:");
  }
});

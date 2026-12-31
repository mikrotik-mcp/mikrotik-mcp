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

function keyRow(id = "*B", owner = "lab", label = "test-key") {
  return [id, owner, label].map((s) => `${Buffer.byteLength(s)}:${s},\r\n`).join("");
}

test.each(["expire-password", "import-private-key", "import-unencrypted-key"])(
  "account %s requires matching user and ID and verifies the change",
  async (action) => {
    const importing = action !== "expire-password";
    const encrypted = action === "import-private-key";
    const input = {
      action,
      id: "*A",
      user: "lab",
      confirm_target: `${action} *A lab${encrypted ? " lab.pem" : importing ? " id_rsa" : ""}`,
      file: encrypted ? "lab.pem" : undefined,
      private_key_file: importing && !encrypted ? "id_rsa" : undefined,
      passphrase: encrypted ? "private" : undefined,
      info: importing ? "test-key" : undefined,
    };
    expect(await run("maintain_router_user", { ...input, user: "other" })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("0").mockResolvedValueOnce("1");
    if (importing)
      command.mockResolvedValueOnce("1").mockResolvedValueOnce("true").mockResolvedValueOnce("");
    command.mockResolvedValueOnce("").mockResolvedValueOnce(importing ? keyRow() : "1");
    expect(await run("maintain_router_user", input)).toMatch(/^Error/);
    expect(await run("maintain_router_user", input)).toContain("accepted");
    expect(command.mock.calls.at(-2)?.[0]).toBe(
      encrypted
        ? "/user ssh-keys private import user=lab private-key-file=lab.pem passphrase=private info=test-key"
        : importing
          ? '/user ssh-keys private import user=lab private-key-file=id_rsa passphrase="" info=test-key'
          : "/user expire-password numbers=*A",
    );
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      importing
        ? "/user ssh-keys private print as-value where user=lab"
        : ".id=*A and name=lab and expired=yes",
    );
  },
);

const encryptedKey = {
  action: "import-private-key",
  id: "*A",
  user: "lab",
  private_key_file: "lab.pem",
  info: "test-key",
  passphrase: "hidden",
  confirm_target: "import-private-key *A lab lab.pem",
};

test("SSH key filenames, formats and passphrase expectations must agree before import", async () => {
  for (const patch of [
    { file: "other.pem" },
    { passphrase: undefined },
    { action: "import-unencrypted-key", confirm_target: "import-unencrypted-key *A lab lab.pem" },
  ])
    expect(await run("maintain_router_user", { ...encryptedKey, ...patch })).toMatch(/^Error/);
  await expect(
    run("maintain_router_user", { ...encryptedKey, private_key_file: "../lab.pem" }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1").mockResolvedValueOnce("false");
  expect(await run("maintain_router_user", encryptedKey)).toContain("format");
  expect(command.mock.calls.at(-1)?.[0]).toContain("BEGIN ENCRYPTED PRIVATE KEY");
  expect(command).toHaveBeenCalledTimes(3);
});

test.each([
  keyRow(),
  keyRow() + keyRow("*C", "other"),
  keyRow() + keyRow("*C", "lab", "wrong"),
  keyRow() + keyRow("*C") + keyRow("*D"),
  "invalid",
])("unverified private key row %s never implies success", async (after) => {
  for (const s of ["1", "1", "true", keyRow(), "", after]) command.mockResolvedValueOnce(s);
  expect(await run("maintain_router_user", encryptedKey)).toMatch(/^Error/);
});

test("SSH transport errors are not echoed and password expiry needs the flag", async () => {
  for (const s of ["1", "1", "true", ""]) command.mockResolvedValueOnce(s);
  command.mockRejectedValueOnce(new Error("passphrase=hidden"));
  const text = await run("maintain_router_user", encryptedKey);
  expect(text).toMatch(/^Error/);
  expect(text).not.toContain("hidden");
  const { auditArguments } = await import("../src/observability/event");
  expect(JSON.stringify(auditArguments("maintain_router_user", encryptedKey, false))).not.toContain(
    "hidden",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(
    await run("maintain_router_user", {
      action: "expire-password",
      id: "*A",
      user: "lab",
      confirm_target: "expire-password *A lab",
    }),
  ).toContain("unconfirmed");
});
test.each([
  ["/user/expire-password", "maintain_router_user", "numbers"],
  [
    "/user/ssh-keys/private/import",
    "maintain_router_user",
    "private-key-file user passphrase info",
  ],
  ["/ip/ssh/export-host-key", "export_ssh_host_key", "key-file-prefix passphrase"],
])("discovery and CLI arguments for %s", (path, tool, fields) => {
  expect(cliToolForQuery(path)).toBe(tool);
  expect(bindings(path, [])).toContainEqual(
    expect.objectContaining({ tool, fields: fields.split(" ") }),
  );
});

test("known hosts checks the wire type and SHA256 fingerprint before any I/O", async () => {
  const data = `${String.fromCharCode(0, 0, 0, 11)}ssh-ed25519${String.fromCharCode(0, 0, 0, 32)}${"x".repeat(32)}`;
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      Uint8Array.from(data, (x) => x.charCodeAt(0)),
    ),
  );
  const input = {
    host: "192.0.2.1",
    confirm_host: "192.0.2.1",
    public_key: `ssh-ed25519 ${btoa(data)}`,
    expected_fingerprint: `SHA256:${btoa(String.fromCharCode(...digest)).slice(0, -1)}`,
  };
  expect(
    await run("pin_router_ssh_host", {
      ...input,
      expected_fingerprint: `SHA256:${"a".repeat(43)}`,
    }),
  ).toMatch(/^Error/);
  expect(
    await run("pin_router_ssh_host", { ...input, public_key: `ssh-ed25519 ${"a".repeat(68)}` }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(await run("pin_router_ssh_host", input)).toMatch(/^Error/);
  expect(
    await run("pin_router_ssh_host", {
      ...input,
      expected_fingerprint: `${input.expected_fingerprint}=`,
      comment: "lab pin",
    }),
  ).toContain("verified");
  expect(command.mock.calls[2]?.[0]).toContain('comment="lab pin"');
  expect(command.mock.calls[2]?.[0]).toContain("/ip ssh known-hosts add host=192.0.2.1");
  expect(command.mock.calls[3]?.[0]).toContain("fingerprint=");
  const copy = () => run("pin_router_ssh_host", { ...input, copy_from: "*A" });
  command.mockClear().mockResolvedValueOnce("0");
  expect(await copy()).toContain("source");
  expect(command).toHaveBeenCalledTimes(1);
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(await copy()).toContain("not verified");
  expect(command.mock.calls[2]?.[0]).toContain(`key="${input.public_key}" copy-from=*A`);
  expect(command.mock.calls[3]?.[0]).toContain(input.expected_fingerprint);
});

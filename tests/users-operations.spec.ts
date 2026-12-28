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

test.each(["expire-password", "import-private-key"])(
  "account %s requires matching user and ID",
  async (action) => {
    const importing = action === "import-private-key";
    const input = {
      action,
      id: "*A",
      user: "lab",
      confirm_target: `${action} *A lab${importing ? " lab.pem" : ""}`,
      file: importing ? "lab.pem" : undefined,
      passphrase: importing ? "private" : undefined,
      info: importing ? "test-key" : undefined,
    };
    expect(await run("maintain_router_user", { ...input, user: "other" })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("0").mockResolvedValueOnce("1");
    if (importing) command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("private");
    expect(await run("maintain_router_user", input)).toMatch(/^Error/);
    expect(await run("maintain_router_user", input)).toContain("accepted");
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      importing
        ? "/user ssh-keys private import user=lab private-key-file=lab.pem passphrase=private info=test-key"
        : "/user expire-password numbers=*A",
    );
  },
);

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
  expect(await run("pin_router_ssh_host", { ...input, comment: "lab pin" })).toContain("verified");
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

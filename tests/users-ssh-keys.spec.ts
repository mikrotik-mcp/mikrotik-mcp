import { utils } from "ssh2";
import { z } from "zod";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { cliToolForQuery } from "../src/core/tool-search";
import { userTools } from "../src/tools/users";
import { createHash } from "node:crypto";
const command = vi.hoisted(() => vi.fn<(text: string) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx = { device: "lab", info: vi.fn(), error: vi.fn() };
const run = async (name: string, args: Record<string, unknown>) => {
  const tool = userTools.find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema!).parse(args) as never, ctx);
};
beforeEach(() => command.mockReset());
const key = utils.generateKeyPairSync("ed25519").public;
const digest = createHash("sha256")
  .update(Buffer.from(key.split(" ")[1]!, "base64"))
  .digest("base64")
  .replace(/=+$/, "");
const fingerprint = `SHA256:${digest}`;
const username = "guest";
const target = JSON.stringify(["lab", username, fingerprint]);
const add = "add_user_ssh_key";
function row(fp = fingerprint, user = username) {
  return ["*B", user, "ed25519", "", fp, "my laptop", ""]
    .map((v) => `${Buffer.byteLength(v)}:${v},\r\n`)
    .join("");
}

test("SSH add previews a fingerprint locally and binds it to the device and username", async () => {
  expect(cliToolForQuery("/user/ssh-keys/add")).toBe(add);
  const input = { username, key: `${key} laptop`, info: "alternate", comment: "work laptop" };
  const preview = await run(add, input);
  expect(preview).toContain(target);
  expect(preview).toContain("overrides info");
  expect(preview).not.toContain(key);
  for (const wrong of [
    target.replace("lab", "other"),
    target.replace(username, "other"),
    target.replace("SHA256", "other"),
  ])
    expect(await run(add, { ...input, confirm_target: wrong })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*b").mockResolvedValueOnce(row());
  expect(await run(add, { ...input, confirm_target: target })).toContain("*B verified");
  expect(command.mock.calls[0]?.[0]).toBe(
    `:put [/user ssh-keys add user=guest key="${key} laptop" info=alternate comment="work laptop"]`,
  );
  expect(command.mock.calls[1]?.[0]).toContain("/user ssh-keys print as-value where user=guest");
});

test("SSH inline assignment rejects private, multiline and malformed data without device I/O", async () => {
  for (const bad of [
    "-----BEGIN PRIVATE KEY-----",
    "ssh-ed25519 not-a-key",
    `${key}\n${key}`,
    key.replace("ssh-ed25519", "ssh-rsa"),
    "ssh-dss AAAA",
  ]) {
    expect(await run(add, { username, key: bad, confirm_target: target })).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
});

test("SSH assignment does not trust a stale row, an unrelated fingerprint or a failure echo", async () => {
  for (const response of [
    row("other"),
    row(fingerprint, "other"),
    row().replace("*B", "*C"),
    "unparseable",
  ]) {
    command.mockResolvedValueOnce("*B").mockResolvedValueOnce(response);
    expect(await run(add, { username, key, confirm_target: target })).toContain("unconfirmed");
  }
  command.mockResolvedValueOnce(`failure: ${key}`);
  expect(await run(add, { username, key, confirm_target: target })).not.toContain(key);
  expect(command).toHaveBeenCalledTimes(9);
});

test("SSH import carries the info label and does not mistake a negative acknowledgement for success", async () => {
  const input = { username, key_file: "public key.pub", info: "my laptop" };
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("failure: key not imported")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("2:*B,5:guest,9:my laptop,");
  expect(await run("set_user_ssh_keys", input)).toContain("Failed to import");
  expect(await run("set_user_ssh_keys", input)).toContain("imported successfully");
  expect(command.mock.calls[1]?.[0]).toBe(
    '/user ssh-keys import user=guest public-key-file="public key.pub" info="my laptop"',
  );
});

test("SSH inventory projects metadata and removal verifies a single stable ID", async () => {
  command.mockResolvedValueOnce(row());
  const result = await run("list_user_ssh_keys", { username });
  expect(result).toContain('".id":"*B"');
  expect(result).toContain(fingerprint);
  expect(command.mock.calls[0]?.[0]).not.toContain('"key"');
  const remove = "remove_user_ssh_key";
  for (const key_id of ["2", "*B,*C", "*B;quit"])
    await expect(run(remove, { key_id })).rejects.toThrow();
  expect(command).toHaveBeenCalledTimes(1);
  const args = { key_id: "*B" };
  command.mockResolvedValueOnce("0");
  expect(await run(remove, args)).toMatch(/^Error:/);
  for (const v of ["1", "", "1", "1", "", "0"]) command.mockResolvedValueOnce(v);
  expect(await run(remove, args)).toContain("unconfirmed");
  expect(await run(remove, args)).toContain("removed successfully");
  expect(command.mock.calls.at(-2)?.[0]).toBe("/user ssh-keys remove numbers=*B");
  expect(command.mock.calls.at(-1)?.[0]).toBe("/user ssh-keys print count-only where .id=*B");
});

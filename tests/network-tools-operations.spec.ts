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

test("fetch verifies HTTPS and avoids body output and disk writes", async () => {
  command.mockResolvedValueOnce("status: finished\ndownloaded: 32KiB\ndata: private");
  const result = await run("fetch_from_router", {
    url: "https://example.org/status",
    method: "head",
  });
  expect(result).toContain("finished");
  expect(result).not.toContain("private");
  expect(command.mock.calls[0]?.[0]).toContain(
    "http-method=head http-max-redirect-count=0 duration=10s idle-timeout=5s output=none check-certificate=yes",
  );
});
test.each([
  "ftp://example.org",
  "https://user:pass@example.org",
  "https://example.org?token=secret",
])("rejects unsafe URLs before device I/O", async (url) => {
  expect(await run("fetch_from_router", { url })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});
test("fetch never reports a partial transfer as success", async () => {
  command.mockResolvedValueOnce("status: downloading");
  expect(await run("fetch_from_router", { url: "http://example.org" })).toContain("Error:");
});

test("updates a single Netwatch host with explicit false", async () => {
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(
    await run("update_netwatch", { host: "example.org", disabled: false, interval: "30s" }),
  ).toContain("accepted");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    ":put [/tool netwatch find where host=example.org]",
    "/tool netwatch set interval=30s disabled=no numbers=*F",
    "/tool netwatch print count-only where .id=*F and host=example.org",
  ]);
});
test("rejects empty patches and ambiguous hosts", async () => {
  const input = { host: "example.org" };
  expect(await run("update_netwatch", input)).toContain("No changes");
  command.mockResolvedValueOnce("*1;*2");
  expect(await run("update_netwatch", { ...input, disabled: true })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});

test("allows clearing source address without conflicting changes", async () => {
  const input = { host: "example.org", unset: ["src_address"] };
  expect(await run("update_netwatch", { ...input, src_address: "192.0.2.3" })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  await run("update_netwatch", input);
  expect(command.mock.calls[1]?.[0]).toContain("!src-address");
});

test.each(["remove_netwatch", "update_netwatch"])(
  "%s never repeats a host search inside the write",
  async (name) => {
    for (const raw of ["*A;*B", "*C", "failure: denied", ""]) {
      command.mockResolvedValueOnce(raw);
      expect(await run(name, { id: "*B", host: "192.0.2.1", disabled: true })).toMatch(/^Error:/);
    }
    expect(command).toHaveBeenCalledTimes(4);
    for (const [cmd] of command.mock.calls)
      expect(cmd).toBe(":put [/tool netwatch find where host=192.0.2.1 and .id=*B]");
  },
);
test("Netwatch can move one matching probe to a new host and rejects stale readback", async () => {
  for (const rows of ["1", "0"]) {
    command
      .mockReset()
      .mockResolvedValueOnce("*b")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(rows);
    const out = await run("update_netwatch", {
      id: "*B",
      host: "192.0.2.1",
      new_host: "192.0.2.2",
    });
    expect(command.mock.calls[1]?.[0]).toBe("/tool netwatch set host=192.0.2.2 numbers=*b");
    expect(command.mock.calls[2]?.[0]).toContain("where .id=*b and host=192.0.2.2");
    expect(out).toContain(rows === "1" ? "accepted" : "unconfirmed");
  }
});
test("Netwatch detail uses the returned ID and excludes script bodies at the router", async () => {
  command
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("*B host=192.0.2.2")
    .mockResolvedValueOnce("*B host=192.0.2.2");
  expect(await run("add_netwatch", { host: "192.0.2.2", disabled: true })).toContain("*B");
  await run("get_netwatch", { host: "192.0.2.2", id: "*B" });
  const [, added, get] = command.mock.calls;
  expect(added?.[0]).toContain("where .id=*B");
  expect(get?.[0]).toContain("where host=192.0.2.2 and .id=*B");
  for (const line of [added?.[0], get?.[0]]) {
    expect(line).toContain("show-ids proplist=");
    expect(line).not.toContain("-script");
  }
});

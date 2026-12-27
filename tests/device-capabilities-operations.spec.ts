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

test("inspects commands as comma-separated paths, without executing the operation", async () => {
  command.mockResolvedValueOnce("type=child name=address node-type=arg");
  expect(
    await run("inspect_routeros_command", { path: "/ip firewall/address-list add" }),
  ).toContain("node-type=arg");
  expect(command.mock.calls[0]?.[0]).toBe(
    "/console inspect request=child path=ip,firewall,address-list,add without-paging",
  );
});
test.each(["/interface/dot1x/server/active", "/ip proxy cache-contents"])(
  "qualifies advertised creation commands for runtime rows at %s",
  async (path) => {
    const menu = "TYPE   NAME    NODE-TYPE\nchild  add     cmd";
    const args = "self   add        cmd\nchild  copy-from  arg";
    for (const [suffix, reply] of [
      ["", menu],
      ["/add", args],
    ] as const) {
      command.mockResolvedValueOnce(reply);
      const result = await run("inspect_routeros_command", { path: path + suffix });
      expect(result).toContain(reply);
      expect(result).toContain("rejected add copy-from");
      expect(result).toContain("7.25.3");
    }
    expect(command.mock.calls.map(([text]) => text)).toEqual(
      ["", ",add"].map(
        (suffix) =>
          `/console inspect request=child path=${path.slice(1).replaceAll(/[ /]/g, ",")}${suffix} without-paging`,
      ),
    );
  },
);

test.each([
  ["/ip/proxy/cache-contents", "child  print  cmd"],
  ["/interface/dot1x/server/active/add", "self  add  cmd\nchild  address  arg"],
  ["/ip/proxy/cache-contents/print", "child  add  cmd"],
  ["/ip/firewall/address-list/add", "child  copy-from  arg"],
])("leaves unrelated inspection results intact at %s", async (path, reply) => {
  command.mockResolvedValueOnce(reply);
  expect(await run("inspect_routeros_command", { path })).toBe(reply);
});

test("rejects script syntax and assignment in inspection inputs", async () => {
  for (const path of ["/ip; /quit", "/ip/../user", "/ip firewall print where name=x"]) {
    const result = await run("inspect_routeros_command", { path }).catch(() => "Error:");
    expect(result).toContain("Error:");
  }
  expect(command).not.toHaveBeenCalled();
});

test("console inspection preserves completion offsets and singleton highlight arrays", async () => {
  const name = "inspect_routeros_command";
  const highlight = { type: "highlight", highlight: ["cmd", "cmd"] };
  const completion = {
    type: "completion",
    completion: "print",
    offset: 0,
    style: "cmd",
    text: "Print values",
  };
  const syntax = { type: "syntax", symbol: "print", "symbol-type": "explanation" };
  const rows = [highlight, completion, syntax];
  command
    .mockResolvedValueOnce(JSON.stringify(rows))
    .mockResolvedValueOnce(JSON.stringify(highlight));
  const args = { request: "completion,highlight,syntax", path: "ip,address", input: "pr" };
  expect(await run(name, args)).toMatchObject({ structuredContent: { rows } });
  expect(command.mock.calls[0]?.[0]).toContain(
    "request=completion,highlight,syntax path=ip,address input=pr as-value",
  );
  expect(await run(name, { request: "highlight", input: "pr" })).toMatchObject({
    structuredContent: { rows: [highlight] },
  });
  expect(command.mock.calls[1]?.[0]).not.toContain("path=");
});

test("console inspection handles omitted root, self filtering and incomplete replies", async () => {
  const name = "inspect_routeros_command";
  const self = { type: "self", name: "address", "node-type": "dir" };
  command
    .mockResolvedValueOnce("root")
    .mockResolvedValueOnce(JSON.stringify([self, { type: "child", name: "print" }]))
    .mockResolvedValueOnce("null")
    .mockResolvedValueOnce("failure: unavailable");
  await run(name, {});
  expect(command.mock.calls[0]?.[0]).toBe("/console inspect request=child without-paging");
  expect(await run(name, { request: "self", path: "/ip/address" })).toMatchObject({
    structuredContent: { rows: [self] },
  });
  expect(await run(name, { request: "completion", input: "/ip/address/print " })).toMatchObject({
    structuredContent: { rows: [] },
  });
  expect(command.mock.calls[2]?.[0]).toContain('input="/ip/address/print "');
  expect(await run(name, { request: "syntax", input: "/ip" })).toMatch(/^Error/);
});

test("inspection never executes a fragment or accepts script syntax and secret assignments", async () => {
  const name = "inspect_routeros_command";
  for (const input of ["[system reboot]", "/ip; /quit", "/user set password=abc", "pr\n/quit"])
    await expect(run(name, { request: "completion", input })).rejects.toThrow();
  await expect(run(name, { request: "completion,invalid", input: "pr" })).rejects.toThrow();
  expect(await run(name, { request: "highlight" })).toMatch(/^Error/);
  expect(await run(name, { input: "pr" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});

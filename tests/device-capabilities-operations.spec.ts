import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { runtimeRowCommands } from "../src/core/routeros-menus";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => command.mockReset());

async function runtimeHelp(input: Record<string, unknown>) {
  const reply = await run("describe_routeros_fields", input);
  if (typeof reply !== "string") throw new TypeError("Expected JSON text");
  return JSON.parse(reply);
}

test("runtime suggestions explain the inspected action without offering writes or contacting a router", async () => {
  for (const [menu, actions, warning] of runtimeRowCommands) {
    for (const operation of actions) {
      const result = await runtimeHelp({ menu, operation });
      expect(result).toMatchObject({
        path: `${menu}/${operation}`,
        executable: false,
        warning,
        fields: [],
        inspection: { tool: "read_routeros_table", arguments: { menu } },
      });
      expect(result.inspection.arguments.fields.length).toBeGreaterThan(0);
      expect(result.console.arguments[0]).not.toHaveProperty("advertised");
      expect(result).not.toHaveProperty("edit");
      expect(result).not.toHaveProperty("add");
    }
  }
  expect(command).not.toHaveBeenCalled();
});

test("distinguishes runtime edit and unset selectors and keeps completion within public choices", async () => {
  const input = { menu: "/routing/isis/neighbor", operation: "unset", live: true };
  expect(await run("describe_routeros_fields", { ...input, field: "instance" })).toContain(
    "outside",
  );
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce(
      "self  unset  cmd\nchild  numbers  arg\nchild  value-name  arg\nchild  hidden  arg",
    )
    .mockResolvedValueOnce(
      JSON.stringify(
        ["state", "hidden", "instance"].map((completion) => ({ type: "completion", completion })),
      ),
    );
  const result = await runtimeHelp(input);
  expect(result.console).toEqual({
    arguments: [
      { name: "numbers", advertised: true },
      { name: "value-name", advertised: true },
    ],
    value_names: [{ name: "state", advertised: true }],
  });
  expect(command.mock.calls[0]?.[0]).toContain("request=child path=routing,isis,neighbor,unset");
  expect(command.mock.calls[1]?.[0]).toContain(
    'request=completion input="/routing isis neighbor unset value-name="',
  );
  const edit = await runtimeHelp({ ...input, operation: "edit", field: "number", live: false });
  expect(edit.console.arguments).toEqual([{ name: "number" }]);
  expect(command).toHaveBeenCalledTimes(2);
});

test("does not claim live support from a different self row or a failed completion", async () => {
  const input = { menu: "/ip/pool/used", operation: "edit", field: "owner", live: true };
  command
    .mockResolvedValueOnce("self  edit-other  cmd\nchild  value-name  arg")
    .mockResolvedValueOnce("self  edit  cmd\nchild  value-name  arg")
    .mockRejectedValueOnce(new Error("unavailable"));
  for (const calls of [1, 3]) {
    const result = await runtimeHelp(input);
    expect(result.console).toEqual({
      arguments: [],
      value_names: [{ name: "owner" }],
      unverified: true,
    });
    expect(command).toHaveBeenCalledTimes(calls);
  }
});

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

test.each([
  ["/user/active", "add"],
  ["/ip/ipsec/active-peers/add", "copy-from"],
  ["/system/script/job/set", "numbers"],
  ["/ip/pool/used/edit", "number"],
  ["/ip/socks/connections", "set"],
  ["/routing/ospf/neighbor/reset", "numbers"],
])("warns about advertised runtime writes and respects projections at %s", async (path, name) => {
  command
    .mockResolvedValueOnce(`child ${name} cmd`)
    .mockResolvedValueOnce(JSON.stringify([{ type: "child", name }]));
  expect(await run("inspect_routeros_command", { path })).toContain("CHR 7.26rc4");
  const result = await run("inspect_routeros_command", {
    path,
    as_value: true,
    proplist: ["type"],
  });
  expect(result).toMatchObject({
    text: '[{"type":"child"}]',
    structuredContent: { rows: [{ type: "child" }], note: expect.stringContaining("CHR 7.26rc4") },
  });
  expect(command.mock.calls[1]?.[0]).toContain("proplist=type,name");
  expect(command).toHaveBeenCalledTimes(2);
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

test("console inspection handles omitted root, self with children and incomplete replies", async () => {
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
    structuredContent: { rows: [self, { type: "child", name: "print" }] },
  });
  expect(await run(name, { request: "completion", input: "/ip/address/print " })).toMatchObject({
    structuredContent: { rows: [] },
  });
  expect(command.mock.calls[2]?.[0]).toContain('input="/ip/address/print "');
  expect(await run(name, { request: "syntax", input: "/ip" })).toMatch(/^Error/);
});

test("path-only syntax and dotted argument help preserve native values", async () => {
  const tool = "inspect_routeros_command";
  const syntax = {
    type: "syntax",
    nested: 0,
    nonorm: false,
    symbol: "Address",
    "symbol-type": "definition",
    text: "A.B.C.D",
  };
  command
    .mockResolvedValueOnce(JSON.stringify(syntax))
    .mockResolvedValueOnce('{"type":"self","name":"local.role","node-type":"arg","extra":123}');
  expect(await run(tool, { request: "syntax", path: "ip,address,add,address" })).toMatchObject({
    structuredContent: { rows: [syntax] },
  });
  expect(command.mock.calls[0]?.[0]).toContain(
    "request=syntax path=ip,address,add,address as-value",
  );
  expect(
    await run(tool, {
      path: "/routing/bgp/connection/add/local.role",
      as_value: true,
      proplist: ["name"],
    }),
  ).toEqual({
    text: '[{"name":"local.role"}]',
    structuredContent: { rows: [{ name: "local.role" }] },
  });
  expect(command.mock.calls[1]?.[0]).toContain(
    "path=routing,bgp,connection,add,local.role proplist=name,type as-value",
  );
});
test("console projection preserves false, zero, empty highlights and runtime warnings", async () => {
  const tool = "inspect_routeros_command";
  command
    .mockResolvedValueOnce(
      '[{"type":"completion","completion":" ", "offset":0,"show":false},{"type":"highlight","highlight":[]}]',
    )
    .mockResolvedValueOnce(
      '[{"type":"self","name":"cache-contents"},{"type":"child","name":"add"}]',
    )
    .mockResolvedValueOnce("NAME\ncache-contents\nadd")
    .mockResolvedValueOnce('{"type":"error","text":"sensitive echo"}');
  expect(
    await run(tool, {
      request: "completion,highlight",
      without_paging: true,
      proplist: ["show", "offset", "highlight"],
    }),
  ).toMatchObject({
    structuredContent: { rows: [{ show: false, offset: 0 }, { highlight: [] }] },
  });
  const a = { path: "ip,proxy,cache-contents", proplist: ["name"] };
  expect(await run(tool, { ...a, as_value: true })).toMatchObject({
    structuredContent: { note: expect.stringContaining("rejected add copy-from") },
  });
  expect(
    await run(tool, { ...a, request: "self", without_paging: false, as_value: false }),
  ).toContain("rejected add copy-from");
  expect(command.mock.calls[2]?.[0]).toBe(
    "/console inspect request=self path=ip,proxy,cache-contents proplist=name",
  );
  expect(await run(tool, { request: "syntax" })).toMatch(/^Error: Could not inspect this path/);
});

test("wireless rates keep the slash inside the argument name", async () => {
  command.mockResolvedValueOnce('{"type":"self","name":"basic-rates-a/g"}');
  await run("inspect_routeros_command", {
    path: "/interface/wireless/set/basic-rates-a/g",
    request: "self",
  });
  expect(command.mock.calls[0]?.[0]).toContain("path=interface,wireless,set,basic-rates-a/g");
});

test("inspection never executes a fragment or accepts script syntax and secret assignments", async () => {
  const name = "inspect_routeros_command";
  for (const input of ["[system reboot]", "/ip; /quit", "/user set password=abc", "pr\n/quit"])
    await expect(run(name, { request: "completion", input })).rejects.toThrow();
  await expect(run(name, { request: "completion,invalid", input: "pr" })).rejects.toThrow();
  await expect(run(name, { request: "highlight", proplist: ["password"] })).rejects.toThrow();
  expect(await run(name, { proplist: ["name", "name"] })).toMatch(/^Error:/);
  expect(await run(name, { input: "pr" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});

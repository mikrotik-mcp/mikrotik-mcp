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

test("update_logging_rule scopes a patch to the confirmed ID without defaults", async () => {
  const input = { id: "*B", confirm: true };
  expect(await run("update_logging_rule", input)).toMatch(/^Error/);
  expect(await run("update_logging_rule", { ...input, comment: "x", confirm: false })).toMatch(
    /^Error/,
  );
  expect(await run("update_logging_rule", { ...input, comment: "x", unset: ["comment"] })).toMatch(
    /^Error/,
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(
    await run("update_logging_rule", { ...input, topics: "info,!debug", prefix: "test" }),
  ).toContain("accepted");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/system logging set numbers=*B topics=info,!debug prefix=test",
  );
  expect(command.mock.calls[0]?.[0]).toBe(command.mock.calls[2]?.[0]);
});
test("update_logging_rule stops on missing targets and RouterOS rejection", async () => {
  const input = { id: "*B", confirm: true, unset: ["comment"] };
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("failure: no permissions");
  expect(await run("update_logging_rule", input)).toMatch(/^Error/);
  expect(await run("update_logging_rule", input)).toContain("rejected");
  expect(command.mock.calls[2]?.[0]).toBe('/system logging set numbers=*B comment=""');
});

test("fixture cleanup refuses other buffers, attached rules and mixed messages", async () => {
  const name = "reset_diagnostic_log_fixture",
    input = { expected_lines: 2, confirm_fixture: "mcp-fixture" };
  await expect(run(name, { ...input, confirm_fixture: "memory" })).rejects.toThrow();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await run(name, input)).toMatch(/^Error/);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce("1");
  expect(await run(name, input)).toMatch(/^Error/);
  expect(command.mock.calls.some(([s]) => s.includes("action clear"))).toBe(false);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(await run(name, input)).toContain("empty");
  expect(command.mock.calls[9]?.[0]).toContain('message="MCP diagnostic test"');
  expect(command.mock.calls[10]?.[0]).toBe("/system logging action clear action=mcp-fixture");
});

test("structured logging cleanup verifies the remaining count even on silent acceptance", async () => {
  for (const remaining of ["1", "0"]) {
    for (const value of ["1", "0", "2", "2", "", remaining]) command.mockResolvedValueOnce(value);
    const out = await run("reset_diagnostic_log_fixture", {
      expected_lines: 2,
      confirm_fixture: "mcp-fixture",
      as_value: true,
    });
    if (remaining === "0") expect(out).toBe('{"remaining":0}');
    else expect(out).toMatch(/^Error:/);
    expect(command.mock.calls.at(-2)?.[0]).toBe(
      "/system logging action clear action=mcp-fixture as-value",
    );
  }
});

test("alphanumeric fixture requires a frozen buffer and a single literal test filter", async () => {
  for (const failure of [0, 1, 2, 3, 4, 5]) {
    command.mockReset();
    ["1", "1", "2", "2", "1", "", "0"].forEach((value, i) =>
      command.mockResolvedValueOnce(failure === i && i < 5 ? "9" : value),
    );
    const result = await run("reset_diagnostic_log_fixture", {
      expected_lines: 2,
      confirm_fixture: "mcpfixture",
    });
    expect(command.mock.calls[0]?.[0]).toContain("memory-stop-on-full=yes and memory-lines=2");
    if (failure < 5) {
      expect(result).toMatch(/^Error/);
      expect(command.mock.calls.some(([cmd]) => cmd.includes("action clear"))).toBe(false);
    } else {
      expect(result).toContain("empty");
      expect(command.mock.calls[4]?.[0]).toContain("MCP diagnostic test");
      expect(command.mock.calls[5]?.[0]).toBe("/system logging action clear action=mcpfixture");
    }
  }
});

test("logging actions expose stable IDs and exact matches without proplist", async () => {
  command.mockResolvedValueOnce(".id=*A name=memory");
  expect(await run("list_logging_actions", { name: "memory" })).toContain(".id=*A");
  const query = command.mock.calls[0][0];
  expect(query).toContain("as-value where name=memory]");
  expect(query).toContain('$r->".id"');
  expect(query).not.toContain("proplist");
  command.mockResolvedValueOnce("");
  await run("list_logging_actions", { name_filter: "mem" });
  expect(command.mock.calls[1][0]).toContain('name~"mem"');
});

test("memory retention checks the selected action and reads back the new value", async () => {
  const name = "set_logging_memory_lines";
  const input = { id: "*A", name: "memory", memory_lines: 2000, confirm: true };
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("2000");
  expect(await run(name, input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledOnce();
  expect(await run(name, input)).toContain("memory-lines=2000");
  for (const [q] of command.mock.calls)
    expect(q).toContain("target=memory and .id=*A and name=memory");
  expect(command.mock.calls[2][0]).toContain("memory-lines=2000");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1000");
  expect(await run(name, input)).toContain("unconfirmed");
});

test("removal fails closed when the rule cannot be verified", async () => {
  command.mockResolvedValueOnce("failure: denied");
  expect(await run("remove_logging_rule", { rule_id: "*A", expected_action: "memory" })).toMatch(
    /^Error/,
  );
  expect(command).toHaveBeenCalledOnce();
  expect(command.mock.calls[0][0]).toContain("find where name=memory");
});

test("logging actions only bind an explicitly selected existing script and verify the binding", async () => {
  const name = "add_logging_action",
    input = { name: "notifyLog", target: "script", script: "reviewed" };
  expect(await run(name, input)).toContain("confirm_scripts");
  expect(await run(name, { ...input, target: "memory", confirm_scripts: true })).toContain(
    "Error:",
  );
  expect(await run(name, { name: "lab", target: "script" })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("*9")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("name=notifyLog");
  expect(await run(name, { ...input, confirm_scripts: true })).toContain("success");
  expect(command.mock.calls[1]?.[0]).toContain("target=script script=reviewed");
  expect(command.mock.calls[2]?.[0]).toContain(
    "where name=notifyLog and target=script and script=reviewed",
  );
});
test("logging action changes to target=script require a paired script name and fail closed on mismatched readback", async () => {
  const name = "edit_routeros_item",
    menu = "/system/logging/action",
    input = { menu, id: "*B", confirm_target: `${menu} *B`, confirm_scripts: true };
  for (const properties of [
    { target: "memory", script: "hook" },
    { target: "unknown" },
    { target: "script" },
    { target: "script", script: ":log info wrong" },
  ]) {
    expect(await run(name, { ...input, properties })).toContain("Error:");
  }
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("*2")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(await run(name, { ...input, properties: { target: "script", script: "hook" } })).toContain(
    "unconfirmed",
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "where .id=*B and target=script and script=hook",
  );
});

test("edit script on an existing script action checks the target before touching the binding", async () => {
  const menu = "/system/logging/action",
    args = {
      menu,
      id: "*4",
      confirm_target: `${menu} *4`,
      properties: { script: "notify" },
      confirm_scripts: true,
    };
  command.mockResolvedValueOnce("0");
  expect(await run("edit_routeros_item", args)).toContain("current script target");
  expect(command).toHaveBeenCalledOnce();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValue("1");
  expect(await run("edit_routeros_item", args)).toContain("accepted");
  expect(command.mock.calls[4]?.[0]).toBe("/system logging action set numbers=*4 script=notify");
});

test("logging rule creation reads just its new ID even when several rules share the same topics", async () => {
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("*F X topics=info");
  expect(await run("add_logging_rule", { topics: "info", disabled: true })).toContain(
    "successfully: *F",
  );
  expect(command.mock.calls[0]?.[0]).toBe(":put [/system logging add topics=info disabled=yes]");
  expect(command.mock.calls[1]?.[0]).toBe("/system logging print detail show-ids where .id=*F");
  command.mockResolvedValueOnce("*F;*D");
  expect(await run("add_logging_rule", { topics: "info" })).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(3);
});
test("an explicit empty topic list and regex clear both filters", async () => {
  command.mockResolvedValue("1");
  expect(
    await run("update_logging_rule", { id: "*B", confirm: true, topics: "", regex: "" }),
  ).toContain("accepted");
  expect(command.mock.calls[1]?.[0]).toContain('topics="" regex=""');
});

const destinations: Record<string, Record<string, string | number | boolean>> = {
  "*5": {
    name: "labMem",
    target: "memory",
    "memory-lines": 101,
    "memory-stop-on-full": true,
    comment: "reset memory",
  },
  "*6": { name: "labEcho", target: "echo", remember: false },
  "*7": {
    name: "labDisk",
    target: "disk",
    "disk-file-name": "lab332disk",
    "disk-lines-per-file": 99,
    "disk-file-count": 5,
    "disk-stop-on-full": true,
  },
  "*8": {
    name: "labEmail",
    target: "email",
    "email-to": "admin@example.invalid",
    "email-cc": "lab@example.invalid,backup@example.invalid",
    "email-start-tls": true,
  },
  "*9": {
    name: "labRemote",
    target: "remote",
    remote: "192.0.2.1",
    "remote-port": 6514,
    "src-address": "192.0.2.10",
    "remote-log-format": "syslog",
    "remote-protocol": "tls",
    "check-certificate": true,
    "syslog-facility": "local3",
    "syslog-severity": "warning",
    "syslog-time-format": "iso8601",
    "add-topics-string": true,
    vrf: "main",
  },
  "*A": {
    name: "labCef",
    target: "remote",
    remote: "192.0.2.2",
    "remote-port": 6514,
    "remote-protocol": "tls",
    "check-certificate": true,
    "remote-log-format": "cef",
    "cef-event-delimiter": "|",
  },
  "*C": { name: "labScript", target: "script", script: "audit332" },
};
const destinationMenu = "/system/logging/action";
const inspectDestinations = [
  "self reset cmd",
  "child numbers arg",
  ...new Set(
    Object.values(destinations).flatMap((v) => Object.keys(v).map((key) => `child ${key} arg`)),
  ),
].join("\n");
test.each(Object.entries(destinations))(
  "reset action %s verifies every requested destination field",
  async (id, properties) => {
    const args = { id, menu: destinationMenu, properties, confirm_scripts: id === "*C" };
    const read = () => {
      command.mockReset();
      if (id === "*C") command.mockResolvedValueOnce("*F");
      if (id === "*7") command.mockResolvedValueOnce("0");
      if (id === "*9") command.mockResolvedValueOnce("1");
      command.mockResolvedValueOnce(inspectDestinations).mockResolvedValueOnce("a".repeat(128));
    };
    read();
    const plan = JSON.parse((await run("reset_routeros_properties", args)) as string);
    expect(plan.command).toContain(`reset numbers=${id}`);
    expect(command.mock.calls.at(-1)?.[0]).toContain("and !default and !managed");
    expect(command.mock.calls.at(-1)?.[0]).toContain("/system logging find where action=");
    for (const [count, result] of [
      ["1", "verified"],
      ["0", "unconfirmed"],
    ]) {
      read();
      command
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce("b".repeat(128))
        .mockResolvedValueOnce(count);
      expect(
        await run("reset_routeros_properties", { ...args, confirm_target: plan.confirm_target }),
      ).toContain(result);
      expect(command.mock.calls.at(-3)?.[0]).toBe(plan.command);
      const verification = command.mock.calls.at(-1)![0];
      expect(verification).toContain(`count-only where .id=${id}`);
      for (const [key, value] of Object.entries(properties)) {
        const field = `${key}=${value === true ? "yes" : value === false ? "no" : String(value)}`;
        expect(plan.command.replaceAll('"', "")).toContain(` ${field}`);
        expect(verification.replaceAll('"', "")).toContain(`and ${field}`);
      }
    }
  },
);
test("logging resets stop for active rules, managed actions and stale approvals", async () => {
  const args = { id: "*6", menu: destinationMenu, properties: destinations["*6"] };
  for (const digest of ["", "a".repeat(128), "b".repeat(128)])
    command.mockResolvedValueOnce(inspectDestinations).mockResolvedValueOnce(digest);
  const reset = "reset_routeros_properties";
  expect(await run(reset, args)).toContain("unreferenced");
  const plan = JSON.parse((await run(reset, args)) as string);
  expect(await run(reset, { ...args, confirm_target: plan.confirm_target })).toContain(
    "state changed",
  );
  expect(command).toHaveBeenCalledTimes(6);
});
test.each([
  [{ name: "test", target: "cmr" }, "Error:"],
  [{ name: "test", target: "memory" }, "memory-lines"],
  [{ name: "test", target: "email" }, "email-to"],
  [{ name: "test", target: "disk" }, "disk-file-name"],
  [
    { name: "test", target: "remote", remote: "192.0.2.1", "remote-protocol": "tls" },
    "check-certificate",
  ],
  [{ name: "test", target: "script", script: "reviewed" }, "confirm_scripts"],
  [{ name: "test", target: "echo", "memory-lines": 32 }, "target=memory"],
  [{ name: "test", target: "memory", "memory-lines": 32, remember: true }, "target=echo"],
] as const)("logging reset rejects missing or inapplicable settings", async (properties, msg) => {
  expect(
    await run("reset_routeros_properties", { menu: destinationMenu, id: "*4", properties }),
  ).toContain(msg);
  expect(command).not.toHaveBeenCalled();
});
test("reject a duplicate disk file and unreviewed script edits", async () => {
  const input = { id: "*7", menu: destinationMenu, confirm_target: `${destinationMenu} *7` };
  expect(
    await run("edit_routeros_item", {
      ...input,
      properties: { target: "script", script: "reviewed" },
    }),
  ).toContain("confirm_scripts");
  command.mockResolvedValueOnce("1");
  expect(await run("edit_routeros_item", { ...input, properties: destinations["*7"] })).toContain(
    "unique",
  );
  expect(command).toHaveBeenCalledOnce();
});
test.each(["0", "*B;*C", "*B\n*D", "*B trailing", "*B\u0000", "*"])(
  "logging filters reject an invalid device response %j before a second command",
  async (id) => {
    command.mockResolvedValueOnce(id);
    expect(await run("list_logging_rules", { action_filter: "memory" })).toContain("No logging");
    expect(command).toHaveBeenCalledTimes(1);
  },
);
test("logging filters preserve the exact hexadecimal ID from the device", async () => {
  command.mockResolvedValueOnce(" *00aB\r\n").mockResolvedValueOnce(".id=*1 topics=info");
  await run("list_logging_rules", { action_filter: "memory" });
  expect(command.mock.lastCall?.[0]).toContain("print as-value where action=*00aB]");
});

test("exact logging action lookup protects listing, creation, update and deletion", async () => {
  command.mockResolvedValue("");
  for (const [name, args] of [
    ["list_logging_rules", { action_filter: "mem" }],
    ["add_logging_rule", { topics: "info", action: "mem" }],
    ["update_logging_rule", { confirm: true, id: "*D", action: "mem" }],
    ["remove_logging_rule", { rule_id: "*D", expected_action: "mem" }],
    [
      "reset_routeros_properties",
      { menu: "/system/logging", id: "*D", properties: { action: "mem", disabled: true } },
    ],
  ] as const)
    expect(await run(name, args)).toMatch(/No logging|full name/);
  expect(command).toHaveBeenCalledTimes(5);
  for (const [cmd] of command.mock.calls)
    expect(cmd).toBe(":put [/system logging action find where name=mem]");
  command
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("*F X topics=info action=memory");
  expect(
    await run("add_logging_rule", { action: "memory", topics: "info", disabled: true }),
  ).toContain("success");
  expect(command.mock.calls.at(-2)?.[0]).toContain("action=*B");
});
test("create validates destination settings, preserves deliberate clears and detects ignored options", async () => {
  const name = "add_logging_action";
  await expect(run(name, { name: "bad-name", target: "memory" })).rejects.toThrow();
  expect(
    await run(name, {
      name: "remote1",
      target: "remote",
      remote_log_format: "cef",
      add_topics_string: true,
    }),
  ).toContain("syslog");
  expect(
    await run(name, {
      name: "remote2",
      target: "remote",
      remote_protocol: "udp",
      check_certificate: true,
    }),
  ).toContain("tls");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("target=email");
  expect(
    await run(name, { name: "notify", target: "email", email_start_tls: true, email_cc: "" }),
  ).toContain("/tool/e-mail");
  expect(command.mock.calls[0][0]).toContain('email-cc=""');
  command.mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(
    await run(name, {
      name: "cef",
      target: "remote",
      remote_log_format: "cef",
      cef_event_delimiter: "",
      remote_port: 0,
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls[3][0]).toContain('cef-event-delimiter=""');
  expect(command.mock.calls[4][0]).toContain("and !remote-port");
});

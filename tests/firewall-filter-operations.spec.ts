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

test.each([
  "filter",
  "mangle",
  "nat",
  "raw",
  "ipv6_filter",
  "ipv6_mangle",
  "ipv6_nat",
  "ipv6_raw",
  "bridge_filter",
  "bridge_nat",
])("%s stores the prefix independently of the log switch", async (scope) => {
  const chain = scope.endsWith("nat") ? "srcnat" : scope.endsWith("raw") ? "prerouting" : "forward";
  const preview = await run(`create_${scope}_rule`, {
    chain,
    action: "log",
    log_prefix: "lab prefix",
    disabled: true,
    preview: true,
  });
  expect(preview).toContain('log-prefix="lab prefix"');
  expect(command).not.toHaveBeenCalled();
  for (const [args, expected] of [
    [{ log_prefix: "new prefix" }, 'log-prefix="new prefix"'],
    [{ log_prefix: "" }, 'log-prefix=""'],
    [{ unset: ["log_prefix"] }, 'log-prefix=""'],
    [{ log: false, log_prefix: "later" }, "log=no log-prefix=later"],
  ] as const) {
    command.mockClear();
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("chain=forward");
    await run(`update_${scope}_rule`, { rule_id: "*A", ...args });
    const cmd = command.mock.calls[1]?.[0];
    expect(cmd).toContain(` set *A ${expected}`);
    if (!("log" in args)) expect(cmd).not.toMatch(/ log=/);
  }
});

const fastTrack = {
  chain: "forward",
  action: "fasttrack-connection",
  hw_offload: false,
  disabled: true,
};
const advertised = "child hw-offload arg";
test("IPv4 FastTrack preview preserves explicit false and unrelated actions reject the option before IO", async () => {
  expect(await run("create_filter_rule", { ...fastTrack, preview: true })).toContain(
    "action=fasttrack-connection hw-offload=no",
  );
  expect(await run("create_filter_rule", { ...fastTrack, action: "accept" })).toContain("Error:");
  expect(
    await run("update_filter_rule", { rule_id: "*1", hw_offload: true, action: "drop" }),
  ).toContain("Error:");
  expect(await run("update_filter_rule", { rule_id: "*1", unset: ["hw_offload"] })).toContain(
    "Error:",
  );
  expect(command).not.toHaveBeenCalled();
});
test("unsupported FastTrack hardware and unverified current actions prevent writes", async () => {
  command.mockResolvedValueOnce("child hw-offload-status arg");
  expect(await run("create_filter_rule", fastTrack)).toContain("No change sent");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await run("update_filter_rule", { rule_id: "*4", hw_offload: true })).toContain(
    "existing FastTrack",
  );
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("offline"));
  expect(
    await run("update_filter_rule", {
      rule_id: "*4",
      hw_offload: false,
      action: "fasttrack-connection",
    }),
  ).toContain("No change sent");
  expect(
    command.mock.calls.every(
      ([c]) => c.startsWith("/console inspect ") || c.includes("print count-only"),
    ),
  ).toBe(true);
});
test("FastTrack creation checks the returned rule ID, action and saved hardware flag", async () => {
  command
    .mockResolvedValueOnce(advertised)
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0 chain=forward action=fasttrack-connection hw-offload=no")
    .mockResolvedValueOnce("*F");
  expect(await run("create_filter_rule", fastTrack)).toContain("created successfully");
  expect(command.mock.calls[0]?.[0]).toContain("ip,firewall,filter,add");
  expect(command.mock.calls[1]?.[0]).toContain("hw-offload=no");
  expect(command.mock.calls[2]?.[0]).toContain(
    "where .id=*F and action=fasttrack-connection and hw-offload=no",
  );
  command.mockResolvedValueOnce(advertised).mockResolvedValueOnce("*3").mockResolvedValueOnce("0");
  expect(await run("create_filter_rule", { ...fastTrack, hw_offload: true })).toContain(
    "Do not repeat creation",
  );
});
test("FastTrack can change hardware offload alone with a stable ID and confirmed action", async () => {
  const input = { rule_id: "0", hw_offload: true };
  command
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(advertised)
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0 chain=forward action=fasttrack-connection hw-offload=yes");
  expect(await run("update_filter_rule", input)).toContain("updated successfully");
  expect(command.mock.calls[1]?.[0]).toContain("where .id=*B and action=fasttrack-connection");
  expect(command.mock.calls[2]?.[0]).toContain("ip,firewall,filter,set");
  expect(command.mock.calls[3]?.[0]).toBe("/ip firewall filter set *B hw-offload=yes");
  expect(command.mock.calls[4]?.[0]).toContain("and hw-offload=yes");
  command
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce(advertised)
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(
    await run("update_filter_rule", {
      ...input,
      action: "fasttrack-connection",
      hw_offload: false,
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls.at(-2)?.[0]).toContain("action=fasttrack-connection hw-offload=no");
});

test.each(["ipv4", "ipv6"])("resets only the selected %s table", async (family) => {
  for (const table of ["filter", "mangle", "nat", "raw"]) {
    command.mockResolvedValueOnce("");
    await run("reset_firewall_rule_counters", { family, table, all: true });
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      `${family === "ipv6" ? "/ipv6" : "/ip"} firewall ${table} reset-counters-all`,
    );
  }
});
test("reset requires an unambiguous scope and a stable ID", async () => {
  const base = { family: "ipv4", table: "filter" };
  for (const extra of [{}, { all: true, rule_id: "*A" }])
    expect(await run("reset_firewall_rule_counters", { ...base, ...extra })).toContain("Error:");
  await expect(run("reset_firewall_rule_counters", { ...base, rule_id: "0" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("failure: no permission");
  expect(await run("reset_firewall_rule_counters", { ...base, rule_id: "*A" })).toContain("Error:");
  expect(command.mock.calls.at(-1)?.[0]).toBe("/ip firewall filter reset-counters numbers=*A");
});

test("filter rule port fields match whole values and keep complete detail records", async () => {
  command.mockResolvedValueOnce(
    "Flags: X - disabled\n 0 chain=forward protocol=tcp dst-port=4430\n 1 chain=forward protocol=tcp dst-port=443\n    new-routing-mark=isp2 in-interface=ether3\n 2 chain=forward protocol=tcp",
  );
  const text = await run("list_filter_rules", { dst_port_filter: "443", protocol_filter: "tcp" });
  expect(command.mock.calls[0]?.[0]).toContain("print detail");
  expect(text).toContain("new-routing-mark=isp2");
  expect(text).not.toContain("4430");
  expect(text).not.toContain("2 chain");
});
test("filter listing preserves RouterOS errors as failures", async () => {
  command.mockResolvedValueOnce("failure: no permissions");
  expect(await run("list_filter_rules", { src_port_filter: "22" })).toContain("Error:");
});

test("logging rule IDs survive reorder and filter prefixes come from as-value", async () => {
  for (const rows of [".id=*A\n.id=*B", ".id=*B\n.id=*A"]) {
    command.mockResolvedValueOnce(rows);
    expect(await run("list_logging_rules")).toContain(rows);
    expect(command.mock.calls.at(-1)?.[0]).toContain("print as-value");
  }
  for (const name of ["list_filter_rules", "get_filter_rule"]) {
    if (name === "get_filter_rule") command.mockResolvedValueOnce("1");
    command
      .mockResolvedValueOnce("0 chain=input action=log")
      .mockResolvedValueOnce(
        JSON.stringify([{ ".id": "*A", chain: "input", "log-prefix": "trial" }]),
      );
    expect(await run(name, { rule_id: "*A" })).toContain("log-prefix=trial");
    expect(command.mock.calls.at(-1)?.[0]).toContain("proplist=chain,log-prefix");
  }
});
test("the supplemental log prefix query respects local interface filters", async () => {
  command
    .mockResolvedValueOnce(
      "0 chain=input action=log in-interface-list=WAN\n1 chain=input action=log out-interface=lan",
    )
    .mockResolvedValueOnce(
      JSON.stringify([
        { ".id": "*A", chain: "input", "in-interface-list": "WAN", "log-prefix": "outside" },
        { ".id": "*B", chain: "input", "out-interface": "lan", "log-prefix": "inside" },
      ]),
    );
  const text = await run("list_filter_rules", { interface_filter: "wan" });
  expect(text).toContain("log-prefix=outside");
  expect(text).not.toContain("inside");
});
test("exact selector preview distinguishes zero and multiple matches", async () => {
  for (const [rows, result] of [
    ["", "0 matches"],
    ["*A\n*D", "2 matches: *A, *D"],
  ]) {
    command.mockResolvedValueOnce(rows);
    expect(await run("preview_filter_selector", { comment: "trial.*", disabled: false })).toContain(
      result,
    );
    expect(command.mock.calls.at(-1)?.[0]).toContain("find where comment=trial.* disabled=no");
  }
});

test("groups are validated before writes and disclose partial success", async () => {
  const entries = ["a", "b", "c"].map((list) => ({ list, address: "192.0.2.1" }));
  await expect(
    run("add_address_list_group", {
      group: "trial",
      entries: [...entries, { list: "d", address: "invalid" }],
    }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*1").mockRejectedValueOnce(new Error("timeout"));
  const report = await run("add_address_list_group", { group: "trial", entries });
  expect(report).toMatchObject({ isError: true, text: expect.stringContaining('"partial":true') });
  expect(command).toHaveBeenCalledTimes(2);
});
test("copies before the successor of a NAT rule", async () => {
  command
    .mockResolvedValueOnce("*A\n*B")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*C")
    .mockResolvedValueOnce("0 chain=dstnat")
    .mockResolvedValueOnce("*A\n*C\n*B");
  await run("copy_firewall_rule", {
    table: "nat",
    copy_from: "*A",
    placement: "after",
    group: "trial",
  });
  expect(command.mock.calls[2][0]).toContain("add copy-from=*A comment=trial place-before=*B");
});
test("cleanup excludes changed NAT rules and unrelated entries", async () => {
  const rule = {
    table: "nat",
    id: "*B",
    chain: "dstnat",
    action: "accept",
    dst_address_list: "trial",
  };
  const item = { table: "address-list", list: "a", address: "192.0.2.1", id: "*A" };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0").mockResolvedValueOnce("0");
  const text = await run("preview_address_list_cleanup", {
    group: "trial",
    targets: [item, rule, { ...item, id: "*C" }],
  });
  expect(JSON.parse(text as string)).toMatchObject({
    matches: [item],
    skipped: [{ id: "*B" }, { id: "*C" }],
  });
  expect(command.mock.calls[1][0]).toContain(
    "nat print count-only where .id=*B comment=trial chain=dstnat action=accept dst-address-list=trial",
  );
});

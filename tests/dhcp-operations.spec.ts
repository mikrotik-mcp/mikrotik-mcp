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
  ["list_dhcp_clients", "/ip dhcp-client"],
  ["list_ipv6_dhcp_clients", "/ipv6 dhcp-client"],
  ["list_dhcp_servers", "/ip dhcp-server"],
  ["list_ipv6_dhcp_servers", "/ipv6 dhcp-server"],
  ["list_ip_dhcp_relays", "/ip dhcp-relay"],
  ["list_ipv6_dhcp_relays", "/ipv6 dhcp-relay"],
])("%s scopes public DHCP layouts and preserves flag semantics", async (name, menu) => {
  command.mockResolvedValue("*A interface=Lab");
  const args = {
    [name === "list_dhcp_clients" ? "exact_interface" : "interface_filter"]: "lab 1",
    invalid: false,
    disabled: "yes",
  };
  for (const print_mode of ["brief", "detail", "terse", "value-list"]) {
    const ids = print_mode !== "value-list";
    expect(await run(name, { ...args, print_mode, show_ids: ids })).toContain("interface=Lab");
    const cmd = command.mock.lastCall![0];
    expect(cmd).toContain(`${menu} print ${print_mode}`);
    expect(cmd).toContain('where ([:tostr $"interface"]="lab 1") and disabled=yes and !invalid');
    expect(cmd.includes("show-ids")).toBe(ids);
    expect(cmd).toContain("proplist=");
    expect(cmd).not.toMatch(/script|reconfigure-key|cmr-address|dns-none/);
    if (menu === "/ip dhcp-relay") expect(cmd).not.toContain("comment");
    if (print_mode === "terse") expect(cmd).toContain("from=[:pick $ids 0 100]");
  }
  expect(await run(name, { print_mode: "value-list", show_ids: true })).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledTimes(4);
});
test("DHCP service readers retain patterns separately from exact selectors", async () => {
  command.mockResolvedValue("*A");
  await run("list_dhcp_clients", { interface_filter: "wan", status_filter: "bound" });
  expect(command.mock.lastCall?.[0]).toContain('where interface~"wan" and status="bound"');
  await run("list_dhcp_servers", { exact_name: "Lab.*", dynamic: "no", disabled_only: true });
  expect(command.mock.lastCall?.[0]).toContain(
    'where name="Lab.*" and disabled=yes and dynamic=no',
  );
  await run("list_ipv6_dhcp_servers", { name_filter: "Lab.*", invalid_only: true });
  expect(command.mock.lastCall?.[0]).toContain('where name~"Lab.*" and invalid=yes');
  await run("list_ipv6_dhcp_clients", { status_filter: "requesting-info...", dynamic: false });
  expect(command.mock.lastCall?.[0]).toContain('where status="requesting-info..." and !dynamic');
  await run("list_ipv6_dhcp_clients", { dynamic: "no" });
  expect(command.mock.lastCall?.[0]).toContain("where dynamic=no");
  await run("list_ip_dhcp_relays");
  expect(command.mock.lastCall?.[0]).toContain("print detail proplist=");
});
test("requesting cannot match stopped when DHCPv6 also has requesting-info...", async () => {
  command.mockResolvedValue("0");
  await run("list_ipv6_dhcp_clients", { status_filter: "requesting" });
  expect(command.mock.lastCall?.[0]).toContain('where status="requesting..."');
  const menu = "/ipv6/dhcp-client";
  await run("read_routeros_table", { menu, where: "status!=requesting", count_only: true });
  expect(command.mock.lastCall?.[0]).toContain('where status!="requesting..."');
  await run("read_routeros_table", { menu, where: "status~requesting", count_only: true });
  expect(command.mock.lastCall?.[0]).toContain('where status~"requesting"');
});
test("bad DHCP client states and mixed selectors cannot silently widen a read", async () => {
  for (const name of ["list_dhcp_clients", "list_ipv6_dhcp_clients"])
    await expect(run(name, { status_filter: "bogus" })).rejects.toThrow();
  await expect(run("list_dhcp_clients", { status_filter: "idle" })).rejects.toThrow();
  expect(
    await run("list_dhcp_clients", { exact_interface: "lan", interface_filter: "x" }),
  ).toContain("Error:");
  for (const extra of [
    { disabled_only: true, disabled: false },
    { invalid_only: true, invalid: "yes" },
    { exact_name: "Lab", name_filter: "Lab" },
  ])
    expect(await run("list_dhcp_servers", extra)).toContain("Error:");
  for (const menu of ["/ip/dhcp-client", "/ipv6/dhcp-client"]) {
    expect(await run("read_routeros_table", { menu, where: "status=bogus" })).toContain("Error:");
    expect(
      await run("read_routeros_table", { menu, filters: [{ field: "status", value: "bogus" }] }),
    ).toContain("Error:");
  }
  expect(command).not.toHaveBeenCalled();
});
test("generic DHCP lookups never match an interface by a shorter prefix", async () => {
  command.mockResolvedValue("0");
  for (const menu of ["/ip/dhcp-client", "/ipv6/dhcp-server", "/ip/dhcp-relay"]) {
    await run("read_routeros_table", { menu, where: "interface=lab", count_only: true });
    expect(command.mock.lastCall?.[0]).toContain('where ([:tostr $"interface"]="lab")');
  }
});
test("lease updates resolve exact pool names and verify the stored reservation", async () => {
  const input = { id: "*A", server: "all", address: "Office", confirm: true };
  command.mockResolvedValueOnce("");
  expect(await run("update_dhcp_lease", input)).toContain("one existing address pool");
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0]?.[0]).toBe(":put [/ip pool find where name=Office]");
  command
    .mockReset()
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1");
  await run("update_dhcp_lease", input);
  expect(command.mock.calls[2]?.[0]).toBe("/ip dhcp-server lease set numbers=*A address=*F");
  expect(command.mock.lastCall?.[0]).toContain(
    'and !dynamic and ([:tostr $"address"]=[/ip pool get number=*F value-name=name])',
  );
});
test("lease filters compare the stored pool name and treat the server default as empty", async () => {
  command.mockResolvedValue("0");
  await run("list_dhcp_leases", { address: "0.0.0.0" });
  expect(command.mock.lastCall?.[0]).toContain('[:tostr $"address"]=""');
  const menu = "/ip/dhcp-server/lease";
  await run("read_routeros_table", {
    menu,
    count_only: true,
    filters: [{ field: "address", operator: "!=", value: "Office" }],
  });
  expect(command.mock.lastCall?.[0]).toContain('[:tostr $"address"]!="Office"');
});

test("DHCP print preserves exact scope and does not turn active columns into a status filter", async () => {
  command.mockResolvedValue("*1 waiting");
  await run("list_dhcp_leases", {
    server: "all",
    print_mode: "active",
    dynamic: false,
    disabled: false,
  });
  expect(command.mock.calls[0]?.[0]).toBe(
    "/ip dhcp-server lease print active show-ids without-paging proplist=status,active-address,active-mac-address,active-server,expires-after,last-seen where (!server or server=all) dynamic=no disabled=no",
  );
  await run("list_dhcp_networks", { print_mode: "value-list", gateway: "192.0.2.1" });
  expect(command.mock.calls[1]?.[0]).toBe(
    "/ip dhcp-server network print value-list where gateway=192.0.2.1",
  );
  await run("list_dhcp_leases", { print_mode: "terse", server: "Lab" });
  expect(command.mock.calls[2]?.[0]).toContain("find where server=Lab");
  expect(command.mock.calls[2]?.[0]).toContain(
    "from=[:pick $ids 0 100] proplist=address,mac-address,server,host-name,status,dynamic,disabled,expires-after,rate-limit,comment",
  );
});
test("DHCPv6 matches a single association including IAID zero and keeps pattern reads", async () => {
  command.mockResolvedValue("*3 waiting");
  const duid = "0x00030001020000000011";
  await run("list_ipv6_dhcp_bindings", {
    duid,
    iaid: 0,
    ia_type: "na",
    address: "2001:db8::5",
    status: "waiting",
    dynamic: false,
    show_ids: false,
  });
  expect(command.mock.calls[0]?.[0]).toBe(
    "/ipv6 dhcp-server binding print detail where duid=0x00030001020000000011 iaid=0 ia-type=na address=2001:db8::5 status=waiting dynamic=no",
  );
  await run("list_ipv6_dhcp_bindings", { duid_filter: "0011", dynamic_only: true });
  expect(command.mock.calls[1]?.[0]).toContain('where duid~"0011" dynamic=yes');
  command.mockResolvedValueOnce("failure: no permission");
  expect(await run("list_ipv6_dhcp_bindings")).toContain("Error:");
});
test("invalid lease filters stop before reading the router", async () => {
  for (const args of [
    { status: "declined" },
    { duid: "0003" },
    { iaid: "0x100000000" },
    { ia_type: "invalid" },
  ])
    await expect(run("list_ipv6_dhcp_bindings", args)).rejects.toThrow();
  await expect(run("list_dhcp_leases", { status: "busy" })).rejects.toThrow();
  for (const args of [
    { duid: "0x0003", duid_filter: "00" },
    { dynamic: false, dynamic_only: true },
    { show_ids: true, print_mode: "value-list" },
  ])
    expect(await run("list_ipv6_dhcp_bindings", args)).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});
test("generic lease filters include omitted server properties and reject unsupported statuses", async () => {
  const menu = "/ip/dhcp-server/lease";
  command.mockResolvedValue('{"total":1,"rows":[{".id":"*1","status":"waiting"}]}');
  await run("read_routeros_table", { menu, filters: [{ field: "server", value: "all" }] });
  expect(command.mock.calls[0]?.[0]).toContain("where (!server or server=all)");
  expect(
    await run("read_routeros_table", { menu, filters: [{ field: "status", value: "busy" }] }),
  ).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});

test("filters DHCP networks by exact prefix", async () => {
  command.mockResolvedValueOnce("address=192.0.2.0/24");
  expect(await run("list_dhcp_networks", { network: "192.0.2.0/24" })).toContain("192.0.2.0/24");
  expect(command.mock.calls[0]?.[0]).toBe(
    '/ip dhcp-server network print detail show-ids where address="192.0.2.0/24"',
  );
});
test("does not mistake a denied DHCP query for an empty list", async () => {
  command.mockResolvedValueOnce("failure: no permission");
  expect(await run("list_dhcp_networks")).toContain("Error:");
});

test.each([
  ["create_dhcp_server", {}],
  ["create_ipv6_dhcp_server", {}],
  ["add_ip_dhcp_relay", { dhcp_server: "192.0.2.2" }],
  ["add_ipv6_dhcp_relay", { dhcp_server: "2001:db8::1" }],
  ["add_dhcp_alert", {}],
] as const)("%s rejects an abbreviated destination before add or copy", async (tool, extra) => {
  for (const copy_from of [undefined, "*A"]) {
    command.mockReset().mockResolvedValueOnce("0");
    const result = await run(tool, {
      ...extra,
      name: "lab",
      interface: "brid",
      copy_from,
      disabled: true,
    });
    expect(result).toContain("destination interface");
    expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
      "/interface print count-only where name=brid",
    ]);
  }
});

test.each(["get_dhcp_server", "get_ipv6_dhcp_server"])(
  "%s projects public fields and stable IDs only",
  async (tool) => {
    command.mockResolvedValueOnce("*F name=lab");
    expect(await run(tool, { name: "lab" })).toContain("*F");
    const read = command.mock.calls[0][0];
    expect(read).toContain("print detail show-ids proplist=comment,");
    expect(read).toContain("where name=lab");
    expect(read).not.toMatch(/lease-script|binding-script/);
  },
);

test.each([
  ["remove_dhcp_server", "/ip dhcp-server", "remove"],
  ["remove_ipv6_dhcp_server", "/ipv6 dhcp-server", "remove"],
  ["remove_ip_dhcp_relay", "/ip dhcp-relay", "remove"],
  ["remove_ipv6_dhcp_relay", "/ipv6 dhcp-relay", "remove"],
  ["enable_ipv6_dhcp_relay", "/ipv6 dhcp-relay", "enable"],
  ["disable_ipv6_dhcp_relay", "/ipv6 dhcp-relay", "disable"],
])("%s rejects ambiguous names and checks the same row after the write", async (tool, path, op) => {
  command.mockResolvedValueOnce("*1;*2");
  expect(await run(tool, { name: "lab" })).toContain("ambiguous");
  expect(command).toHaveBeenCalledOnce();
  command
    .mockClear()
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(op === "remove" ? "1" : "0");
  expect(await run(tool, { name: "lab" })).toContain("before retrying");
  const condition = op === "remove" ? "" : op === "enable" ? " and !disabled" : " and disabled";
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    `:put [${path} find where name=lab]`,
    `${path} ${op} numbers=*A`,
    `${path} print count-only where .id=*A${condition}`,
  ]);
});

test("DHCP alerts use a validated MAC list and verify the returned ID on the requested interface", async () => {
  await expect(
    run("add_dhcp_alert", { interface: "lan", valid_servers: ["bad"] }),
  ).rejects.toThrow();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(
    await run("add_dhcp_alert", {
      interface: "lan",
      valid_servers: ["02:00:00:00:00:ab"],
      disabled: true,
    }),
  ).toContain("verified");
  expect(command.mock.calls[1]?.[0]).toBe(
    ":put [/ip dhcp-server alert add interface=lan disabled=yes valid-server=02:00:00:00:00:AB]",
  );
  expect(command.mock.calls[2]?.[0]).toBe(
    '/ip dhcp-server alert print count-only where .id=*F and ([:tostr $"interface"]="lan")',
  );
});
test("the valid-server CLI name accepts a MAC list without ambiguity", async () => {
  const input = { interface: "lab", valid_server: "02:00:00:00:00:aa,02:00:00:00:00:bb" };
  expect(await run("add_dhcp_alert", { ...input, valid_servers: ["02:00:00:00:00:cc"] })).toContain(
    "not both",
  );
  await expect(run("add_dhcp_alert", { ...input, valid_server: "bad" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  await run("add_dhcp_alert", input);
  expect(command.mock.calls[1]?.[0]).toContain("valid-server=02:00:00:00:00:AA,02:00:00:00:00:BB");
});
test.each([
  ["create_dhcp_server", "lease-script", "lease-time"],
  ["add_dhcp_client", "script", "use-peer-dns"],
  ["create_ipv6_dhcp_server", "binding-script", "address-pool"],
  ["add_ipv6_dhcp_client", "script", "request"],
  ["add_dhcp_alert", "on-alert", "valid-server"],
] as const)("%s checks source hooks and verifies the copied interface", async (tool, hook, key) => {
  const args = { name: "new-entry", interface: "lan", copy_from: "*A" };
  command.mockResolvedValueOnce("1");
  command.mockResolvedValueOnce("false");
  expect(await run(tool, args)).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledTimes(2);
  expect(command.mock.calls[1]?.[0]).toContain(`value-name=${hook}`);
  command.mockClear();
  command.mockResolvedValueOnce("1");
  command
    .mockResolvedValueOnce("true")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true");
  expect(await run(tool, args)).toContain("verified *F");
  const write = command.mock.calls[3]?.[0];
  expect(write).toContain("copy-from=*A]");
  for (const field of [
    key,
    "disabled",
    "lease-time",
    "add-default-route",
    "use-peer-ntp",
    "authoritative",
  ])
    expect(write).not.toContain(` ${field}=`);
  expect(command.mock.calls[5]?.[0]).toContain('.id=*F and ([:tostr $"interface"]="lan")');
  expect(command.mock.calls[6]?.[0]).toContain(`value-name=${hook}`);
});
test("DHCPv4 server and client copies require new names, fresh servers can use native defaults", async () => {
  for (const tool of ["create_dhcp_server", "add_dhcp_client"])
    expect(await run(tool, { interface: "lan", copy_from: "*A" })).toContain("new name");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("*A X name=dhcp1 interface=lan lease-time=30m");
  expect(await run("create_dhcp_server", { interface: "lan" })).toContain("lease-time=30m");
  expect(command.mock.calls[1]?.[0]).toBe(":put [/ip dhcp-server add interface=lan]");
});
test("DHCPv6 allows static address bindings alongside a delegated prefix pool", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("*A name=srv interface=lan");
  expect(
    await run("create_ipv6_dhcp_server", { name: "srv", interface: "lan", prefix_pool: "pd" }),
  ).toContain("success");
  expect(command.mock.calls[1]?.[0]).toContain("prefix-pool=pd");
  expect(command.mock.calls[1]?.[0]).not.toContain("address-pool=");
});
test("ND interface copies retain omission and explicit enable", async () => {
  for (const disabled of [undefined, false]) {
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1");
    expect(await run("add_ipv6_nd", { interface: "lan", copy_from: "*A", disabled })).toContain(
      "verified *F",
    );
    expect(command.mock.calls[2]?.[0]?.includes(" disabled=no")).toBe(disabled === false);
  }
});
test("an invalid alert ID is never reused as selector", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*A *B");
  expect(await run("add_dhcp_alert", { interface: "lan" })).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(2);
});

test("update_dhcp_alert scopes a patch to the confirmed ID without defaults", async () => {
  const input = { id: "*B", confirm: true };
  expect(await run("update_dhcp_alert", input)).toMatch(/^Error/);
  expect(await run("update_dhcp_alert", { ...input, comment: "x", confirm: false })).toMatch(
    /^Error/,
  );
  expect(await run("update_dhcp_alert", { ...input, comment: "x", unset: ["comment"] })).toMatch(
    /^Error/,
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(
    await run("update_dhcp_alert", { ...input, alert_timeout: "10m", disabled: false }),
  ).toContain("accepted");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/ip dhcp-server alert set numbers=*B alert-timeout=10m disabled=no",
  );
  expect(command.mock.calls[0]?.[0]).toBe(command.mock.calls[2]?.[0]);
});
test("update_dhcp_alert stops on missing targets and RouterOS rejection", async () => {
  const input = { id: "*B", confirm: true, unset: ["comment"] };
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("failure: no permissions");
  expect(await run("update_dhcp_alert", input)).toMatch(/^Error/);
  expect(await run("update_dhcp_alert", input)).toContain("rejected");
  expect(command.mock.calls[2]?.[0]).toBe('/ip dhcp-server alert set numbers=*B comment=""');
});

test("DHCP alerts use the same whole-second time forms on create and update", async () => {
  for (const name of ["add_dhcp_alert", "update_dhcp_alert"]) {
    const base = name === "add_dhcp_alert" ? { interface: "lan" } : { id: "*A", confirm: true };
    for (const alert_timeout of ["500ms", "1.5s", "-1", "1:65:00", "4294967296", "7102w"]) {
      await expect(run(name, { ...base, alert_timeout })).rejects.toThrow();
    }
    for (const alert_timeout of ["none", "00:06:57", "00:01", "1m30s", "4294967295"]) {
      command
        .mockReset()
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce(name === "add_dhcp_alert" ? "*F" : "1")
        .mockResolvedValue("1");
      await run(name, { ...base, alert_timeout });
      expect(
        command.mock.calls.some(([cmd]) => cmd.includes(`alert-timeout=${alert_timeout}`)),
      ).toBe(true);
    }
  }
});
test("alert script creation and explicit empty clears check the saved value", async () => {
  const args = { interface: "lan", on_alert: "notify", disabled: true };
  expect(await run("add_dhcp_alert", args)).toContain("confirm_scripts");
  const clear = { confirm: true, id: "*2", unset: ["on_alert", "comment"] };
  expect(await run("update_dhcp_alert", { ...clear, on_alert: "notify" })).toContain("Cannot set");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*2")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true");
  expect(await run("add_dhcp_alert", { ...args, confirm_scripts: true })).toContain("verified");
  expect(command.mock.calls[2]?.[0]).toContain("on-alert=notify");
  for (const reply of ["true", "false"]) {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(reply);
    expect(await run("update_dhcp_alert", clear)).toContain(
      reply === "true" ? "accepted" : "unconfirmed",
    );
    expect(command.mock.calls.at(-3)?.[0]).toContain('on-alert="" comment=""');
    expect(command.mock.calls.at(-1)?.[0]).toContain('get number=*2 value-name=on-alert]]=""');
  }
});

const resetTool = "reset_routeros_properties";
const bindingMenu = "/ipv6/dhcp-server/binding";
const bindingFields = {
  duid: "0x00030001AABBCCDD0001",
  iaid: "0x00ff",
  "ia-type": "na",
  address: "2001:db8::1",
  server: "all",
  disabled: true,
};
test("DHCP row reset rejects missing scope and client identification before issuing a preview", async () => {
  const reset = (menu: string, properties: Record<string, unknown>) =>
    run(resetTool, { menu, id: "*A", properties });
  expect(await reset("/ip/dhcp-server/network", { comment: "lab" })).toContain("Supply address");
  const lease = "/ip/dhcp-server/lease";
  expect(await reset(lease, { address: "192.0.2.1", disabled: true })).toContain("Supply server");
  expect(await reset(lease, { address: "192.0.2.1", server: "all", disabled: true })).toContain(
    "client MAC",
  );
  expect(await reset(bindingMenu, { duid: bindingFields.duid })).toContain("Supply iaid");
  const noAddress: Record<string, unknown> = { ...bindingFields };
  delete noAddress.address;
  expect(await reset(bindingMenu, noAddress)).toContain("binding address");
  expect(await reset(bindingMenu, { ...noAddress, "prefix-pool": "static-only" })).toContain(
    "binding address",
  );

  expect(command).not.toHaveBeenCalled();
});
test.each(["1", "0"])(
  "binding reset restores only the targeted static binding and checks the result (%s)",
  async (count) => {
    const req = { menu: bindingMenu, id: "*A", properties: bindingFields };
    const inspect = [
      "self reset cmd",
      ...["numbers", ...Object.keys(bindingFields)].map((k) => `child ${k} arg`),
    ].join("\n");
    const before = "0 X address=2001:db8::1/128";
    for (let i = 0; i < 2; i++)
      command
        .mockResolvedValueOnce("0")
        .mockResolvedValueOnce(inspect)
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce(before);
    const plan = JSON.parse(z.string().parse(await run(resetTool, req)));
    expect(plan.command).toContain("find where .id=*A and !dynamic");
    expect(plan.command).toContain("reset numbers=*A");
    expect(plan.command).toContain("find where .id=*A and dynamic=yes");
    expect(plan.command).toContain("make-static numbers=*A");
    command
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(before)
      .mockResolvedValueOnce(count);
    const result = await run(resetTool, { ...req, confirm_target: plan.confirm_target });
    expect(result).toContain(count === "1" ? "DHCP fields verified" : "DHCP reset unconfirmed");
    const check = command.mock.calls.at(-1)?.[0];
    expect(check).toContain('[:tostr $"duid"]="0x00030001aabbccdd0001"');
    expect(check).toContain('[:tostr $"iaid"]="255"');
    expect(check).toContain('[:tostr $"address"]="2001:db8::1/128"');
    expect(check).toContain("where .id=*A and !dynamic");
  },
);
test("DHCP reservations reject truncated lifetimes, partial relay bytes and IA_NA prefixes", async () => {
  const lease = { id: "*A", server: "all", confirm: true };
  for (const value of ["0.9s", "4294967296s"]) {
    await expect(
      run("add_ipv6_dhcp_binding", { duid: bindingFields.duid, iaid: 1, life_time: value }),
    ).rejects.toThrow();
    await expect(run("update_dhcp_lease", { ...lease, lease_time: value })).rejects.toThrow();
  }
  await expect(run("update_dhcp_lease", { ...lease, agent_remote_id: "0xabc" })).rejects.toThrow();
  expect(
    await run("add_ipv6_dhcp_binding", {
      duid: bindingFields.duid,
      iaid: 1,
      ia_type: "na",
      address: "2001:db8::/64",
    }),
  ).toContain("/128");
  expect(command).not.toHaveBeenCalled();
});

const resetServer = {
  menu: "/ip/dhcp-server",
  id: "*B",
  properties: { name: "lab", interface: "ether2", disabled: true },
};
test.each([
  ["/ip/dhcp-server", "lease-script", { name: "site", "lease-time": "2h" }],
  ["/ip/dhcp-client", "script", { name: "client", "add-default-route": "no" }],
  ["/ip/dhcp-server/alert", "on-alert", { "alert-timeout": "none" }],
  ["/ipv6/dhcp-server", "binding-script", { name: "six", "lease-time": "0s", "dns-none": true }],
  ["/ipv6/dhcp-client", "script", { request: "address,prefix", "pool-name": "lab" }],
] as const)(
  "%s reset binds a static snapshot and checks the requested settings and hook",
  async (menu, hook, fields) => {
    const properties = { interface: "ether2", disabled: true, ...fields };
    const request = { menu, id: "*A", properties };
    const inspect = [
      "self reset cmd",
      ...["numbers", hook, ...Object.keys(properties)].map((k) => `child ${k} arg`),
    ].join("\n");
    const read = (state = "a") =>
      command
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce(inspect)
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce(state.repeat(128));
    read();
    const plan = JSON.parse((await run(resetTool, request)) as string);
    expect(plan.command).toContain(`reset numbers=*A interface=ether2 disabled=yes`);
    expect(plan.command).toContain(`${hook}=""`);
    expect(plan.warning).toContain("script");
    if (!menu.endsWith("/alert")) expect(command.mock.calls[2][0]).toContain("and !dynamic");
    expect(command.mock.calls[3][0]).toContain("transform=sha512");
    expect(command.mock.calls[3][0]).not.toContain("print detail");
    const apply = () => run(resetTool, { ...request, confirm_target: plan.confirm_target });
    read("b");
    expect(await apply()).toContain("Preview again");
    for (const [result, message] of [
      ["0", "unconfirmed"],
      ["1", "verified"],
    ]) {
      read()
        .mockResolvedValueOnce("")
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce("c".repeat(128))
        .mockResolvedValueOnce("true")
        .mockResolvedValueOnce(result);
      expect(await apply()).toContain(message);
      expect(command.mock.calls.at(-2)?.[0]).toContain(`get number=*A value-name=${hook}`);
      expect(command.mock.calls.at(-1)?.[0]).toContain(
        'where .id=*A and ([:tostr $"interface"]="ether2") and disabled=yes',
      );
    }
  },
);
test("DHCP reset refuses a non-existent interface before taking a snapshot", async () => {
  command.mockResolvedValueOnce("0");
  expect(await run(resetTool, resetServer)).toContain("destination interface");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    "/interface print count-only where name=ether2",
  ]);
});

test("DHCP resets never accept an implicit target, ignored route distance, or unreviewed script", async () => {
  const base = resetServer.properties;
  for (const [menu, properties] of [
    ["/ip/dhcp-server", { interface: "lan", disabled: true }],
    ["/ip/dhcp-server", { name: "server", disabled: true }],
    ["/ip/dhcp-client", { interface: "ether2", name: "client" }],
    ["/ip/dhcp-server", { ...base, "bootp-lease-time": "5m" }],
    ["/ip/dhcp-server", { ...base, "lease-script": "audit" }],
    ["/ip/dhcp-server", { ...base, "lease-time": "1500ms" }],
    ["/ip/dhcp-client", { ...base, "add-default-route": "no", "default-route-distance": 4 }],
    ["/ip/dhcp-server/alert", { interface: "lan", disabled: true, "alert-timeout": "1.5s" }],
    ["/ipv6/dhcp-client", { interface: "lan", disabled: true, request: "prefix" }],
    ["/ipv6/dhcp-client", { interface: "lan", disabled: true, request: "info,address" }],
    [
      "/ipv6/dhcp-client",
      { interface: "lan", disabled: true, request: "address", "default-route-distance": 3 },
    ],
    ["/ipv6/dhcp-server", { ...base, "lease-time": "500ms" }],
  ] as const)
    expect(await run(resetTool, { menu, id: "*A", properties })).toMatch(/^Error:/);
  expect(
    await run(resetTool, {
      ...resetServer,
      properties: { ...base, "lease-script": ":put 1" },
      confirm_scripts: true,
    }),
  ).toContain("saved script name");
  expect(command).not.toHaveBeenCalled();
});
test("DHCP rechecks saved script permissions and detects ignored hooks after reset", async () => {
  const args = {
    ...resetServer,
    properties: { ...resetServer.properties, "lease-script": "onLease" },
    confirm_scripts: true,
  };
  const inspect =
    "self reset cmd\nchild numbers arg\nchild interface arg\nchild name arg\nchild disabled arg\nchild lease-script arg";
  const read = () =>
    command
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(inspect)
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("a".repeat(128));
  read();
  const plan = JSON.parse((await run(resetTool, args)) as string);
  expect(command.mock.calls[0][0]).toContain("dont-require-permissions=no");
  expect(plan.command).toContain("lease-script=onLease");
  const apply = () => run(resetTool, { ...args, confirm_target: plan.confirm_target });
  command.mockResolvedValueOnce("");
  expect(await apply()).toContain("permission checks");
  read()
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("b".repeat(128))
    .mockResolvedValueOnce("false");
  expect(await apply()).toContain("script unconfirmed");
});
test("server lease times reject truncation across creation, setup and edits", async () => {
  for (const lease_time of ["1500ms", "4294967296s"]) {
    const server = { interface: "ether2", name: "site", lease_time };
    for (const name of ["create_dhcp_server", "create_ipv6_dhcp_server"])
      await expect(run(name, server)).rejects.toThrow();
    for (const menu of ["/ip/dhcp-server", "/ipv6/dhcp-server"])
      expect(
        await run("edit_routeros_item", {
          menu,
          id: "*1",
          confirm_target: `${menu} *1`,
          properties: { "lease-time": lease_time },
        }),
      ).toMatch(/^Error:/);
  }
  for (const patch of [
    { lease_time: "0s" },
    { delay_threshold: "10ms" },
    { bootp_lease_time: "1.1s" },
  ])
    await expect(run("create_dhcp_server", { interface: "ether2", ...patch })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

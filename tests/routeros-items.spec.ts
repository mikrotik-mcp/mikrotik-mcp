import {
  stateMenus,
  accessStateMenus,
  moveMenus,
  monitorMenus,
  diagnosticFileActions,
  serviceActions,
  itemActions,
  removableMenus,
  wirelessSessionMenus,
  counterMenus,
  globalCounterMenus,
  allCounterMenus,
} from "../src/core/routeros-menus";
import { cliToolForQuery } from "../src/core/tool-search";
import { bindings } from "../src/tools/operations/coverage";
import { isRouterOS6 } from "../src/core/routeros-v6";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
vi.mock("../src/core/routeros-v6", async (load) => ({
  ...(await load<typeof import("../src/core/routeros-v6")>()),
  isRouterOS6: vi.fn(async () => false),
}));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => command.mockReset());

test.each([
  ["/system", "telnet", ["address", "port", "vrf"]],
  ["/tool", "mac-telnet", ["host", "interface"]],
] as const)("inspects %s/%s without opening a session", async (menu, operation, names) => {
  const request = { menu, operation };
  const describe = async (input = {}) =>
    z.string().parse(await run("describe_routeros_fields", { ...request, ...input }));
  const path = `${menu}/${operation}`;
  expect(JSON.parse(await describe())).toEqual({
    path,
    tool: "control_routeros_shell",
    interactive_shell: expect.stringContaining("interactive Shell"),
    fields: names.map((name) => ({ name })),
  });
  expect(JSON.parse(await describe({ field: names[0] })).fields).toEqual([{ name: names[0] }]);
  expect(await describe({ live: true, field: "password" })).toMatch(/^Error:/);
  expect(await describe({ live: true, menu: menu === "/system" ? "/tool" : "/system" })).toMatch(
    /^Error:/,
  );
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce(`self ${operation} cmd\nchild ${names[0]} arg`)
    .mockResolvedValueOnce("self other cmd\nchild host arg");
  expect(JSON.parse(await describe({ live: true })).fields).toEqual(
    names.map((name, i) => ({ name, advertised: i === 0 })),
  );
  expect(await describe({ live: true })).toMatch(/^Error:/);
  const inspect = `/console inspect request=child path=${menu.slice(1)},${operation} without-paging`;
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([inspect, inspect]);
});

test.each([true, false])("verifies exactly one item transition to enabled=%s", async (enabled) => {
  const input = { menu: "/ip/dns/adlist", id: "*AB", enabled, confirm: true };
  for (const value of ["1", "0", "", "1"]) command.mockResolvedValueOnce(value);
  expect(await run("set_routeros_item_enabled", input)).toContain("verified");
  expect(command.mock.calls[2]?.[0]).toBe(
    `/ip dns adlist ${enabled ? "enable" : "disable"} numbers=*AB`,
  );
  expect(command.mock.calls[3]?.[0]).toContain(`and disabled=${enabled ? "no" : "yes"}`);
});
test("item state changes reject unlisted menus and unsafe IDs, and skip repeated writes", async () => {
  const input = { menu: "/interface/list/member", id: "*1", enabled: true, confirm: true };
  for (const bad of [{ menu: "/user" }, { id: "0" }, { id: "*1,*2" }])
    await expect(run("set_routeros_item_enabled", { ...input, ...bad })).rejects.toThrow();
  expect(await run("set_routeros_item_enabled", { ...input, confirm: false })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await run("set_routeros_item_enabled", input)).toContain("already");
  expect(command).toHaveBeenCalledTimes(2);
});

test("moves an entry immediately before an existing anchor and verifies the new order", async () => {
  const input = { menu: "/routing/rule", id: "*B", before_id: "*1", confirm: true };
  command.mockResolvedValueOnce("*1\n*B").mockResolvedValueOnce("").mockResolvedValueOnce("*B\n*1");
  expect(await run("move_routeros_item", input)).toContain("verified");
  expect(command.mock.calls[1]?.[0]).toBe("/routing rule move numbers=*B destination=*1");
});
test("does not reorder missing IDs or a matching pair", async () => {
  const input = { menu: "/queue/simple", id: "*A", before_id: "*F", confirm: true };
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("*A\n*F");
  expect(await run("move_routeros_item", input)).toContain("missing");
  expect(await run("move_routeros_item", input)).toContain("already");
  expect(command).toHaveBeenCalledTimes(2);
});

const modemInfo = "/interface/ppp-client/info";
const modemArguments = [
  "self info cmd",
  ...["number", "duration", "interval", "do", "once", "file", "proplist", "append"].map(
    (k) => `child ${k} arg`,
  ),
].join("\n");

test("file snapshots use a write tool for every advertised action and leave monitors read-only", async () => {
  for (const [action, spec] of diagnosticFileActions) {
    const tool = "save_routeros_diagnostic";
    const query = `${action} once file=report.txt append`;
    expect(cliToolForQuery(query), action).toBe(tool);
    expect(cliToolForQuery(action), action).not.toBe(tool);
    const binding = bindings(action, []).find((b) => b.tool === tool)!;
    expect(binding.fields).toEqual(expect.arrayContaining(["once", "file", "append"]));
    expect(binding.fixed_arguments).toEqual(["once"]);
    expect(binding.fields.includes("proplist")).toBe(Boolean(spec.values));
    command.mockResolvedValueOnce("saved:0").mockResolvedValueOnce("218");
    const selector =
      action === "/ip/route/check"
        ? { dst_ip: "192.0.2.1" }
        : spec.singleton
          ? {}
          : spec.selector === "interfaces"
            ? { interfaces: ["ether1"] }
            : { id: "*A" };
    if (
      action === modemInfo ||
      action === "/interface/pwr-line/monitor" ||
      action === "/user-manager/user/monitor"
    ) {
      command
        .mockReset()
        .mockResolvedValueOnce(
          action === modemInfo ? modemArguments : "self monitor cmd\nchild proplist arg",
        )
        .mockResolvedValueOnce(action === modemInfo ? "model: Lab\r\nppp-file=saved:0" : "saved:0")
        .mockResolvedValueOnce("218");
    }
    const result = await run(tool, {
      action,
      ...selector,
      file: "report.txt",
      confirm_target: `${action} report.txt`,
      reason: "Record the lab snapshot",
    });
    expect(result, action).toContain("Saved one sample");
    const script = command.mock.calls.at(-2)![0];
    expect(script, action).toContain(`/${action.slice(1).replaceAll("/", " ")}`);
    expect(script).toContain("[:len $rows]=0");
    expect(script).toContain("once");
    expect(script).toContain("file=report.txt");
    expect(script).not.toContain(" append");
    if ("id" in selector) expect(script).toContain("find where .id=*A");
    if ("interfaces" in selector) expect(script).toContain('find where name="ether1"');
    command.mockReset();
  }
  expect(cliToolForQuery('/interface monitor-traffic "LAN file=wifi" once')).toBe(
    "monitor_interface_traffic",
  );
});

test("PPP files save only once after the modem has populated an allowed column", async () => {
  const tool = "save_routeros_diagnostic";
  const request = {
    action: modemInfo,
    id: "*3",
    file: "sim.txt",
    append: true,
    confirm_target: `${modemInfo} sim.txt append`,
    reason: "Record modem status",
  };
  const binding = bindings(modemInfo, []).find((b) => b.tool === tool)!;
  expect(new Set(binding.fields)).toEqual(
    new Set(["file", "append", "number", "once", "proplist"]),
  );
  const doc = JSON.parse(
    z
      .string()
      .parse(
        await run("describe_routeros_fields", { menu: "/interface/ppp-client", operation: "info" }),
      ),
  );
  expect(doc.file_output).toMatchObject({
    tool,
    action: modemInfo,
    once: true,
    selector_key: "id",
  });
  for (const field of [
    "imsi",
    "iccid",
    "serial-number",
    "user-command",
    "current-cellid",
    "phy-cellid",
    "current-operator",
  ]) {
    expect(doc.file_output.columns).not.toContain(field);
    expect(await run(tool, { ...request, proplist: [field] })).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce(modemArguments)
    .mockResolvedValueOnce("model: Private\r\nppp-file=saved:123")
    .mockResolvedValueOnce("222");
  expect(await run(tool, request)).toBe("Appended one sample to sim.txt (99 new bytes).");
  const script = command.mock.calls[1]![0];
  const columns = doc.file_output.columns.join(",");
  expect(script).toContain(
    `/interface ppp-client info number=*3 duration=3s interval=1s proplist=${columns} do={`,
  );
  expect(script).toContain('($receipt="empty")');
  expect(script.split("/interface ppp-client find where .id=*3")).toHaveLength(3);
  expect(script.indexOf("/file find where name=sim.txt")).toBeLessThan(
    script.indexOf("/interface ppp-client info"),
  );
  expect(script).toContain('[:len [:tostr $"signal-strength"]]>0');
  for (const key of ["rsrp", "rsrq", "sinr"]) {
    expect(script).toContain(`[:typeof $"${key}"]="num"`);
    expect(script).not.toContain(`[:tostr $"${key}"]`);
  }
  expect(script).toContain(
    `/interface ppp-client info number=*3 once proplist=${columns} file=sim.txt append`,
  );
  expect(script).not.toMatch(/imsi|iccid|serial-number|user-command/);
  expect(command.mock.calls[2]![0]).toContain("offset=123");
});

test("PPP snapshots stop on missing device options or empty samples and reject partial receipts", async () => {
  const save = () =>
    run("save_routeros_diagnostic", {
      action: modemInfo,
      id: "*3",
      file: "sim.txt",
      proplist: ["model"],
      confirm_target: `${modemInfo} sim.txt`,
      reason: "Record modem model",
    });
  command.mockResolvedValueOnce(modemArguments.replace("child do arg", ""));
  expect(await save()).toContain("unavailable");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce(modemArguments).mockResolvedValueOnce("model:\r\nppp-file=empty");
  expect(await save()).toContain("Nothing written");
  expect(command.mock.calls[2]![0]).not.toContain("signal-strength");
  command
    .mockResolvedValueOnce(modemArguments)
    .mockResolvedValueOnce("model: private\nppp-file=saved:1\nfailure: command interrupted");
  expect(await save()).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(5);
});

test("dashboard snapshots validate each Wi-Fi row before writing a summary", async () => {
  const action = "/interface/wifi/dashboard/show";
  const save = (interfaces?: string[]) =>
    run("save_routeros_diagnostic", {
      action,
      interfaces,
      file: "wifi.txt",
      confirm_target: `${action} wifi.txt`,
      reason: "Save Wi-Fi counts",
    });
  expect(await save(["*2", "*2"])).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("guard");
  expect(await save(["*2", "wifi two"])).toContain("Nothing written");
  const script = command.mock.calls[0]![0];
  expect(script).toContain("/interface wifi find where .id=*2");
  expect(script).toContain('/interface wifi find where name="wifi two"');
  expect(script).toContain('/interface wifi dashboard show interface=("*2","wifi two") once');
  command.mockResolvedValueOnce("guard");
  expect(await save()).toContain("Nothing written");
  expect(command.mock.calls[1]![0]).toContain("[:len [/interface wifi find]]>0");
  expect(command.mock.calls[1]![0]).toContain("/interface wifi dashboard show once");
});

test("route snapshots require IPv4 and report unavailable commands without retrying", async () => {
  const route = "/ip/route/check";
  const save = (args: Record<string, unknown>, action = route) =>
    run("save_routeros_diagnostic", {
      action,
      file: "route.txt",
      confirm_target: `${action} route.txt`,
      reason: "Record the next hop",
      ...args,
    });
  const addresses = { dst_ip: "192.0.2.1", src_ip: "192.0.2.2" };
  expect(await save({ src_ip: addresses.src_ip })).toMatch(/^Error:/);
  expect(await save(addresses, "/system/dashboard/show")).toMatch(/^Error:/);
  await expect(save({ dst_ip: "::1" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("bad command name check (line 1 column 11)");
  expect(await save(addresses)).toContain("unavailable");
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0]![0]).toContain(
    "/ip route check dst-ip=192.0.2.1 src-ip=192.0.2.2 once",
  );
});

test("appends only after explicit confirmation and verifies new data after a delayed file update", async () => {
  const action = "/system/resource/monitor";
  const request = {
    action,
    file: "usb1/stats.txt",
    append: true,
    confirm_target: `${action} usb1/stats.txt append`,
    reason: "Verify a new lab sample",
  };
  command
    .mockResolvedValueOnce("saved:300")
    .mockResolvedValueOnce("300")
    .mockResolvedValueOnce("396");
  expect(await run("save_routeros_diagnostic", request)).toContain("96 new bytes");
  const [write, read, again] = command.mock.calls.map(([text]) => text);
  expect(write).toContain("name=usb1 and (type=directory or type=disk)");
  expect(write).toContain('[/file get $rows type]!=".txt file"');
  expect(write).toContain("/system resource monitor once file=usb1/stats.txt append");
  expect(read).toBe(again);
  expect(read).toContain("/file read file=usb1/stats.txt offset=300");
  expect(read).toContain(String.raw`:[ ]*[^ \t\n\r]`);
  expect(command).toHaveBeenCalledTimes(3);
  command.mockResolvedValueOnce("guard");
  expect(await run("save_routeros_diagnostic", request)).toContain("Nothing written");
  command
    .mockResolvedValueOnce("saved:300")
    .mockRejectedValueOnce(new Error("private file content"));
  expect(await run("save_routeros_diagnostic", request)).toMatch(
    /^Error: Diagnostic file contents unconfirmed/,
  );
});

test("hardware file output previews and confirms the exact action, component and mode", async () => {
  const tool = "run_routeros_hardware_task";
  const action = "/interface/ethernet/cable-test";
  const request = { action, id: "*A", file: "usb1/link.txt", append: true };
  const target = `${action} *A once usb1/link.txt append`;
  for (const arg of [
    { confirm_target: target.slice(0, -7) },
    { once: false },
    { as_value: true },
    { duration: "1s" },
    { action: "/disk/repair" },
    { file: undefined },
  ])
    expect(await run(tool, { ...request, ...arg })).toMatch(/^Error:/);
  await expect(run(tool, { ...request, file: "../link.txt" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1");
  expect(await run(tool, request)).toContain(`Confirm ${target}`);
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("saved:97").mockResolvedValueOnce("194");
  expect(await run(tool, { ...request, confirm_target: target })).toContain("Appended one sample");
  const script = command.mock.calls[2]![0];
  expect(script).toContain("/interface ethernet find where .id=*A");
  expect(script).toContain(
    "/interface ethernet cable-test numbers=*A once file=usb1/link.txt append",
  );
  expect(command.mock.calls[3]![0]).toContain("offset=97");
});

test("a blink receipt verifies the file header without claiming that the LED worked", async () => {
  const tool = "run_routeros_hardware_task";
  const action = "/disk/blink";
  expect(cliToolForQuery("/disk blink slots=*A once file=led.txt")).toBe(tool);
  expect(bindings(action, [])[0]?.fields).toEqual(expect.arrayContaining(["file", "append"]));
  command.mockResolvedValueOnce("2").mockResolvedValueOnce("saved:0").mockResolvedValueOnce("61");
  expect(
    await run(tool, {
      action,
      id: "*A",
      additional_disk_ids: ["*B"],
      file: "led.txt",
      confirm_target: `${action} *A,*B once led.txt`,
    }),
  ).toContain("Verify the physical LED");
  expect(command.mock.calls[1]![0]).toContain("[:len [/disk find where .id=*A or .id=*B]]=2");
  expect(command.mock.calls[1]![0]).toContain("/disk blink slots=*A,*B once file=led.txt");
  expect(command.mock.calls[2]![0]).toContain("^# .* by RouterOS ");
});

test.each(["/interface/lte/firmware-upgrade", "/interface/ppp-client/firmware-upgrade"])(
  "a file for %s cannot install or hide driver failure",
  async (action) => {
    const tool = "run_routeros_hardware_task";
    const request = { action, id: "*B", file: "check.txt", proplist: ["latest"] };
    for (const arg of [
      {},
      { upgrade: true, backup_verified: true },
      { upgrade: false, firmware_file: "driver.bin" },
    ])
      expect(await run(tool, { ...request, ...arg })).toContain("upgrade=false");
    expect(command).not.toHaveBeenCalled();
    const source = action.includes("ppp-client") ? "device-default" : "stable";
    const args = {
      ...request,
      upgrade: false,
      confirm_target: `${action} *B once check ${source} check.txt`,
    };
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("self firmware-upgrade cmd\nchild proplist arg")
      .mockResolvedValueOnce("saved:0")
      .mockResolvedValueOnce("failed");
    expect(await run(tool, args)).toContain("Modem version check failed");
    const script = command.mock.calls[2]![0];
    expect(script).toContain("number=*B upgrade=no");
    expect(script).toContain("once proplist=latest,status file=check.txt");
    expect(command.mock.calls[3]![0]).toContain("could not");
    expect(command).toHaveBeenCalledTimes(4);
  },
);

test("file samples reject ambiguous selectors, unsafe paths and unsupported projections", async () => {
  const action = "/system/resource/monitor";
  const make = (opts: Record<string, unknown>) =>
    run("save_routeros_diagnostic", {
      action,
      file: "one.txt",
      confirm_target: `${action} one.txt`,
      reason: "Save a test sample",
      ...opts,
    });
  for (const file of ["../one.txt", "usb//one.txt", "one.auto.rsc", "/one.txt", "one.txt\n"])
    await expect(make({ file })).rejects.toThrow();
  for (const arg of [
    { append: true },
    { id: "*1" },
    { interfaces: ["ether1"] },
    { proplist: ["password"] },
    { proplist: ["cpu-used", "cpu-used"] },
    { action: "/interface/bridge/monitor", confirm_target: "/interface/bridge/monitor one.txt" },
  ])
    expect(await make(arg)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("self monitor cmd\nchild once arg");
  expect(await make({ proplist: ["cpu-used"] })).toContain("Column selection is unavailable");
  expect(command).toHaveBeenCalledTimes(1);
  vi.mocked(isRouterOS6).mockResolvedValueOnce(true);
  command.mockResolvedValueOnce("saved:0").mockResolvedValueOnce("123");
  expect(await make({})).toContain("123 new bytes");
  expect(command.mock.calls.at(-1)![0]).toContain(":pick [/file get $rows contents]");
});

test("monitor once distinguishes a global sample from a table row", async () => {
  command.mockResolvedValueOnce("cpu-load: 4%");
  expect(await run("monitor_routeros_item", { menu: "/system/resource" })).toContain("4%");
  expect(command.mock.calls[0]?.[0]).toBe("/system resource monitor once");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("status: connected");
  expect(
    await run("monitor_routeros_item", { menu: "/interface/l2tp-client", id: "*B" }),
  ).toContain("connected");
  expect(command.mock.calls[2]?.[0]).toBe("/interface l2tp-client monitor numbers=*B once");
});
test("rejects a missing row selector or extraneous global selector before device access", async () => {
  for (const item of [{ menu: "/interface/bridge" }, { menu: "/queue", id: "*2" }])
    expect(await run("monitor_routeros_item", item)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});

test("monitor discovery, binding and sample selectors agree for all public menus", async () => {
  let total = 0;
  for (const menu of monitorMenus) {
    const doc = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation: "monitor" })),
    );
    total += doc.fields.length;
    expect(doc.monitor.tool).toBe("monitor_routeros_item");
    const binding = bindings(`${menu}/monitor`, []).find((b) => b.tool === doc.monitor.tool);
    expect(binding?.fields.includes("numbers"), menu).toBe(doc.monitor.id_required);
    expect(binding?.fields).toEqual(
      expect.arrayContaining([
        "duration",
        "interval",
        "once",
        "as-value",
        "without-paging",
        "freeze-frame-interval",
        "proplist",
      ]),
    );
    const column = doc.fields[0].name;
    if (doc.monitor.id_required) command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce(`${column}: 0`);
    expect(
      await run("monitor_routeros_item", {
        menu,
        proplist: [column],
        ...(doc.monitor.id_required ? { id: "*A" } : {}),
      }),
    ).toContain(column);
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      `/${menu.slice(1).replaceAll("/", " ")} monitor${
        doc.monitor.id_required ? " numbers=*A" : ""
      } once proplist=${column}`,
    );
  }
  expect(total).toBe(400);
});

test.each([
  ["/interface/ethernet", "monitor_ethernet_interface", "name", "full-duplex", false],
  ["/interface/bonding", "monitor_bonding_interface", "name", "active-ports", ["ether3"]],
  ["/interface/lte", "monitor_lte_interface", "name", "nr-rsrp", -85],
  ["/interface/pppoe-client", "monitor_pppoe_client", "name", "status", "disabled"],
  ["/interface/ovpn-client", "monitor_ovpn_client", "name", "status", "disabled"],
  ["/interface/wifi", "get_wireless_interface_status", "interface", "state", "running"],
  [
    "/interface/wireless",
    "get_wireless_interface_status",
    "interface",
    "802.1x-port-enabled",
    false,
  ],
  ["/user-manager/router", "monitor_user_manager_router", "name", "coa-ack", 0],
  ["/ip/proxy", "monitor_web_proxy", undefined, "hits", 0],
] as const)(
  "dedicated %s monitor resolves the documented selector and preserves native values",
  async (menu, tool, key, field, value) => {
    const path = `${menu}/monitor`;
    const doc = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation: "monitor" })),
    );
    expect(doc.monitor).toEqual({ tool, id_required: false, selector_key: key });
    expect(cliToolForQuery(path)).toBe(tool);
    const fields = bindings(path, []).find((b) => b.tool === tool)?.fields;
    expect(fields?.includes("numbers")).toBe(Boolean(key));
    expect(fields).toEqual(
      expect.arrayContaining([
        "duration",
        "interval",
        "once",
        "as-value",
        "without-paging",
        "freeze-frame-interval",
        "proplist",
      ]),
    );
    const driver = key === "interface" ? menu.split("/").pop() : undefined;
    if (driver) command.mockResolvedValueOnce("1");
    if (key) command.mockResolvedValueOnce("*F");
    const sample = { [field]: value };
    command.mockResolvedValueOnce(JSON.stringify({ ".id": "*F", ...sample, extra: "hidden" }));
    expect(
      await run(tool, {
        ...(key ? { [key]: "target1" } : {}),
        driver,
        proplist: [field],
        duration: "800ms",
        interval: "200ms",
        freeze_frame_interval: "0.1s",
        without_paging: true,
        as_value: true,
      }),
    ).toBe(JSON.stringify(sample));
    const cli = `/${menu.slice(1).replaceAll("/", " ")}`;
    if (key) expect(command.mock.calls.at(-2)?.[0]).toBe(`:put [${cli} find where name=target1]`);
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      `[${cli} monitor${key ? " numbers=*F" : ""} duration=800ms interval=200ms freeze-frame-interval=100ms without-paging as-value proplist=${field}]`,
    );
  },
);

test("dedicated monitors reject unknown columns and ambiguous names before sampling", async () => {
  const read = (field: string) =>
    run("monitor_ethernet_interface", { name: "ether2", proplist: [field] });
  expect(await read("active-ports")).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  for (const ids of ["", "*1;*2", "*A\n*B"]) {
    command.mockResolvedValueOnce(ids);
    expect(await read("status")).toMatch(/^Error:/);
  }
  expect(command).toHaveBeenCalledTimes(3);
  for (const [cmd] of command.mock.calls)
    expect(cmd).toBe(":put [/interface ethernet find where name=ether2]");
});

test.each([
  ["/interface", "monitor_interface_traffic", "interfaces", "interface", 14],
  ["/disk", "diagnose_routeros_item", "id", "numbers", 24],
] as const)(
  "discover traffic columns for %s without polling the target",
  async (menu, tool, key, selector, count) => {
    const operation = "monitor-traffic",
      path = `${menu}/${operation}`;
    const doc = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation })),
    );
    expect(doc.path).toBe(path);
    expect(doc.fields).toHaveLength(count);
    expect(doc.monitor).toEqual(
      key === "id"
        ? { tool, id_required: true, action: path }
        : { tool, id_required: false, selector_key: key },
    );
    expect(command).not.toHaveBeenCalled();
    expect(cliToolForQuery(path)).toBe(tool);
    const routes = bindings(path, []);
    expect(doc.file_output).toEqual({ tool: "save_routeros_diagnostic", action: path, once: true });
    expect(routes.map((b) => b.tool)).toEqual([tool, "save_routeros_diagnostic"]);
    expect(routes[1]?.fields).toEqual([selector, "file", "append", "once", "proplist"]);
    expect(routes[0]?.fields).toEqual([
      selector,
      "once",
      "duration",
      "interval",
      "freeze-frame-interval",
      "proplist",
      "as-value",
      "without-paging",
    ]);
    const field = doc.fields[0].name;
    command.mockResolvedValueOnce(JSON.stringify([{ type: "completion", completion: field }]));
    const live = JSON.parse(
      z
        .string()
        .parse(await run("describe_routeros_fields", { menu, operation, field, live: true })),
    );
    expect(live.fields).toEqual([{ name: field, advertised: true, input_key: "proplist" }]);
    expect(command.mock.calls[0]?.[0]).toContain(`input="${menu} monitor-traffic proplist="`);
  },
);

test("traffic JSON checks the selected interfaces before projecting numeric columns", async () => {
  const tool = "monitor_interface_traffic",
    field = "rx-bits-per-second";
  const a = {
    interfaces: ["ether2", "ether1"],
    as_value: true,
    proplist: [field],
    duration: "900ms",
    interval: "300ms",
  };
  const rows = [
    { name: "ether2", [field]: 0, ".id": "*2" },
    { name: "ether1", [field]: 5432 },
  ];
  command.mockResolvedValueOnce(JSON.stringify(rows));
  expect(await run(tool, a)).toBe(JSON.stringify([{ [field]: 0 }, { [field]: 5432 }]));
  expect(command.mock.calls[0]?.[0]).toContain(
    '/interface monitor-traffic ("ether2","ether1") duration=900ms interval=300ms as-value proplist=name,rx-bits-per-second',
  );
  for (const bad of [rows[0], [rows[0]], [rows[1], rows[0]], [rows[0], { name: "ether1" }]]) {
    command.mockResolvedValueOnce(JSON.stringify(bad));
    expect(await run(tool, a)).toMatch(/^Error:/);
  }
  command.mockResolvedValueOnce(JSON.stringify(rows[0]));
  expect(await run(tool, { ...a, interfaces: ["ether2"] })).toBe(JSON.stringify({ [field]: 0 }));
});

test("traffic accepts the unnamed RouterOS aggregate only for the combined view", async () => {
  const tool = "monitor_interface_traffic",
    field = "tx-bits-per-second";
  const a = { interfaces: ["*a", "aggregate"], as_value: true, proplist: ["name", field] };
  const row = { ".id": "*A", name: "ether2", [field]: 234 };
  for (const id of ["*0", "*B"]) {
    command.mockResolvedValueOnce(JSON.stringify([row, { ".id": id, [field]: 234 }]));
    const result = await run(tool, a);
    if (id === "*0")
      expect(result).toBe(JSON.stringify([{ name: "ether2", [field]: 234 }, { [field]: 234 }]));
    else expect(result).toMatch(/^Error:/);
  }
});

test.each([
  ["/interface/bonding", "monitor-slaves", 7, "bond", "key"],
  ["/interface/lte", "cell-monitor", 10, "number", "age"],
  ["/interface/wifi", "meshpoint-paths", 10, "number", "metric"],
  ["/interface/lte", "show-capabilities", 16, "number", "at-chat"],
] as const)(
  "discover %s %s diagnostic columns and sampling controls",
  async (menu, operation, count, selector, field) => {
    const path = `${menu}/${operation}`,
      tool = "diagnose_routeros_item";
    const request = { menu, operation };
    const fixed = operation === "show-capabilities";
    const doc = JSON.parse(z.string().parse(await run("describe_routeros_fields", request)));
    expect(doc.monitor).toEqual({ tool, action: path, id_required: true });
    expect(doc.fields).toHaveLength(count);
    expect(doc.fields.find((f: { name: string }) => f.name === field)).toEqual(
      fixed ? { name: field } : { name: field, input_key: "proplist" },
    );
    expect(cliToolForQuery(path)).toBe(tool);
    const fields = [
      selector,
      "as-value",
      ...(fixed ? [] : ["duration", "freeze-frame-interval", "proplist", "without-paging"]),
      ...(operation === "monitor-slaves"
        ? ["once"]
        : operation === "cell-monitor"
          ? ["max-age"]
          : []),
    ];
    expect(bindings(path, []).map((b) => [b.tool, b.fields])).toEqual([[tool, fields]]);
    if (fixed) {
      expect(await run("describe_routeros_fields", { ...request, live: true })).toMatch(/^Error:/);
      expect(command).not.toHaveBeenCalled();
    } else {
      command.mockResolvedValueOnce(JSON.stringify([{ type: "completion", completion: field }]));
      const live = JSON.parse(
        z.string().parse(await run("describe_routeros_fields", { ...request, live: true, field })),
      );
      expect(live.fields).toEqual([{ name: field, advertised: true, input_key: "proplist" }]);
      expect(command.mock.calls[0]?.[0]).toContain(
        `input="${`/${menu.slice(1).replaceAll("/", " ")}`} ${operation} proplist="`,
      );
    }
  },
);

test("bonding diagnostics keep numeric LACP keys and boolean flags only when requested", async () => {
  const tool = "diagnose_routeros_item",
    a = { action: "/interface/bonding/monitor-slaves", id: "*A", as_value: true };
  const rows = [
    { port: "ether2", key: 0, active: true },
    { port: "ether3", key: 1, active: false },
  ];
  const sample = JSON.stringify(rows.map((r) => ({ ...r, ".id": "*C", other: "hidden" })));
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(sample)
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(sample)
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("A port=ether2 key=0 password=hidden");
  expect(await run(tool, a)).toBe(JSON.stringify(rows));
  expect(
    await run(tool, {
      ...a,
      once: false,
      duration: "0.8s",
      freeze_frame_interval: "0.1s",
      without_paging: true,
      proplist: ["port", "key"],
    }),
  ).toBe(JSON.stringify(rows.map(({ port, key }) => ({ port, key }))));
  expect(command.mock.calls[3]?.[0]).toContain(
    "[/interface bonding monitor-slaves bond=*A once=no duration=800ms freeze-frame-interval=100ms without-paging as-value proplist=port,key]",
  );
  const text = await run(tool, { ...a, as_value: false });
  expect(text).toContain("lacp-key=0");
  expect(text).not.toContain("hidden");
});

test("LTE cell ages keep fractional seconds and an absent metric stays absent", async () => {
  const a = {
    action: "/interface/lte/cell-monitor",
    id: "*1",
    max_age: "1.5s",
    as_value: true,
    proplist: ["age", "rsrq"],
  };
  const rows = [{ age: "00:00:00.025", rsrq: -7 }, { age: "00:00:01.500" }];
  command.mockResolvedValueOnce("1").mockResolvedValueOnce(JSON.stringify(rows));
  expect(await run("diagnose_routeros_item", a)).toBe(JSON.stringify(rows));
  expect(command.mock.calls[1]?.[0]).toContain(
    "[/interface lte cell-monitor number=*1 max-age=1500ms duration=3000ms as-value proplist=age,rsrq]",
  );
  expect(command.mock.calls[1]?.[0]).toContain('[:tostr ($r->"age")]');
});

test("mesh and LTE capability reads apply their own output fields", async () => {
  const tool = "diagnose_routeros_item",
    common = { id: "*A", as_value: true };
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('[{"metric":0,"hops":1,"resolved":true}]')
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('{"at-chat":false,"lte-bands":[1,3],"secret":"private"}');
  expect(
    await run(tool, { ...common, action: "/interface/wifi/meshpoint-paths", proplist: ["metric"] }),
  ).toBe('[{"metric":0}]');
  expect(command.mock.calls[1]?.[0]).toContain(
    "[/interface wifi meshpoint-paths number=*A duration=3000ms as-value proplist=metric]",
  );
  expect(
    JSON.parse(
      z.string().parse(await run(tool, { ...common, action: "/interface/lte/show-capabilities" })),
    ),
  ).toEqual({ "at-chat": false, "lte-bands": [1, 3] });
  expect(command.mock.calls[3]?.[0]).toContain(
    "[/interface lte show-capabilities number=*A as-value]",
  );
});

test("diagnostics refuse unsupported flags, duplicate columns and ambiguous age units before I/O", async () => {
  const tool = "diagnose_routeros_item",
    a = { action: "/interface/lte/cell-monitor", id: "*1" };
  for (const input of [
    { once: false },
    { interval: "1s" },
    { max_age: "1s", max_age_seconds: 1 },
    { proplist: ["port"] },
    { proplist: ["age", "age"] },
    { duration: "20.1ms" },
    { action: "/interface/bonding/monitor-slaves", proplist: ["active"] },
    { action: "/interface/wifi/meshpoint-paths", max_age: "0s" },
    { action: "/interface/lte/show-capabilities", duration: "1s" },
    { action: "/interface/lte/show-capabilities", proplist: ["at-chat"] },
  ]) {
    expect(await run(tool, { ...a, ...input })).toMatch(/^Error:/);
  }
  await expect(run(tool, { ...a, max_age: "1us" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test.each([
  ["/console", "inspect", "inspect_routeros_command", 14, "symbol-type"],
  ["/ip/route", "check", "check_ip_route", 3, "nexthop"],
  ["/system/ntp", "monitor-peers", "inspect_routeros_metadata", 12, "hpoll"],
  ["/system/dashboard", "show", "read_routeros_dashboard", 15, "memory-usage"],
  ["/interface/wifi/dashboard", "show", "read_routeros_dashboard", 31, "aps-total"],
] as const)(
  "discover %s summary columns with their actual argument paths",
  async (menu, operation, tool, count, field) => {
    const path = `${menu}/${operation}`,
      wifi = menu.startsWith("/interface"),
      dashboard = operation === "show";
    const request = { menu, operation };
    const doc = JSON.parse(z.string().parse(await run("describe_routeros_fields", request)));
    expect(doc.monitor).toEqual({
      tool,
      ...(operation === "inspect"
        ? {}
        : operation === "check"
          ? { selector_key: "dst_ip" }
          : { action: path }),
      id_required: wifi,
      ...(wifi ? { selector_key: "request.id" } : {}),
      ...(dashboard ? { fixed_arguments: { request: { action: path } } } : {}),
    });
    expect(doc.fields).toHaveLength(count);
    expect(cliToolForQuery(path)).toBe(tool);
    const routes = bindings(path, []);
    if (dashboard || operation === "check") {
      expect(doc.file_output).toEqual({
        tool: "save_routeros_diagnostic",
        action: path,
        once: true,
      });
      expect(routes.map((b) => b.tool)).toEqual([tool, "save_routeros_diagnostic"]);
      expect(new Set(routes[1]?.fields)).toEqual(
        new Set([
          "once",
          "file",
          "append",
          "proplist",
          ...(wifi ? ["interface"] : []),
          ...(operation === "check" ? ["src-ip", "dst-ip"] : []),
        ]),
      );
    } else expect(routes.map((b) => b.tool)).toEqual([tool]);
    expect(new Set(routes[0]?.fields)).toEqual(
      new Set([
        ...(operation === "inspect"
          ? ["input", "path", "request"]
          : ["duration", "freeze-frame-interval"]),
        "without-paging",
        "as-value",
        "proplist",
        ...(operation === "check" ? ["src-ip", "dst-ip"] : []),
        ...(dashboard || operation === "check" ? ["once", "interval"] : []),
        ...(wifi ? ["interface"] : []),
      ]),
    );
    command.mockResolvedValueOnce(JSON.stringify([{ type: "completion", completion: field }]));
    const live = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { ...request, live: true, field })),
    );
    expect(live.fields).toEqual([
      { name: field, advertised: true, input_key: dashboard ? "request.proplist" : "proplist" },
    ]);
    expect(command.mock.calls[0]?.[0]).toContain(
      `input="/${menu.slice(1).replaceAll("/", " ")} ${operation} proplist="`,
    );
  },
);

test.each([
  ["frequency-scan", "scan_wifi_channels", "interface", "channel", 8],
  ["spectral-scan", "sample_routeros_radio", "id", "magn", 5],
] as const)(
  "discover WiFi %s without launching a scan",
  async (operation, tool, selector, field, count) => {
    const menu = "/interface/wifi";
    const path = `${menu}/${operation}`;
    const request = { menu, operation };
    const doc = JSON.parse(z.string().parse(await run("describe_routeros_fields", request)));
    expect(doc.monitor).toEqual({
      tool,
      selector_key: selector,
      id_required: selector === "id",
      ...(selector === "id" ? { action: path, fixed_arguments: { action: path } } : {}),
    });
    expect(doc.warning).toContain("Disruptive");
    expect(doc.fields).toHaveLength(count);
    expect(cliToolForQuery(path)).toBe(tool);
    expect(bindings(path, [])[0]?.fields).toEqual(
      expect.arrayContaining(["without-paging", "as-value", "proplist"]),
    );
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce(JSON.stringify([{ type: "completion", completion: field }]));
    const live = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { ...request, live: true, field })),
    );
    expect(live.fields).toEqual([{ name: field, advertised: true, input_key: "proplist" }]);
    expect(command.mock.calls[0]?.[0]).toContain(`input="/interface wifi ${operation} proplist="`);
    expect(command).toHaveBeenCalledTimes(1);
  },
);

test("legacy profiles reject unsupported switches and byte reads verify the complete frame", async () => {
  for (const arg of ["as_value", "without_paging"]) {
    vi.mocked(isRouterOS6).mockResolvedValueOnce(true);
    expect(await run("profile_cpu", { [arg]: true })).toContain("RouterOS 6");
  }
  expect(command).not.toHaveBeenCalled();
  const input = { mode: "read", filename: "stats.txt", as_value: true, offset: 2, bytes: 4 };
  vi.mocked(isRouterOS6).mockResolvedValueOnce(true);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("4: 01 ,");
  expect(await run("preview_router_file", input)).toMatchObject({
    structuredContent: { data: " 01 " },
  });
  expect(command.mock.calls[1]?.[0]).toContain("$size>4095 || $size<2");
  expect(command.mock.calls[1]?.[0]).toContain("[:pick [/file get $f contents] 2 6]");
  vi.mocked(isRouterOS6).mockResolvedValueOnce(true);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("4:abc,");
  expect(await run("preview_router_file", input)).toMatch(/^Error:/);
});

test("fixed read commands advertise only public fields and their native switches", async () => {
  for (const [menu, operation, tool, selector, fields] of [
    ["/interface/wifi/radio", "reg-info", "get_wifi_radio_reg_info", "radio", "ranges"],
    ["/tool", "profile", "profile_cpu", "cpu", "name cpu usage"],
    ["/file", "head", "preview_router_file", "filename", "lines"],
    ["/file", "tail", "preview_router_file", "filename", "lines"],
    ["/file", "read", "preview_router_file", "filename", "data"],
    ["/routing/rpki", "rpki-query", "query_rpki_prefix", "prefix", "results"],
    ["/routing/rpki", "rpki-check", "query_rpki_prefix", "origin_as", "result"],
  ] as const) {
    const path = `${menu}/${operation}`;
    const request = { menu, operation };
    const doc = JSON.parse(z.string().parse(await run("describe_routeros_fields", request)));
    expect(doc.monitor).toEqual({
      tool,
      selector_key: selector,
      id_required: false,
      fixed_arguments: menu === "/file" ? { mode: operation, as_value: true } : { as_value: true },
    });
    expect(doc.fields).toEqual(fields.split(" ").map((name) => ({ name })));
    expect(cliToolForQuery(path)).toBe(tool);
    const args = bindings(path, [])[0]?.fields;
    expect(args).toContain("as-value");
    expect(args?.includes("without-paging")).toBe(operation === "profile");
    expect(await run("describe_routeros_fields", { ...request, live: true })).toContain(
      "no proplist",
    );
  }
  expect(command).not.toHaveBeenCalled();
});

test.each([
  ["/cmr/client", "push-button", "manage_cmr_operation", "request.", "confirm_target"],
  ["/cmr", "push-button", "manage_cmr_operation", "request.", "confirm_target"],
  ["/system/license", "renew", "manage_chr_license", "request.", "request.confirm_file"],
  ["/interface/lte/esim", "provision", "provision_lte_profile", "", "confirm_file"],
])(
  "discover %s %s private progress logs offline",
  async (menu, operation, tool, prefix, confirmation) => {
    const doc = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation })),
    );
    expect(doc.file_output).toEqual({
      tool,
      input_key: `${prefix}progress_file`,
      append_key: `${prefix}append`,
      confirmation,
      sample_only: true,
    });
    expect(bindings(`${menu}/${operation}`, [])[0]?.fields).toEqual(
      expect.arrayContaining(["file", "append"]),
    );
    expect(command).not.toHaveBeenCalled();
  },
);

test.each([
  ["/system/package/update", "download", "firmware_stage"],
  ["/system/package/update", "install", "firmware_upgrade"],
  ["/system/device-mode", "update", "update_device_mode_features"],
  ["/system/license", "renew", "manage_chr_license"],
])("discover %s %s progress without running maintenance", async (menu, operation, tool) => {
  const path = `${menu}/${operation}`;
  const transfer = menu === "/system/package/update";
  const args = { menu, operation };
  const doc = JSON.parse(z.string().parse(await run("describe_routeros_fields", args)));
  expect(doc.monitor).toMatchObject({ tool, id_required: false });
  expect(doc.warning).toBeTruthy();
  if (operation === "update") {
    expect(doc.file_output).toEqual({
      tool,
      input_key: "progress_file",
      append_key: "append",
      confirmation: "confirm_file",
      sample_only: true,
    });
    expect(bindings(path, [])[0]?.fields).toEqual(expect.arrayContaining(["file", "append"]));
  }
  expect(cliToolForQuery(path)).toBe(tool);
  expect(bindings(path, [])[0]?.fields).toEqual(
    expect.arrayContaining([
      "once",
      "duration",
      "interval",
      "freeze-frame-interval",
      "without-paging",
      "as-value",
      ...(transfer ? ["ignore-missing", "proplist", "file", "append"] : []),
    ]),
  );
  expect(command).not.toHaveBeenCalled();
  if (!transfer) {
    expect(doc.fields).toEqual([{ name: operation === "update" ? "update" : "status" }]);
    if (operation === "renew")
      expect(doc.monitor).toMatchObject({
        selector_key: "system_id",
        fixed_arguments: { request: { action: "renew", as_value: true } },
      });
    expect(await run("describe_routeros_fields", { ...args, live: true })).toMatch(/no proplist/);
    expect(command).not.toHaveBeenCalled();
    return;
  }
  expect(doc.file_output).toEqual({
    tool,
    once: true,
    confirmation: "confirm_file",
    immediate_only: true,
  });
  expect(cliToolForQuery(`${path} file=progress.txt append`)).toBe(tool);
  expect(doc.fields).toHaveLength(8);
  expect(doc.fields).not.toContainEqual(expect.objectContaining({ name: "changelog" }));
  command.mockResolvedValueOnce('[{"type":"completion","completion":"status"}]');
  const live = JSON.parse(
    z
      .string()
      .parse(await run("describe_routeros_fields", { ...args, live: true, field: "status" })),
  );
  expect(live.fields).toEqual([{ name: "status", advertised: true, input_key: "proplist" }]);
  expect(command.mock.calls[0]?.[0]).toContain(`/system package update ${operation} proplist=`);
  expect(command).toHaveBeenCalledTimes(1);
});

test("system checks advertise fixed installation status and selectable update columns", async () => {
  for (const [menu, operation, tool] of [
    ["/system", "check-installation", "run_routeros_health_check"],
    ["/system/package/update", "check-for-updates", "check_for_updates"],
  ] as const) {
    const path = `${menu}/${operation}`;
    const update = operation === "check-for-updates";
    const request = { menu, operation };
    const doc = JSON.parse(z.string().parse(await run("describe_routeros_fields", request)));
    expect(doc.monitor).toEqual({
      tool,
      id_required: false,
      ...(update ? {} : { action: path, fixed_arguments: { action: path } }),
    });
    expect(doc.fields).toHaveLength(update ? 9 : 1);
    expect(cliToolForQuery(path)).toBe(tool);
    expect(new Set(bindings(path, [])[0]?.fields)).toEqual(
      new Set([
        "once",
        "duration",
        "interval",
        "freeze-frame-interval",
        "as-value",
        "without-paging",
        ...(update ? ["proplist", "fetch-changelog"] : []),
      ]),
    );
    if (!update) {
      expect(doc.fields).toEqual([{ name: "status" }]);
      expect(await run("describe_routeros_fields", { ...request, live: true })).toMatch(
        /^Error:.*no proplist/,
      );
      expect(command).not.toHaveBeenCalled();
    } else {
      command.mockResolvedValueOnce('[{"type":"completion","completion":"changelog"}]');
      const live = JSON.parse(
        z
          .string()
          .parse(
            await run("describe_routeros_fields", { ...request, live: true, field: "changelog" }),
          ),
      );
      expect(live.fields).toEqual([{ name: "changelog", advertised: true, input_key: "proplist" }]);
      expect(command.mock.calls[0]?.[0]).toContain("check-for-updates proplist=");
    }
  }
});

test("system check JSON distinguishes progress, missing fields and server errors", async () => {
  const action = "/system/check-installation";
  const args = { action, confirm_target: action, as_value: true };
  command
    .mockResolvedValueOnce('{"status":"checked 0%"}')
    .mockResolvedValueOnce(
      '{"channel":"stable","status":"finding out latest version...","comment":"private"}',
    )
    .mockResolvedValueOnce('{"status":"ERROR: could not resolve dns name"}')
    .mockResolvedValueOnce("[]")
    .mockResolvedValueOnce('{"changelog":"Release notes","status":"New version is available"}');
  expect(await run("run_routeros_health_check", { ...args, once: true })).toBe(
    '{"status":"checked 0%"}',
  );
  expect(command.mock.calls[0]?.[0]).toContain("[/system check-installation once as-value]");
  const u = "check_for_updates";
  expect(await run(u, { as_value: true, once: true, proplist: ["status"] })).toBe(
    '{"status":"finding out latest version..."}',
  );
  expect(command.mock.calls[1]?.[0]).toContain(
    "[/system package update check-for-updates once as-value proplist=status]",
  );
  expect(await run(u, { as_value: true })).toEqual({
    isError: true,
    text: '{"status":"ERROR: could not resolve dns name"}',
  });
  expect(await run(u, { as_value: true, fetch_changelog: true, proplist: ["changelog"] })).toMatch(
    /^Error:/,
  );
  expect(await run(u, { as_value: true, fetch_changelog: true, proplist: ["changelog"] })).toBe(
    '{"changelog":"Release notes"}',
  );
  expect(command.mock.calls[4]?.[0]).toContain(
    "[/system package update check-for-updates fetch-changelog as-value proplist=changelog]",
  );
  expect(command).toHaveBeenCalledTimes(5);
  vi.mocked(isRouterOS6).mockResolvedValueOnce(true);
  command.mockResolvedValueOnce("18:installation is ok,");
  expect(await run("run_routeros_health_check", args)).toBe('{"status":"installation is ok"}');
  expect(command.mock.calls[5]?.[0]).toContain(":local row [/system check-installation as-value]");
});

test("NTP sampling limits rows before projection and preserves zero and blank values", async () => {
  const tool = "inspect_routeros_metadata",
    action = "/system/ntp/monitor-peers";
  const a = {
    action,
    duration: "0.5s",
    freeze_frame_interval: "0.1s",
    without_paging: true,
    limit: 1,
    proplist: ["refid", "hpoll", "ppoll"],
  };
  const data = { refid: "", hpoll: 3, ppoll: 0 };
  const raw = JSON.stringify([{ ...data, ".id": "*1", address: "192.0.2.1" }]);
  command.mockResolvedValueOnce(raw).mockResolvedValueOnce(raw).mockResolvedValueOnce("[]");
  expect(await run(tool, a)).toBe(JSON.stringify([data]));
  const line = command.mock.calls[0]?.[0] ?? "";
  expect(line).toContain(
    "[/system ntp monitor-peers as-value proplist=refid,hpoll,ppoll duration=500ms freeze-frame-interval=100ms without-paging]",
  );
  expect(line).toContain("[:pick $rows 0 1]");
  expect(line.indexOf(":set rows {$rows}")).toBeLessThan(line.indexOf("[:pick $rows"));
  expect(await run(tool, { ...a, as_value: false })).toBe('refid="" hpoll=3 ppoll=0');
  expect(await run(tool, { ...a, as_value: false })).toBe("No NTP peers.");
});

test("NTP options cannot widen other metadata reads or project arbitrary keys", async () => {
  const tool = "inspect_routeros_metadata",
    action = "/system/ntp/monitor-peers";
  for (const other of [
    "/user/ssh-keys/private/print",
    "/container/log/print",
    "/iot/mqtt/subscriptions/monitor-data",
  ]) {
    for (const args of [
      { proplist: ["address"] },
      { as_value: false },
      { duration: "1s" },
      { without_paging: true },
      { freeze_frame_interval: "20ms" },
    ]) {
      expect(await run(tool, { action: other, ...args })).toMatch(/^Error:/);
    }
  }
  for (const args of [{ proplist: ["type", "type"] }, { duration: "20.01ms" }])
    expect(await run(tool, { action, ...args })).toMatch(/^Error:/);
  for (const args of [
    { proplist: ["private-key"] },
    { duration: "6s" },
    { freeze_frame_interval: "1ms" },
  ])
    await expect(run(tool, { action, ...args })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test("dashboard show uses the verified Wi-Fi selection before sampling", async () => {
  const tool = "read_routeros_dashboard",
    action = "/interface/wifi/dashboard/show";
  const request = {
    action,
    id: ["*9", "*A"],
    duration: "900ms",
    interval: "300ms",
    proplist: ["ifaces", "ap-freqs"],
    as_value: true,
  };
  const metrics = { ifaces: 2, "ap-freqs": ["2412:1", "5180:1"] };
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce(JSON.stringify({ ...metrics, ".id": "*9", secret: "hidden" }));
  expect(await run(tool, { request })).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledTimes(1);
  expect(await run(tool, { request })).toBe(JSON.stringify(metrics));
  expect(command.mock.calls[2]?.[0]).toContain(
    "[/interface wifi dashboard show interface=*9,*A duration=900ms interval=300ms as-value proplist=ifaces,ap-freqs]",
  );
  command.mockResolvedValueOnce("[]");
  expect(await run(tool, { request: { ...request, id: "all" } })).toBe("[]");
  expect(command.mock.calls[3]?.[0]).not.toContain("interface=");
});

test.each([
  ["show-clients", 7, "dhcp-hostname"],
  ["show-logs", 9, "auth-type"],
] as const)(
  "discover Wi-Fi %s columns and the required network authorization",
  async (operation, count, field) => {
    const menu = "/interface/wifi/dashboard",
      action = `${menu}/${operation}`;
    const describe = (live: boolean) => run("describe_routeros_fields", { menu, operation, live });
    const doc = JSON.parse(z.string().parse(await describe(false)));
    expect(doc.monitor).toEqual({
      tool: "read_routeros_dashboard",
      action,
      id_required: true,
      selector_key: "request.id",
      fixed_arguments: { request: { action } },
    });
    expect(doc.warning).toContain("authorized_network=true");
    expect(doc.fields).toHaveLength(count);
    expect(bindings(action, [])[0]?.fields).toEqual(
      expect.arrayContaining([
        "freeze-frame-interval",
        "duration",
        "as-value",
        "without-paging",
        "proplist",
      ]),
    );
    command.mockResolvedValueOnce(JSON.stringify([{ type: "completion", completion: field }]));
    const live = JSON.parse(z.string().parse(await describe(true)));
    expect(live.fields).toContainEqual({
      name: field,
      advertised: true,
      input_key: "request.proplist",
    });
    expect(command.mock.calls[0]?.[0]).toContain(
      `/interface wifi dashboard ${operation} proplist=`,
    );
  },
);

test("system dashboard preserves formatted usage and uptime and rejects cross-menu controls", async () => {
  const tool = "read_routeros_dashboard",
    action = "/system/dashboard/show";
  for (const args of [
    { proplist: ["ifaces"] },
    { once: true, duration: "1s" },
    { duration: "5s", interval: "20ms" },
    { interval: "100ms" },
  ]) {
    expect(await run(tool, { request: { action, ...args } })).toMatch(/^Error:/);
  }
  await expect(
    run(tool, {
      request: {
        action: "/interface/wifi/dashboard/show-logs",
        id: "all",
        interval: "2s",
        authorized_network: true,
      },
    }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  const metrics = { uptime: "3w1d00:00:00", "memory-usage": "22MiB/128MiB", "cpu-usage": 0 };
  command.mockResolvedValueOnce(JSON.stringify({ ...metrics, identity: "unselected" }));
  expect(
    await run(tool, { request: { action, proplist: Object.keys(metrics), as_value: true } }),
  ).toBe(JSON.stringify(metrics));
  expect(command.mock.calls[0]?.[0]).toContain(
    "[/system dashboard show once as-value proplist=uptime,memory-usage,cpu-usage]",
  );
  expect(command.mock.calls[0]?.[0]).toContain("[:tostr $val]");
});

test("disk traffic keeps sub-second I/O time and one verified target", async () => {
  const a = {
    action: "/disk/monitor-traffic",
    id: "*A",
    proplist: ["read-time", "io-errors"],
    as_value: true,
  };
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(
      JSON.stringify({ ".id": "*A", "read-time": "00:00:00.002", "write-bytes": 12 }),
    );
  expect(await run("diagnose_routeros_item", a)).toBe('{"read-time":"00:00:00.002"}');
  expect(command.mock.calls[0]?.[0]).toBe("/disk print count-only where .id=*A");
  expect(command.mock.calls[1]?.[0]).toContain(
    "[/disk monitor-traffic numbers=*A once as-value proplist=read-time,io-errors]",
  );
  expect(command.mock.calls[1]?.[0]).toContain("[:tostr $val]");
  command.mockResolvedValueOnce("0");
  expect(await run("diagnose_routeros_item", a)).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledTimes(3);
});

test("traffic samples validate the target, operation and time bounds before device I/O", async () => {
  const disk = { action: "/disk/monitor-traffic", id: "*A", duration: "1s" };
  for (const input of [
    { id: undefined },
    { labels: "lab" },
    { user_command: "AT+CSQ" },
    { max_age_seconds: 1 },
    { action: "/disk/smart-info" },
    { action: "/interface/bonding/monitor-slaves", interval: "1s" },
    { proplist: ["name"] },
    { once: true },
    { interval: "20ms" },
  ]) {
    expect(await run("diagnose_routeros_item", { ...disk, ...input })).toMatch(/^Error:/);
  }
  for (const input of [
    { interfaces: ["ether1", " ether1 "] },
    { once: false },
    { proplist: ["read-time"] },
    { interval: "20ms" },
  ]) {
    expect(
      await run("monitor_interface_traffic", { interfaces: ["ether1"], as_value: true, ...input }),
    ).toMatch(/^Error:/);
  }
  expect(command).not.toHaveBeenCalled();
});

test("monitor distinguishes an L3HW error-code column from a console error after a sample", async () => {
  command
    .mockResolvedValueOnce("error-code: 0")
    .mockResolvedValueOnce("error-code: 0\r\nfailure: device unavailable");
  const input = {
    menu: "/interface/ethernet/switch/l3hw-settings/advanced",
    proplist: ["error-code"],
  };
  expect(await run("monitor_routeros_item", input)).toBe("error-code: 0");
  expect(await run("monitor_routeros_item", input)).toMatch(/^Error:/);
});

test("selected columns use live proplist completion without reading the monitored row", async () => {
  command.mockResolvedValueOnce(
    JSON.stringify([
      { type: "completion", completion: "cpu-used" },
      { type: "completion", completion: "unlisted" },
    ]),
  );
  const result = JSON.parse(
    z.string().parse(
      await run("describe_routeros_fields", {
        menu: "/system/resource",
        operation: "monitor",
        live: true,
      }),
    ),
  );
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0]?.[0]).toContain('input="/system resource monitor proplist="');
  expect(result.fields).toEqual([
    { name: "cpu-used", input_key: "proplist", advertised: true },
    { name: "cpu-used-per-core", input_key: "proplist", advertised: false },
    { name: "free-memory", input_key: "proplist", advertised: false },
  ]);
});

test("bounded monitoring preserves the text series and projects numeric JSON without implicit fields", async () => {
  const a = {
    menu: "/system/resource",
    duration: "0.8s",
    interval: "200ms",
    freeze_frame_interval: "00:00:00.050",
    without_paging: true,
    proplist: ["cpu-used"],
  };
  const text = "cpu-used: 34%\n\ncpu-used: 0%";
  command
    .mockResolvedValueOnce(text)
    .mockResolvedValueOnce('{".id":"*1","cpu-used":0,"free-memory":999}');
  expect(await run("monitor_routeros_item", { ...a, once: false })).toBe(text);
  expect(command.mock.calls[0]?.[0]).toBe(
    "/system resource monitor duration=800ms interval=200ms freeze-frame-interval=50ms without-paging proplist=cpu-used",
  );
  expect(await run("monitor_routeros_item", { ...a, as_value: true })).toBe('{"cpu-used":0}');
  expect(command.mock.calls[1]?.[0]).toContain("without-paging as-value proplist=cpu-used]]");
});

test("selected monitor text omits wrapped row comments from every sample", async () => {
  const row = "    ;;; first line\r\n    ;;; second line\r\n    role: designated-port\r\n\r\n";
  command.mockResolvedValueOnce("1").mockResolvedValueOnce(row.repeat(2));
  expect(
    await run("monitor_routeros_item", {
      menu: "/interface/bridge/port",
      id: "*1",
      duration: "2s",
      proplist: ["role"],
    }),
  ).toBe("    role: designated-port\r\n\r\n".repeat(2));
});

test("monitor JSON omits unlisted and sensitive fields and rejects malformed replies", async () => {
  for (const response of [
    '{"plc-role":"station","plc-actual-network-key":"hidden"}',
    '{"plc-actual-network-key":"hidden"}',
    "bad reply",
    "[]",
  ]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(response);
    const out = await run("monitor_routeros_item", {
      menu: "/interface/pwr-line",
      id: "*A",
      as_value: true,
    });
    if (response.includes("station")) expect(out).toBe('{"plc-role":"station"}');
    else expect(out).toMatch(/^Error:/);
    expect(out).not.toContain("hidden");
  }
});

test("monitor options reject conflicting durations and invalid fields before any command", async () => {
  for (const args of [
    { once: false },
    { once: true, duration: "1s" },
    { interval: "2s" },
    { duration: "5s", interval: "20ms" },
    { duration: "20.1ms" },
    { proplist: ["state"] },
    { proplist: ["cpu-used", "cpu-used"] },
    { menu: "/interface/pwr-line", id: "*A", proplist: ["plc-actual-network-key"] },
    { menu: "/user-manager/user", id: "*A", proplist: ["attributes-details"] },
  ])
    expect(await run("monitor_routeros_item", { menu: "/system/resource", ...args })).toMatch(
      /^Error:/,
    );
  for (const args of [
    { interval: "19ms" },
    { duration: "5001ms" },
    { duration: "0s" },
    { freeze_frame_interval: "31s" },
    { proplist: ["cpu-used;quit"] },
  ])
    await expect(
      run("monitor_routeros_item", { menu: "/system/resource", ...args }),
    ).rejects.toThrow();
  vi.mocked(isRouterOS6).mockResolvedValueOnce(true);
  expect(
    await run("monitor_routeros_item", { menu: "/system/resource", as_value: true }),
  ).toContain("RouterOS 6");
  expect(command).not.toHaveBeenCalled();
});

test("maps each counter menu to the correct scope and exact device command", async () => {
  for (const [scope, menus, verb] of [
    ["item", counterMenus, "reset-counters"],
    ["all", allCounterMenus, "reset-counters-all"],
    ["global", globalCounterMenus, "reset-counters"],
  ] as const) {
    for (const menu of menus) {
      const path = `/${menu.slice(1).replaceAll("/", " ")} ${verb}`;
      expect(cliToolForQuery(path)).toBe("reset_routeros_counters");
      if (scope === "item") command.mockResolvedValueOnce("1");
      command.mockResolvedValueOnce("");
      expect(
        await run("reset_routeros_counters", {
          menu,
          scope,
          id: scope === "item" ? "*B" : undefined,
          confirm: true,
        }),
      ).toContain("accepted");
      expect(command.mock.calls.at(-1)?.[0]).toBe(path + (scope === "item" ? " numbers=*B" : ""));
    }
  }
});
test("counter reset never widens the target when parameters disagree", async () => {
  const base = { menu: "/queue/tree", scope: "item", confirm: true };
  for (const item of [
    {},
    { scope: "all", id: "*A" },
    { scope: "global" },
    { menu: "/radius/incoming", id: "*A" },
    { menu: "/disk", scope: "all" },
    { scope: "all", confirm: false },
  ]) {
    expect(await run("reset_routeros_counters", { ...base, ...item })).toMatch(/^Error/);
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run("reset_routeros_counters", { ...base, id: "*A" })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});

const guardedRemovals: Record<string, string> = {
  "/port": ' and inactive and used-by=""',
  "/interface/lte": ' and master~"."',
};
test.each(Object.keys(guardedRemovals))(
  "refuses an ineligible row on %s before removal",
  async (menu) => {
    command.mockResolvedValueOnce("0");
    expect(
      await run("remove_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A` }),
    ).toMatch(/^Error/);
    expect(command.mock.calls.map(([text]) => text)).toEqual([
      `/${menu.slice(1).replaceAll("/", " ")} print count-only where .id=*A${guardedRemovals[menu]}`,
    ]);
  },
);

test("every supported removal uses a single ID and verifies absence on the same menu", async () => {
  for (const menu of removableMenus) {
    if (
      menu === "/task" ||
      menu === "/tool/netinstall/devices" ||
      wirelessSessionMenus.some((m) => m === menu)
    )
      continue; // These require a second identity below.
    command.mockClear();
    const path = `/${menu.slice(1).replaceAll("/", " ")}`;
    expect(cliToolForQuery(`${path} remove`)).toBe("remove_routeros_item");
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
    expect(
      await run("remove_routeros_item", { menu, id: "*A", confirm_target: `${menu} *A` }),
    ).toContain("verified");
    const check = `${path} print count-only where .id=*A`;
    expect(command.mock.calls.map(([text]) => text)).toEqual([
      check + (guardedRemovals[menu] ?? ""),
      `${path} remove numbers=*A`,
      check,
    ]);
    expect(command.mock.calls.every(([, target]) => target === ctx)).toBe(true);
  }
});
test("removal requires a bound confirmation, rejects selectors and fails closed on uncertain reads", async () => {
  const input = { menu: "/ip/dns/forwarders", id: "*B", confirm_target: "/ip/dns/forwarders *B" };
  for (const id of ["1", "*1,*2", "*B;", "[find]", "all"])
    await expect(run("remove_routeros_item", { ...input, id })).rejects.toThrow();
  await expect(
    run("remove_routeros_item", { ...input, menu: "/ip/dns/forwarders;" }),
  ).rejects.toThrow();
  expect(await run("remove_routeros_item", { ...input, id: "*C" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  for (const reply of ["0", "2", "failure: permission denied", ""]) {
    command.mockResolvedValueOnce(reply);
    expect(await run("remove_routeros_item", input)).toMatch(/^Error/);
  }
  expect(command).toHaveBeenCalledTimes(4);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("failure: immutable");
  expect(await run("remove_routeros_item", input)).toContain("rejected");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("remove_routeros_item", input)).toContain("unconfirmed");
});

test("state operations keep read-only routes and account changes outside the generic tool", async () => {
  for (const menu of [
    "/routing/route",
    "/routing/isis/interface",
    "/ip/socks/connections",
    "/user",
  ]) {
    await expect(
      run("set_routeros_item_enabled", { menu, id: "*1", enabled: true, confirm: true }),
    ).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
  expect(cliToolForQuery("/user/enable")).toBe("enable_user");
  expect(cliToolForQuery("/routing/bgp/connection/disable")).toBe("set_bgp_connection_enabled");
  expect(cliToolForQuery("/interface/wireless/enable")).toBe("set_routeros_item_enabled");
});
test("Netinstall activation requires an explicit exact interface when no MAC is set", async () => {
  const input = {
    menu: "/tool/netinstall",
    id: "*2",
    enabled: true,
    confirm: true,
    confirm_netinstall_interface: "lab port",
  };
  const toggle = (extra: Record<string, unknown> = {}) =>
    run("set_routeros_item_enabled", { ...input, ...extra });
  expect(await toggle({ enabled: false })).toMatch(/^Error/);
  expect(await toggle({ menu: "/special-login" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0").mockResolvedValueOnce("");
  expect(await toggle({ confirm_netinstall_interface: undefined })).toContain(
    "Activation unconfirmed",
  );
  for (const r of ["1", "0", "enabled", "1"]) command.mockResolvedValueOnce(r);
  expect(await toggle()).toContain("verified");
  const guard = command.mock.calls[5]?.[0];
  expect(guard).toContain("find where .id=*2 and disabled=yes and !mac-address");
  expect(guard).toContain(
    '[:tostr [/tool netinstall get number=*2 value-name=interface]]="lab port"',
  );
  expect(guard).toContain("enable numbers=$hits");
});
test("every state action checks the ID and resulting disabled flag on its exact menu", async () => {
  for (const menu of stateMenus) {
    for (const enabled of [false, true]) {
      command.mockClear();
      const action = enabled ? "enable" : "disable";
      const path = `/${menu.slice(1).replaceAll("/", " ")}`;
      expect(cliToolForQuery(`${menu}/${action}`)).toBe("set_routeros_item_enabled");
      const netinstall = menu === "/tool/netinstall" && enabled;
      const familyCheck = menu === "/interface/vxlan/vteps" && enabled;
      const checks = familyCheck
        ? ['[{".id":"*2","interface":"vx1","remote-ip":"192.0.2.7","dynamic":false}]', "ipv4"]
        : menu === "/routing/bgp/evpn" && enabled
          ? ['[{".id":"*2","vni":["300"]}]']
          : menu === "/routing/bgp/vpls" && enabled
            ? ['[{".id":"*2","site-id":0,"disabled":true}]']
            : [];
      for (const reply of ["1", ...checks, "0", netinstall ? "enabled" : "", "1"])
        command.mockResolvedValueOnce(reply);
      expect(
        await run("set_routeros_item_enabled", { menu, id: "*2", enabled, confirm: true }),
      ).toContain("verified");
      if (netinstall)
        expect(command.mock.calls[2]?.[0]).toContain(
          "find where .id=*2 and disabled=yes and mac-address]",
        );
      else expect(command.mock.calls[2 + checks.length]?.[0]).toBe(`${path} ${action} numbers=*2`);
      expect(command.mock.calls[3 + checks.length]?.[0]).toBe(
        `${path} print count-only where .id=*2 and disabled=${enabled ? "no" : "yes"}`,
      );
    }
  }
});

test("BGP VPLS activation requires a single signaling identifier", async () => {
  for (const fields of [{}, { "site-id": 7, "cisco-id": "192.0.2.1&65011:1" }]) {
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(JSON.stringify([{ ".id": "*2", disabled: true, ...fields }]));
    expect(
      await run("set_routeros_item_enabled", {
        menu: "/routing/bgp/vpls",
        id: "*2",
        enabled: true,
        confirm: true,
      }),
    ).toContain("site-id or cisco-id");
    expect(command).toHaveBeenCalledTimes(2);
  }
});
test("an incomplete EVPN bundle stays disabled", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('[{".id":"*2","vni":["300","400-450"],"disabled":true}]');
  expect(
    await run("set_routeros_item_enabled", {
      menu: "/routing/bgp/evpn",
      id: "*2",
      enabled: true,
      confirm: true,
    }),
  ).toContain("Supply rd");
  expect(command).toHaveBeenCalledTimes(2);
});
test("every ordered menu is discoverable and rejects cross-row ambiguity", async () => {
  for (const menu of moveMenus) {
    expect(cliToolForQuery(`${menu}/move`)).toBe("move_routeros_item");
    expect(
      await run("move_routeros_item", { menu, id: "*2", before_id: "*2", confirm: true }),
    ).toMatch(/^Error/);
  }
  expect(command).not.toHaveBeenCalled();
});

test("item actions validate each exact path and restrict the command to the selected ID", async () => {
  for (const action of itemActions) {
    if (
      action === "/task/terminate" ||
      action === "/routing/stats/process/kill" ||
      action === "/interface/wifi/liberate" ||
      action === "/user-manager/user-profile/activate-user-profile"
    )
      continue; // Target binding checked separately.
    const input = { action, id: "*2" };
    const path = `/${action.slice(1).replaceAll("/", " ")}`;
    expect(cliToolForQuery(action)).toBe("run_routeros_item_action");
    command.mockClear();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(await run("run_routeros_item_action", input)).toContain("No action");
    expect(command).toHaveBeenCalledTimes(1);
    expect(
      await run("run_routeros_item_action", { ...input, confirm_target: `${action} *2` }),
    ).toContain("accepted");
    expect(command.mock.calls[0]?.[0]).toBe(
      `${path.slice(0, path.lastIndexOf(" "))} print count-only where .id=*2`,
    );
    expect(command.mock.calls[2]?.[0]).toBe(`${path} numbers=*2`);
  }
});
test("routing cleanup requires a unique abandoned non-main process and rechecks the OS PID on-device", async () => {
  const action = "/routing/stats/process/kill",
    name = "run_routeros_item_action";
  const input = { action, id: "*2" };
  const confirm_target = `test ${action} *2 pid=127`;
  expect(cliToolForQuery(action)).toBe(name);
  for (const pid of ["", "0", "1", "127;128", "failure: inaccessible"]) {
    command.mockResolvedValueOnce(pid);
    expect(await run(name, { ...input, confirm_target })).toMatch(/^Error/);
  }
  command.mockResolvedValueOnce("127").mockResolvedValueOnce("128").mockResolvedValueOnce("127");
  expect(await run(name, input)).toContain(confirm_target);
  expect(await run(name, { ...input, confirm_target })).toContain("changed");
  expect(
    await run(name, { ...input, confirm_target: confirm_target.replace("test", "other") }),
  ).toContain("changed");
  expect(
    command.mock.calls.every(
      ([cmd]) =>
        cmd ===
        ":local hits [/routing stats process find where .id=*2 and id!=main and abandoned=yes]; :if ([:len $hits] = 1) do={ :put [/routing stats process get $hits pid] }",
    ),
  ).toBe(true);
  command.mockResolvedValueOnce("127").mockResolvedValueOnce("accepted\r\n");
  expect(await run(name, { ...input, confirm_target })).toContain("accepted");
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    ':local hits [/routing stats process find where .id=*2 and id!=main and abandoned=yes and pid=127]; :if ([:len $hits] = 1) do={ /routing stats process kill numbers=$hits; :put "accepted" }',
  );
  command.mockResolvedValueOnce("127").mockResolvedValueOnce("");
  expect(await run(name, { ...input, confirm_target })).toContain("unconfirmed");
});
test("item maintenance rejects changed targets, unknown paths and stale rows", async () => {
  const input = {
    action: "/ip/dhcp-client/release",
    id: "*A",
    confirm_target: "/ip/dhcp-client/release *A",
  };
  await expect(
    run("run_routeros_item_action", { ...input, action: "/system/reboot" }),
  ).rejects.toThrow();
  expect(await run("run_routeros_item_action", { ...input, id: "*B" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await run("run_routeros_item_action", input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
});

test("Netinstall removes one BOOTP record by both MAC and stable ID and checks absence", async () => {
  const menu = "/tool/netinstall/devices",
    mac = "02:00:00:00:01:AF";
  expect(cliToolForQuery(`${menu}/remove`)).toBe("remove_routeros_item");
  const submit = (confirm_target: string) =>
    run("remove_routeros_item", { menu, id: "*A", confirm_target });
  const target = `${menu} *A ${mac}`;
  for (const invalid of [
    `${menu} *A`,
    `${target};:put`,
    target.replace("*A", "*B"),
    `${target} extra`,
  ])
    expect(await submit(invalid)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("removed")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("removed")
    .mockResolvedValueOnce("0");
  expect(await submit(target)).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0]![0]).toContain(`find where .id=*A and mac-address=${mac}]`);
  expect(command.mock.calls[0]![0]).toContain(
    "[:len $hits]=1) do={ /tool netinstall devices remove numbers=$hits",
  );
  expect(await submit(target)).toContain("unconfirmed");
  expect(await submit(target)).toContain("Removal verified");
  expect(command.mock.calls.at(-1)![0]).toBe(
    "/tool netinstall devices print count-only where .id=*A",
  );
});
test.each([
  ["/routing", "discourse", "get_routing_discourse", "dsts", "text", undefined],
  [
    "/routing/filter",
    "test-as-path-regexp",
    "review_routing_filter",
    "request.path",
    "result",
    "test",
  ],
  [
    "/routing/filter",
    "filter-wizard",
    "review_routing_filter",
    "request.chain",
    "result",
    "wizard",
  ],
] as const)(
  "discover %s/%s without running the routing command",
  async (menu, operation, tool, selector_key, name, review) => {
    const doc = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation })),
    );
    expect(doc.monitor).toEqual({
      tool,
      selector_key,
      id_required: false,
      fixed_arguments: review
        ? { request: { operation: review, as_value: true } }
        : { as_value: true },
    });
    expect(doc.fields).toEqual([{ name }]);
    if (review === "wizard") expect(doc.warning).toContain("creates a rule");
    expect(bindings(`${menu}/${operation}`, [])[0]?.fields).toContain("as-value");
    expect(command).not.toHaveBeenCalled();
  },
);

test.each([
  ["run_routeros_service_action", "/routing/filter/sync", "confirm_action"],
  ["run_routeros_health_check", "/routing/nexthop/dump-dot", "confirm_target"],
  ["run_routeros_health_check", "/disk/scan", "confirm_target"],
])("empty result from %s still needs confirmation", async (tool, action, key) => {
  const args = { action, as_value: true, [key]: action };
  expect(await run(tool, { ...args, [key]: "wrong" })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  expect(bindings(action, [])[0]?.fields).toContain("as-value");
  command
    .mockResolvedValueOnce("[]\r\n")
    .mockResolvedValueOnce('{"private":true}')
    .mockResolvedValueOnce("error - contact MikroTik support and send a supout file (3)");
  expect(await run(tool, args)).toBe("[]");
  expect(command.mock.calls[0]![0]).toContain(`${action.replaceAll("/", " ").trim()} as-value]]`);
  expect(await run(tool, args)).toMatch(/^Error:/);
  expect(await run(tool, args)).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledTimes(3);
});

test.each([
  ["/interface/ethernet", "cable-test", "cable-pairs", "run_routeros_hardware_task", "id"],
  ["/interface/lte", "firmware-upgrade", "latest", "run_routeros_hardware_task", "id"],
  ["/interface/ppp-client", "firmware-upgrade", "installed", "run_routeros_hardware_task", "id"],
  ["/interface/w60g", "align", "signal", "run_routeros_hardware_task", "id"],
  ["/interface/mesh", "traceroute", "time", "check_local_link_health", "request.id"],
  ["/cmr", "push-button", "state", "manage_cmr_operation", "request.interface"],
  ["/cmr/client", "push-button", "peer-id", "manage_cmr_operation", "request.interface"],
  ["/cmr/client", "pair", "address", "manage_cmr_operation", "request.controller_address"],
  ["/cmr/device", "pair", "device", "manage_cmr_operation", "request.id"],
])(
  "discover %s %s columns without starting the action",
  async (menu, operation, field, tool, selector) => {
    const path = `${menu}/${operation}`;
    const { bindings } = await import("../src/tools/operations/coverage");
    const { cliToolForQuery } = await import("../src/core/tool-search");
    expect(cliToolForQuery(path)).toBe(tool);
    expect(bindings(path, [])).toContainEqual(
      expect.objectContaining({
        tool,
        fields: expect.arrayContaining([
          "duration",
          "as-value",
          "freeze-frame-interval",
          "proplist",
          "without-paging",
        ]),
      }),
    );
    const describe = async (live: boolean) =>
      JSON.parse(
        z.string().parse(await run("describe_routeros_fields", { menu, operation, live })),
      );
    const doc = await describe(false);
    if (operation === "cable-test" || operation === "firmware-upgrade") {
      expect(doc.file_output).toEqual({
        tool,
        action: path,
        once: true,
        ...(operation === "firmware-upgrade" ? { upgrade: false } : {}),
      });
      expect(bindings(path, [])[0]?.fields).toEqual(expect.arrayContaining(["file", "append"]));
      expect(cliToolForQuery(`${path} once file=check.txt`)).toBe(tool);
    }
    const fixed_arguments =
      selector === "id"
        ? { action: path, ...(operation === "firmware-upgrade" ? { upgrade: false } : {}) }
        : { request: { action: operation === "traceroute" ? "mesh-status" : path } };
    expect(doc.monitor).toMatchObject({
      tool,
      selector_key: selector,
      id_required: !menu.startsWith("/cmr"),
      fixed_arguments,
    });
    expect(doc.warning).toBeTruthy();
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce(JSON.stringify([{ completion: field, type: "completion" }]));
    expect((await describe(true)).fields).toContainEqual({
      name: field,
      advertised: true,
      input_key: selector === "id" ? "proplist" : "request.proplist",
    });
    expect(command).toHaveBeenCalledTimes(1);
    expect(command.mock.calls[0]?.[0]).toContain(
      `input="/${path.slice(1).replaceAll("/", " ")} proplist="`,
    );
  },
);

test.each([
  ["bandwidth-test", "bandwidth_test", "rx-total-average", 17],
  ["ping-speed", "ping_speed", "average", 2],
  ["speed-test", "speed_test", "time-remaining", 9],
] as const)(
  "discover /tool %s columns without sending test traffic",
  async (operation, tool, field, count) => {
    const args = { operation, menu: "/tool" };
    const doc = JSON.parse(z.string().parse(await run("describe_routeros_fields", args)));
    expect(doc.monitor).toMatchObject({ tool, selector_key: "address", id_required: false });
    expect(doc.file_output).toEqual({
      tool,
      input_key: "progress_file",
      append_key: "append",
      confirmation: "confirm_file",
      sample_only: true,
    });
    expect(doc.fields).toHaveLength(count);
    expect(command).not.toHaveBeenCalled();
    expect(bindings(`/tool/${operation}`, [])[0]?.fields).toEqual(
      expect.arrayContaining([
        "file",
        "append",
        "once",
        "duration",
        "interval",
        "proplist",
        "as-value",
        "without-paging",
        "freeze-frame-interval",
      ]),
    );
    command.mockResolvedValueOnce(JSON.stringify([{ completion: field, type: "completion" }]));
    const live = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { ...args, live: true })),
    );
    expect(live.fields).toContainEqual({ name: field, advertised: true, input_key: "proplist" });
    expect(command).toHaveBeenCalledTimes(1);
    expect(command.mock.calls[0]?.[0]).toContain(`input="/tool ${operation} proplist="`);
  },
);

test.each([
  ["/interface/lte", "scan", "sample_routeros_radio", "operator", 6],
  ["/interface/ppp-client", "scan", "sample_routeros_radio", "mcc-mnc", 4],
  ["/interface/lte", "at-chat", "inspect_lte_modem", "output", 1],
  ["/interface/ppp-client", "at-chat", "inspect_lte_modem", "output", 1],
  ["/interface/lte/esim", "esim-id", "inspect_lte_modem", "eid", 1],
  ["/interface/lte/esim", "provision", "provision_lte_profile", "spn", 4],
  ["/interface/ppp-client", "info", "diagnose_routeros_item", "signal-strength", 20],
] as const)(
  "discover %s %s without contacting the carrier",
  async (menu, operation, tool, field, total) => {
    const path = `${menu}/${operation}`;
    const { bindings } = await import("../src/tools/operations/coverage");
    const { cliToolForQuery } = await import("../src/core/tool-search");
    expect(cliToolForQuery(path)).toBe(tool);
    const fixed = tool === "inspect_lte_modem";
    const fields = fixed
      ? ["as-value"]
      : [
          "as-value",
          "without-paging",
          "freeze-frame-interval",
          "proplist",
          ...(operation === "scan" ? ["duration", "number"] : ["interval", "once"]),
        ];
    expect(bindings(path, [])).toContainEqual(
      expect.objectContaining({ tool, fields: expect.arrayContaining(fields) }),
    );
    const args = { menu, operation };
    const doc = JSON.parse(z.string().parse(await run("describe_routeros_fields", args)));
    expect(doc.monitor).toMatchObject({ tool, id_required: true, selector_key: "id" });
    expect(doc.fields).toHaveLength(total);
    expect(doc.fields).toContainEqual(
      fixed ? { name: field } : { name: field, input_key: "proplist" },
    );
    expect(doc.warning).toBeTruthy();
    expect(command).not.toHaveBeenCalled();
    if (fixed) {
      expect(doc.monitor.fixed_arguments).toEqual({
        as_value: true,
        interface_type: menu.endsWith("ppp-client") ? "ppp-client" : "lte",
        ...(operation === "esim-id" ? { metric: "eid_suffix" } : {}),
      });
      expect(await run("describe_routeros_fields", { ...args, live: true })).toMatch(/no proplist/);
      expect(command).not.toHaveBeenCalled();
      return;
    }
    command.mockResolvedValueOnce(JSON.stringify([{ completion: field, type: "completion" }]));
    const live = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { ...args, live: true })),
    );
    expect(live.fields).toContainEqual({ name: field, input_key: "proplist", advertised: true });
    expect(command).toHaveBeenCalledTimes(1);
    expect(command.mock.calls[0]?.[0]).toContain(
      `input="/${path.slice(1).replaceAll("/", " ")} proplist="`,
    );
  },
);

test("quick field discovery excludes frame data and never starts a sample", async () => {
  command.mockResolvedValueOnce(
    '[{"type":"completion","completion":"protocol"},{"type":"completion","completion":"raw"}]',
  );
  const doc = JSON.parse(
    z.string().parse(
      await run("describe_routeros_fields", {
        menu: "/tool/sniffer",
        operation: "quick",
        live: true,
      }),
    ),
  );
  expect(doc.monitor).toEqual({
    tool: "quick_sniffer",
    id_required: false,
    selector_key: "interface",
  });
  expect(doc.fields).toHaveLength(21);
  expect(doc.fields.filter((f: { advertised: boolean }) => f.advertised)).toEqual([
    { name: "protocol", input_key: "proplist", advertised: true },
  ]);
  expect(doc.fields).not.toContainEqual(expect.objectContaining({ name: "raw" }));
  expect(command.mock.calls[0]![0]).toContain('input="/tool sniffer quick proplist="');
  expect(command).toHaveBeenCalledTimes(1);
});

test("disk test columns come from completion without starting disk I/O", async () => {
  const input = { menu: "/disk", operation: "test", live: true };
  const fields = [
    "seq",
    "rate",
    "iops",
    "bytes",
    "disk",
    "thread",
    "type",
    "pattern",
    "dir",
    "bsize",
    "state",
  ];
  command.mockResolvedValueOnce(
    JSON.stringify(fields.map((completion) => ({ completion, type: "completion" }))),
  );
  const doc = JSON.parse(z.string().parse(await run("describe_routeros_fields", input)));
  expect(doc.monitor).toEqual({
    tool: "run_routeros_hardware_task",
    id_required: true,
    action: "/disk/test",
    selector_key: "id",
    fixed_arguments: { action: "/disk/test" },
  });
  expect(doc.fields).toEqual(
    fields.map((name) => ({ name, input_key: "proplist", advertised: true })),
  );
  expect(command.mock.calls[0]![0]).toContain('input="/disk test proplist="');
  expect(command).toHaveBeenCalledTimes(1);
});

test.each([
  "/cmr/client/forget",
  "/interface/wifi/easymesh/wps-push-button",
  "/interface/wifi/easymesh/dpp-trigger",
  "/tool/apptraffic/stats/clear",
  "/system/package/local-update/download-all",
  "/system/package/update/cancel",
  "/ip/dns/adlist/reload",
])("service %s supports structured acknowledgement only after confirmation", async (action) => {
  const tool = "run_routeros_service_action",
    opts = { action, as_value: true };
  expect(await run(tool, opts)).toContain("Preview only");
  expect(await run(tool, { ...opts, confirm_action: "other" })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  expect(bindings(action, [])[0]?.fields).toContain("as-value");
  command
    .mockResolvedValueOnce("[]")
    .mockResolvedValueOnce('{"private":true}')
    .mockResolvedValueOnce("failure: no service");
  const submit = () => run(tool, { ...opts, confirm_action: action });
  expect(await submit()).toBe("[]");
  expect(command.mock.calls[0]![0]).toContain(" as-value]]");
  expect(await submit()).toMatch(/^Error:/);
  expect(await submit()).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledTimes(3);
});

test("Netinstall clear as-value checks for new requests and never forwards device output", async () => {
  const action = "/tool/netinstall/devices/clear";
  const clear = () =>
    run("run_routeros_service_action", { action, confirm_action: action, as_value: true });
  expect(await run("run_routeros_service_action", { action, as_value: true })).toContain(
    "install-once",
  );
  expect(
    await run("run_routeros_service_action", {
      action: "/dude/vacuum-db",
      as_value: true,
    }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("ignored")
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(await clear()).toContain("new BOOTP");
  expect(command.mock.calls[0]![0]).toBe("/tool netinstall devices clear as-value");
  expect(command.mock.calls[1]![0]).toBe("/tool netinstall devices print count-only");
  expect(await clear()).toBe('{"remaining":0}');
});

test("global service operations require a matching preview path and never forward output", async () => {
  for (const action of serviceActions) {
    expect(cliToolForQuery(action)).toBe("run_routeros_service_action");
    command.mockClear();
    expect(await run("run_routeros_service_action", { action })).toContain("Preview only");
    expect(await run("run_routeros_service_action", { action, confirm_action: "other" })).toMatch(
      /^Error/,
    );
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("private-info");
    if (action === "/tool/netinstall/devices/clear") command.mockResolvedValueOnce("0");
    const result = await run("run_routeros_service_action", { action, confirm_action: action });
    expect(result).toContain("accepted");
    expect(result).not.toContain("private-info");
    const suffix =
      action === "/system/package/local-update/download-all"
        ? " download-beta=no reboot-after-download=no"
        : "";
    expect(command.mock.calls[0]?.[0]).toBe(`/${action.slice(1).replaceAll("/", " ")}${suffix}`);
  }
});
test("local package reboot requires separate acknowledgement in the preview target", async () => {
  const tool = "run_routeros_service_action";
  const action = "/system/package/local-update/download-all";
  const input = { action, download_beta: true, reboot_after_download: true };
  expect(await run(tool, input)).toContain(`${action} reboot`);
  expect(await run(tool, { ...input, confirm_action: action })).toMatch(/^Error/);
  expect(await run(tool, { ...input, action: "/dude/vacuum-db" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("");
  expect(await run(tool, { ...input, confirm_action: `${action} reboot` })).toContain("accepted");
  expect(command.mock.calls[0]?.[0]).toBe(
    "/system package local-update download-all download-beta=yes reboot-after-download=yes",
  );
});
test("no arbitrary or direct reboot commands through service actions", async () => {
  for (const action of [
    "/system/reboot",
    "/system/package/downgrade",
    "/ip/proxy/clear-cache; /undo",
  ]) {
    await expect(
      run("run_routeros_service_action", { action, confirm_action: action }),
    ).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
  const action = "/ip/dns/adlist/reload";
  command.mockResolvedValueOnce("failure: no permissions");
  expect(await run("run_routeros_service_action", { action, confirm_action: action })).toMatch(
    /^Error/,
  );
});

test("bare menus never shadow submenus, explicit commands or unknown operations", () => {
  expect(cliToolForQuery("/system/routerboard/settings")).toBe("read_routeros_settings");
  expect(cliToolForQuery("/interface ethernet switch vlan")).toBe("read_routeros_table");
  expect(cliToolForQuery("/interface ethernet poe")).toBe("manage_poe_port");
  expect(cliToolForQuery("/interface ethernet poe settings")).toBe("read_routeros_settings");
  expect(cliToolForQuery("/interface ethernet poe settings unknown")).toBeUndefined();
  expect(cliToolForQuery("/tool netwatch enable *1")).toBe("update_netwatch");
  expect(cliToolForQuery("/tool/netwatch/disable")).toBe("update_netwatch");
  expect(cliToolForQuery("/tool/netwatch/disable; /quit")).toBeUndefined();
});

test("switch QoS and peer hints default to inspection only", () => {
  expect(cliToolForQuery("/interface/ethernet/switch/qos")).toBe("read_routeros_table");
  expect(cliToolForQuery("/interface/ethernet/switch/qos/port/print")).toBe("read_routeros_table");
  expect(cliToolForQuery("/zerotier/peer/hint")).toBe("read_routeros_table");
  expect(cliToolForQuery("/zerotier/peer/hint/set")).toBe("edit_routeros_item");
});

test.each(accessStateMenus)(
  "access changes bind the device, operation and ID on %s",
  async (menu) => {
    const name = "set_routeros_access_enabled";
    for (const enabled of [true, false]) {
      command.mockReset();
      const verb = enabled ? "enable" : "disable";
      const target = `test ${menu}/${verb} *AB`;
      const a = { menu, id: "*AB", enabled };
      expect(cliToolForQuery(`${menu}/${verb}`)).toBe(name);
      expect(await run(name, a)).toContain(target);
      for (const bad of [
        target.replace("test ", "other "),
        target.replace("*AB", "*C"),
        target.replace(verb, enabled ? "disable" : "enable"),
      ]) {
        expect(await run(name, { ...a, confirm_target: bad })).toContain("Error:");
      }
      await expect(run("set_routeros_item_enabled", { ...a, confirm: true })).rejects.toThrow();
      expect(command).not.toHaveBeenCalled();
      for (const value of ["1", "0", "", "1"]) command.mockResolvedValueOnce(value);
      expect(await run(name, { ...a, confirm_target: target })).toContain("verified");
      if (menu === "/ppp/secret")
        expect(command.mock.calls[2]?.[0]).toContain(
          `/ppp secret set numbers=*AB disabled=${enabled ? "no" : "yes"} limit-bytes-in=$quotaIn limit-bytes-out=$quotaOut`,
        );
      else
        expect(command.mock.calls[2]?.[0]).toBe(
          `/${menu.slice(1).replaceAll("/", " ")} ${verb} numbers=*AB`,
        );
      expect(command.mock.calls[3]?.[0]).toContain(`and disabled=${enabled ? "no" : "yes"}`);
    }
  },
);
test("access changes cannot grant file access or bypass a missing row check", async () => {
  const name = "set_routeros_access_enabled";
  const input = {
    menu: "/ppp/secret",
    id: "*A",
    enabled: true,
    confirm_target: "test /ppp/secret/enable *A",
  };
  for (const bad of [{ menu: "/ip/cloud/back-to-home-file" }, { menu: "/user" }, { id: "*A,*B" }])
    await expect(run(name, { ...input, ...bad })).rejects.toThrow();
  command.mockResolvedValueOnce("0");
  expect(await run(name, input)).toContain("missing");
  expect(command).toHaveBeenCalledTimes(1);
});
test("SMB inventory excludes credentials even on malformed replies", async () => {
  command
    .mockResolvedValueOnce("enabled: yes")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("password=hidden");
  const output = await run("get_smb_settings");
  expect(output).toContain("(unavailable)");
  expect(output).not.toContain("hidden");
  expect(command.mock.calls[2]?.[0]).not.toContain("password");
});

test("Wi-Fi conversion previews the whole network, binds both IDs and checks the static result", async () => {
  const action = "/interface/wifi/liberate";
  expect(cliToolForQuery("/interface/wifi/liberate wifi1")).toBe("run_routeros_item_action");
  const input = { action, id: "*A" };
  const preview = () => run("run_routeros_item_action", input);
  const execute = (confirm_target: string) =>
    run("run_routeros_item_action", { ...input, confirm_target });
  const row = { ".id": "*a", name: "wifi1", "configuration.ssid": "Lab $guest" };
  const bind = (network = "*4") =>
    command.mockResolvedValueOnce(JSON.stringify([row])).mockResolvedValueOnce(network);
  bind();
  const target = JSON.stringify(["test", action, "*A", "wifi1", "*4", "Lab $guest"]);
  expect(await preview()).toContain(
    `MLD, will become static and stop receiving network changes. Wi-Fi may disconnect. Use wired access. Confirm ${target}`,
  );
  expect(command.mock.calls[0]?.[0]).toContain("where .id=*A and dynamic");
  expect(command.mock.calls[1]?.[0]).toContain('ssid="Lab \\$guest"');
  bind("*5");
  expect(await execute(target)).toContain("target changed");
  bind("*4;*5");
  expect(await execute(target)).toContain("one local");
  expect(command.mock.calls.some(([cmd]) => cmd.includes("wifi liberate"))).toBe(false);
  bind().mockResolvedValueOnce("accepted").mockResolvedValueOnce("1");
  expect(await execute(target)).toContain("verified static");
  const cmd = command.mock.calls.at(-2)?.[0];
  expect(cmd).toContain("where .id=*A and dynamic and name=wifi1 and configuration.ssid=");
  expect(cmd).toContain("and .id=*4");
  expect(cmd).toContain("/interface wifi liberate numbers=$hits");
  expect(command.mock.calls.at(-1)?.[0]).toContain("where !dynamic and name=wifi1");
  bind().mockResolvedValueOnce("accepted").mockResolvedValueOnce("0");
  expect(await execute(target)).toContain("unconfirmed");
  bind().mockRejectedValueOnce(new Error("lost transport"));
  expect(await execute(target)).toContain("unconfirmed");
});
test("Wi-Fi conversion rejects absent, static and changed interfaces before any write", async () => {
  for (const raw of [
    "[]",
    "failure: unsupported",
    JSON.stringify([{ ".id": "*B", name: "wifi1", "configuration.ssid": "guest" }]),
    JSON.stringify([{ ".id": "*A", name: "wifi1" }]),
  ]) {
    command.mockResolvedValueOnce(raw);
    expect(
      await run("run_routeros_item_action", {
        action: "/interface/wifi/liberate",
        id: "*A",
        confirm_target: "/interface/wifi/liberate *A",
      }),
    ).toContain("Error:");
  }
  expect(command.mock.calls.every(([cmd]) => cmd.includes("print as-value"))).toBe(true);
});

test("the approved client target is sent only to the selected shell", async () => {
  const token = "7cdaafa8-3683-421f-b992-71ac686cd8cb";
  const send = (cmd: string, fields: Record<string, unknown>) =>
    run("control_routeros_shell", { token, command: cmd, ...fields });
  for (const [cmd, fields, line] of [
    ["/system telnet", { address: "192.0.2.2" }, "/system telnet address=192.0.2.2"],
    [
      "/system telnet",
      { address: "fe80::2%ether2", port: 2323, vrf: "main" },
      '/system telnet address="fe80::2%ether2" port=2323 vrf=main',
    ],
    [
      "/tool mac-telnet",
      { host: "52:54:00:51:40:af", interface: "ether2" },
      "/tool mac-telnet host=52:54:00:51:40:AF interface=ether2",
    ],
  ] as const) {
    expect(cliToolForQuery(line)).toBe("control_routeros_shell");
    command.mockResolvedValueOnce("sent");
    expect(await send(cmd, fields)).toBe("sent");
    expect(command).toHaveBeenLastCalledWith(line, ctx, { shellToken: token });
  }
  command.mockClear();
  for (const [cmd, fields] of [
    ["/quit", { address: "192.0.2.2" }],
    ["/system telnet", {}],
    ["/system telnet", { address: "192.0.2.2", interface: "ether2" }],
    ["/tool mac-telnet", { host: "52:54:00:51:40:02", port: 23 }],
    ["/tool mac-telnet", { interface: "ether2" }],
  ] as const)
    expect(await send(cmd, fields)).toMatch(/^Error:/);
  for (const fields of [
    { address: "fe80::2" },
    { address: "bad" },
    { port: 0 },
    { port: 65536 },
    { vrf: "test?" },
    { vrf: "a\r/quit" },
    { vrf: "\x1B[A" },
  ])
    await expect(send("/system telnet", { address: "192.0.2.2", ...fields })).rejects.toThrow();
  for (const host of ["ff:ff:ff:ff:ff:ff", "00:00:00:00:00:00", "other"])
    await expect(send("/tool mac-telnet", { host })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

const task = { source: "/system resource print", file_name: "mcp-task-lab.txt" };
const addTask = (opts: Record<string, unknown> = {}) =>
  run("add_routeros_task", { ...task, ...opts });
test("task launch binds the preview, checks file and task conflicts and verifies the returned id", async () => {
  expect(cliToolForQuery("/task/add")).toBe("add_routeros_task");
  expect(cliToolForQuery("/task next")).toBe("control_routeros_shell");
  expect(cliToolForQuery("/quit")).toBe("control_routeros_shell");
  const { confirm_target, command: cmd } = JSON.parse((await addTask()) as string);
  expect(cmd).toBe(
    '/task add source="/system resource print" file-name=mcp-task-lab.txt save-interval=10s max-lines=128 max-size=65536 save-timestamp no-header-paging',
  );
  expect(await addTask({ confirm_target, append: true })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1");
  expect(await addTask({ confirm_target })).toMatch(/^Error/);
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("*F");
  expect(await addTask({ confirm_target })).toMatch(/^Error/);
  expect(command.mock.calls.every(([c]) => !c.includes("task add"))).toBe(true);
  command.mockClear();
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce('Executing "/system resource print" in the background.')
    .mockResolvedValueOnce("*0")
    .mockResolvedValueOnce("1");
  expect(JSON.parse((await addTask({ confirm_target })) as string)).toEqual({
    id: "*0",
    file_name: task.file_name,
    started: true,
    file_present: true,
  });
  expect(command).toHaveBeenNthCalledWith(
    3,
    `:if (([:len [/file find where name=mcp-task-lab.txt ]]=0) && ([:len [/task find where file-name=mcp-task-lab ]]=0)) do={ ${cmd} } else={ :put "task-conflict" }`,
    ctx,
    { taskPty: "add", maxMs: 25000 },
  );
  expect(command.mock.calls[3]?.[0]).toContain(
    'file-name=mcp-task-lab and source="/system resource print"',
  );
});
test("switch-to binds the preview to a separate task view and requires an exact task", async () => {
  const { command: cmd, confirm_target } = JSON.parse(
    (await addTask({ switch_to: true })) as string,
  );
  expect(cmd).toContain(" switch-to ");
  expect(await addTask({ confirm_target, switch_to: false })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  for (const [screen, id] of [
    ["", "*A"],
    ["completed", "*1;*2"],
    ["uptime: 2h\npassword=private", "*0"],
  ] as const) {
    command
      .mockReset()
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(screen)
      .mockResolvedValueOnce(id)
      .mockResolvedValueOnce("1");
    const result = await addTask({ switch_to: true, confirm_target });
    expect(command).toHaveBeenNthCalledWith(3, expect.stringContaining(cmd), ctx, {
      taskPty: "view",
      maxMs: 25000,
    });
    expect(command.mock.calls.filter(([c]) => c.includes(cmd))).toHaveLength(1);
    if (id !== "*0") expect(result).toMatch(/^Error/);
    else
      expect(JSON.parse(result as string)).toEqual({
        id,
        file_name: task.file_name,
        started: true,
        file_present: true,
        untrusted_view: 'uptime: 2h\npassword="***"',
      });
  }
});

test("a task without a file returns only its own completed screen and no reusable row ID", async () => {
  const input = { source: "/system clock print" };
  const snapshot = (opts: Record<string, unknown> = {}) =>
    run("add_routeros_task", { ...input, ...opts });
  const { command: cmd, confirm_target } = JSON.parse(z.string().parse(await snapshot()));
  expect(cmd).toBe(
    '/task add source="/system clock print" max-lines=128 switch-to no-header-paging',
  );
  for (const options of [
    { switch_to: false },
    { copy_from: "*1" },
    { append: true },
    { max_size: 65536 },
    { save_timestamp: false },
    { save_interval: "10s" },
    { max_lines: 256 },
    { file_name: task.file_name },
  ])
    expect(await snapshot({ ...options, confirm_target })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("time: 12:00:00\npassword=private");
  const result = await snapshot({ switch_to: true, confirm_target });
  expect(JSON.parse(z.string().parse(result))).toEqual({
    started: true,
    untrusted_view: 'time: 12:00:00\npassword="***"',
  });
  expect(command).toHaveBeenCalledExactlyOnceWith(cmd, ctx, { taskPty: "view", maxMs: 25000 });
  for (const bad of ["", "failure: unsupported"]) {
    command.mockResolvedValueOnce(bad);
    expect(await snapshot({ confirm_target })).toMatch(/^Error/);
  }
  expect(command.mock.calls.every(([c]) => c === cmd)).toBe(true);
});

test("copy-from pins a completed task with the same source through the PTY guard", async () => {
  const copy_from = "*A";
  await expect(addTask({ copy_from: "1" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("").mockResolvedValueOnce("12").mockResolvedValueOnce("13");
  expect(await addTask({ copy_from })).toMatch(/^Error/);
  const { command: cmd, confirm_target } = JSON.parse((await addTask({ copy_from })) as string);
  expect(cmd).toContain("copy-from=*A");
  expect(await addTask({ copy_from, confirm_target })).toMatch(/^Error/);
  expect(
    command.mock.calls.every(([c]) =>
      c.includes(
        '/task find where .id=*A and terminated and !current and source="/system resource print"',
      ),
    ),
  ).toBe(true);
  command
    .mockReset()
    .mockResolvedValueOnce("12")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce('Executing "/system resource print" in the background.')
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("1");
  expect(JSON.parse((await addTask({ copy_from, confirm_target })) as string)).toMatchObject({
    id: "*B",
    file_present: true,
  });
  expect(command.mock.calls[3]?.[0]).toContain(
    `/task find where .id=*A and terminated and !current and source="/system resource print" and task-id=12]]=1)) do={ ${cmd}`,
  );
});

test("task autosave accepts whole seconds in mixed units without truncation", async () => {
  for (const save_interval of ["10", "10000ms", "0.5m", "0:01", "1:00", "0:00:15", "9s1000ms"]) {
    const preview = JSON.parse((await addTask({ save_interval })) as string);
    expect(preview.command).toContain(`save-interval=${save_interval} `);
  }
  for (const save_interval of ["10.5s", "10001ms", "1:01", "10s1ns", "1:00:01", "00:00:09"]) {
    await expect(addTask({ save_interval })).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
});
test("task append needs a matching file and validates the acknowledgement and unique task", async () => {
  const options = {
    append: true,
    save_interval: "1h",
    save_timestamp: false,
    no_header_paging: false,
    max_lines: 4096,
    max_size: 16384,
  };
  const { command: cmd, confirm_target } = JSON.parse((await addTask(options)) as string);
  expect(cmd).toMatch(/max-lines=4096 max-size=16384 append$/);
  for (const [ack, id] of [
    ["missing values (5)", ""],
    ['Executing "/system resource print" in the background.', "*1;*2"],
  ]) {
    command
      .mockReset()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(ack)
      .mockResolvedValueOnce(id);
    expect(await addTask({ ...options, confirm_target })).toMatch(/^Error/);
    expect(command.mock.calls.filter(([c]) => c.includes(cmd))).toHaveLength(1);
  }
});
test("task options reject scripts, paths and unsupported buffer or autosave limits", async () => {
  for (const bad of [
    { source: "/system clock print; /quit" },
    { file_name: "mcp-task-../lab.txt" },
    { save_interval: "9s" },
    { save_interval: "1h1s" },
    { max_lines: 63 },
    { max_lines: 4097 },
    { max_size: 16383 },
  ]) {
    await expect(addTask(bad)).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
});

const taskArgs = (...selectors: string[]) =>
  JSON.stringify([
    { type: "self", "node-type": "cmd", name: "terminate" },
    ...selectors.map((name) => ({ type: "child", "node-type": "arg", name })),
  ]);
test.each([
  ["id", "id=10"],
  ["number", "number=*A"],
])(
  "task termination discovers %s, binds task-id and checks the final state",
  async (selector, argument) => {
    const action = "/task/terminate",
      input = { action, id: "*A" },
      confirm_target = "test /task/terminate *A task-id=71";
    expect(cliToolForQuery(action)).toBe("run_routeros_item_action");
    command
      .mockResolvedValueOnce("71")
      .mockResolvedValueOnce("71")
      .mockResolvedValueOnce(taskArgs(selector))
      .mockResolvedValueOnce("\r\nmcp-task-updated\r\n")
      .mockResolvedValueOnce("1");
    expect(await run("run_routeros_item_action", input)).toContain(confirm_target);
    expect(await run("run_routeros_item_action", { ...input, confirm_target })).toContain(
      "termination verified",
    );
    const check = command.mock.calls[3]![0];
    expect(check).toContain(".id=*A and !terminated and !current and task-id=71");
    expect(check).toContain(`/task terminate ${argument} ;`);
    expect(command.mock.calls[4]?.[0]).toContain("task-id=71 and terminated");
  },
);
test("task termination refuses changed tasks and ambiguous selectors before opening a PTY", async () => {
  const input = {
    action: "/task/terminate",
    id: "*A",
    confirm_target: "test /task/terminate *A task-id=71",
  };
  command.mockResolvedValueOnce("72");
  expect(await run("run_routeros_item_action", input)).toMatch(/^Error/);
  for (const selectors of [["number", "id"], ["id", "numbers"], ["numbers"], ["id", "id"], []]) {
    command.mockResolvedValueOnce("71").mockResolvedValueOnce(taskArgs(...selectors));
    expect(await run("run_routeros_item_action", input)).toContain(
      "Cannot verify the task termination selector",
    );
  }
  expect(command.mock.calls.every(([cmd]) => !cmd.includes("/task terminate"))).toBe(true);
});
test("task removal rechecks the same terminated, non-current task from the PTY and verifies absence", async () => {
  const target = { menu: "/task", id: "*A", confirm_target: "/task *A task-id=32" };
  expect(cliToolForQuery("/task/remove")).toBe("remove_routeros_item");
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("32")
    .mockResolvedValueOnce("mcp-task-updated\r\n")
    .mockResolvedValueOnce("0");
  expect(await run("remove_routeros_item", target)).toMatch(/^Error/);
  expect(await run("remove_routeros_item", target)).toContain("Removal verified");
  expect(command.mock.calls[0]?.[0]).toContain(".id=*A and terminated and !current");
  expect(command.mock.calls[2]?.[0]).toContain(".id=*A and terminated and !current and task-id=32");
  expect(command.mock.calls[2]?.[0]).toContain("/task remove numbers=*A ;");
  expect(command.mock.calls[3]?.[0]).toBe("/task print count-only where task-id=32");
});

const removeSupport = "self remove cmd\nchild numbers arg";
test.each(wirelessSessionMenus)(
  "review one current session on %s and verify absence after removal",
  async (menu) => {
    const { bindings } = await import("../src/tools/operations/coverage");
    const path = `/${menu.slice(1).replaceAll("/", " ")}`;
    const cap = menu === "/caps-man/remote-cap";
    const mac = "02:00:00:00:00:01";
    const key = cap ? "base-mac" : "mac-address",
      field = cap ? "name" : "interface";
    const row = JSON.stringify([{ ".id": "*A", [key]: mac, [field]: "lab one" }]);
    const remove = (confirm_target: string) =>
      run("remove_routeros_item", { menu, id: "*A", confirm_target });
    expect(cliToolForQuery(`${path} remove`)).toBe("remove_routeros_item");
    expect(bindings(`${menu}/remove`, [])).toContainEqual(
      expect.objectContaining({ tool: "remove_routeros_item", fields: ["numbers"] }),
    );
    command.mockResolvedValueOnce(row);
    const preview = JSON.parse((await remove("preview")) as string);
    expect(JSON.parse(preview.confirm_target)).toEqual(["test", menu, "*A", mac, "lab one"]);
    expect(command).toHaveBeenCalledOnce();
    expect(command.mock.calls[0]?.[0]).toContain(
      `${path} print as-value proplist=${key},${field} where .id=*A`,
    );
    for (const stale of [
      `${menu} *A`,
      preview.confirm_target.replace("test", "other"),
      preview.confirm_target.replace("lab one", "lab two"),
      preview.confirm_target.replace(":01", ":02"),
    ]) {
      command.mockClear().mockResolvedValueOnce(row);
      expect(await remove(stale)).toMatch(/^Error/);
      expect(command).toHaveBeenCalledOnce();
    }
    command
      .mockClear()
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce(removeSupport)
      .mockResolvedValueOnce("removed")
      .mockResolvedValueOnce("0");
    expect(await remove(preview.confirm_target)).toContain("Removal verified");
    const [, inspect, write, verify] = command.mock.calls.map(([c]) => c);
    expect(inspect).toContain(`path=${menu.slice(1).replaceAll("/", ",")},remove`);
    expect(write).toContain(`[${path} find where .id=*A and ${key}=${mac} and ${field}="lab one"]`);
    expect(write).toContain(`:if ([:len $hits]=1) do={ ${path} remove numbers=$hits;`);
    expect(verify).toBe(`${path} print count-only where .id=*A`);
    expect(command.mock.calls.every(([, target]) => target === ctx)).toBe(true);
  },
);

test("wireless removal fails closed on invalid rows, unsupported commands and uncertain results", async () => {
  const menu = "/interface/wifi/registration-table",
    id = "*A",
    mac = "02:00:00:00:00:01";
  const row = { ".id": id, "mac-address": mac, interface: "wifi1" };
  const input = { menu, id, confirm_target: JSON.stringify(["test", menu, id, mac, "wifi1"]) };
  const remove = () => run("remove_routeros_item", input);
  for (const rows of [
    [],
    [row, row],
    [{ ...row, ".id": "*B" }],
    [{ ...row, "mac-address": "bad" }],
    [{ ...row, interface: "" }],
  ]) {
    command.mockClear().mockResolvedValueOnce(JSON.stringify(rows));
    expect(await remove()).toMatch(/^Error/);
    expect(command).toHaveBeenCalledOnce();
  }
  for (const support of ["self set cmd\nchild numbers arg", "self remove cmd\nchild number arg"]) {
    command
      .mockClear()
      .mockResolvedValueOnce(JSON.stringify([row]))
      .mockResolvedValueOnce(support);
    expect(await remove()).toContain("support");
    expect(command).toHaveBeenCalledTimes(2);
  }
  for (const reply of ["", "failure: no such item", "removed"]) {
    command
      .mockClear()
      .mockResolvedValueOnce(JSON.stringify([row]))
      .mockResolvedValueOnce(removeSupport)
      .mockResolvedValueOnce(reply)
      .mockResolvedValue("1");
    expect(await remove()).toContain("unconfirmed");
    expect(command).toHaveBeenCalledTimes(reply === "removed" ? 4 : 3);
  }
});

test.each([
  ["sign", "sign_certificate", "name", "progress", ""],
  [
    "create-certificate-request",
    "request_certificate_operation",
    "request.template",
    "progress",
    "create",
  ],
  ["enable-ssl-certificate", "request_letsencrypt_certificate", "dns_name", "progress", ""],
  ["add-acme", "request_certificate_operation", "request.name", ".id", "acme"],
  ["add-scep", "request_certificate_operation", "request.name", ".id", "scep"],
  ["sign-certificate-request", "request_certificate_operation", "request.file", ".id", "sign"],
])(
  "certificate %s lists its fixed public result without making a request",
  async (operation, tool, selector_key, field, action) => {
    const path = `/certificate/${operation}`;
    const doc = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu: "/certificate", operation })),
    );
    expect(doc.monitor).toMatchObject({
      tool,
      selector_key,
      id_required: false,
      fixed_arguments: action ? { request: { action, as_value: true } } : { as_value: true },
    });
    expect(doc.fields).toEqual([{ name: field }]);
    expect(cliToolForQuery(path)).toBe(tool);
    expect(bindings(path, [])[0]?.fields).toEqual(
      expect.arrayContaining(
        field === ".id"
          ? ["as-value"]
          : [
              "as-value",
              "once",
              "duration",
              "interval",
              "freeze-frame-interval",
              "without-paging",
              "file",
              "append",
            ],
      ),
    );
    if (field === "progress") {
      const prefix = action === "create" ? "request." : "";
      expect(doc.file_output).toEqual({
        tool,
        input_key: `${prefix}progress_file`,
        append_key: `${prefix}append`,
        confirmation: `${prefix}confirm_file`,
        legacy_only: operation === "enable-ssl-certificate",
      });
      expect(cliToolForQuery(`${path} file=log.txt append`)).toBe(tool);
    } else expect(doc.file_output).toBeUndefined();
    if (operation === "enable-ssl-certificate")
      expect(bindings(path, [])[0]?.fields).toContain("type");
    expect(command).not.toHaveBeenCalled();
  },
);

test.each([
  ["/interface/ovpn-client", "import-ovpn-configuration", "ovpn-import", "request.file"],
  ["/interface/ovpn-server/server", "export-client-configuration", "ovpn-export", "request.server"],
])(
  "discovers %s progress logs without touching a profile",
  async (menu, operation, action, selector_key) => {
    const args = { menu, operation };
    const doc = JSON.parse(z.string().parse(await run("describe_routeros_fields", args)));
    expect(doc.fields).toEqual([{ name: "progress" }]);
    expect(doc.monitor).toMatchObject({
      tool: "transfer_local_vpn_profile",
      selector_key,
      fixed_arguments: { request: { action, as_value: true } },
    });
    expect(doc.file_output).toMatchObject({
      input_key: "request.progress_file",
      append_key: "request.append",
      confirmation: "confirm_target",
    });
    expect(cliToolForQuery(`${menu}/${operation} file=audit.txt append`)).toBe(
      "transfer_local_vpn_profile",
    );
    expect(await run("describe_routeros_fields", { ...args, live: true })).toMatch(/no proplist/);
    expect(command).not.toHaveBeenCalled();
  },
);

test.each([
  ["copy", "check_router_storage", "request.source", "status"],
  ["format", "format_disk", "slot", "output"],
])(
  "discovers disk %s output without touching storage",
  async (operation, tool, selector_key, field) => {
    const args = { menu: "/disk", operation };
    const path = `/disk/${operation}`;
    const doc = JSON.parse(z.string().parse(await run("describe_routeros_fields", args)));
    expect(doc.monitor).toMatchObject({
      tool,
      selector_key,
      id_required: false,
      fixed_arguments:
        operation === "copy"
          ? { request: { action: "copy-disk", as_value: true } }
          : { as_value: true },
    });
    expect(doc.fields).toEqual([{ name: field }]);
    expect(doc.warning).toBeTruthy();
    expect(cliToolForQuery(path)).toBe(tool);
    const fields = bindings(path, [])[0]?.fields;
    if (operation === "copy") {
      expect(fields).toEqual(expect.arrayContaining(["file", "append"]));
      expect(doc.file_output).toMatchObject({
        tool,
        input_key: "request.progress_file",
        allow_partial: true,
      });
    }
    expect(fields).toEqual(
      expect.arrayContaining(["as-value", "duration", "freeze-frame-interval", "without-paging"]),
    );
    for (const arg of ["once", "interval"])
      expect(fields?.includes(arg)).toBe(operation === "copy");
    expect(await run("describe_routeros_fields", { ...args, live: true })).toMatch(/no proplist/);
    expect(command).not.toHaveBeenCalled();
  },
);

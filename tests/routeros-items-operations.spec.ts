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

test("channel occupancy paths select the correct driver and declare their CLI fields", async () => {
  const { bindings } = await import("../src/tools/operations/coverage");
  const { cliToolForQuery } = await import("../src/core/tool-search");
  for (const [path, tool, extra] of [
    ["/interface/wifi/frequency-scan", "scan_wifi_channels", ["rounds", "frequency", "save-file"]],
    ["/interface/wireless/frequency-monitor", "tune_wifi_channel", []],
  ] as const) {
    expect(cliToolForQuery(path)).toBe(tool);
    expect(bindings(path, [])).toContainEqual(
      expect.objectContaining({
        tool,
        fields: expect.arrayContaining([
          "number",
          "duration",
          "proplist",
          "freeze-frame-interval",
          ...extra,
        ]),
      }),
    );
  }
});

test.each([
  ["/interface/wifi", "wifi", "signal", "frequency"],
  ["/interface/wireless", "wireless", "sig", "passive"],
  ["/caps-man/interface", "", "snr", "interface"],
])(
  "scan discovery on %s exposes the right selector and never starts a scan",
  async (menu, driver, field, specific) => {
    const { bindings } = await import("../src/tools/operations/coverage");
    const { cliToolForQuery } = await import("../src/core/tool-search");
    const path = `${menu}/scan`;
    const tool = driver ? "scan_wireless_networks" : "sample_routeros_radio";
    expect(cliToolForQuery(path)).toBe(tool);
    expect(bindings(path, [])[0]?.fields).toEqual(
      expect.arrayContaining([
        "duration",
        "rounds",
        "save-file",
        "freeze-frame-interval",
        "proplist",
        "as-value",
        "without-paging",
        specific,
      ]),
    );
    const doc = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation: "scan" })),
    );
    expect(doc.monitor).toMatchObject({
      tool,
      selector_key: driver ? "interface" : "id",
      id_required: !driver,
      fixed_arguments: driver ? { driver } : { action: path },
    });
    expect(doc.fields).toContainEqual(
      expect.objectContaining({ name: field, input_key: "proplist" }),
    );
    expect(doc.warning).toContain(driver ? "confirm=true" : "confirm_target");
    expect(command).not.toHaveBeenCalled();
  },
);

test("legacy channel monitoring needs approval, bounds time and keeps tuning separate", async () => {
  const survey = (args: Record<string, unknown>) =>
    run("tune_wifi_channel", { interface: "wlan1", ...args });
  expect(await survey({ apply: true })).toMatch(/^Error/);
  for (const duration of ["0", "31", "1m", "30s1ns"])
    await expect(survey({ duration, confirm: true })).rejects.toThrow();
  expect(await survey({ confirm: true, freeze_frame_interval_ms: 5001 })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  const data = "2412 12.5% -105\n2437 8% -99";
  command.mockResolvedValueOnce(data);
  const output = await survey({
    confirm: true,
    duration: "5s",
    freeze_frame_interval_ms: 20,
    proplist: ["freq", "use", "nf"],
  });
  expect(output).toContain("2437 MHz (8% busy)");
  expect(output).toContain(data);
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0][0]).toContain(
    "frequency-monitor wlan1 duration=5s freeze-frame-interval=20ms proplist=",
  );
  command.mockResolvedValueOnce(data).mockResolvedValueOnce("");
  await survey({ confirm: true, apply: true });
  expect(command.mock.calls[2][0]).toBe(
    '/interface wireless set [find name="wlan1"] frequency=2437',
  );
});

test("diagnostics bind the selector and sampling options to the action", async () => {
  const cases = {
    "/disk/monitor-traffic": ["numbers", "once"],
    "/disk/smart-info": ["numbers", "duration=2s"],
    "/file/sync/monitor": ["numbers", "once"],
    "/interface/bonding/monitor-slaves": ["bond", "duration=1s"],
    "/caps-man/radio/hw-info": ["number", ""],
    "/caps-man/interface/hw-info": ["interface", ""],
    "/caps-man/interface/possible-channels": ["interface", ""],
    "/interface/lte/show-capabilities": ["number", ""],
    "/interface/lte/cell-monitor": ["number", "duration=3s proplist=band,rsrp,rsrq,rssi"],
    "/interface/wireless/align/monitor": [
      "interface",
      "duration=3s proplist=avg-rxq,last-rx,last-tx,rxq,txq",
    ],
  } as const;
  for (const [action, [arg, options]] of Object.entries(cases)) {
    command.mockClear();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("x".repeat(9000));
    expect(await run("diagnose_routeros_item", { action, id: "*A" })).toHaveLength(8192);
    expect(command.mock.calls[1]?.[0]).toBe(
      `/${action.slice(1).replaceAll("/", " ")} ${arg}=*A ${options}`.trim(),
    );
  }
});
test.each([true, false])(
  "bonding monitor-slaves sends once=%s as a bounded boolean",
  async (once) => {
    const name = "diagnose_routeros_item",
      id = "*A";
    expect(await run(name, { id, action: "/disk/smart-info", once })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("port=ether2");
    expect(await run(name, { id, action: "/interface/bonding/monitor-slaves", once })).toBe(
      "port=ether2",
    );
    expect(command.mock.calls[1]?.[0]).toBe(
      `/interface bonding monitor-slaves bond=*A once=${once ? "yes" : "no"} duration=1s`,
    );
  },
);

test("PPP info uses the last modem sample and limits the response to requested fields", async () => {
  const name = "diagnose_routeros_item",
    action = "/interface/ppp-client/info",
    id = "*5";
  const { bindings } = await import("../src/tools/operations/coverage");
  expect(bindings(action, [])[0]).toMatchObject({
    tool: name,
    fields: [
      "number",
      "user-command",
      "interval",
      "once",
      "as-value",
      "duration",
      "freeze-frame-interval",
      "proplist",
      "without-paging",
    ],
  });
  for (const [user_command, reply, expected, extraFields] of [
    [undefined, "revision: REV-17", "revision: REV-17", ""],
    [
      "AT+CSQ",
      "signal-strength: -71 dBm\r\n frame-error-rate: ~2.26%",
      "signal-strength: -71 dBm\nframe-error-rate: ~2.26%",
      ",user-command,signal-strength,frame-error-rate",
    ],
    [
      "AT+CGMR",
      "user-command: REV-17 123456789012345",
      "user-command: REV-17 [redacted]",
      ",user-command",
    ],
  ] as const) {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(
        `manufacturer:   \r\n  model:\r\n\r\n manufacturer: Lab \r\n model: TestModem \r\n serial-number: private\r\n ${reply}`,
      );
    expect(await run(name, { action, id, user_command })).toBe(
      `manufacturer: Lab\nmodel: TestModem\n${expected}`,
    );
    expect(command.mock.calls.at(-2)?.[0]).toBe(
      "/interface ppp-client print count-only where .id=*5",
    );
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      `/interface ppp-client info number=*5 duration=3s interval=1s${user_command ? ` user-command="${user_command}"` : ""} proplist=manufacturer,model,revision${extraFields}`,
    );
  }
});

test("PPP modem samples mask SIM and device identifiers, keep zero and validate hidden AT replies", async () => {
  const name = "diagnose_routeros_item";
  const base = { action: "/interface/ppp-client/info", id: "*2", as_value: true };
  for (const options of [
    { once: true, duration: "1s" },
    { once: false },
    { interval: "1s" },
    { proplist: ["model", "model"] },
    { proplist: ["user-command"] },
    { proplist: ["status"] },
    { duration: "5s", interval: "100ms" },
  ])
    expect(await run(name, { ...base, ...options })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  const row = {
    imsi: "123456789012345",
    iccid: "1234567890123456789",
    "serial-number": "private",
    "phy-cellid": 0,
    ".id": "*2",
    model: "ignored",
  };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce(JSON.stringify(row));
  const result = await run(name, {
    ...base,
    once: true,
    proplist: ["phy-cellid", "serial-number", "imsi", "iccid"],
  });
  expect(JSON.parse(z.string().parse(result))).toEqual({
    "phy-cellid": 0,
    "serial-number": "[redacted]",
    imsi: "[redacted]",
    iccid: "[redacted]",
  });
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "number=*2 once as-value proplist=phy-cellid,serial-number,imsi,iccid",
  );
  const sampled = {
    ...base,
    duration: "0.5s",
    interval: "200ms",
    freeze_frame_interval: "100ms",
    without_paging: true,
    user_command: "AT+CSQ",
    proplist: ["rsrp"],
  };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce('{"rsrp":-95,"signal-strength":0}');
  expect(await run(name, sampled)).toBe('{"rsrp":-95}');
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    'duration=500ms interval=200ms user-command="AT+CSQ" freeze-frame-interval=100ms without-paging as-value proplist=rsrp,user-command,signal-strength,frame-error-rate',
  );
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('{"rsrp":-95,"user-command":"+CMS ERROR: private"}');
  expect(await run(name, sampled)).toBe("Error: Modem diagnostic unavailable.");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("imsi: private\r\nmodel: Example");
  expect(await run(name, { ...base, as_value: false, proplist: ["imsi", "model"] })).toBe(
    "imsi: [redacted]\nmodel: Example",
  );
});

test("PPP once rejects a blank first sample even when the requested keys exist", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce('{"model":"","signal-strength":""}');
  expect(
    await run("diagnose_routeros_item", {
      action: "/interface/ppp-client/info",
      id: "*3",
      once: true,
      as_value: true,
      proplist: ["model", "signal-strength"],
    }),
  ).toBe("Error: No modem information returned.");
  expect(command).toHaveBeenCalledTimes(2);
});

test("PPP commands reject unsupported requests and empty or failed modem replies", async () => {
  const name = "diagnose_routeros_item",
    input = { action: "/interface/ppp-client/info", id: "*5", user_command: "AT+CGMR" };
  for (const user_command of ["AT+CSQ;ATD", "AT+CGMR\r\n", "AT+CGSN", "ATZ"])
    await expect(run(name, { ...input, user_command })).rejects.toThrow();
  expect(await run(name, { ...input, action: "/disk/smart-info" })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  for (const reply of [
    "model: Lab",
    "user-command: ERROR",
    "user-command: +CME ERROR: unavailable",
    "failure: rejected",
  ]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(reply);
    expect(await run(name, input)).toBe("Error: Modem diagnostic unavailable.");
  }
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("model:    \r\nrevision: ");
  expect(await run(name, { ...input, user_command: undefined })).toMatch(/^Error:/);
});

test("diagnostics refuse missing rows and malformed or mutating actions", async () => {
  const action = "/disk/smart-info";
  await expect(
    run("diagnose_routeros_item", { action: "/disk/repair", id: "*A" }),
  ).rejects.toThrow();
  await expect(run("diagnose_routeros_item", { action, id: "0,1" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("failure: no permissions");
  expect(await run("diagnose_routeros_item", { action, id: "*A" })).toMatch(/^Error/);
  expect(await run("diagnose_routeros_item", { action, id: "*A" })).toMatch(/^Error/);
});

test("component maintenance previews and confirms constrained commands", async () => {
  const cases = {
    "/disk/blink": ["slots", "duration=5s"],
    "/disk/check": ["numbers", ""],
    "/disk/repair": ["numbers", ""],
    "/disk/test": ["disk", "direction=read type=device thread-count=1 duration=3s"],
    "/system/ups/self-test": ["number", "hid-test-type=quick"],
    "/system/ups/rtc": ["number", ""],
    "/interface/ethernet/cable-test": ["numbers", "once"],
    "/caps-man/interface/reselect-channel": ["interface", ""],
    "/interface/ppp-client/firmware-upgrade": ["number", "upgrade=yes update-channel=stable"],
    "/interface/lte/firmware-upgrade": ["number", "upgrade=yes update-channel=stable"],
  } as const;
  for (const [action, [arg, options]] of Object.entries(cases)) {
    command.mockClear();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("1").mockResolvedValueOnce("ok");
    const input = { action, id: "*A" };
    const expected = `/${action.slice(1).replaceAll("/", " ")} ${arg}=*A ${options}`.trim();
    expect(await run("run_routeros_hardware_task", input)).toContain(expected);
    expect(command).toHaveBeenCalledTimes(1);
    expect(
      await run("run_routeros_hardware_task", {
        ...input,
        confirm_target: `${action} *A`,
        backup_verified: true,
      }),
    ).toContain("accepted");
    expect(command.mock.calls[2]?.[0]).toBe(expected);
  }
});
test("cable diagnostics bind the sample to the chosen port and hide the receipt", async () => {
  const name = "run_routeros_hardware_task";
  const action = "/interface/ethernet/cable-test";
  const input = {
    action,
    id: "*A",
    as_value: true,
    proplist: ["status"],
    confirm_target: `${action} *A`,
  };
  for (const options of [
    { duration: "1s", duration_seconds: 1 },
    { once: true, duration: "1s" },
    { interval: "1s" },
    { proplist: ["status", "status"] },
    { proplist: ["latest"] },
    { duration: "5s", interval: "100ms" },
  ])
    expect(await run(name, { ...input, confirm_target: undefined, ...options })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  const sample = (row: object) =>
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(JSON.stringify(row));
  sample({ ".id": "*A", status: "link-ok", name: "ether3" });
  expect(await run(name, input)).toBe('{"status":"link-ok"}');
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "cable-test numbers=*A once as-value proplist=status",
  );
  for (const row of [
    { ".id": "*B", status: "ok" },
    { ".id": "*A" },
    { ".id": "*A", status: "x".repeat(4096) },
  ]) {
    sample(row);
    expect(await run(name, input)).toMatch(/^Error/);
  }
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("status: link-ok");
  expect(
    await run(name, {
      ...input,
      as_value: false,
      duration_seconds: 1,
      interval: "0.5s",
      confirm_target: `${action} *A 1`,
    }),
  ).toContain("link-ok");
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "numbers=*A duration=1s interval=500ms proplist=status",
  );
});

test.each(["/interface/lte/firmware-upgrade", "/interface/ppp-client/firmware-upgrade"])(
  "sampled firmware checks on %s cannot silently install or hide driver failures",
  async (action) => {
    const name = "run_routeros_hardware_task";
    const base = { action, id: "*A", as_value: true, duration: "1s", proplist: ["latest"] };
    expect(await run(name, base)).toMatch(/upgrade=false/);
    expect(
      await run(name, { ...base, upgrade: true, confirm_target: `${action} *A 1s upgrade stable` }),
    ).toMatch(/backups/);
    expect(command).not.toHaveBeenCalled();
    const input = {
      ...base,
      upgrade: false,
      update_channel: "testing",
      confirm_target: `${action} *A 1s check testing`,
    };
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce('{"status":"could not get current version!","latest":"unknown"}');
    expect(await run(name, input)).toMatch(/^Error/);
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      "number=*A upgrade=no update-channel=testing duration=1000ms as-value proplist=latest,status",
    );
    const channel = action.includes("ppp-client") ? "device-default" : "stable";
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce('{"status":"ok","latest":"1.4","note":"ignored"}');
    expect(
      await run(name, {
        ...base,
        upgrade: false,
        confirm_target: `${action} *A 1s check ${channel}`,
      }),
    ).toBe('{"latest":"1.4"}');
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      channel === "stable" ? "upgrade=no update-channel=stable" : "upgrade=no duration=",
    );
  },
);

test("60 GHz alignment checks driver support and syntax before interrupting the link", async () => {
  const action = "/interface/w60g/align",
    name = "run_routeros_hardware_task";
  const input = {
    action,
    id: "*A",
    duration_seconds: 2,
    as_value: true,
    proplist: ["signal"],
    confirm_target: `${action} *A interrupt-link 2`,
  };
  const driver = (...args: string[]) =>
    JSON.stringify([
      { type: "self", "node-type": "cmd", name: "align" },
      ...args.map((name) => ({ type: "child", "node-type": "arg", name })),
    ]);
  command.mockResolvedValueOnce(driver("interface", "duration", "as-value"));
  expect(await run(name, input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
  command
    .mockResolvedValueOnce(driver("interface", "duration", "as-value", "proplist"))
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("code")
    .mockResolvedValueOnce('{"signal":0,"remote-address":"hidden"}');
  expect(await run(name, input)).toBe('{"signal":0}');
  expect(command.mock.calls.at(-2)?.[0]).toContain(":parse");
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "align interface=*A duration=2s as-value proplist=signal",
  );
});

test("mesh lookup selects mesh before the MAC and preserves zero time without exposing hops", async () => {
  const name = "check_local_link_health";
  const mac = "52:54:00:12:34:04";
  const request = {
    action: "mesh-status",
    id: "*A",
    mac,
    hoplimit: 2,
    duration: "0.5s",
    freeze_frame_interval: "200ms",
    without_paging: true,
    as_value: true,
    proplist: ["time"],
  };
  await expect(run(name, { request })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(JSON.stringify([{ address: mac, time: 0, status: "success" }]));
  expect(await run(name, { request, authorized_network: true })).toBe('[{"time":0}]');
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    `traceroute mesh=*A address=${mac} hoplimit=2 duration=500ms freeze-frame-interval=200ms without-paging as-value proplist=time`,
  );
});

test.each(["/cmr/client/push-button", "/cmr/push-button"])(
  "pairing %s binds lists, monitors hidden errors and keeps peers opt-in",
  async (action) => {
    const name = "manage_cmr_operation";
    const request = {
      action,
      interface: ["ether6", "LabList"],
      duration: "500ms",
      interval: "200ms",
      as_value: true,
      proplist: ["state"],
    };
    const target = `/${action.slice(1).replaceAll("/", " ")} interface=ether6,LabList duration=500ms interval=200ms as-value proplist=state,error`;
    for (const changed of [{ once: true }, { interface: ["ether6", "ether6"] }, { duration: "1s" }])
      expect(
        await run(name, { request: { ...request, ...changed }, confirm_target: target }),
      ).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    const preflight = () =>
      command.mockResolvedValueOnce("1").mockResolvedValueOnce("0").mockResolvedValueOnce("1");
    preflight();
    expect(await run(name, { request })).toContain(`Confirm ${target}`);
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      "/interface list print count-only where name=LabList",
    );
    preflight().mockResolvedValueOnce('{"state":"server discovery","peer-id":"private"}');
    expect(await run(name, { request, confirm_target: target })).toBe(
      '{"state":"server discovery"}',
    );
    preflight().mockResolvedValueOnce('{"state":"idle","error":"private"}');
    expect(await run(name, { request, confirm_target: target })).toMatch(
      /^Error: CMR pairing unconfirmed/,
    );
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("ok");
    expect(
      await run(name, {
        request: { action, interface: "ether6" },
        confirm_target: `${action} ether6`,
      }),
    ).toContain("accepted");
    expect(command.mock.calls.at(-1)?.[0]).toMatch(/interface=ether6 once$/);
  },
);

test.each(["/cmr/client/push-button", "/cmr/push-button"])(
  "bind %s progress logs to the full preview",
  async (action) => {
    const name = "manage_cmr_operation";
    const request = {
      action,
      interface: "ether1",
      progress_file: "cmr.txt",
      append: true,
      as_value: true,
    };
    const confirm_target = `/${action.slice(1).replaceAll("/", " ")} interface=ether1 once proplist=state,error file=cmr.txt append`;
    expect(
      await run(name, { request, confirm_target: confirm_target.replace(" append", "") }),
    ).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1");
    expect(await run(name, { request })).toContain(`Confirm ${confirm_target}`);
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("saved:84")
      .mockResolvedValueOnce("sample");
    expect(JSON.parse(z.string().parse(await run(name, { request, confirm_target })))).toEqual({
      file: "cmr.txt",
      sample_only: true,
      verified: false,
    });
    expect(command.mock.calls.at(-2)?.[0]).toContain(confirm_target);
    const check = command.mock.calls.at(-1)?.[0];
    expect(check).toContain(":local start 84;");
    expect(check).toContain("($sz-$start)<=2048");
    expect(check).not.toContain(":put $metric");
  },
);

test("disk reads bind the complete test options to confirmation and forbid writes", async () => {
  const name = "run_routeros_hardware_task";
  const disk_test = {
    direction: "read",
    type: "filesystem",
    block_size: 4096,
    thread_count: 2,
    pattern: "random",
    entries_to_show: 4,
  };
  const input = { action: "/disk/test", id: "*A", disk_test, duration_seconds: 1 };
  const flags =
    "direction=read type=filesystem thread-count=2 duration=1s block-size=4096 pattern=random entries-to-show=4";
  const confirm_target = `/disk/test *A ${flags}`;
  for (const invalid of [
    { direction: "write" },
    { type: "unknown" },
    { block_size: 0 },
    { thread_count: 9 },
    { entries_to_show: 129 },
    { pattern: "random;" },
  ])
    await expect(run(name, { ...input, disk_test: invalid })).rejects.toThrow();
  expect(await run(name, { ...input, action: "/disk/blink" })).toMatch(/^Error/);
  expect(await run(name, { ...input, duration_seconds: 2, confirm_target })).toMatch(/^Error/);
  expect(
    await run(name, { ...input, disk_test: { ...disk_test, thread_count: 1 }, confirm_target }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1").mockResolvedValueOnce("rate=256");
  expect(await run(name, input)).toContain(confirm_target);
  expect(await run(name, { ...input, confirm_target })).toContain("rate=256");
  expect(command.mock.calls[2]?.[0]).toBe(`/disk test disk=*A ${flags}`);
});
test.each([
  ["/disk/test", "disk", "direction=read type=device thread-count=1 duration=3s"],
  ["/disk/blink", "slots", "duration=5s"],
])(
  "%s verifies and confirms the complete selection before execution",
  async (action, selector, options) => {
    const name = "run_routeros_hardware_task";
    const input = { action, id: "*A", additional_disk_ids: ["*2", "*C"] };
    const confirm_target = `${action} *A,*2,*C`;
    const cmd = `${action.replace("/disk/", "/disk ")} ${selector}=*A,*2,*C ${options}`;
    for (const changed of [undefined, ["*2"], ["*2", "*D"]]) {
      expect(await run(name, { ...input, additional_disk_ids: changed, confirm_target })).toMatch(
        /^Error/,
      );
    }
    for (const ids of [[], ["0"], ["*A,*2"], ["*2;quit"]])
      await expect(run(name, { ...input, additional_disk_ids: ids })).rejects.toThrow();
    for (const wrong of ["/disk/repair", "/system/ups/beep", "/disk/check"])
      expect(await run(name, { ...input, action: wrong })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("3")
      .mockResolvedValueOnce("2")
      .mockResolvedValueOnce("3")
      .mockResolvedValueOnce("ok");
    expect(await run(name, input)).toContain(`${cmd}. Confirm ${confirm_target}`);
    expect(await run(name, { ...input, confirm_target })).toMatch(/^Error/);
    expect(await run(name, { ...input, confirm_target })).toContain("accepted");
    const check = "/disk print count-only where .id=*A or .id=*2 or .id=*C";
    expect(command.mock.calls.map(([text]) => text)).toEqual([check, check, check, cmd]);
  },
);

test("disk test verifies state even for older builds without failure flags", async () => {
  const input = {
    action: "/disk/test",
    id: "*1",
    confirm_target: "/disk/test *1",
    as_value: true,
    proplist: ["rate"],
    freeze_frame_interval: "0.5s",
    without_paging: true,
  };
  const read = (raw: string) => {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(raw);
    return run("run_routeros_hardware_task", input);
  };
  expect(await read('{"rate":0,"state":"run","failed":false}')).toBe('{"rate":0}');
  expect(command.mock.calls[1]![0]).toContain(
    "/disk test disk=*1 direction=read type=device thread-count=1 duration=3s freeze-frame-interval=500ms without-paging as-value proplist=rate,state]]",
  );
  expect(await read('[{".id":"*2","rate":45},{"rate":45,"state":"run","private":true}]')).toBe(
    '[{"rate":45},{"rate":45}]',
  );
  for (const bad of [
    "[]",
    "{}",
    '{"rate":0,"state":"free space less than 10MB"}',
    '[{"state":"run","rate":2},{"failed":true,"rate":0}]',
    '{"rate":22}',
    "garbled",
  ])
    expect(await read(bad)).toMatch(/^Error:/);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("Flags: F - FAILED\r\nColumns: RATE\r\nF 0bps");
  expect(await run("run_routeros_hardware_task", { ...input, as_value: false })).toMatch(/^Error:/);
});

test("disk identification binds once, limits samples and keeps options off unrelated devices", async () => {
  const tool = "run_routeros_hardware_task",
    action = "/disk/blink",
    base = { action, id: "*A", as_value: true };
  for (const options of [
    { once: true, duration_seconds: 2 },
    { once: true, interval: "1s" },
    { interval: "20ms" },
    { proplist: ["state"] },
    { once: true, confirm_target: "/disk/blink *A" },
    { action: "/disk/test", interval: "1s" },
    { action: "/disk/test", proplist: ["rate", "rate"] },
    { action: "/disk/check" },
    { action: "/system/ups/rtc", without_paging: true },
  ])
    expect(await run(tool, { ...base, ...options })).toMatch(/^Error:/);
  await expect(
    run(tool, { ...base, action: "/disk/test", proplist: ["rate;quit"] }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('{".id":"*A"}')
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('{".id":"*A"}');
  expect(await run(tool, { ...base, once: true, confirm_target: "/disk/blink *A once" })).toBe(
    '{".id":"*A"}',
  );
  expect(command.mock.calls[1]![0]).toContain("/disk blink slots=*A once as-value]]");
  expect(
    await run(tool, {
      ...base,
      interval: "0.5s",
      freeze_frame_interval: "1s",
      without_paging: true,
      confirm_target: "/disk/blink *A",
    }),
  ).toBe('{".id":"*A"}');
  expect(command.mock.calls[3]![0]).toContain(
    "/disk blink slots=*A duration=5s interval=500ms freeze-frame-interval=1000ms without-paging as-value]]",
  );
});
test("disk blink requires all returned IDs in the requested order", async () => {
  const args = {
    action: "/disk/blink",
    id: "*0a",
    additional_disk_ids: ["*B"],
    confirm_target: "/disk/blink *0a,*B",
    as_value: true,
  };
  const rows = [{ ".id": "*A" }, { ".id": "*B" }];
  for (const reply of [[], [rows[0]], [rows[1], rows[0]], [rows[0], rows[0]], rows]) {
    command.mockResolvedValueOnce("2").mockResolvedValueOnce(JSON.stringify(reply));
    const result = await run("run_routeros_hardware_task", args);
    if (reply === rows) expect(result).toBe(JSON.stringify(rows));
    else expect(result).toMatch(/^Error:/);
  }
});

test.each(["beep", "self-test", "rtc"])(
  "UPS %s still checks the exact target in structured mode",
  async (verb) => {
    const action = `/system/ups/${verb}`;
    const args = { id: "*A", as_value: true, action, confirm_target: `${action} *A` };
    command.mockResolvedValueOnce("0").mockResolvedValueOnce("1").mockResolvedValueOnce("[]");
    expect(await run("run_routeros_hardware_task", args)).toMatch(/^Error:/);
    expect(await run("run_routeros_hardware_task", args)).toBe("[]");
    expect(command.mock.calls[2]![0]).toContain(
      `/system ups ${verb} number=*A${verb === "self-test" ? " hid-test-type=quick" : ""} as-value]]`,
    );
  },
);

test("structured DNS pause supports zero without applying the switch to Kid Control", async () => {
  const action = "/ip/dns/adlist/pause",
    tool = "pause_routeros_policy";
  const args = { action, duration: "0", as_value: true, confirm_target: `${action} global 0` };
  expect(
    await run(tool, {
      ...args,
      action: "/ip/kid-control/pause",
      id: "*1",
      duration: "1s",
      confirm_target: "/ip/kid-control/pause *1 1s",
    }),
  ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("[]");
  expect(await run(tool, args)).toBe("[]");
  expect(command.mock.calls[0]![0]).toContain("/ip dns adlist pause duration=0 as-value]]");
});
test("disk test detects failed threads and keeps recent samples when the table grows", async () => {
  const input = { action: "/disk/test", id: "*1", confirm_target: "/disk/test *1" };
  const runTest = (raw: string) => {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(raw);
    return run("run_routeros_hardware_task", input);
  };
  expect(await runTest("")).toMatch(/^Error/);
  expect(await runTest("Flags: F - FAILED\r\nF TOT  0bps 0 0 pcie1\r\n  TOT  0bps")).toMatch(
    /^Error/,
  );
  const result = await runTest(`${"N TOT  0bps 0 0 pcie1\r\n".repeat(240)}R TOT  95Mbps  pcie1`);
  expect(result).toContain("95Mbps");
  expect(typeof result === "string" && result.length).toBeLessThan(4200);
});

test("blink duration and LTE sample age stay on their respective commands", async () => {
  const name = "diagnose_routeros_item";
  const args = { id: "*1", max_age_seconds: 0 };
  expect(await run(name, { ...args, action: "/disk/smart-info" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("rsrp=-89").mockResolvedValueOnce("1");
  expect(await run(name, { ...args, action: "/interface/lte/cell-monitor" })).toContain("rsrp");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/interface lte cell-monitor number=*1 max-age=0s duration=3s proplist=band,rsrp,rsrq,rssi",
  );
  expect(
    await run("run_routeros_hardware_task", {
      id: "*1",
      action: "/disk/blink",
      duration_seconds: 2,
    }),
  ).toContain("/disk blink slots=*1 duration=2s. Confirm /disk/blink *1 2");
});
test("repair and modem upgrades require an explicit recovery check", async () => {
  for (const action of [
    "/disk/repair",
    "/interface/lte/firmware-upgrade",
    "/interface/ppp-client/firmware-upgrade",
  ]) {
    for (const confirm_target of [`${action} *A`, `${action} *B`]) {
      expect(await run("run_routeros_hardware_task", { action, id: "*A", confirm_target })).toMatch(
        /^Error/,
      );
    }
  }
  expect(command).not.toHaveBeenCalled();
});

test.each([
  "/interface/wifi/spectral-history",
  "/interface/wifi/spectral-scan",
  "/interface/wireless/spectral-history",
  "/interface/wireless/spectral-scan",
  "/caps-man/interface/scan",
  "/interface/lte/scan",
  "/interface/ppp-client/scan",
  "/interface/wifi/sniffer",
  "/interface/wireless/snooper/flat-snoop",
])("radio measurement %s is short and excludes identifying fields", async (action) => {
  const input = {
    action,
    id: "*2",
    confirm_target: `${action} *2`,
    ...(action.startsWith("/interface/wifi/spectral-") ? { range: "2400-2500" } : {}),
  };
  expect(await run("sample_routeros_radio", { ...input, id: "*3" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("signal -60")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("SSID=private");
  expect(await run("sample_routeros_radio", input)).toBe("signal -60");
  expect(command.mock.calls[1]?.[0]).toContain("duration=3s proplist=");
  expect(command.mock.calls[1]?.[0]).not.toMatch(/raw|address|ssid|file=|stream-/);
  expect(await run("sample_routeros_radio", input)).toMatch(/^Error/);
});

const spectrum = (action: string, opts: Record<string, unknown> = {}) =>
  run("sample_routeros_radio", { action, id: "*2", confirm_target: `${action} *2`, ...opts });

const wifiSurvey = "/interface/wifi/flat-snoop";
const legacySurvey = "/interface/wireless/snooper/flat-snoop";
const wifiSniffer = "/interface/wifi/sniffer";

test.each([
  [wifiSurvey, "number", "filter-type", "sta-count", 9],
  [legacySurvey, "interface", "duration", "noise-floor", 11],
  [wifiSniffer, "number", "show-frame", "size", 2],
] as const)(
  "discover %s columns and driver selector without measuring",
  async (action, selector, arg, field, count) => {
    const { bindings } = await import("../src/tools/operations/coverage");
    const { cliToolForQuery } = await import("../src/core/tool-search");
    const tool = "sample_routeros_radio";
    expect(cliToolForQuery(action)).toBe(tool);
    expect(bindings(action, [])[0]).toMatchObject({
      tool,
      fields: expect.arrayContaining([
        selector,
        arg,
        "proplist",
        "as-value",
        "freeze-frame-interval",
        "without-paging",
      ]),
    });
    const menu = action.slice(0, action.lastIndexOf("/"));
    const operation = action.slice(menu.length + 1);
    command.mockResolvedValueOnce(JSON.stringify([{ type: "completion", completion: field }]));
    const doc = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation, live: true })),
    );
    expect(doc.monitor).toMatchObject({
      tool,
      selector_key: "id",
      id_required: true,
      fixed_arguments: { action },
    });
    expect(doc.fields).toHaveLength(count);
    expect(doc.fields).toContainEqual({ name: field, input_key: "proplist", advertised: true });
    expect(doc.warning).toContain("confirm_target");
    expect(doc.warning).not.toContain("range in MHz");
    expect(command).toHaveBeenCalledTimes(1);
    expect(command.mock.calls[0]?.[0]).toContain(
      `input="/${action.slice(1).replaceAll("/", " ")} proplist="`,
    );
  },
);

test("WiFi surveys default to frequency counts and require a bound local radio", async () => {
  command.mockResolvedValueOnce("0");
  expect(await spectrum(wifiSurvey)).toContain("bound local WiFi");
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0]?.[0]).toContain(
    "/interface wifi print count-only where .id=*2 and bound=yes",
  );
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('{"frequency":5200,"bss-count":1,"sta-count":0,"other":2}');
  expect(await spectrum(wifiSurvey, { as_value: true })).toBe(
    '{"frequency":5200,"bss-count":1,"sta-count":0}',
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "flat-snoop number=*2 duration=3s proplist=frequency,bss-count,sta-count filter-type=frequency",
  );
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('[{"signal":-51,"snr":19,"type":"bss"}]');
  expect(
    await spectrum(wifiSurvey, {
      filter_type: ["bsss", "stas"],
      proplist: ["signal", "snr"],
      duration: "2s",
      freeze_frame_interval: "1s",
      without_paging: false,
      as_value: true,
    }),
  ).toBe('[{"signal":-51,"snr":19}]');
  const cmd = command.mock.calls.at(-1)?.[0];
  expect(cmd).toContain("duration=2s proplist=signal,snr filter-type=bsss,stas");
  expect(cmd).toContain("freeze-frame-interval=1s");
  expect(cmd).not.toContain("without-paging");
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('[{"type":"freq","sta-count":2},{"type":"sta","signal":-51}]');
  expect(await spectrum(wifiSurvey, { filter_type: ["frequency", "stas"], as_value: true })).toBe(
    '[{"type":"freq","sta-count":2},{"type":"sta","signal":-51}]',
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "proplist=type,frequency,bss-count,sta-count,signal,noise",
  );
});

test("legacy surveys use the wireless interface while WiFi sniffer suppresses frame contents", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce('[{"use":0,"noise-floor":-93}]');
  expect(await spectrum(legacySurvey, { as_value: true, proplist: ["use", "noise-floor"] })).toBe(
    '[{"use":0,"noise-floor":-93}]',
  );
  expect(command.mock.calls[0]?.[0]).toContain("/interface wireless print count-only");
  expect(command.mock.calls[1]?.[0]).toContain(
    "snooper flat-snoop interface=*2 duration=3s proplist=use,noise-floor",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce('{"type":"data","size":50}');
  expect(await spectrum(wifiSniffer, { filter: "retry", as_value: true, proplist: ["size"] })).toBe(
    '{"size":50}',
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "sniffer number=*2 duration=3s proplist=size show-frame=no filter=retry",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("wlan.addr1=private");
  expect(await spectrum(wifiSniffer)).toMatch(/^Error:(?!.*private)/);
});

test("radio filters reject mismatched drivers, identity columns and unbounded measurements", async () => {
  for (const opts of [
    { filter_type: "bss" },
    { filter_type: [] },
    { duration: "4s" },
    { filter: "retry;quit" },
    { show_frame: "yes" },
    { proplist: ["ssid"] },
  ])
    await expect(spectrum(wifiSurvey, opts)).rejects.toThrow();
  for (const [action, opts] of [
    [wifiSurvey, { filter_type: ["stas", "stas"] }],
    [wifiSurvey, { range: "2400-2500" }],
    [wifiSurvey, { filter: "retry" }],
    [legacySurvey, { filter_type: "frequency" }],
    [wifiSniffer, { proplist: ["frequency"] }],
    [wifiSniffer, { duration: "1s", freeze_frame_interval: "2s" }],
    ["/interface/wifi/devel", { show_frame: "no" }],
  ] as const)
    expect(await spectrum(action, opts)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});

test("CAPsMAN keeps only signal columns and binds any new file to explicit confirmation", async () => {
  const action = "/caps-man/interface/scan";
  for (const opts of [{ proplist: ["ssid"] }, { rounds: 31 }, { save_file: "../report" }])
    await expect(spectrum(action, opts)).rejects.toThrow();
  for (const opts of [
    { proplist: ["graph"] },
    { save_file: "report" },
    { range: "5ghz" },
    { save_file_name: "report", confirm_target: `${action} *2 report` },
  ])
    expect(await spectrum(action, opts)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce('[{"sig":-52,"nf":-91,"extra":2}]');
  expect(
    await spectrum(action, {
      proplist: ["sig", "nf"],
      duration: "2s",
      rounds: 2,
      freeze_frame_interval: "200ms",
      as_value: true,
      without_paging: false,
    }),
  ).toBe('[{"sig":-52,"nf":-91}]');
  expect(command.mock.calls[1]?.[0]).toContain(
    "/caps-man interface scan interface=*2 duration=2s proplist=sig,nf rounds=2 freeze-frame-interval=200ms as-value]]",
  );
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  expect(
    await spectrum(action, { save_file: "report", confirm_target: `${action} *2 report` }),
  ).toContain("file created");
  expect(command.mock.calls[4]?.[0]).toContain("save-file=report");
});

test.each([
  ["/interface/lte/scan", "rsrp", "signal-strength"],
  ["/interface/ppp-client/scan", "signal-strength", "rsrp"],
])("cellular scan %s keeps carrier details opt-in", async (action, field, other) => {
  const base = { duration: "0.5s", freeze_frame_interval: "200ms", as_value: true };
  for (const options of [
    { proplist: [other] },
    { proplist: ["graph"] },
    { interval: "1s" },
    { proplist: [field, field] },
  ])
    expect(await spectrum(action, { ...base, ...options })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  const sample = JSON.stringify([
    { [field]: 0, operator: "Example", "mcc-mnc": 12345, ".id": "*2" },
  ]);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce(sample);
  expect(await spectrum(action, { ...base, proplist: [field, "mcc-mnc"] })).toBe(
    JSON.stringify([{ [field]: 0, "mcc-mnc": 12345 }]),
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    `scan number=*2 duration=0.5s proplist=${field},mcc-mnc freeze-frame-interval=200ms as-value without-paging`,
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce(sample);
  expect(await spectrum(action, { as_value: true, without_paging: false })).toBe(
    JSON.stringify([{ [field]: 0 }]),
  );
  expect(command.mock.calls.at(-1)?.[0]).not.toMatch(/operator|mcc-mnc|without-paging/);
});

const wifiScan = "/interface/wifi/spectral-scan";
const wifiHistory = "/interface/wifi/spectral-history";
const wirelessScan = "/interface/wireless/spectral-scan";
const wirelessHistory = "/interface/wireless/spectral-history";

const devel = "/interface/wifi/devel";
test("WiFi devel discovery includes the documented mode and driver options", async () => {
  const { bindings } = await import("../src/tools/operations/coverage");
  const { cliToolForQuery } = await import("../src/core/tool-search");
  expect(cliToolForQuery(devel)).toBe("sample_routeros_radio");
  expect(cliToolForQuery("/interface wifi devel number=*2 mode=sta")).toBe("sample_routeros_radio");
  expect(bindings(devel, [])).toContainEqual(
    expect.objectContaining({
      tool: "sample_routeros_radio",
      fields: ["number", "mode", "duration", "freeze-frame-interval", "as-value", "without-paging"],
    }),
  );
});

test.each(["ap", "sta"] as const)(
  "WiFi devel mode %s uses a single bound ID without proplist",
  async (mode) => {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(
        "signal=-57;frequency=5180;ssid=private;mac=00:11:22:33:44:55;noise-floor=-103 dBm",
      );
    expect(
      await spectrum(devel, {
        mode,
        duration: "1s",
        as_value: true,
        freeze_frame_interval: "250ms",
      }),
    ).toBe("signal=-57\nfrequency=5180\nnoise-floor=-103 dBm");
    expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
      "/interface wifi print count-only where .id=*2 and bound=yes",
      `:put [/interface wifi devel number=*2 duration=1s mode=${mode} freeze-frame-interval=250ms as-value without-paging]`,
    ]);
  },
);

test("WiFi devel keeps an omitted mode separate from !mode and withholds unknown driver output", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("signal: -52\r\nprivate=secret")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("password=hidden\nchannel=5180 debug text");
  expect(await spectrum(devel)).toBe("signal: -52");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/interface wifi devel number=*2 duration=3s without-paging",
  );
  expect(await spectrum(devel, { unset_mode: true })).toMatch(/^Error: .*withheld\.$/);
  expect(command.mock.calls[3]?.[0]).toBe(
    "/interface wifi devel number=*2 duration=3s !mode without-paging",
  );
});

test("WiFi devel rejects incompatible options and unbound interfaces before sampling", async () => {
  await expect(spectrum(devel, { mode: "station" })).rejects.toThrow();
  for (const opts of [
    { mode: "ap", unset_mode: true },
    { proplist: ["freq"] },
    { range: "2400-2500" },
    { samples: 10 },
    { confirm_target: "wrong" },
  ])
    expect(await spectrum(devel, opts)).toMatch(/^Error:/);
  expect(await spectrum(wirelessScan, { mode: "ap" })).toMatch(/^Error:/);
  expect(await spectrum(wifiScan, { range: "2400-2500", unset_mode: true })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await spectrum(devel, { mode: "sta" })).toContain("bound local WiFi interface");
  expect(command).toHaveBeenCalledTimes(1);
});

test("WiFi spectrum uses MHz endpoints, signal statistics and explicit projection", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('[{"freq":2412,"magn":-70,"private":"omit"}]');
  expect(
    await spectrum(wifiScan, {
      range: "2400-2500",
      resolution: "1.25mhz",
      data: "min",
      peak_mode: "max",
      peak_hold_duration: 0.101,
      show_interference: false,
      duration: "2s",
      freeze_frame_interval: "20ms",
      proplist: ["freq", "magn"],
      as_value: true,
    }),
  ).toBe('[{"freq":2412,"magn":-70}]');
  expect(command.mock.lastCall?.[0]).toBe(
    ":put [:serialize to=json options=json.no-string-conversion value=[/interface wifi spectral-scan number=*2 duration=2s proplist=freq,magn range=2400-2500 resolution=1.25mhz data=min peak-mode=max peak-hold-duration=0.101 show-interference=no freeze-frame-interval=20ms as-value without-paging]]",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("freq=5800");
  await spectrum(wifiHistory, {
    range: "5180-5805",
    interval: "5s",
    data: "max",
    show_interference: true,
  });
  expect(command.mock.lastCall?.[0]).toBe(
    "/interface wifi spectral-history number=*2 duration=3s proplist=freq,dbm,interference range=5180-5805 data=max show-interference=yes interval=5s",
  );
});

test("WiFi spectrum controls paging and never truncates JSON into a partial result", async () => {
  const opts = { range: "2400-2500", as_value: true, without_paging: false };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce('{"freq":2412,"magn":0,"other":3}');
  expect(await spectrum(wifiScan, opts)).toBe('{"freq":2412,"magn":0}');
  expect(command.mock.lastCall?.[0]).not.toContain("without-paging");
  for (const data of [
    "null",
    "[]",
    "invalid",
    '{"freq":2412,"ssid":"drop"}',
    JSON.stringify(Array.from({ length: 400 }, () => ({ freq: 2412, magn: -60 }))),
  ]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(data);
    expect(await spectrum(wifiScan, opts)).toMatch(/^Error:/);
  }
  command.mockClear();
  expect(await spectrum(wifiHistory, { range: "2400-2500", without_paging: true })).toMatch(
    /^Error:/,
  );
  expect(
    await spectrum(wifiScan, { ...opts, duration: "100ms", freeze_frame_interval: "200ms" }),
  ).toMatch(/^Error:/);
  expect(await spectrum(wifiScan, { ...opts, proplist: ["freq", "freq"] })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test("legacy history and scan use separate controls and output columns", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("signal -60");
  await spectrum(wirelessHistory, {
    range: "current-channel",
    samples: 10,
    buckets: 4294967295,
    value: "interference",
    audible: false,
    interval: "20ms",
  });
  expect(command.mock.lastCall?.[0]).toBe(
    "/interface wireless spectral-history number=*2 duration=3s proplist=freq,interference range=current-channel samples=10 buckets=4294967295 value=interference audible=no interval=20ms",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("signal -60");
  await spectrum(wirelessScan, {
    range: "2.4ghz",
    peak_hold_time: "30s",
    samples: 20,
    buckets: 0,
    show_interference: true,
  });
  expect(command.mock.lastCall?.[0]).toContain(
    "range=2.4ghz show-interference=yes samples=20 buckets=0 peak-hold-time=30s without-paging",
  );
});

test("spectrum options reject missing ranges, incompatible drivers and excessive intervals before any device command", async () => {
  for (const [action, options] of [
    [wifiScan, {}],
    [wifiHistory, { range: "current-channel" }],
    [wifiScan, { range: "2399-2401" }],
    [wifiScan, { range: "2400-2500", samples: 10 }],
    [wirelessScan, { buckets: 201 }],
    [wifiHistory, { range: "2400-2500", peak_mode: "max" }],
    [wirelessScan, { data: "min" }],
    [wirelessScan, { interval: "1s" }],
    [wirelessScan, { proplist: ["magn"] }],
    [wirelessHistory, { value: "interference", audible: true }],
    [wirelessHistory, { as_value: true }],
    ["/interface/lte/scan", { range: "2400-2500" }],
    [wirelessScan, { save_file_name: "lab" }],
  ] as const)
    expect(await spectrum(action, options)).toMatch(/^Error:/);
  for (const opts of [
    { range: "2500-2400" },
    { range: "2400-7001" },
    { range: "2400-2500;:put" },
    { duration: "0s" },
    { duration: "3001ms" },
    { samples: 9 },
    { samples: 10001 },
    { buckets: -1 },
    { buckets: 4294967296 },
    { peak_hold_duration: 0.099 },
    { peak_hold_duration: 0.1001 },
    { peak_hold_duration: 4294967.296 },
    { interval: "19ms" },
    { freeze_frame_interval: "30001ms" },
    { peak_hold_time: "31s" },
    { save_file_name: "../lab" },
  ])
    await expect(spectrum(wirelessScan, opts)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test("only legacy spectrum can write a fresh, confirmed output file", async () => {
  const opts = { save_file_name: "lab_1", confirm_target: `${wirelessScan} *2 lab_1` };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await spectrum(wirelessScan, opts)).toContain("already exists");
  expect(command.mock.lastCall?.[0]).toBe('/file print count-only where name~"^lab_1"');
  expect(command).toHaveBeenCalledTimes(2);
  for (const count of ["0", "1"]) {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(count);
    expect(await spectrum(wirelessScan, opts)).toContain(
      count === "1" ? "file created" : "unconfirmed",
    );
    expect(command.mock.calls.at(-2)?.[0]).toContain("save-file-name=lab_1");
  }
});

test("driver-specific spectrum settings require exact command support", async () => {
  const modern = { range: "2400-2500", interval: "250ms" };
  const old = { average_samples: 10, classify_samples: 50 };
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("self spectral-history cmd\nchild interval arg");
  expect(await spectrum(wifiScan, modern)).toContain("did not advertise interval");
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("self spectral-history cmd\nchild average-samples arg");
  expect(await spectrum(wirelessHistory, old)).toContain("did not advertise classify-samples");
  expect(command).toHaveBeenCalledTimes(4);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("self spectral-scan cmd\nchild interval arg")
    .mockResolvedValueOnce("freq=2412");
  expect(await spectrum(wifiScan, modern)).toContain("2412");
  expect(command.mock.lastCall?.[0]).toContain("interval=250ms");
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(
      "self spectral-history cmd\nchild average-samples arg\nchild classify-samples arg",
    )
    .mockResolvedValueOnce("freq=5180");
  expect(await spectrum(wirelessHistory, old)).toContain("5180");
  expect(command.mock.lastCall?.[0]).toContain("average-samples=10 classify-samples=50");
});

test("the coverage report distinguishes the four spectrum commands", async () => {
  const { bindings } = await import("../src/tools/operations/coverage");
  for (const [path, required, absent] of [
    [wifiScan, "peak-hold-duration", "buckets"],
    [wifiHistory, "interval", "samples"],
    [wirelessScan, "save-file-name", "resolution"],
    [wirelessHistory, "value", "as-value"],
  ] as const) {
    const radio = bindings(path, []).find((b) => b.tool === "sample_routeros_radio");
    expect(radio?.fields).toEqual(
      expect.arrayContaining(["range", "number", "duration", required]),
    );
    expect(radio?.fields).not.toContain(absent);
  }
});

test("temporary policies distinguish service-wide and selected targets", async () => {
  const input = {
    action: "/ip/dns/adlist/pause",
    minutes: 5,
    confirm_target: "/ip/dns/adlist/pause global 5",
  };
  expect(await run("pause_routeros_policy", { ...input, id: "*A" })).toMatch(/^Error/);
  expect(await run("pause_routeros_policy", { ...input, minutes: 6 })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("").mockResolvedValueOnce("1").mockResolvedValueOnce("");
  expect(await run("pause_routeros_policy", input)).toContain("accepted");
  expect(
    await run("pause_routeros_policy", {
      action: "/ip/kid-control/pause",
      id: "*A",
      minutes: 5,
      confirm_target: "/ip/kid-control/pause *A 5",
    }),
  ).toContain("accepted");
  expect(command.mock.calls[0]?.[0]).toBe("/ip dns adlist pause duration=5m");
  expect(command.mock.calls[2]?.[0]).toBe("/ip kid-control pause numbers=*A duration=5m");
});

test.each(["wifi", "legacy"])(
  "CAP identity uses the %s controller syntax and matches both identifiers",
  async (controller) => {
    const input = {
      controller,
      id: "*A",
      base_mac: "00:11:22:33:44:55",
      identity: "floor2",
      confirm: true,
    };
    command
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    expect(await run("rename_managed_cap", input)).toMatch(/^Error/);
    expect(await run("rename_managed_cap", input)).toContain("verified");
    expect(command.mock.calls[2]?.[0]).toBe(
      controller === "wifi"
        ? "/interface wifi capsman remote-cap set-identity numbers=*A name=floor2"
        : "/caps-man remote-cap set-identity numbers=*A identity=floor2",
    );
    expect(command.mock.calls[3]?.[0]).toContain(
      "and base-mac=00:11:22:33:44:55 and identity=floor2",
    );
  },
);

test.each([
  "/interface/wifi/wps-push-button",
  "/interface/wifi/wps-client",
  "/interface/wireless/wps-push-button",
  "/interface/wireless/wps-client",
  "/interface/wifi/roam",
  "/interface/wireless/setup-repeater",
])(
  "association %s enforces a supervised scope and suppresses returned credentials",
  async (action) => {
    const push = action.endsWith("button"),
      client = action.endsWith("client"),
      repeater = action.endsWith("repeater");
    const mac = push ? undefined : "02:11:22:33:44:55";
    const input = {
      action,
      id: "*A",
      mac,
      ssid: client || repeater ? "lab" : undefined,
      passphrase: repeater ? "only-test" : undefined,
      profile: client ? "new" : undefined,
      confirm_target: [action, "*A", mac].filter(Boolean).join(" "),
    };
    if (push || client) expect(await run("manage_radio_association", input)).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1");
    if (client) command.mockResolvedValueOnce("0");
    command.mockResolvedValueOnce("passphrase=private");
    const result = await run("manage_radio_association", { ...input, physical_pairing: true });
    expect(result).not.toContain("private");
    expect(result).toContain("submitted");
    const cmd = command.mock.calls.at(-1)?.[0];
    expect(cmd).toContain(push ? "numbers=*A" : "number=*A");
    if (!push)
      expect(cmd).toContain((client ? "mac-address=" : repeater ? "address=" : "addr=") + mac);
    if (client) expect(cmd).toContain("create-profile=new");
    if (client || repeater) expect(cmd).toContain("proplist=status duration=15s");
    command.mockClear();
    const withCountry = { ...input, physical_pairing: true, country: "united states" };
    if (!repeater) {
      expect(await run("manage_radio_association", withCountry)).toMatch(/^Error/);
      expect(command).not.toHaveBeenCalled();
      return;
    }
    await expect(
      run("manage_radio_association", { ...withCountry, country: "bad\nvalue" }),
    ).rejects.toThrow();
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(await run("manage_radio_association", withCountry)).toContain("submitted");
    expect(command.mock.calls[1]?.[0]).toContain('country="united states"');
  },
);

test.each([
  ["status", {}, "", "qkd-get-status numbers=*A", 0],
  ["status", { sae_id: "peer" }, " peer", "qkd-get-status numbers=*A sae-id=peer", 7],
  ["request-one", {}, "", "qkd-get-key numbers=*A number=1", 1],
  [
    "request",
    { number: 3, additional_sae_ids: ["a", "b"] },
    " 3 a,b",
    "qkd-get-key numbers=*A number=3 additional-sae-ids=a,b",
    3,
  ],
  ["request-by-id", { key_id: "key1" }, " key1", "qkd-get-key-with-ids numbers=*A key-ids=key1", 1],
  [
    "request-by-id",
    { key_ids: ["k1", "k2"] },
    " k1,k2",
    "qkd-get-key-with-ids numbers=*A key-ids=k1,k2",
    2,
  ],
] as const)(
  "QKD %s %j returns a counter only",
  async (action, options, suffix, expected, count) => {
    const input = { action, id: "*A", ...options, confirm_target: `${action} *A${suffix}` };
    if (action !== "status") expect(await run("check_qkd_provider", input)).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(String(count))
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("sensitive raw data");
    expect(await run("check_qkd_provider", { ...input, confirm_consumption: true })).toBe(
      JSON.stringify({
        metric: action === "status" ? "stored-key-count" : "test-keys-returned",
        count,
      }),
    );
    expect(command.mock.calls[0]?.[0]).toContain("type=qkd and disabled=no");
    expect(command.mock.calls[1]?.[0]).toContain(`[/system keymat-provider ${expected}];`);
    expect(command.mock.calls[1]?.[0]).toContain(
      action === "status"
        ? '[:typeof ($reply->"stored-key-count")]="num"'
        : '[:typeof ($reply->"keys")]="array"',
    );
    expect(command.mock.calls[1]?.[0]).not.toContain(":put $reply");
    const error = await run("check_qkd_provider", { ...input, confirm_consumption: true });
    expect(error).toMatch(/^Error/);
    expect(error).not.toContain("sensitive");
  },
);

test("QKD validates recipients, counts and key selection before contacting the router", async () => {
  const check = (args: Record<string, unknown>) =>
    run("check_qkd_provider", {
      id: "*A",
      action: "request",
      confirm_consumption: true,
      confirm_target: "request *A 2 a,b",
      ...args,
    });
  for (const args of [
    { number: 2, additional_sae_ids: ["b", "a"] },
    { number: 1, additional_sae_ids: ["a", "b"] },
    { confirm_target: "request *A" },
    { action: "request-one", number: 2, confirm_target: "request-one *A 2" },
    {
      action: "request-by-id",
      key_id: "k1",
      key_ids: ["k1"],
      confirm_target: "request-by-id *A k1",
    },
    { action: "request-by-id", key_ids: ["k1", "k2"], confirm_target: "request-by-id *A k2,k1" },
    { action: "status", additional_sae_ids: ["a"], confirm_target: "status *A a" },
  ])
    expect(await check(args)).toMatch(/^Error/);
  for (const args of [
    { number: 0 },
    { number: 17 },
    { number: 1.5 },
    { additional_sae_ids: ["a", "a"] },
    { additional_sae_ids: ["a,b"] },
    { key_ids: [] },
    { key_ids: ["a", "b;"] },
    { key_ids: Array.from({ length: 17 }, (_, i) => String(i)) },
  ])
    await expect(check(args)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test("QKD rejects missing providers, unverified counts and transport errors without retries", async () => {
  const check = () =>
    run("check_qkd_provider", {
      id: "*A",
      action: "request",
      number: 2,
      confirm_consumption: true,
      confirm_target: "request *A 2",
    });
  command.mockResolvedValueOnce("0");
  expect(await check()).toContain("enabled QKD provider");
  expect(command).toHaveBeenCalledTimes(1);
  for (const raw of ["", "0", "1", "3", "2\nextra", undefined]) {
    command.mockReset().mockResolvedValueOnce("1");
    if (raw === undefined) command.mockRejectedValueOnce(new Error("sensitive"));
    else command.mockResolvedValueOnce(raw);
    const error = await check();
    expect(error).toContain("Do not retry");
    expect(error).not.toContain("sensitive");
    expect(command).toHaveBeenCalledTimes(2);
  }
});

test.each([
  [
    { action: "hardware", device_path: "1-1", allow: false },
    "hardware *A 1-1 deny",
    "/system resource hardware authorize numbers=*A allow=no",
  ],
  [
    { action: "variable", name: "onDuty", value: "yes" },
    "variable *A onDuty yes",
    "/system script environment set numbers=*A value=yes",
  ],
  [
    { action: "binding", mac: "02:11:22:33:44:55", type: "regular" },
    "binding *A 02:11:22:33:44:55 regular",
    "/ip hotspot host make-binding numbers=*A type=regular",
  ],
  [
    { action: "binding", mac: "02:11:22:33:44:55", type: "blocked", comment: "test entry" },
    "binding *A 02:11:22:33:44:55 blocked",
    '/ip hotspot host make-binding numbers=*A type=blocked comment="test entry"',
  ],
] as const)(
  "row operation %j verifies identity before changes",
  async (request, confirm_target, expected) => {
    const input = { request, id: "*A", confirm_target };
    expect(await run("apply_routeros_row_operation", { ...input, id: "*B" })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("0").mockResolvedValueOnce("1");
    if (request.action === "binding") command.mockResolvedValueOnce("0");
    command.mockResolvedValueOnce("");
    if (request.action === "variable") command.mockResolvedValueOnce("true");
    expect(await run("apply_routeros_row_operation", input)).toMatch(/^Error/);
    expect(await run("apply_routeros_row_operation", input)).toContain("accepted");
    expect(command.mock.calls.at(request.action === "variable" ? -2 : -1)?.[0]).toBe(expected);
    if (request.action === "variable")
      expect(command.mock.calls.at(-1)?.[0]).toContain('get number=*A value-name=value]="true"');
  },
);

test("environment reset requires separate approval and checks identity at write time", async () => {
  const { bindings } = await import("../src/tools/operations/coverage");
  const { cliToolForQuery } = await import("../src/core/tool-search");
  const path = "/system/script/environment/reset",
    tool = "apply_routeros_row_operation";
  expect(cliToolForQuery(path)).toBe(tool);
  expect(bindings(path, [])).toContainEqual({
    path,
    source: "dedicated",
    tool,
    fields: ["numbers", "value"],
  });
  const description = JSON.parse(
    z.string().parse(
      await run("describe_routeros_fields", {
        menu: "/system/script/environment",
        operation: "reset",
      }),
    ),
  );
  expect(description.reset).toMatchObject({
    tool,
    id_required: true,
    fixed_arguments: { request: { action: "variable", reset: true } },
  });
  expect(description.fields).toEqual([
    expect.objectContaining({ name: "value", input_key: "request.value" }),
  ]);
  const request = { action: "variable", name: "onDuty", value: "no", reset: true };
  const args = { id: "*B", request, confirm_target: "reset-variable *B onDuty no" };
  expect(await run(tool, { ...args, confirm_target: "variable *B onDuty no" })).toContain("Error:");
  expect(await run(tool, { ...args, request: { ...request, reset: false } })).toContain("Error:");
  expect(await run(tool, { ...args, request: { ...request, name: "password" } })).toContain(
    "Sensitive",
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("changed");
  expect(await run(tool, args)).toContain("rejected");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("true");
  expect(await run(tool, args)).toContain("verified");
  expect(command.mock.calls.at(-2)?.[0]).toContain(
    ":if ([:len [/system script environment find where .id=*B and name=onDuty]]=1) do={ /system script environment reset numbers=*B value=no",
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain('value-name=value]="false"');
});
test("script text, variable values and confirmations stay out of activity history", async () => {
  const { auditArguments } = await import("../src/observability/event");
  const { redactSecrets } = await import("../src/utils/redact-secrets");
  const value = "private371";
  for (const args of [
    { script_source: value },
    { menu: "/system/script", properties: { source: value } },
  ])
    expect(JSON.stringify(auditArguments("reset_routeros_properties", args, false))).not.toContain(
      value,
    );
  expect(
    JSON.stringify(
      auditArguments(
        "apply_routeros_row_operation",
        {
          request: { action: "variable", value },
          confirm_target: `reset-variable *A label ${value}`,
        },
        false,
      ),
    ),
  ).not.toContain(value);
  for (const cmd of [
    "/system script environment reset numbers=*B value=private371",
    ':put ([/system script environment get number=*B value-name=value]="private371")',
  ])
    expect(redactSecrets(cmd)).not.toContain(value);
});
test("variable writes recheck ID and name without returning the stored value", async () => {
  const edit = (name: string, value: string) =>
    run("apply_routeros_row_operation", {
      id: "*B",
      request: { action: "variable", name, value },
      confirm_target: `variable *B ${name} ${value}`,
    });
  for (const name of ["pwd", "pin", "authCookie", "authorization"])
    expect(await edit(name, "no")).toContain("Sensitive");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("false");
  expect(await edit("counter", "005")).toContain("converted");
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "[:len [/system script environment find where .id=*B and name=counter]]",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("true");
  expect(await edit("label", "morning shift")).toContain("verified");
  expect(command.mock.calls.at(-2)?.[0]).toContain('value="morning shift"');
});

test.each(["uptime", "processor-load"])(
  "SNMP %s fixes privacy, OID and retry scope",
  async (metric) => {
    const request = {
      metric,
      address: "192.0.2.1",
      confirm_address: "192.0.2.1",
      user: "lab",
      authentication_password: "private1",
      encryption_password: "private2",
    };
    expect(
      await run("check_snmp_health", { request: { ...request, address: "192.0.2.2" } }),
    ).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    const reply =
      metric === "uptime"
        ? "oid=1.3.6.1.2.1.1.3.0;type=timeticks;value=10"
        : ".id=*1;oid=1.3.6.1.2.1.25.3.3.1.2.1;type=integer;value=10";
    command.mockResolvedValueOnce(reply).mockResolvedValueOnce("private1");
    expect(await run("check_snmp_health", { request })).toContain("value=10");
    expect(command.mock.calls[0]?.[0]).toContain("version=3 security=private");
    expect(command.mock.calls[0]?.[0]).toContain(
      metric === "uptime" ? "oid=1.3.6.1.2.1.1.3.0" : "oid=1.3.6.1.2.1.25.3.3.1.2",
    );
    expect(await run("check_snmp_health", { request })).toMatch(/^Error/);
  },
);
const operStatus = "1.3.6.1.2.1.2.2.1.8";
const rxBytes = "1.3.6.1.2.1.31.1.1.1.6";
const snmpRead = (extra: Record<string, unknown>) =>
  run("check_snmp_health", {
    request: {
      metric: "get",
      address: "127.0.0.1",
      confirm_address: "127.0.0.1",
      user: "monitor",
      authentication_password: "private1",
      encryption_password: "private2",
      ...extra,
    },
  });

test("SNMP health reads expose OIDs and display controls for the correct CLI commands", async () => {
  const { bindings } = await import("../src/tools/operations/coverage");
  for (const verb of ["get", "walk"]) {
    const fields = bindings(`/tool/snmp-${verb}`, [])[0]?.fields;
    expect(fields).toEqual(
      expect.arrayContaining(["oid", "without-paging", "version", "security"]),
    );
    expect(fields?.includes("next")).toBe(verb === "get");
  }
  const row = `oid=${rxBytes}.2;type=counter-64bit;value=18446744073709551615`;
  command.mockResolvedValueOnce(row);
  expect(
    await snmpRead({
      oid: `.${rxBytes}.2`,
      as_value: true,
      without_paging: true,
      version: "3",
      security: "private",
    }),
  ).toBe(row);
  expect(command.mock.lastCall?.[0]).toContain(
    `oid=${rxBytes}.2 tries=1 try-timeout=2s without-paging as-value]`,
  );
  const memory = "1.3.6.1.2.1.25.2.3.1.6.65536";
  const text = `OID   TYPE   VALUE\r\n${memory} integer  245000`;
  command.mockResolvedValueOnce(text);
  expect(await snmpRead({ oid: memory })).toBe(text);
});

test("SNMP rejects arbitrary subtrees, incompatible GETNEXT and credential downgrades before I/O", async () => {
  for (const options of [
    {},
    { oid: "1.3.6.1;quit" },
    { oid: `${operStatus}.4294967296` },
    { oid: `${rxBytes}.2`, version: "2c" },
    { oid: `${rxBytes}.2`, security: "none" },
  ])
    await expect(snmpRead(options)).rejects.toThrow();
  for (const options of [
    { oid: "1.3.6.1.2.1.1.5.0" },
    { oid: "1.3.6.1.2.1.1.3.1" },
    { oid: operStatus },
    { metric: "walk", oid: "1.3.6.1.2.1" },
    { metric: "walk", oid: `${rxBytes}.1` },
    { metric: "walk", oid: operStatus, next: false },
  ])
    expect(await snmpRead(options)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});

test("SNMP address rejection never retries outside the confirmed VRF or echoes credentials", async () => {
  const address = "::1@main";
  const error = "invalid value for argument address (/tool/snmp-get (address); line 1) private1";
  command.mockResolvedValueOnce(error).mockRejectedValueOnce(new Error(error));
  for (const metric of ["uptime", "processor-load"]) {
    const result = await snmpRead({ metric, address, confirm_address: address });
    expect(result).toContain("IPv6 and VRF");
    expect(result).not.toContain("private1");
    expect(command.mock.lastCall?.[0]).toContain("address=::1@main");
  }
  expect(command).toHaveBeenCalledTimes(2);
});

test("SNMP GETNEXT and walks never cross a metric boundary or return partial rows", async () => {
  const one = `oid=${operStatus}.1;type=integer;value=1`;
  const two = `oid=${operStatus}.2;type=integer;value=2`;
  const next = "oid=1.3.6.1.2.1.2.2.1.9.1;type=timeticks;value=880";
  const read = (oid: string) => snmpRead({ oid, next: true, as_value: true });
  command.mockResolvedValueOnce(one).mockResolvedValueOnce(two).mockResolvedValueOnce(next);
  expect(await read(operStatus)).toBe(one);
  expect(await read(`${operStatus}.1`)).toBe(two);
  expect(await read(`${operStatus}.7`)).toMatch(/^Error:/);
  const walk = (as_value = true) => snmpRead({ metric: "walk", oid: operStatus, as_value });
  const rows = `.id=*1;${one};.id=*2;${two}`;
  const table = `OID TYPE VALUE\r\n${operStatus}.1 integer 1\r\n${operStatus}.2 integer 2`;
  command.mockResolvedValueOnce(rows).mockResolvedValueOnce(table);
  expect(await walk()).toBe(rows);
  expect(await walk(false)).toBe(table);
  for (const bad of [
    `${rows};.id=*3;${next}`,
    `${rows};.id=*3;${one}`,
    `${rows};.id=*3;oid=`,
    `${rows};private=leak`,
    `oid=${operStatus}0.1;type=integer;value=5`,
  ]) {
    command.mockResolvedValueOnce(bad);
    expect(await walk()).toMatch(/^Error:(?!.*leak)/);
  }
  for (const bad of [
    two,
    `oid=${operStatus}.1;type=no-such-object`,
    `oid=${operStatus}.1;type=octet-string;value=private-contact`,
  ]) {
    command.mockResolvedValueOnce(bad);
    expect(await snmpRead({ oid: `${operStatus}.1`, as_value: true })).toMatch(
      /^Error:(?!.*private)/,
    );
  }
});

test("SNMPv3 binds IPv6 with VRF, transport and privacy choices to bounded health reads", async () => {
  const request = {
    metric: "uptime",
    address: "::1@main",
    confirm_address: "::1@main",
    port: 1161,
    tries: 3,
    try_timeout: "2s",
    authentication_protocol: "SHA512",
    encryption_protocol: "AES256",
    next: true,
    as_value: true,
    user: "monitor",
    authentication_password: "private1",
    encryption_password: "private2",
  };
  const read = (extra: Record<string, unknown> = {}) =>
    run("check_snmp_health", { request: { ...request, ...extra } });
  for (const change of [
    { address: "::1@alt" },
    { metric: "processor-load" },
    { try_timeout: "2001ms" },
  ])
    expect(await read(change)).toMatch(/^Error:/);
  for (const change of [
    { tries: 0 },
    { tries: 4 },
    { try_timeout: "0s" },
    { try_timeout: "1s;:put" },
    { encryption_protocol: "DES" },
    { authentication_protocol: "MD5" },
    { address: "bad@main" },
    { address: "::1@x@y" },
    { port: 65536 },
    { oid: "1.3.6.1" },
  ])
    await expect(read(change)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("oid=1.3.6.1.2.1.1.3.0;type=timeticks;value=12400")
    .mockResolvedValueOnce("oid=1.3.6.1.2.1.1.4.0;type=string;value=private-contact")
    .mockResolvedValueOnce("OID      TYPE      VALUE\r\n1.3.6.1.2.1.1.3.0 timeticks 3200")
    .mockResolvedValueOnce("oid=1.3.6.1.2.1.25.3.3.1.2.1;type=integer;value=5");
  expect(await read()).toContain("12400");
  const line = command.mock.lastCall?.[0];
  expect(line).toContain(
    ":put [/tool snmp-get address=::1@main port=1161 version=3 security=private",
  );
  expect(line).toContain("authentication-protocol=SHA512");
  expect(line).toContain("encryption-protocol=AES256");
  expect(line).toContain("oid=1.3.6.1.2.1.1.3 next=yes tries=3 try-timeout=2s as-value]");
  expect(await read()).toBe("Error: GETNEXT did not return the sysUpTime scalar.");
  expect(await read({ as_value: false })).toContain("3200");
  expect(await read({ metric: "processor-load", next: undefined })).toContain("value=5");
  expect(command.mock.lastCall?.[0]).toContain(":put [/tool snmp-walk");
  expect(command.mock.lastCall?.[0]).not.toContain(" next=");
});
test("SNMP test notification accepts no arbitrary target or body", async () => {
  const request = { metric: "test-trap", confirm_configured_receivers: true };
  await expect(
    run("check_snmp_health", { request: { ...request, value: "other" } }),
  ).rejects.toThrow();
  command.mockResolvedValueOnce("submitted");
  expect(await run("check_snmp_health", { request })).toContain("submitted");
  expect(command.mock.calls[0]?.[0]).toContain(
    "/snmp send-trap oid=1.3.6.1.2.1.1.6.0 type=string value=MCP-test",
  );
  expect(command.mock.calls[0]?.[0]).toContain("[:len $targets]>0");
});

const oid = "1.3.6.1.2.1.1.5.0";
const trapRequest = { metric: "send-trap", oid, confirm_receivers: ["192.0.2.10", "2001:db8::1"] };
const send = (args: Record<string, unknown>) =>
  run("check_snmp_health", { request: { ...trapRequest, ...args } });

test.each([
  ["integer", -2147483648, 'value="-2147483648"'],
  ["string", "", 'value=""'],
  ["string", ':put "مقدار"; $x', 'value=":put \\"مقدار\\"; \\$x"'],
  ["nullobj", undefined, ""],
  ["obj-id", ".1.3.6.1.4.1.14988", 'value="1.3.6.1.4.1.14988"'],
  ["ip-address", "192.0.2.7", 'value="192.0.2.7"'],
  ["counter32", 4294967295, 'value="4294967295"'],
  ["timeticks", "0", 'value="0"'],
  ["unsigned", "2147483648", 'value="2147483648"'],
] as const)(
  "SNMP trap %s binds the typed value to the exact receiver list",
  async (type, value, expected) => {
    command.mockResolvedValueOnce("submitted");
    const reply = await send({ type, value });
    expect(reply).toContain("submitted");
    if (type === "ip-address") expect(reply).toContain("nonstandard length");
    const line = command.mock.lastCall?.[0];
    expect(line).toContain('[/snmp get enabled] && ($targets="192.0.2.10;2001:db8::1")');
    expect(line).toContain(
      `/snmp send-trap oid=${oid} type=${type}${expected ? ` ${expected}` : ""}; :put "submitted"`,
    );
    expect(command).toHaveBeenCalledTimes(1);
  },
);

test("SNMP rejects malformed or unsupported OIDs, values and unconfirmed receivers", async () => {
  for (const opts of [
    { oid: "2.40.1" },
    { oid: "1.3.4294967296" },
    { oid: "1.3;:put" },
    { oid: `${"1.".repeat(128)}1` },
    { confirm_receivers: [] },
    { confirm_receivers: ["example.org"] },
    { address: "192.0.2.7" },
    { type: "integer", value: 2147483648 },
    { type: "integer", value: "-2147483649" },
    { type: "integer", value: "1.2" },
    { type: "counter32", value: -1 },
    { type: "unsigned", value: "4294967296" },
    { type: "timeticks", value: "10s" },
    { type: "nullobj", value: "" },
    { type: "string", value: 8 },
    { type: "obj-id", value: "2.40.1" },
    { type: "ip-address", value: "::1" },
    { type: "string", value: undefined },
  ])
    await expect(send({ type: "string", value: "lab", ...opts })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test("SNMP reports changed receivers and ambiguous responses without disclosing notification data", async () => {
  const { auditArguments, auditOutput, redactAuditText } =
    await import("../src/observability/event");
  const value = "notification-body-123";
  const args = { request: { ...trapRequest, type: "string", value } };
  command
    .mockResolvedValueOnce("not-ready")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(`failure: ${value}`)
    .mockRejectedValueOnce(new Error(value));
  expect(await send(args.request)).toContain("No notification sent");
  for (let i = 0; i < 3; i++) expect(await send(args.request)).toMatch(/^Error:.*unconfirmed/);
  for (const [text] of command.mock.calls) expect(redactAuditText(text)).not.toContain(value);
  for (const [name, input] of [
    ["check_snmp_health", args],
    ["invoke_tool", { name: "check_snmp_health", arguments: args }],
  ] as const) {
    expect(JSON.stringify(auditArguments(name, input, false))).not.toContain(value);
    expect(auditOutput(name, input, value, true)).not.toContain(value);
  }
  const { bindings } = await import("../src/tools/operations/coverage");
  expect(bindings("/snmp/send-trap", [])).toContainEqual(
    expect.objectContaining({ tool: "check_snmp_health", fields: ["oid", "type", "value"] }),
  );
});

test.each(["romon-count", "romon-ping", "mesh-status", "pppoe-count", "wifi-count"])(
  "local link metric %s omits remote identities",
  async (action) => {
    const id = action.startsWith("romon") ? {} : { id: "*A" };
    const mac = action.endsWith("-count") ? {} : { mac: "02:11:22:33:44:55" };
    const input = { request: { action, ...id, ...mac }, authorized_network: true };
    await expect(
      run("check_local_link_health", { ...input, authorized_network: false }),
    ).rejects.toThrow();
    if (id.id) command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce(action.endsWith("-count") ? "2" : "time=2ms");
    expect(await run("check_local_link_health", input)).not.toMatch(/^Error/);
    const cmd = command.mock.calls.at(-1)?.[0];
    if (action.endsWith("-count")) expect(cmd).toContain(":put [:len $sample]");
    if (id.id) command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("02:11:22:33:44:55");
    expect(await run("check_local_link_health", input)).toMatch(/^Error/);
  },
);

test("60 GHz scans require a single supported target and valid syntax before link loss", async () => {
  const scan = (options = {}, authorized_network = true) =>
    run("check_local_link_health", {
      request: { action: "w60g-count", id: "*A", ...options },
      authorized_network,
    });
  const driver = (...args: string[]) =>
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(
      JSON.stringify([
        { type: "self", "node-type": "cmd", name: "scan" },
        ...["as-value", "duration", ...args].map((name) => ({
          type: "child",
          "node-type": "arg",
          name,
        })),
      ]),
    );
  await expect(scan({}, false)).rejects.toThrow();
  await expect(scan({ duration: "6s" })).rejects.toThrow();
  await expect(scan({ proplist: ["ssid"] })).rejects.toThrow();
  expect(await scan({ freeze_frame_interval: "4s" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  driver("number", "interface");
  expect(await scan()).toMatch(/^Error/);
  driver("number");
  expect(await scan({ proplist: ["rssi"] })).toMatch(/^Error/);
  driver("number").mockResolvedValueOnce("syntax error");
  expect(await scan()).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(7);
  expect(command.mock.calls.at(-1)?.[0]).toContain(":parse");
  driver("number").mockResolvedValueOnce("code").mockResolvedValueOnce("2");
  expect(await scan()).toBe('{"observations":2}');
  expect(command.mock.calls.at(-1)?.[0]).toContain("scan number=*A duration=3s as-value]");
  driver("interface", "proplist", "freeze-frame-interval", "without-paging")
    .mockResolvedValueOnce("code")
    .mockResolvedValueOnce('{"signal":0,"rssi":-53,"ssid":"secret","address":"private"}');
  expect(
    await scan({
      duration: "1s",
      freeze_frame_interval: "200ms",
      without_paging: true,
      proplist: ["signal", "rssi"],
    }),
  ).toBe('{"observations":1,"rows":[{"signal":0,"rssi":-53}]}');
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "scan interface=*A duration=1000ms freeze-frame-interval=200ms without-paging proplist=signal,rssi as-value",
  );
});

test("Wi-Fi counts stop after a second and reject partial interface selections", async () => {
  const query = (id: string[] | string) =>
    run("check_local_link_health", {
      authorized_network: true,
      request: { action: "wifi-count", id },
    });
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("4");
  expect(await query(["*1", "*F"])).toMatch(/^Error/);
  expect(await query(["*1", "*2"])).toBe('{"observations":0}');
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    ':local sample [/interface wifi dashboard show-clients interface=*1,*2 duration=1s proplist=conn,disconn,fail as-value]; :if (([:len $sample] > 0) && ([:typeof ($sample->0)]!="array")) do={ :put 1 } else={ :put [:len $sample] }',
  );
  expect(await query("all")).toBe('{"observations":4}');
  expect(command.mock.calls.at(-1)?.[0]).not.toContain("interface=");
});
test.each([
  ["/interface/pppoe-client", "scan", "pppoe-count", "request.id", "service", 3],
  ["/interface/w60g", "scan", "w60g-count", "request.id", "rssi", 4],
  ["/tool/romon", "discover", "romon-count", undefined, "hops", 9],
  ["/tool/romon", "ping", "romon-ping", "request.mac", "avg-rtt", 11],
] as const)(
  "discover %s %s without sending network probes",
  async (menu, operation, action, selector, field, total) => {
    const path = `${menu}/${operation}`;
    const { bindings } = await import("../src/tools/operations/coverage");
    const { cliToolForQuery } = await import("../src/core/tool-search");
    expect(cliToolForQuery(path)).toBe("check_local_link_health");
    expect(bindings(path, [])[0]).toMatchObject({
      tool: "check_local_link_health",
      fields: expect.arrayContaining([
        "as-value",
        "without-paging",
        "proplist",
        ...(operation === "ping"
          ? ["id", "count", "size", "interval"]
          : ["duration", "freeze-frame-interval"]),
        ...(action === "pppoe-count" ? ["interface"] : []),
      ]),
    });
    command.mockResolvedValueOnce(JSON.stringify([{ type: "completion", completion: field }]));
    const doc = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation, live: true })),
    );
    expect(doc.monitor).toEqual({
      tool: "check_local_link_health",
      id_required: !!selector,
      selector_key: selector,
      fixed_arguments: { request: { action } },
    });
    expect(doc.fields).toHaveLength(total);
    expect(doc.fields).toContainEqual({
      name: field,
      input_key: "request.proplist",
      advertised: true,
    });
    expect(doc.warning).toContain("authorized_network=true");
    if (action === "w60g-count") expect(doc.warning).toContain("drops the link");
    expect(command).toHaveBeenCalledTimes(1);
    expect(command.mock.calls[0]![0]).toContain(
      `input="/${menu.slice(1).replaceAll("/", " ")} ${operation} proplist="`,
    );
  },
);

test("PPPoE waits for offers and counts service rows without returning names by default", async () => {
  const input = { request: { action: "pppoe-count", id: "*3" }, authorized_network: true };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("2");
  expect(await run("check_local_link_health", input)).toBe('{"observations":2}');
  const cmd = command.mock.calls[1]![0];
  expect(cmd).toContain("scan interface=*3 duration=5s proplist=service as-value");
  expect(cmd).toContain('[:typeof ($sample->0)]!="array"');
  expect(cmd).toContain("do={ :put 1 }");
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(
      '[{"service":"","ac-name":"private"},{"service":"lab","mac-address":"private"}]',
    );
  expect(
    await run("check_local_link_health", {
      ...input,
      request: {
        ...input.request,
        duration: "4.5s",
        freeze_frame_interval: "200ms",
        without_paging: true,
        proplist: ["service"],
      },
    }),
  ).toBe('{"observations":2,"rows":[{"service":""},{"service":"lab"}]}');
  expect(command.mock.calls[3]![0]).toContain(
    "scan interface=*3 duration=4500ms freeze-frame-interval=200ms without-paging proplist=service as-value",
  );
});

test("RoMON discovery handles absent and single peers without counting implicit columns", async () => {
  const query = {
    request: { action: "romon-count", proplist: ["hops", "uptime"], as_value: true },
    authorized_network: true,
  };
  command
    .mockResolvedValueOnce("null")
    .mockResolvedValueOnce(
      '{".id":"*1","active":true,"hops":1,"uptime":"1m3s","identity":"private"}',
    );
  expect(await run("check_local_link_health", query)).toBe('{"observations":0,"rows":[]}');
  expect(await run("check_local_link_health", query)).toBe(
    '{"observations":1,"rows":[{"hops":1,"uptime":"1m3s"}]}',
  );
  expect(command.mock.calls[1]![0]).toContain("[:tostr $v]");
  command.mockResolvedValueOnce("1");
  expect(
    await run("check_local_link_health", { ...query, request: { action: "romon-count" } }),
  ).toBe('{"observations":1}');
  expect(command.mock.calls[2]![0]).toContain('[:typeof ($sample->0)]!="array"');
});

test("structured RoMON ping preserves sub-second times, zero loss and opt-in host columns", async () => {
  const mac = "02:11:22:33:44:55";
  const request = {
    action: "romon-ping",
    mac,
    as_value: true,
    without_paging: true,
    count: 1,
    proplist: ["time", "packet-loss"],
  };
  const query = { request, authorized_network: true };
  command.mockResolvedValueOnce(
    JSON.stringify({ time: "00:00:00.002", "packet-loss": 0, host: mac }),
  );
  expect(await run("check_local_link_health", query)).toBe(
    '[{"time":"00:00:00.002","packet-loss":0}]',
  );
  expect(command.mock.calls[0]![0]).toContain(
    `ping id=${mac} count=1 without-paging as-value proplist=time,packet-loss`,
  );
  expect(command.mock.calls[0]![0]).toContain("[:tostr $x]");
  command.mockResolvedValueOnce(JSON.stringify([{ host: mac, status: "timeout" }]));
  expect(
    await run("check_local_link_health", {
      ...query,
      request: { ...request, proplist: ["host", "status"] },
    }),
  ).toBe(JSON.stringify([{ host: mac, status: "timeout" }]));
  command.mockResolvedValueOnce("null").mockRejectedValueOnce(new Error("private"));
  for (let i = 0; i < 2; i++)
    expect(await run("check_local_link_health", query)).toMatch(/^Error:(?!.*private)/);
  expect(command).toHaveBeenCalledTimes(4);
});

test("RoMON requests the documented default payload when the size column is selected", async () => {
  for (const size of [undefined, 48]) {
    const request = {
      action: "romon-ping",
      mac: "02:11:22:33:44:55",
      count: 1,
      as_value: true,
      proplist: ["size"],
      size,
    };
    command.mockResolvedValueOnce(JSON.stringify({ size: size ?? 32 }));
    expect(await run("check_local_link_health", { authorized_network: true, request })).toBe(
      JSON.stringify([{ size: size ?? 32 }]),
    );
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      `count=1 size=${size ?? 32} as-value proplist=size`,
    );
  }
});

test("invalid link columns and timing fail before interface resolution", async () => {
  const query = (request: Record<string, unknown>) =>
    run("check_local_link_health", { request, authorized_network: true });
  const ppp = { action: "pppoe-count", id: "*3" };
  for (const request of [
    { ...ppp, proplist: ["hops"] },
    { ...ppp, duration: "6s" },
    { action: "romon-count", proplist: ["service"] },
    { action: "romon-ping", mac: "02:11:22:33:44:55", proplist: ["identity"] },
  ])
    await expect(query(request)).rejects.toThrow();
  for (const request of [
    { ...ppp, proplist: ["service", "service"] },
    { ...ppp, duration: "1s", freeze_frame_interval: "2s" },
    { action: "romon-count", freeze_frame_interval: "4s" },
  ])
    expect(await query(request)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});

test("RoMON ping and mesh status use only bounded options for one known peer", async () => {
  const name = "check_local_link_health";
  const mac = "02:11:22:33:44:55";
  const request = { action: "romon-ping", mac, count: 5, interval_ms: 5000, size: 64 };
  const input = { request, authorized_network: true };
  for (const invalid of [{ count: 6 }, { interval_ms: 9 }, { size: 0 }, { hoplimit: 2 }])
    await expect(run(name, { ...input, request: { ...request, ...invalid } })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("sent=5 received=5")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("time=1ms");
  expect(await run(name, input)).toContain("received=5");
  expect(command).toHaveBeenCalledWith(
    expect.stringContaining("count=5 size=64 interval=5000ms"),
    expect.anything(),
    { maxMs: 28000 },
  );
  expect(
    await run(name, { ...input, request: { action: "mesh-status", id: "*A", mac, hoplimit: 2 } }),
  ).toContain("time=1ms");
  expect(command.mock.calls.at(-1)?.[0]).toContain("hoplimit=2 duration=3s");
});

test("Kid Control till is bounded by the router clock and excludes other duration fields", async () => {
  const action = "/ip/kid-control/pause";
  const till = "2026-12-28 00:30:00";
  const input = { action, id: "*A", till, confirm_target: `${action} *A ${till}` };
  expect(await run("pause_routeros_policy", { ...input, minutes: 1 })).toMatch(/^Error/);
  await expect(run("pause_routeros_policy", { ...input, till: "00:30:00" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  for (const clock of ["invalid", "2026-12-27 23:29:59", till]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(clock);
    expect(await run("pause_routeros_policy", input)).toMatch(/^Error/);
  }
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("2026-12-27 23:45:00")
    .mockResolvedValueOnce("");
  expect(await run("pause_routeros_policy", input)).toContain("accepted");
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    '/ip kid-control pause numbers=*A till="2026-12-28 00:30:00"',
  );
});
test("only DNS accepts duration zero to resume blocking", async () => {
  const action = "/ip/dns/adlist/pause";
  const input = { action, duration: "0", confirm_target: `${action} global 0` };
  expect(
    await run("pause_routeros_policy", {
      action: "/ip/kid-control/pause",
      id: "*A",
      duration: "0",
      confirm_target: "/ip/kid-control/pause *A 0",
    }),
  ).toMatch(/^Error/);
  await expect(run("pause_routeros_policy", { ...input, duration: "1h1s" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("").mockResolvedValueOnce("");
  expect(await run("pause_routeros_policy", input)).toContain("resume accepted");
  expect(command.mock.calls[0]?.[0]).toBe("/ip dns adlist pause duration=0");
  expect(
    await run("pause_routeros_policy", {
      ...input,
      duration: "45s",
      confirm_target: `${action} global 45s`,
    }),
  ).toContain("Pause accepted");
  expect(command.mock.calls[1]?.[0]).toBe("/ip dns adlist pause duration=45s");
});

test.each(["/interface/lte/firmware-upgrade", "/interface/ppp-client/firmware-upgrade"])(
  "modem firmware %s separates checking, installation and the exact source",
  async (action) => {
    const name = "run_routeros_hardware_task";
    const input = {
      action,
      id: "*A",
      upgrade: false,
      update_channel: "testing",
      confirm_target: `${action} *A check testing`,
    };
    for (const changed of [
      { upgrade: true, backup_verified: true },
      { update_channel: "stable" },
      { firmware_file: "disk/modem.bin" },
      { hid_test_type: "deep" },
    ])
      expect(await run(name, { ...input, ...changed })).toMatch(/^Error/);
    const file = {
      action,
      id: "*A",
      firmware_file: "disk/modem.bin",
      confirm_target: `${action} *A upgrade disk/modem.bin`,
    };
    expect(await run(name, file)).toMatch(/^Error/);
    for (const firmware_file of [
      "../modem.bin",
      "http://example.org/fw.bin",
      "https://user:pass@example.org/f",
      "https://example.org/f?secret=1",
    ])
      await expect(run(name, { ...file, firmware_file })).rejects.toThrow();
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("installed: 1.2\nlatest: 1.4");
    expect(await run(name, input)).toContain("latest: 1.4");
    expect(command.mock.calls.at(-1)?.[0]).toContain("number=*A upgrade=no update-channel=testing");
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
    expect(await run(name, { ...file, backup_verified: true })).toMatch(/^Error/);
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      "/file print count-only where name=disk/modem.bin",
    );
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(await run(name, { ...file, backup_verified: true })).toContain("accepted");
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      "number=*A upgrade=yes firmware-file=disk/modem.bin",
    );
    command.mockResolvedValueOnce("1");
    expect(
      await run(name, { action, id: "*A", firmware_file: "https://vendor.example/modem.bin" }),
    ).toContain(`${action} *A upgrade https://vendor.example/modem.bin`);
  },
);

test.each(["deep", "abort"])("UPS %s requires a fresh confirmation", async (hid_test_type) => {
  const name = "run_routeros_hardware_task";
  const input = { action: "/system/ups/self-test", id: "*A", hid_test_type };
  expect(await run(name, { ...input, confirm_target: "/system/ups/self-test *A" })).toMatch(
    /^Error/,
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("ok");
  expect(
    await run(name, { ...input, confirm_target: `/system/ups/self-test *A ${hid_test_type}` }),
  ).toContain("accepted");
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    `/system ups self-test number=*A hid-test-type=${hid_test_type}`,
  );
});

test("WiFi association receipts never claim connectivity or expose enrollment data", async () => {
  const { bindings } = await import("../src/tools/operations/coverage");
  const roam = "/interface/wifi/roam";
  const client = "/interface/wifi/wps-client";
  const request = (action: string, extra: Record<string, unknown> = {}) =>
    run("manage_radio_association", {
      action,
      id: "*A",
      mac: "02:11:22:33:44:55",
      confirm_target: `${action} *A 02:11:22:33:44:55`,
      ...(action.endsWith("/wps-client")
        ? { physical_pairing: true, profile: "new", ssid: "lab" }
        : {}),
      as_value: true,
      ...extra,
    });
  for (const opts of [{ without_paging: true }, { freeze_frame_interval: "1s" }]) {
    expect(await request(roam, opts)).toMatch(/^Error/);
    expect(
      await request("/interface/wireless/wps-client", { ...opts, as_value: undefined }),
    ).toMatch(/^Error/);
  }
  expect(await request("/interface/wireless/wps-client")).toMatch(/^Error/);
  for (const freeze_frame_interval of ["15001ms", "20500us"])
    expect(await request(client, { freeze_frame_interval })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  const receipt = JSON.stringify({ submitted: true, association_verified: false });
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
  expect(await request(roam)).toBe(receipt);
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    "/interface wifi roam number=*A addr=02:11:22:33:44:55 as-value",
  );
  expect(bindings(roam, [])[0]?.fields).toEqual(
    expect.arrayContaining(["number", "addr", "as-value"]),
  );
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("passphrase=private");
  expect(await request(client, { freeze_frame_interval: "250ms", without_paging: true })).toBe(
    receipt,
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "proplist=status duration=15s freeze-frame-interval=250ms without-paging as-value",
  );
  const failure = "failure: interface must be running in STA mode";
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error(failure));
  expect(await request(roam)).toContain("running WiFi station");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce(failure);
  expect(await request(roam)).toContain("running WiFi station");
});

test("DPP pairing validates the public bootstrap URI, checks support and hides it in diagnostics", async () => {
  const { generateKeyPairSync } = await import("node:crypto");
  const { redactAuditText, redact } = await import("../src/observability/event");
  const { redactSecrets } = await import("../src/utils/redact-secrets");
  const { bindings } = await import("../src/tools/operations/coverage");
  const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ format: "der", type: "spki" })
    .toString("base64");
  const action = "/interface/wifi/wps-client",
    mac = "02:11:22:33:44:55";
  const uri = `DPP:C:81/1;M:021122334455;K:${key};;`;
  const input = {
    action,
    id: "*A",
    mac,
    ssid: "lab",
    profile: "new",
    physical_pairing: true,
    confirm_target: `${action} *A ${mac}`,
    dpp_uri: uri,
    duration: "1m",
    interval: "250ms",
  };
  const request = (args: Record<string, unknown> = {}) =>
    run("manage_radio_association", { ...input, ...args });
  for (const dpp_uri of [
    "not-a-uri",
    "DPP:K:invalid;;",
    uri.replace("0211", "0011"),
    uri.replace("K:", "M:021122334455;K:"),
    uri.replace("K:", "K:a;K:"),
    uri.slice(0, -1),
    `${uri}\n`,
  ])
    expect(await request({ dpp_uri })).toMatch(/^Error/);
  const old = "/interface/wireless/wps-client";
  expect(await request({ action: old, confirm_target: `${old} *A ${mac}` })).toMatch(/^Error/);
  for (const invalid of [
    { duration: "0s" },
    { duration: "121s" },
    { interval: "19ms" },
    { interval: "5001ms" },
  ])
    await expect(request(invalid)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("self wps-client cmd\nchild ssid arg");
  expect(await request()).toContain("support");
  expect(command).toHaveBeenCalledTimes(2);
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("self wps-client cmd\nchild dpp-uri arg")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("status=processing passphrase=private");
  const result = await request();
  expect(result).toContain("submitted");
  expect(result).not.toContain("private");
  const write = command.mock.calls[3]![0];
  expect(write).toContain(`dpp-uri="${uri}" proplist=status duration=1m interval=250ms`);
  expect(command).toHaveBeenLastCalledWith(write, ctx, { maxMs: 65000 });
  await expect(request({ ssid: "é".repeat(17) })).rejects.toThrow();
  command
    .mockClear()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockRejectedValueOnce(new Error("failure: interface not bound"));
  expect(await request({ dpp_uri: undefined })).toContain("not bound to a radio");
  expect(command).toHaveBeenCalledTimes(3);
  for (const value of [redactSecrets(write), redactAuditText(write), JSON.stringify(redact(input))])
    expect(value).not.toContain(key);
  expect(bindings(action, [])).toContainEqual(
    expect.objectContaining({
      tool: "manage_radio_association",
      fields: expect.arrayContaining([
        "dpp-uri",
        "number",
        "duration",
        "interval",
        "as-value",
        "freeze-frame-interval",
        "without-paging",
      ]),
    }),
  );
});

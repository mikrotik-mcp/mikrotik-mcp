import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { bindings } from "../src/tools/operations/coverage";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => command.mockReset());

test("GPS monitor projects fields before transport and keeps false and zero", async () => {
  const input = { proplist: ["valid", "satellites", "valid"], as_value: true };
  command.mockResolvedValueOnce('{"valid":false,"satellites":0,"latitude":"private"}');
  expect(JSON.parse(z.string().parse(await run("get_system_gps", input)))).toEqual({
    valid: false,
    satellites: 0,
  });
  expect(command.mock.calls[0]![0]).toContain(
    "[/system gps monitor once as-value proplist=valid,satellites]",
  );
  command.mockResolvedValueOnce("[]");
  expect(await run("get_system_gps", { as_value: true, proplist: ["horizontal-dilution"] })).toBe(
    "{}",
  );
  command.mockResolvedValueOnce("enabled: no");
  expect(await run("get_system_gps", { view: "settings" })).toBe("enabled: no");
  command.mockResolvedValueOnce("valid: no");
  expect(await run("get_system_gps", { proplist: ["valid"] })).toBe("valid: no");
  expect(await run("get_system_gps", { ...input, view: "settings" })).toContain("Error:");
  await expect(run("get_system_gps", { proplist: ["valid;:put"] })).rejects.toThrow();
  expect(command).toHaveBeenCalledTimes(4);
});

test("GPS preserves the comma in a BG77 command and omits the sequence from public reads and logs", async () => {
  const { auditArguments, redactAuditText } = await import("../src/observability/event");
  const input = {
    init_string: ['AT+QGPSCFG="priority",0', "AT+QGPS=1"],
    channel: 4294967295,
    init_channel: 4294967294,
  };
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("true\r\n")
    .mockResolvedValueOnce("enabled: no");
  expect(await run("update_system_gps", input)).toContain("enabled: no");
  const [write, check, read] = command.mock.calls.map(([c]) => c);
  expect(write).toContain(
    String.raw`init-string="\"AT+QGPSCFG=\\\"priority\\\",0\",\"AT+QGPS=1\""`,
  );
  expect(write).toContain("channel=4294967295 init-channel=4294967294");
  expect(check).toContain("[:len $seq]=2");
  expect(read).toContain("/system gps print as-value");
  expect(read).not.toContain("init-string");
  expect(JSON.stringify(auditArguments("update_system_gps", input, false))).not.toContain("QGPS");
  for (const cmd of [write, check]) expect(redactAuditText(cmd!)).not.toContain("QGPS");
  command.mockResolvedValueOnce("enabled: no").mockResolvedValueOnce("valid: no");
  expect(await run("get_system_gps")).toContain("valid: no");
  expect(command.mock.calls[3]![0]).toBe(read);
});

test("GPS verifies the complete ordered list including explicit clears", async () => {
  for (const init_string of ["AT^WPDST=1,AT^WPDGP", "", []]) {
    command.mockClear().mockResolvedValueOnce("").mockResolvedValueOnce("false");
    expect(await run("update_system_gps", { init_string })).toContain("Cannot verify");
    expect(command.mock.calls[0]![0]).toContain(
      typeof init_string === "string" && init_string
        ? String.raw`init-string="\"AT^WPDST=1\",\"AT^WPDGP\""`
        : 'init-string=""',
    );
    expect(command).toHaveBeenCalledTimes(2);
  }
  for (const input of [
    { channel: 4294967296 },
    { init_channel: 4294967296 },
    { init_string: ["AT+QGPS=1", "ATZ"] },
    { init_string: 'AT+QGPSCFG="gnssconfig",6' },
    { init_string: "AT+QGPSEND\r\nATZ" },
  ])
    await expect(run("update_system_gps", input)).rejects.toThrow();
  expect(command).toHaveBeenCalledTimes(2);
});

test("GPS checks the exact set menu before changing any fields and verifies antenna selection", async () => {
  const input = { gps_antenna_select: "external", enabled: false };
  const supported = "self set cmd\nchild gps-antenna-select arg";
  command.mockResolvedValueOnce("self set cmd\nchild enabled arg");
  expect(await run("update_system_gps", input)).toContain("No settings changed");
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0]![0]).toContain("path=system,gps,set");
  command
    .mockResolvedValueOnce(supported)
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("internal");
  expect(await run("update_system_gps", input)).toContain("Cannot verify");
  expect(command.mock.calls[2]![0]).toBe("/system gps set enabled=no gps-antenna-select=external");
  command
    .mockResolvedValueOnce(supported)
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("external")
    .mockResolvedValueOnce("gps-antenna-select: external");
  expect(await run("update_system_gps", input)).toContain("gps-antenna-select: external");
});

test("GPS edit and set map init-string to the protected writer", async () => {
  for (const operation of ["edit", "set"]) {
    const info = JSON.parse(
      z.string().parse(
        await run("describe_routeros_fields", {
          menu: "/system/gps",
          operation,
          field: "init-string",
        }),
      ),
    );
    expect(info.edit.tool).toBe("update_system_gps");
    expect(info.fields).toMatchObject([
      { name: "init-string", input_key: "init_string", sensitive: true },
    ]);
  }
});

test.each(["connect", "disconnect", "subscribe", "unsubscribe"])(
  "MQTT %s uses an existing broker and one exact topic when required",
  async (action) => {
    const topic = action.endsWith("subscribe") ? "lab/sensor" : undefined;
    const qos = action === "subscribe" ? 0 : undefined;
    const input = {
      action,
      broker: "lab",
      topic,
      qos,
      confirm_target: [action, "lab", topic].filter(Boolean).join(" "),
    };
    await expect(run("manage_iot_mqtt_session", { ...input, topic: "#" })).rejects.toThrow();
    expect(await run("manage_iot_mqtt_session", { ...input, broker: "other" })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(await run("manage_iot_mqtt_session", input)).toContain("accepted");
    expect(command.mock.calls[1]?.[0]).toBe(
      `/iot mqtt ${action} broker=lab${topic ? " topic=lab/sensor" : ""}${qos === 0 ? " qos=0" : ""}`,
    );
  },
);

test.each(["connect", "disconnect", "read", "write", "write-no-resp", "subscribe", "unsubscribe"])(
  "Bluetooth %s scopes every operation to a configured target",
  async (action) => {
    const uuid = action.endsWith("connect") ? undefined : "2A19";
    const type = action.endsWith("subscribe") ? "notification" : undefined;
    const data_hex = action.startsWith("write") ? "00" : undefined;
    const input = {
      action,
      peripheral: "sensor",
      uuid,
      type,
      data_hex,
      confirm_target: [action, "sensor", uuid].filter(Boolean).join(" "),
    };
    if (data_hex) expect(await run("manage_bluetooth_peripheral", input)).toMatch(/^Error/);
    expect(await run("manage_bluetooth_peripheral", { ...input, peripheral: "other" })).toMatch(
      /^Error/,
    );
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("private");
    const result = await run("manage_bluetooth_peripheral", { ...input, confirm_write: true });
    expect(result).toContain(action === "read" ? "untrusted_value" : "accepted");
    expect(command.mock.calls[1]?.[0]).toBe(
      `/iot bluetooth connections ${action} pdev=sensor${uuid ? " uuid=2A19" : ""}${type ? " type=notification" : ""}${data_hex ? " data-hex=00" : ""}`,
    );
    const { auditArguments, auditOutput } = await import("../src/observability/event");
    expect(auditOutput("manage_bluetooth_peripheral", input, "private", false)).not.toContain(
      "private",
    );
    if (data_hex)
      expect(
        JSON.stringify(auditArguments("manage_bluetooth_peripheral", input, false)),
      ).not.toContain("00");
  },
);

test.each(["write", "write-no-resp"])(
  "Bluetooth %s accepts exactly one bounded payload and redacts it",
  async (action) => {
    const name = "manage_bluetooth_peripheral";
    const input = {
      action,
      peripheral: "sensor",
      uuid: "FF01",
      confirm_target: `${action} sensor FF01`,
      confirm_write: true,
    };
    for (const bad of [{}, { data_bytes: [0], data_str: "x" }, { data_hex: "00", data_bytes: [0] }])
      expect(await run(name, { ...input, ...bad })).toMatch(/^Error/);
    for (const bad of [
      { data_bytes: [] },
      { data_bytes: [-1] },
      { data_bytes: [256] },
      { data_bytes: [1.5] },
      { data_bytes: Array.from({ length: 21 }, () => 0) },
      { data_str: "" },
      { data_str: "آ".repeat(11) },
      { data_str: "\uD800" },
    ])
      await expect(run(name, { ...input, ...bad })).rejects.toThrow();
    expect(
      await run(name, {
        ...input,
        action: "read",
        confirm_target: "read sensor FF01",
        data_str: "x",
      }),
    ).toMatch(/^Error/);
    expect(await run(name, { ...input, data_str: "x", confirm_write: false })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    const { auditArguments, REDACTED } = await import("../src/observability/event");
    const { redactSecrets } = await import("../src/utils/redact-secrets");
    for (const [key, value, wire] of [
      ["data_hex", "00F1", "00F1"],
      ["data_bytes", [0, 128, 255], "0,128,255"],
      ["data_str", "آ".repeat(10), `"${"آ".repeat(10)}"`],
      ["data_str", 'a "$b"', '"a \\"\\$b\\""'],
    ] as const) {
      const args = { ...input, [key]: value };
      command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
      expect(await run(name, args)).toContain("accepted");
      const cmd = command.mock.calls.at(-1)![0];
      const prefix = `/iot bluetooth connections ${action} pdev=sensor uuid=FF01 ${key.replace("_", "-")}=`;
      expect(cmd).toBe(prefix + wire);
      expect(redactSecrets(cmd)).toBe(`${prefix}"***"`);
      expect(auditArguments(name, args, false)).toEqual({ ...args, [key]: REDACTED });
      expect(auditArguments("invoke_tool", { name, arguments: args }, true)).toEqual({
        name,
        arguments: { ...args, [key]: REDACTED },
      });
    }
  },
);

test.each(["tcp", "rtu"])(
  "Modbus %s restricts reads to known holding registers",
  async (transport) => {
    const tcp = transport === "tcp";
    const input = {
      transport,
      unit: 1,
      register: 8192,
      count: 1,
      ip: tcp ? "192.0.2.1" : undefined,
      confirm_target: tcp ? "tcp 192.0.2.1 1 8192 1" : "rtu 1 8192 1",
    };
    expect(
      await run("read_modbus_holding_registers", { ...input, register: 65535, count: 2 }),
    ).toMatch(/^Error/);
    await expect(run("read_modbus_holding_registers", { ...input, unit: 0 })).rejects.toThrow();
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("values: 23");
    expect(await run("read_modbus_holding_registers", input)).toContain("23");
    expect(command.mock.calls[0]?.[0]).toBe(
      tcp
        ? "/iot modbus read-holding-registers ip=192.0.2.1 port=502 slave-id=1 reg-addr=8192 num-regs=1 once"
        : "/iot modbus transceive address=1 function=3 data=20000001",
    );
  },
);

test("Modbus confirms custom TCP ports and keeps timing parameters on the right transport", async () => {
  const name = "read_modbus_holding_registers";
  const tcp = {
    transport: "tcp",
    ip: "192.0.2.1",
    unit: 1,
    register: 1,
    count: 2,
    port: 1502,
    timeout_ms: 10000,
    confirm_target: "tcp 192.0.2.1:1502 1 1 2",
  };
  const rtu = {
    transport: "rtu",
    unit: 1,
    register: 1,
    count: 2,
    rx_switch_offset_us: -101,
    confirm_target: "rtu 1 1 2",
  };
  expect(await run(name, { ...tcp, confirm_target: "tcp 192.0.2.1 1 1 2" })).toMatch(/^Error/);
  expect(await run(name, { ...tcp, rx_switch_offset_us: 0 })).toMatch(/^Error/);
  expect(await run(name, { ...rtu, timeout_ms: 1000 })).toMatch(/^Error/);
  await expect(run(name, { ...tcp, timeout_ms: 10001 })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValue("values: 23,24");
  expect(await run(name, tcp)).toContain("23,24");
  expect(command).toHaveBeenCalledWith(
    "/iot modbus read-holding-registers ip=192.0.2.1 port=1502 timeout=10000 slave-id=1 reg-addr=1 num-regs=2 once",
    expect.anything(),
    { maxMs: 12000 },
  );
  expect(await run(name, rtu)).toContain("23,24");
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    "/iot modbus transceive address=1 function=3 data=00010002 rx-switch-offset=-101",
  );
});

const modbus = "read_modbus_holding_registers";
const rtuRead = { transport: "rtu", unit: 1, confirm_target: "rtu 1 8192 1" };
test("RTU byte lists and hex words address the same confirmed holding register", async () => {
  expect(bindings("/iot/modbus/transceive", [])).toContainEqual(
    expect.objectContaining({
      tool: modbus,
      fields: expect.arrayContaining(["values", "data", "function", "as-value"]),
    }),
  );
  command.mockResolvedValue("address: 1\r\n function: 3\r\n values: 0\r\n status: ok");
  expect(await run(modbus, { ...rtuRead, function: 3, values: [32, 0, 0, 1] })).toContain(
    "values: 0",
  );
  expect(command.mock.calls[0]![0]).toBe(
    "/iot modbus transceive address=1 function=3 values=32,0,0,1",
  );
  expect(await run(modbus, { ...rtuRead, data: "20000001", register: 8192, count: 1 })).toContain(
    "values: 0",
  );
  expect(command.mock.calls[1]![0]).toBe(
    "/iot modbus transceive address=1 function=3 data=20000001",
  );
  await run(modbus, { ...rtuRead, data: "ffff0001", confirm_target: "rtu 1 65535 1" });
  expect(command.mock.calls[2]![0]).toContain("data=FFFF0001");
});
test("reject malformed bytes, mismatched targets and invalid ranges before I/O", async () => {
  const values = [32, 0, 0, 1];
  for (const change of [
    { values: [0, 1] },
    { values: [256, 0, 0, 1] },
    { values: [-1, 0, 0, 1] },
    { values: [1.2, 0, 0, 1] },
    { data: "2000zz01" },
    { function: 6, values },
  ])
    await expect(run(modbus, { ...rtuRead, ...change })).rejects.toThrow();
  for (const change of [
    {},
    { register: 8192 },
    { count: 1 },
    { values, data: "20000001" },
    { values, register: 0 },
    { values, count: 2 },
    { values: [32, 0, 0, 0], confirm_target: "rtu 1 8192 0" },
    { values: [32, 0, 0, 9], confirm_target: "rtu 1 8192 9" },
    { data: "ffff0002", confirm_target: "rtu 1 65535 2" },
    { data: "00010001" },
    { values, transport: "tcp", ip: "192.0.2.1", confirm_target: "tcp 192.0.2.1 1 8192 1" },
  ])
    expect(await run(modbus, { ...rtuRead, ...change })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});
test("preserve all eight registers and status despite RouterOS column padding", async () => {
  const words = [0, 255, 256, 32767, 32768, 65280, 65534, 65535];
  const rows = [
    "address: 1",
    "function: 3",
    "data: 010310000000FF01007FFF8000FF00FFFEFFFF",
    "values: 0",
    ...words.slice(1).map((n) => `        ${n}`),
    "time: 2026-01-02 03:04:05",
    "status: ok",
  ];
  const raw = rows.map((s) => s.padEnd(55)).join("\r\n");
  expect(raw.length).toBeGreaterThan(512);
  command.mockResolvedValueOnce(raw);
  const out = await run(modbus, {
    ...rtuRead,
    values: [32, 0, 0, 8],
    confirm_target: "rtu 1 8192 8",
  });
  expect(out).toContain("65535");
  expect(out).toContain("status: ok");
  for (const bad of [
    "values: 0,1",
    "values: 1\r\nvalues: 2",
    "values: 65536",
    "values: -1",
    "values: 1\nstatus: timeout",
    "values: 1\naddress: 2",
    "values: 1\nfunction: 131",
    "status: ok",
    "values: 1\nstatus=error",
  ]) {
    command.mockResolvedValueOnce(bad);
    expect(await run(modbus, { ...rtuRead, values: [32, 0, 0, 1] })).toMatch(/^Error:/);
  }
});
test("structured Modbus samples validate the response before returning public fields", async () => {
  const input = { ...rtuRead, data: "20000001", as_value: true };
  const sample = { address: 1, function: 3, status: "ok", values: [0], data: "0103020000" };
  command.mockResolvedValueOnce(JSON.stringify({ ...sample, other: "omitted" }));
  expect(JSON.parse(z.string().parse(await run(modbus, input)))).toEqual(sample);
  expect(command.mock.calls[0]![0]).toContain("function=3 data=20000001 as-value]");
  for (const bad of [
    { address: 2 },
    { function: 131 },
    { status: "timeout" },
    { values: [] },
    { values: [null] },
    { values: [0, 1] },
    { values: [65536] },
  ]) {
    command.mockResolvedValueOnce(JSON.stringify({ ...sample, ...bad }));
    expect(await run(modbus, input)).toMatch(/^Error:/);
  }
  command.mockResolvedValueOnce('{"values":[65535]}');
  expect(
    await run(modbus, {
      transport: "tcp",
      ip: "192.0.2.1",
      unit: 1,
      register: 0,
      count: 1,
      confirm_target: "tcp 192.0.2.1 1 0 1",
      as_value: true,
    }),
  ).toBe('{"values":[65535]}');
  expect(command.mock.calls.at(-1)![0]).toContain("num-regs=1 once as-value]");
});

test("Bluetooth decoding projects numeric values only and omits the original advertisement from audit", async () => {
  const name = "decode_bluetooth_sensor_sample";
  const input = { data_hex: "020106" };
  await expect(run(name, { data_hex: "123" })).rejects.toThrow();
  await expect(run(name, { data_hex: "00;:put" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce(
      "type:eddystone-tlm\r\nbattery-voltage:3000\r\nuuid:device\ntemperature:-3500\npacket-count:private\nuptime:107",
    )
    .mockResolvedValueOnce("failure: sample 020106");
  expect(await run(name, input)).toBe("temperature=-3.5\nbattery-voltage=3\nuptime=10.7");
  expect(command.mock.calls[0]?.[0]).toContain("[/iot bluetooth decode-ad data=020106 as-value]");
  expect(await run(name, input)).not.toContain("020106");
  const { auditArguments, auditOutput } = await import("../src/observability/event");
  expect(JSON.stringify(auditArguments(name, input, false))).not.toContain(input.data_hex);
  expect(auditOutput(name, input, input.data_hex, true)).not.toContain(input.data_hex);
});

test("MikroTik samples require a tag key for encrypted readings and keep the sample and key private", async () => {
  const name = "decode_bluetooth_sensor_sample";
  const data_hex = "02010615ff4f090101f147000000000000f0176b042a02405e";
  const mtik_key = "aB".repeat(16);
  for (const key of [mtik_key.slice(1), `${mtik_key}0`, "z".repeat(32)])
    await expect(run(name, { data_hex, mtik_key: key })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("type:mikrotik\nencrypted:true\ntemperature:0\nbattery:0")
    .mockResolvedValueOnce("type:mikrotik\nbattery:0")
    .mockResolvedValueOnce(
      "type:mikrotik\nencrypted:true\ntemperature:23937\nbattery:94\nacc-x:-101\nacc-z:0\nuptime:123",
    )
    .mockRejectedValueOnce(new Error(mtik_key));
  expect(await run(name, { data_hex })).toMatch(/^Error: .*mtik_key/);
  expect(await run(name, { data_hex })).toMatch(/^Error:/);
  const input = { data_hex, mtik_key };
  expect(await run(name, input)).toBe(
    "temperature=23.937\nbattery=94\nacc-x=-0.101\nacc-z=0\nuptime=123",
  );
  const cmd = command.mock.calls.at(-1)![0];
  expect(cmd).toContain(`decode-ad data=${data_hex} key=${mtik_key} as-value]`);
  expect(cmd).toContain('($sample->"encrypted")');
  expect(await run(name, input)).toBe("Error: Sample could not be decoded.");
  const { auditArguments } = await import("../src/observability/event");
  const { redactSecrets } = await import("../src/utils/redact-secrets");
  for (const s of [JSON.stringify(auditArguments(name, input, false)), redactSecrets(cmd)]) {
    expect(s).not.toContain(mtik_key);
    expect(s).not.toContain(data_hex);
  }
});

test("LoRa bench transmission uses a fixed marker and no retries", async () => {
  const name = "test_lora_lab_transmitter",
    input = {
      device_id: 0,
      frequency_hz: 868500000,
      confirm_shielded_bench: true,
      confirm_channel: "0 868500000",
    };
  expect(await run(name, { ...input, device_id: 1 })).toMatch(/^Error/);
  await expect(run(name, { ...input, confirm_shielded_bench: false })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("2")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("failure: unsupported");
  expect(await run(name, input)).toMatch(/^Error/);
  expect(await run(name, { ...input, payload: "override" })).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(3);
  expect(command.mock.calls[2]?.[0]).toBe(
    "/iot lora send device-id=0 frequency=868500000 power=0 modulation=MOD_LORA spread-factor=SF7 bandwidth=125kHz payload=4D4350",
  );
});

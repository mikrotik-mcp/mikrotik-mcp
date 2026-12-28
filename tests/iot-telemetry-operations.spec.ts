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
    rx_switch_offset_us: 0,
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
    "/iot modbus transceive address=1 function=3 data=00010002 rx-switch-offset=0",
  );
});

test("Bluetooth decoding projects numeric values only and omits the original advertisement from audit", async () => {
  const name = "decode_bluetooth_sensor_sample";
  const input = { data_hex: "020106" };
  await expect(run(name, { data_hex: "123" })).rejects.toThrow();
  await expect(run(name, { data_hex: "00;:put" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("battery=80\r\nuuid=device\ntemperature=-3.5\npacket-count=private")
    .mockResolvedValueOnce("failure: sample 020106");
  expect(await run(name, input)).toBe("battery=80\ntemperature=-3.5");
  expect(command.mock.calls[0]?.[0]).toContain("[/iot bluetooth decode-ad data=020106 as-value]");
  expect(await run(name, input)).not.toContain("020106");
  const { auditArguments, auditOutput } = await import("../src/observability/event");
  expect(JSON.stringify(auditArguments(name, input, false))).not.toContain(input.data_hex);
  expect(auditOutput(name, input, input.data_hex, true)).not.toContain(input.data_hex);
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

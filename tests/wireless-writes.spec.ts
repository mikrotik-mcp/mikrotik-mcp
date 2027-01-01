import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { wirelessTools } from "../src/tools/wireless";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "wifi", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = wirelessTools.find((entry) => entry.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => {
  command.mockReset();
});

test.each([true, false])(
  "assigns an existing profile and verifies it, modern=%s",
  async (modern) => {
    if (!modern)
      command
        .mockResolvedValueOnce("bad command name wifi")
        .mockResolvedValueOnce("bad command name wifiwave2");
    command.mockResolvedValue("1");
    const result = await run("set_wireless_security_profile", {
      interface_name: "wifi1",
      security_profile: "guest wifi",
    });
    expect(result).toContain("verified");
    const path = modern ? "/interface wifi" : "/interface wireless";
    const field = modern ? "security" : "security-profile";
    expect(command.mock.calls.at(-2)?.[0]).toBe(
      `${path} set [find name=wifi1] ${field}="guest wifi"`,
    );
    expect(command.mock.calls.at(-1)?.[0]).toContain(`and ${field}="guest wifi"`);
  },
);
test("assignment fails closed on a missing profile or failed readback", async () => {
  const input = { interface_name: "wifi1", security_profile: "guest" };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await run("set_wireless_security_profile", input)).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(2);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(await run("set_wireless_security_profile", input)).toContain("not confirmed");
});

test.each([true, false])(
  "creates a named PSK profile and verifies it, modern=%s",
  async (modern) => {
    if (!modern)
      command
        .mockResolvedValueOnce("bad command name wifi")
        .mockResolvedValueOnce("bad command name wifiwave2");
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    const result = await run("create_wireless_security_profile", {
      name: "guest wifi",
      passphrase: "random sample",
    });
    expect(result).toContain("created");
    expect(result).not.toContain("random sample");
    expect(command.mock.calls.at(-2)?.[0]).toContain(
      modern
        ? 'wifi security add name="guest wifi" authentication-types=wpa2-psk passphrase="random sample"'
        : 'wireless security-profiles add name="guest wifi" authentication-types=wpa2-psk mode=dynamic-keys wpa2-pre-shared-key="random sample"',
    );
  },
);
test("rejects duplicate names, unsupported authentication and short secrets before writing", async () => {
  const input = { name: "guest", passphrase: "random sample" };
  await expect(
    run("create_wireless_security_profile", { ...input, passphrase: "short" }),
  ).rejects.toThrow();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await run("create_wireless_security_profile", input)).toContain("already used");
  command
    .mockResolvedValueOnce("bad command name wifi")
    .mockResolvedValueOnce("bad command name wifiwave2")
    .mockResolvedValueOnce("1");
  expect(
    await run("create_wireless_security_profile", { ...input, authentication: "wpa3-psk" }),
  ).toContain("Legacy");
  expect(command.mock.calls.every(([cmd]) => !cmd.includes(" add"))).toBe(true);
});
test("never echoes a secret in a RouterOS error", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("failure: random sample");
  const result = await run("create_wireless_security_profile", {
    name: "office",
    passphrase: "random sample",
  });
  expect(result).toContain("Error:");
  expect(result).not.toContain("random sample");
});

const enterprise = { driver: "wifi", name: "corp", authentication: "wpa2-eap" };
const profile = (input: Record<string, unknown>) =>
  run("create_wireless_security_profile", { ...enterprise, ...input });
test("modern EAP station verifies the server certificate setting and never queries a password", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1");
  const result = await profile({
    eap_methods: "peap,ttls",
    eap_username: "student",
    eap_anonymous_identity: "anonymous",
    eap_password: "lab secret",
    disabled: true,
  });
  expect(result).toContain("created");
  expect(result).not.toContain("lab secret");
  const cmds = command.mock.calls.map(([c]) => c);
  expect(cmds[1]).toBe("/interface wifi security print count-only where name=corp");
  expect(cmds[2]).toContain("eap-certificate-mode=verify-certificate");
  expect(cmds[2]).toContain('eap-password="lab secret"');
  expect(cmds[2]).not.toContain("passphrase");
  expect(cmds[3]).toBe(
    "/interface wifi security print count-only where name=corp and authentication-types=wpa2-eap and eap-certificate-mode=verify-certificate",
  );
});
test.each([
  [{ authentication: "owe", owe_transition_interface: "auto" }, "owe-transition-interface=auto"],
  [{ eap_accounting: false }, "eap-accounting=no"],
  [
    { driver: "wireless", eap_methods: "passthrough", radius_eap_accounting: true },
    "radius-eap-accounting=yes",
  ],
  [
    { driver: "wireless", eap_methods: "eap-tls", tls_mode: "verify-certificate-with-crl" },
    "tls-mode=verify-certificate-with-crl",
  ],
] as const)("checks saved profile after applying %o", async (input, expected) => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(await profile(input)).toContain("not confirmed");
  expect(command.mock.calls[2]?.[0]).toContain(expected);
  expect(command.mock.calls[2]?.[0]).not.toContain("pre-shared-key");
  if ("tls_mode" in input) expect(command.mock.calls[3]?.[0]).toContain(expected);
});
test("invalid security combinations fail before creation", async () => {
  command.mockResolvedValue("1");
  for (const input of [
    { authentication: "wpa2-psk" },
    { passphrase: "not a PSK" },
    { eap_password: "example" },
    { eap_methods: "tls", eap_username: "lab", eap_password: "example" },
    { authentication: "owe", eap_username: "lab" },
    { eap_methods: "passthrough" },
    { radius_eap_accounting: false },
    { driver: "wireless", eap_methods: "tls" },
    { driver: "wireless", eap_username: "lab" },
    { driver: "wireless", tls_mode: "verify-certificate" },
    { driver: "wireless", group_key_update: "29s" },
    { driver: "wireless", group_key_update: "1d1s" },
    { driver: "wireless", group_key_update: "30.5s" },
    { driver: "wireless", authentication: "wpa3-eap" },
    { driver: "wireless", mschapv2_password: "example" },
  ])
    expect(await profile(input)).toMatch(/^Error:/);
  await expect(profile({ eap_certificate_mode: "dont-verify-certificate" })).rejects.toThrow();
  await expect(profile({ driver: "wireless", radius_mac_caching: "1.5s" })).rejects.toThrow();
  await expect(profile({ driver: "wireless", interim_update: "4294967296s" })).rejects.toThrow();
  expect(command.mock.calls.every(([c]) => !c.includes(" add "))).toBe(true);
});
test.each([
  { eap_username: "lab", eap_methods: "peap", eap_password: "test secret" },
  {
    driver: "wireless",
    eap_methods: "peap",
    mschapv2_username: "lab",
    mschapv2_password: "test secret",
  },
])("never returns station credentials in device errors", async (input) => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("failure: test secret");
  const result = await profile(input);
  expect(result).toContain("Error:");
  expect(result).not.toContain("test secret");
  expect(command.mock.calls.at(-1)?.[0]).toContain('password="test secret"');
});

test("removes a profile only after checking both modern reference types", async () => {
  for (const value of ["1", "1", "0", "0", "", "0"]) command.mockResolvedValueOnce(value);
  expect(await run("remove_wireless_security_profile", { name: "guest wifi" })).toContain(
    "removed",
  );
  expect(command.mock.calls.at(-2)?.[0]).toBe(
    '/interface wifi security remove [find name="guest wifi"]',
  );
});
test.each(["1", "failure: no permission"])(
  "refuses removal when the configuration reference check returns %s",
  async (value) => {
    for (const reply of ["1", "1", "0", value]) command.mockResolvedValueOnce(reply);
    expect(await run("remove_wireless_security_profile", { name: "guest" })).toContain("Error:");
    expect(command.mock.calls.some(([cmd]) => cmd.includes(" remove"))).toBe(false);
  },
);

test("lists only selected access fields on modern Wi-Fi with stable IDs", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce(".id=*AA;action=reject");
  expect(
    await run("list_wireless_access_list", { mac: "aa:bb:cc:dd:ee:ff", interface: "wifi1" }),
  ).toContain("*AA");
  const cmd = command.mock.calls[1]![0];
  expect(cmd).toContain(
    "/interface wifi access-list print as-value proplist=action,interface,mac-address,disabled,signal-range,comment",
  );
  expect(cmd).toContain("where mac-address=AA:BB:CC:DD:EE:FF and interface=wifi1");
});
test("access rules distinguish spaces from dashes in existing interface names", async () => {
  const rows = new Map([
    ['"wifi lab"', ".id=*1;interface=wifi lab;action=accept"],
    ["wifi-lab", ".id=*2;interface=wifi-lab;action=reject"],
  ]);
  command.mockImplementation(async (cmd) => {
    if (cmd.endsWith("print count-only")) return "2";
    const filter = cmd.split(" where interface=")[1]?.slice(0, -1);
    return rows.get(filter) ?? "";
  });
  const name = "list_wireless_access_list";
  expect(await run(name, { interface: "wifi lab" })).toBe(rows.get('"wifi lab"'));
  expect(await run(name, { interface: "wifi-lab" })).toBe(rows.get("wifi-lab"));
  expect(await run(name, { interface: "wifi  lab" })).toContain("No matching");
  await expect(run(name, { interface: "wifi\nlab" })).rejects.toThrow();
});

test("legacy access rules use authentication and forwarding", async () => {
  command
    .mockResolvedValueOnce("bad command name wifi")
    .mockResolvedValueOnce("bad command name wifiwave2")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("");
  expect(await run("list_wireless_access_list")).toContain("No matching");
  expect(command.mock.calls.at(-1)?.[0]).toContain("proplist=authentication,forwarding");
});

test.each([true, false])("creates an exact MAC access rule, modern=%s", async (modern) => {
  if (!modern)
    command
      .mockResolvedValueOnce("bad command name wifi")
      .mockResolvedValueOnce("bad command name wifiwave2");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F");
  expect(
    await run("create_wireless_access_list", {
      mac: "aa:bb:cc:dd:ee:ff",
      action: "reject",
      comment: "Guest rule",
    }),
  ).toContain("*F");
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    modern ? 'comment="Guest rule" action=reject]' : 'comment="Guest rule" authentication=no]',
  );
});
test("rejects malformed MACs before issuing a command", async () => {
  await expect(
    run("create_wireless_access_list", { mac: "aa;invalid", action: "reject" }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test("removes by stable access ID and checks it disappeared", async () => {
  await expect(run("remove_wireless_access_list_entry", { entry_id: "1" })).rejects.toThrow();
  for (const value of ["1", "1", "", "0"]) command.mockResolvedValueOnce(value);
  expect(await run("remove_wireless_access_list_entry", { entry_id: "*A" })).toContain("removed");
  expect(command.mock.calls[2]?.[0]).toBe("/interface wifi access-list remove numbers=*A");
});

test("modern creation preserves false, zero, custom interface lists and masks returned credentials", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce('security.passphrase="hidden" nv2-sync-secret=second');
  const response = await run("create_wireless_interface", {
    name: "guest",
    master_interface: "wifi1",
    mode: "ap-bridge",
    band: "6ghz-be",
    channel_width: "20/40/80/160/320mhz",
    configuration_manager: "capsman-or-local",
    datapath_interface_list: "Clients",
    datapath_client_isolation: false,
    security_ft_mobility_domain: 0,
    channel_preamble_puncturing: false,
    datapath_traffic_processing: "on-capsman-secure",
  });
  expect(command.mock.calls[1]?.[0]).toBe("/interface list print count-only where name=Clients");
  const add = command.mock.calls[2]?.[0];
  for (const part of [
    "configuration.mode=ap",
    "channel.band=6ghz-be",
    "channel.width=20/40/80/160/320mhz",
    "configuration.manager=capsman-or-local",
    "datapath.interface-list=Clients",
    "datapath.client-isolation=no",
    "security.ft-mobility-domain=0",
    "channel.preamble-puncturing=no",
    "datapath.traffic-processing=on-capsman-secure",
  ])
    expect(add).toContain(part);
  expect(response).not.toMatch(/hidden|second/);
});
test.each(["wifi", "wifiwave2"])(
  "Check the exact OpenFlow switch before creating a %s interface",
  async (driver) => {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
    expect(
      await run("create_wireless_interface", {
        driver,
        name: "guest",
        master_interface: "wifi1",
        datapath_openflow_switch: "sw60",
      }),
    ).toContain("exact existing name for openflow-switch");
    expect(command.mock.calls.at(-1)?.[0]).toBe("/openflow print count-only where name=sw60");
  },
);
test("modern updates and unsets use the same dotted properties", async () => {
  command.mockResolvedValue("1");
  await run("update_wireless_interface", {
    name: "wifi1",
    mode: "meshpoint",
    distance: 2.5,
    steering_2g_probe_delay: false,
    unset: [
      "ssid",
      "channel-width",
      "steering_profile",
      "security_ft_mobility_domain",
      "datapath_bridge",
    ],
  });
  const set = command.mock.calls[2]?.[0];
  expect(set).toContain("configuration.mode=meshpoint");
  expect(set).toContain("configuration.distance=2.5");
  expect(set).toContain("steering.2g-probe-delay=no");
  expect(set).toContain(
    "!configuration.ssid !channel.width !steering !security.ft-mobility-domain !datapath.bridge",
  );
});
test("Wi-Fi clears comments with an empty value and restores the ARP timeout explicitly", async () => {
  command.mockResolvedValue("1");
  const target = { driver: "wifi", name: "wifi1" };
  expect(await run("update_wireless_interface", { ...target, unset: ["arp-timeout"] })).toContain(
    "arp_timeout=auto",
  );
  await run("update_wireless_interface", { ...target, arp_timeout: "auto", unset: ["comment"] });
  const writes = command.mock.calls.filter(([cmd]) => cmd.includes(" set "));
  expect(writes).toHaveLength(1);
  expect(writes[0]?.[0]).toContain('arp-timeout=auto comment=""');
});
test("legacy wireless can explicitly refuse WEP shared-key associations", async () => {
  const request = { driver: "wireless", name: "wlan1", allow_sharedkey: true };
  for (const tool of ["create_wireless_interface", "update_wireless_interface"])
    await expect(run(tool, request)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValue("1");
  await run("update_wireless_interface", { ...request, allow_sharedkey: false });
  expect(command.mock.calls[2]?.[0]).toContain("allow-sharedkey=no");
});
test("explicit legacy selection on mixed devices uses a parent even without a radio label", async () => {
  command.mockResolvedValue("1");
  await run("create_wireless_interface", {
    name: "guest",
    driver: "wireless",
    master_interface: "wlan1",
    basic_rates_a_g: "6Mbps,12Mbps",
    allow_sharedkey: false,
    tx_chains: "0,1",
    skip_dfs_channels: "all",
    default_forwarding: false,
  });
  expect(command.mock.calls[0]?.[0]).toBe("/interface wireless print count-only");
  expect(command.mock.calls[1]?.[0]).toContain("where name=wlan1 and (wireless-protocol=802.11");
  const add = command.mock.calls[2]?.[0];
  for (const part of [
    "master-interface=wlan1",
    "basic-rates-a/g=6Mbps,12Mbps",
    "allow-sharedkey=no",
    "tx-chains=0,1",
    "skip-dfs-channels=all",
    "default-forwarding=no",
    "mode=ap-bridge",
  ])
    expect(add).toContain(part);
  expect(add).not.toMatch(/radio-name|configuration\./);
});
test.each([
  { driver: "wireless", ft: false },
  { driver: "wifi", wds_mode: "dynamic" },
  { driver: "wifi", distance: "indoors" },
  { driver: "wifi", distance: 2.1259 },
  { driver: "wifi", channel_width: "40mhz-turbo" },
  { driver: "wireless", band: "6ghz-be" },
  { driver: "wifi", unset: ["unknown"] },
  { driver: "wifi", unset: ["disabled"] },
  { driver: "wifi", unset: ["mac-address"] },
  { driver: "wifi", unset: ["ssid", "arp_timeout"] },
  { driver: "wifi", unset: ["ssid"], ssid: "conflict" },
  { driver: "wifi", tx_power: -1 },
  { driver: "wifi", mtu: 1500, l2mtu: 1499 },
  { driver: "wifi", antenna_gain: 31 },
])("rejects incompatible changes before writing %j", async (fields) => {
  command.mockResolvedValue("1");
  expect(await run("update_wireless_interface", { name: "lab", ...fields })).toContain("Error:");
  expect(command.mock.calls.every(([cmd]) => cmd.includes("print count-only"))).toBe(true);
});
test("unverified interface count blocks writes", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("failure: password=secret");
  expect(await run("update_wireless_interface", { name: "lab", ssid: "Guest" })).toContain(
    "Error:",
  );
  expect(command).toHaveBeenCalledTimes(2);
});
const accessInput = { driver: "wifi", mac: "02:71:22:00:00:00", action: "accept", disabled: true };
test.each(["wifi", "wireless"])(
  "creates and filters a confirmed %s rule for any MAC",
  async (driver) => {
    const input = { driver, mac: "any", disabled: true, action: "reject" };
    const create = (extra = {}) => run("create_wireless_access_list", { ...input, ...extra });
    command.mockResolvedValue("1");
    expect(await create()).toContain("confirm_group");
    if (driver === "wireless")
      expect(await create({ mac: "00:00:00:00:00:00" })).toContain("confirm_group");
    expect(await create({ confirm_group: true, mac_address_mask: "FF:FF:FF:00:00:00" })).toContain(
      "mask",
    );
    expect(command.mock.calls.every(([c]) => !c.includes(" add "))).toBe(true);
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
    expect(await create({ confirm_group: true })).toContain("created: *F");
    const add = command.mock.calls.at(-2)![0];
    const check = command.mock.calls.at(-1)![0];
    const filter = driver === "wifi" ? "!mac-address" : "mac-address=00:00:00:00:00:00";
    if (driver === "wifi") expect(add).not.toContain("mac-address");
    else expect(add).toContain(filter);
    expect(check).toContain(`where .id=*F and ${filter}`);
    expect(check).toContain("disabled=yes");
    await run("list_wireless_access_list", { driver, mac: "any", interface: "guest" });
    const where =
      driver === "wifi"
        ? "(!mac-address or (mac-address=00:00:00:00:00:00 and mac-address-mask=00:00:00:00:00:00))"
        : filter;
    expect(command.mock.calls.at(-1)![0]).toContain(`where ${where} and interface=guest`);
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("*A").mockResolvedValueOnce("0");
    expect(await create({ confirm_group: true })).toContain("unconfirmed");
  },
);
test("keeps client passphrases off wildcard and masked rules even with group confirmation", async () => {
  for (const patch of [
    { mac: "any" },
    { driver: "wireless", mac: "00:00:00:00:00:00" },
    { mac_address_mask: "FF:FF:FF:00:00:00" },
    { mac: "01:00:00:00:00:01" },
  ]) {
    expect(
      await run("create_wireless_access_list", {
        ...accessInput,
        ...patch,
        confirm_group: true,
        passphrase: "client-only",
      }),
    ).toContain("exact unicast MAC");
  }
  expect(command).not.toHaveBeenCalled();
});
test("Wi-Fi masks must match the requested MAC and require confirmation for group rules", async () => {
  const input = { ...accessInput, mac_address_mask: "ff:ff:ff:00:00:00" };
  const invoke = (extra: Record<string, unknown>) =>
    run("create_wireless_access_list", { ...input, ...extra });
  command.mockResolvedValue("1");
  expect(await invoke({})).toContain("confirm_group");
  expect(await invoke({ mac: "02:71:22:01:00:00", confirm_group: true })).toContain(
    "outside the mask",
  );
  expect(await invoke({ driver: "wireless", confirm_group: true })).toContain("require Wi-Fi");
  expect(command.mock.calls.every(([c]) => !c.includes(" add "))).toBe(true);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("0");
  expect(await invoke({ confirm_group: true })).toContain("unconfirmed");
  expect(command.mock.calls.at(-2)?.[0]).toContain("mac-address-mask=ff:ff:ff:00:00:00");
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "where .id=*F and mac-address=02:71:22:00:00:00 and disabled=yes and mac-address-mask=FF:FF:FF:00:00:00 and action=accept",
  );
});
test.each([
  ["wifi", "passphrase"],
  ["wireless", "private-pre-shared-key"],
])("protects the %s client key on preview, failure and readback", async (driver, key) => {
  const secret = 'test "secret"';
  const invoke = (extra: Record<string, unknown>) =>
    run("create_wireless_access_list", { ...accessInput, driver, passphrase: secret, ...extra });
  command.mockResolvedValue("1");
  for (const bad of [{ action: "reject" }, { multi_passphrase_group: "staff" }])
    expect(await invoke(bad)).toContain("Error:");
  const preview = await invoke({ preview: true });
  expect(preview).toContain(`${key}=***`);
  expect(preview).not.toContain("secret");
  expect(command.mock.calls.every(([c]) => !c.includes("secret"))).toBe(true);
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error(secret));
  const failed = await invoke({});
  expect(failed).toContain("interrupted");
  expect(failed).not.toContain("secret");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*A").mockResolvedValueOnce("1");
  expect(await invoke({})).toContain("*A");
  expect(command.mock.calls.at(-2)?.[0]).toContain(`${key}="test `);
  expect(command.mock.calls.at(-1)?.[0]).not.toContain("secret");
});
test("Wi-Fi list projections include the effective mask without exposing a key", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(".id=*A;mac-address-mask=FF:FF:FF:00:00:00");
  expect(await run("list_wireless_access_list", { driver: "wifi" })).toContain("FF:FF:FF:00:00:00");
  expect(command.mock.calls.at(-1)?.[0]).toContain("mac-address-mask");
  expect(command.mock.calls.at(-1)?.[0]).not.toContain("passphrase");
});

test("validates the access window before a router can round or normalize its boundaries", async () => {
  const create = (time: string, days?: string) =>
    run("create_wireless_access_list", {
      ...accessInput,
      driver: "wireless",
      preview: true,
      time,
      days,
    });
  for (const value of [
    "8h",
    "8h-",
    "-18h",
    "8h-18h-1d",
    "1.5s-9s",
    "00:00-24:00:01",
    "08:70-09:00",
    "0s-1d,mo",
  ]) {
    await expect(create(value)).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValue("1");
  expect(await create("8h-18h")).toContain("weekdays");
  expect(await create("8h-18h,mon", "tue")).toContain("only once");
  for (const time of ["0s-1d", "20h-06:00", "1.5h-2.5h", "08:00:01-17:30:59"]) {
    expect(await create(time, "fri,sat")).toContain(`time=${time},fri,sat`);
  }
});
test("preview resolves the access rule position and keeps radius and signal settings", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F\n*2");
  const response = await run("create_wireless_access_list", {
    mac: "aa:bb:cc:dd:ee:ff",
    action: "query-radius",
    preview: true,
    place_before: "1",
    signal_range: "-90..-50",
    days: "mon,tue",
    vlan_id: 32,
    radius_accounting: false,
  });
  for (const part of [
    "Preview:",
    "action=query-radius",
    "place-before=*2",
    "signal-range=-90..-50",
    "days=mon,tue",
    "vlan-id=32",
    "radius-accounting=no",
  ])
    expect(response).toContain(part);
  expect(command).toHaveBeenCalledTimes(2);
});
test("rejects out-of-range radio properties before opening a device connection", async () => {
  for (const patch of [
    { amsdu_limit: 8193 },
    { amsdu_threshold: 8193 },
    { hw_fragmentation_threshold: 255 },
    { hw_fragmentation_threshold: 3001 },
    { hw_protection_threshold: 65536 },
    { hw_retries: 16 },
    { max_station_count: 0 },
    { max_station_count: 2008 },
    { nv2_cell_radius: 201 },
    { frame_lifetime: 4294967296 },
    { default_client_tx_limit: 4294967296 },
    { datapath_bridge_cost: 0 },
    { datapath_bridge_horizon: 4294967296 },
    { interworking_wan_uplink: 4294967296 },
    { security_sae_anti_clogging_threshold: 65536 },
    { steering_transition_request_count: 4294967296 },
  ])
    await expect(run("update_wireless_interface", { name: "lab", ...patch })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test("legacy access rules retain rate limits and do not downgrade query-radius to rejection", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1").mockResolvedValueOnce("*A");
  const input = { driver: "wireless", mac: "aa:bb:cc:dd:ee:ff" };
  await expect(
    run("create_wireless_access_list", { ...input, action: "accept", client_tx_limit: 17 }),
  ).rejects.toThrow();
  await expect(
    run("create_wireless_access_list", { ...input, action: "accept", ap_tx_limit: 4294967296 }),
  ).rejects.toThrow();
  expect(await run("create_wireless_access_list", { ...input, action: "query-radius" })).toContain(
    "Error:",
  );
  expect(command).toHaveBeenCalledTimes(1);
  await run("create_wireless_access_list", {
    ...input,
    action: "accept",
    ap_tx_limit: 0,
    client_tx_limit: 24,
    forwarding: false,
    vlan_mode: "use-tag",
    vlan_id: 4095,
  });
  const add = command.mock.calls[2]?.[0];
  for (const part of [
    "ap-tx-limit=0",
    "client-tx-limit=24",
    "forwarding=no",
    "vlan-mode=use-tag",
    "vlan-id=4095",
    "authentication=yes",
  ])
    expect(add).toContain(part);
});
test("invalid ranges, lists and profile parameters fail before device access", async () => {
  await expect(
    run("create_wireless_access_list", {
      mac: "aa:bb:cc:dd:ee:ff",
      action: "accept",
      signal_range: "-45..-65",
    }),
  ).rejects.toThrow();
  for (const input of [
    { chains: "0,8" },
    { configuration_dtim_period: 256 },
    { datapath_vlan_id: 0 },
    { security_ft_mobility_domain: 65536 },
    { wps: "push-button-5s" },
  ])
    await expect(run("create_wireless_interface", { name: "guest", ...input })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("personal security profile uses unprefixed settings without leaking a rejected key", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("failure: passphrase=placeholder");
  const response = await run("create_wireless_security_profile", {
    name: "lab",
    passphrase: "placeholder",
    ft: true,
    ft_over_ds: false,
    management_protection: "required",
    encryption: "ccmp,gcmp",
  });
  const add = command.mock.calls[2]?.[0];
  for (const part of [
    " ft=yes",
    " ft-over-ds=no",
    " management-protection=required",
    " encryption=ccmp,gcmp",
  ])
    expect(add).toContain(part);
  expect(response).not.toContain("placeholder");
});

test("modern creation needs exactly one radio, parent or MLD selector", async () => {
  command.mockResolvedValue("1");
  const create = (options: Record<string, unknown>) =>
    run("create_wireless_interface", { name: "guest", driver: "wifi", ...options });
  const radio_mac = "02:00:00:71:00:01";
  for (const args of [
    {},
    { radio_mac, master_interface: "wifi1" },
    { mld_name: "mld1", radio_mac },
  ] as const)
    expect(await create(args)).toContain("exactly one");
  expect(command.mock.calls.every(([cmd]) => cmd.endsWith("print count-only"))).toBe(true);
  await create({ radio_mac });
  await create({ mld_name: "mld1" });
  expect(command.mock.calls.some(([cmd]) => cmd.includes("radio-mac=02:00:00:71:00:01"))).toBe(
    true,
  );
  expect(command.mock.calls.some(([cmd]) => cmd.includes("mld-name=mld1"))).toBe(true);
});

test("legacy management keys require protection and never appear in audit output", async () => {
  const { auditArguments, redactAuditText } = await import("../src/observability/event");
  const { assertMemorySafe } = await import("../src/memory/knowledge");
  const args = { driver: "wireless", management_protection_key: "private fixture" };
  command.mockResolvedValue("1");
  expect(await profile(args)).toMatch(/^Error:/);
  expect(await profile({ ...args, driver: "wifi", management_protection: "allowed" })).toMatch(
    /^Error:/,
  );
  expect(command.mock.calls.every(([c]) => !c.includes(" add "))).toBe(true);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0").mockResolvedValueOnce("");
  expect(await profile({ ...args, management_protection: "required" })).toContain("created");
  const add = command.mock.calls.at(-2)![0];
  expect(add).toContain('management-protection-key="private fixture"');
  expect(command.mock.calls.at(-1)?.[0]).toContain('management-protection-key!=""');
  expect(
    JSON.stringify(auditArguments("create_wireless_security_profile", args, false)),
  ).not.toContain("private");
  for (const text of [
    add,
    "management-protection-key: private fixture",
    "mschapv2-password: private fixture",
    JSON.stringify(args),
  ]) {
    expect(redactAuditText(text)).not.toContain("private");
    expect(() => assertMemorySafe(text)).toThrow("credential vault");
  }
});
test("stage exact legacy management overrides and clear both omitted client secrets on copy", async () => {
  const args = {
    driver: "wireless",
    mac: "02:00:00:00:00:01",
    action: "accept",
    disabled: true,
    management_protection_key: "private fixture",
  };
  const create = (patch = {}) => run("create_wireless_access_list", { ...args, ...patch });
  command.mockResolvedValue("1");
  for (const patch of [
    { driver: "wifi" },
    { action: "reject" },
    { disabled: false },
    { mac: "01:00:00:00:00:01" },
  ])
    expect(await create(patch)).toMatch(/^Error:/);
  expect(await create({ preview: true })).not.toContain("private fixture");
  expect(command.mock.calls.every(([c]) => !c.includes(" add "))).toBe(true);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1").mockResolvedValueOnce("*F");
  expect(await create({ copy_from: "*A", management_protection_key: undefined })).toContain("*F");
  expect(command.mock.calls.at(-2)?.[0]).toContain(
    'management-protection-key="" private-pre-shared-key=""',
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    'and management-protection-key="" and private-pre-shared-key=""',
  );
});
const nv2 = {
  driver: "wireless",
  name: "wlan1",
  disabled: true,
  wireless_protocol: "nv2",
  nv2_security: "enabled",
  nv2_preshared_key: "fixture shared",
};
test("virtual APs reject Nv2 settings, incompatible parents and copies with Nv2 keys", async () => {
  const add = (args = {}) =>
    run("create_wireless_interface", {
      driver: "wireless",
      name: "guest",
      master_interface: "wlan1",
      disabled: true,
      ...args,
    });
  for (const args of [
    { nv2_preshared_key: "test" },
    { nv2_mode: "sync-master" },
    { tdma_period_size: "2" },
    { wireless_protocol: "nv2-nstreme" },
  ])
    await expect(add(args)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await add()).toContain("virtual AP");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await add({ copy_from: "*A" })).toContain("without stored Nv2 credentials");
  expect(command.mock.calls.every(([c]) => !c.includes(" add "))).toBe(true);
});
test("Nv2 validates AP modes, disabled credential writes, byte limits and numeric bounds", async () => {
  const edit = (patch = {}) => run("update_wireless_interface", { ...nv2, ...patch });
  for (const patch of [
    { disabled: false },
    { driver: "wifi" },
    { driver: undefined },
    { master_interface: "radio1" },
    { wireless_protocol: "802.11" },
    { security_profile: "ignored" },
    { unset: ["ssid"] },
    { mode: "station", nv2_mode: "sync-master" },
    { nv2_sync_secret: "test", nv2_mode: "dynamic-downlink" },
    { nv2_mode: "sync-slave", nv2_downlink_ratio: 60 },
  ])
    expect(await edit(patch)).toMatch(/^Error:/);
  for (const patch of [
    { nv2_preshared_key: "" },
    { nv2_preshared_key: "a\nb" },
    { nv2_sync_secret: "é".repeat(17) },
    { nv2_downlink_ratio: 19 },
    { nv2_downlink_ratio: 81 },
    { nv2_queue_count: 1 },
    { nv2_queue_count: 9 },
    { nv2_noise_floor_offset: 21 },
    { nv2_noise_floor_offset: "-1" },
  ])
    await expect(edit(patch)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("Nv2 writes by physical radio ID, checks effective settings and conceals keys", async () => {
  const { auditArguments, redactAuditText } = await import("../src/observability/event");
  const { assertMemorySafe } = await import("../src/memory/knowledge");
  const args = {
    ...nv2,
    new_name: "tower",
    mode: "ap-bridge",
    nv2_mode: "sync-master",
    nv2_sync_secret: "fixture sync",
    nv2_downlink_ratio: 80,
    nv2_noise_floor_offset: 0,
    nv2_queue_count: 8,
    tdma_period_size: "2",
  };
  for (const reply of ["1", "*A", "1", "", "1"]) command.mockResolvedValueOnce(reply);
  const tool = "update_wireless_interface";
  expect(await run(tool, args)).toContain("Verified physical radio");
  const calls = command.mock.calls.map(([c]) => c);
  expect(calls[2]).toContain('where .id=*A and name=wlan1 and default-name~"."');
  expect(calls[2]).toContain("disabled=yes");
  expect(calls[3]).toContain("/interface wireless set numbers=*A name=tower");
  expect(calls[3]).toContain('nv2-preshared-key="fixture shared" nv2-sync-secret="fixture sync"');
  for (const part of [
    "name=tower",
    "nv2-security=enabled",
    "nv2-mode=sync-master",
    "nv2-downlink-ratio=80",
    "nv2-queue-count=8",
    "nv2-noise-floor-offset=0",
    "tdma-period-size=2",
    'nv2-sync-secret!=""',
    'nv2-preshared-key!=""',
  ])
    expect(calls[4]).toContain(part);
  expect(calls.filter((c) => c.includes("fixture"))).toHaveLength(1);
  expect(JSON.stringify(auditArguments(tool, args, false))).not.toContain("fixture");
  for (const field of ["nv2-preshared-key", "nv2-sync-secret"]) {
    for (const text of [
      `${field}: fixture secret`,
      JSON.stringify({ [field.replaceAll("-", "_")]: "fixture secret" }),
    ]) {
      expect(redactAuditText(text)).not.toContain("fixture");
      expect(() => assertMemorySafe(text)).toThrow("credential vault");
    }
  }
  expect(redactAuditText(calls[3]!)).not.toContain("fixture");
});
test("protocol any can use Nv2 only on a station and verifies PSK presence", async () => {
  const rotate = (mode: string) =>
    run("update_wireless_interface", {
      ...nv2,
      mode,
      wireless_protocol: "any",
      nv2_security: undefined,
    });
  expect(await rotate("ap-bridge")).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  for (const reply of ["1", "*1", "1", "", "0"]) command.mockResolvedValueOnce(reply);
  expect(await rotate("station")).toContain("unconfirmed");
  expect(command.mock.calls[2]?.[0]).toContain("nv2-security=enabled");
  expect(command.mock.calls[4]?.[0]).toContain(
    'nv2-preshared-key!="" and wireless-protocol=any and mode=station',
  );
});
test("Nv2 rotation checks existing state and never replays or echoes a rejected write", async () => {
  const edit = () =>
    run("update_wireless_interface", {
      driver: "wireless",
      name: "wlan1",
      disabled: true,
      nv2_sync_secret: "é".repeat(16),
    });
  for (const reply of ["1", "*1", "0"]) command.mockResolvedValueOnce(reply);
  expect(await edit()).toMatch(/^Error:/);
  const check = command.mock.calls.at(-1)?.[0];
  expect(check).toContain('wireless-protocol~"^nv2"');
  expect(check).toContain("mode=ap-bridge or mode=bridge");
  expect(check).toContain("nv2-mode=sync-master or nv2-mode=sync-slave");
  for (const reply of ["1", "*1", "1"]) command.mockResolvedValueOnce(reply);
  command.mockRejectedValueOnce(new Error("é".repeat(16)));
  const result = await edit();
  expect(result).toContain("unconfirmed");
  expect(result).not.toContain("é");
  expect(command.mock.calls.filter(([c]) => c.includes(" set "))).toHaveLength(1);
});
const copySettings = { copy_from: "*A", disabled: true };
test.each(["wifi", "wireless"])("copies an exact %s client with verified scope", async (driver) => {
  const input = {
    driver,
    mac: "02:00:00:00:00:01",
    action: "accept",
    ...copySettings,
    passphrase: "testphrase",
  };
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  const result = await run("create_wireless_access_list", input);
  expect(result).toContain("*F");
  expect(result).not.toContain("testphrase");
  expect(command.mock.calls[1]?.[0]).toBe(
    `/interface ${driver} access-list print count-only where .id=*A${driver === "wireless" ? ' and private-key=""' : ""}`,
  );
  const cmd = command.mock.calls[2]?.[0];
  expect(cmd).toContain("copy-from=*A");
  expect(cmd).toContain(
    driver === "wifi" ? "mac-address-mask=FF:FF:FF:FF:FF:FF" : "private-pre-shared-key=testphrase",
  );
  expect(command.mock.calls[3]?.[0]).toContain("disabled=yes");
});

test.each(["wifi", "wireless"])(
  "copies an unassigned %s profile with a replacement PSK",
  async (driver) => {
    const input = {
      driver,
      name: "lab",
      copy_from: "*A",
      disabled: driver === "wifi" ? true : undefined,
      passphrase: "testphrase",
    };
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    expect(await run("create_wireless_security_profile", input)).toContain("profile created");
    if (driver === "wireless")
      expect(command.mock.calls[1]?.[0]).toContain(
        'and management-protection-key="" and mschapv2-password=""',
      );
    const cmd = command.mock.calls[3]?.[0];
    expect(cmd).toContain("copy-from=*A");
    expect(cmd).toContain(
      driver === "wifi" ? "passphrase=testphrase" : "wpa2-pre-shared-key=testphrase",
    );
  },
);

test.each(["wifi", "wireless"])(
  "stages a disabled %s interface copy and verifies its ID",
  async (driver) => {
    const input = { driver, name: "guest", master_interface: "radio1", ...copySettings };
    command.mockResolvedValueOnce("1");
    if (driver === "wireless") command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
    expect(await run("create_wireless_interface", input)).toContain("verified *F");
    if (driver === "wireless")
      expect(command.mock.calls[2]?.[0]).toContain(
        'and nv2-preshared-key="" and nv2-sync-secret=""',
      );
    const cmd = command.mock.calls.at(-2)?.[0];
    for (const part of ["master-interface=radio1", "disabled=yes", "copy-from=*A"])
      expect(cmd).toContain(part);
  },
);

test.each([
  ["create_wireless_interface", { name: "guest", master_interface: "radio1" }],
  ["create_wireless_security_profile", { name: "guest", passphrase: "testphrase" }],
  ["create_wireless_access_list", { mac: "02:00:00:00:00:01", action: "reject" }],
] as const)("requires a driver and checks the source on %s", async (name, fields) => {
  const input = { ...fields, ...copySettings };
  expect(await run(name, input)).toContain("driver");
  expect(await run(name, { ...input, driver: "wifi", disabled: false })).toContain("disabled=true");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("0");
  expect(await run(name, { ...input, driver: "wifi" })).toContain("missing");
  expect(command).toHaveBeenCalledTimes(2);
});

test.each([
  ["wifi_passphrase", "security.passphrase", { authentication_types: "wpa3-psk,wpa2-psk" }],
  [
    "wifi_eap_password",
    "security.eap-password",
    {
      authentication_types: "wpa2-eap",
      security_eap_username: "lab",
      security_eap_methods: "peap",
      security_eap_certificate_mode: "verify-certificate",
    },
  ],
] as const)(
  "Wi-Fi %s edits use a stable disabled row and verify public settings",
  async (key, field, auth) => {
    const input = {
      driver: "wifi",
      name: "guest",
      new_name: "next",
      disabled: true,
      ...auth,
      [key]: "testphrase",
    };
    const edit = (overrides = {}) => run("update_wireless_interface", { ...input, ...overrides });
    for (const bad of [
      { disabled: false },
      { driver: "wireless" },
      { driver: undefined },
      { unset: ["ssid"] },
    ]) {
      expect(await edit(bad)).toMatch(/^Error:/);
    }
    expect(command).not.toHaveBeenCalled();
    const target = () =>
      command
        .mockClear()
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce("*F")
        .mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("0");
    expect(await edit()).toContain("disabled static");
    expect(command).toHaveBeenCalledTimes(3);
    target();
    expect(
      await edit(
        key === "wifi_passphrase"
          ? { authentication_types: "owe" }
          : { security_eap_certificate_mode: undefined },
      ),
    ).toMatch(/^Error:/);
    expect(command).toHaveBeenCalledTimes(3);
    target().mockRejectedValueOnce(new Error("testphrase"));
    expect(await edit()).toContain("unconfirmed");
    expect(command).toHaveBeenCalledTimes(4);
    target().mockResolvedValueOnce("").mockResolvedValueOnce("0");
    expect(await edit()).toContain("unconfirmed");
    target().mockResolvedValueOnce("").mockResolvedValueOnce("1");
    expect(await edit()).toContain("without reading credentials");
    const calls = command.mock.calls.map(([cmd]) => cmd);
    expect(calls[3]).toContain("/interface wifi set numbers=*F name=next");
    expect(calls[3]).toContain(`${field}=testphrase`);
    expect(calls[4]).toContain(
      `.id=*F and name=next and disabled=yes and !dynamic and security.authentication-types=${auth.authentication_types}`,
    );
    if (key === "wifi_eap_password")
      expect(calls[4]).toContain("security.eap-certificate-mode=verify-certificate");
    expect(calls.filter((s) => s.includes("testphrase"))).toHaveLength(1);
    expect(calls.join(" ")).not.toContain("print detail");
  },
);

test("inline Wi-Fi credentials never reach the response, even on transport errors", async () => {
  const input = { driver: "wifi", name: "guest", radio_mac: "02:00:00:00:00:01", disabled: true };
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("testphrase"));
  const result = await run("create_wireless_interface", {
    ...input,
    authentication_types: "wpa2-psk",
    wifi_passphrase: "testphrase",
  });
  expect(result).toMatch(/^Error:/);
  expect(result).not.toContain("testphrase");
  expect(command.mock.calls[1]?.[0]).toContain("security.passphrase=testphrase");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(
    await run("create_wireless_interface", {
      ...input,
      authentication_types: "wpa2-eap",
      security_eap_username: "lab",
      security_eap_methods: "peap",
      security_eap_certificate_mode: "verify-certificate",
      wifi_eap_password: "testphrase",
    }),
  ).toContain("verified *F");
  expect(command.mock.calls[3]?.[0]).toContain("security.eap-password=testphrase");
});

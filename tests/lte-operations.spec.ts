import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { cliToolForQuery } from "../src/core/tool-search";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const router = vi.hoisted(() => ({ major: 7 }));
vi.mock("../src/core/capability-cache", () => ({
  getCapabilities: async () => ({ version: router }),
}));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => {
  command.mockReset();
  router.major = 7;
});

test.each([
  "activate",
  "deactivate",
  "delete",
  "set-nickname",
  "refresh-profile-list",
  "send-notifications",
])("eSIM %s chooses the correct target type", async (action) => {
  const input = { action, id: "*A", nickname: action === "set-nickname" ? "travel" : undefined };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1").mockResolvedValueOnce("");
  expect(await run("manage_lte_esim", input)).toContain("Preview");
  expect(command).toHaveBeenCalledTimes(1);
  expect(
    await run("manage_lte_esim", {
      ...input,
      confirm_target: `${action} *A`,
      confirm_delete: true,
    }),
  ).toContain("accepted");
  const modem = ["refresh-profile-list", "send-notifications"].includes(action);
  expect(command.mock.calls[0]?.[0]).toBe(
    `/interface lte${modem ? "" : " esim"} print count-only where .id=*A`,
  );
  expect(command.mock.calls[2]?.[0]).toBe(
    `/interface lte esim ${action}${modem ? " interface" : " number"}=*A${input.nickname ? " nickname=travel" : ""}`,
  );
});
test("eSIM deletion cannot be implied by another operation", async () => {
  for (const confirm_target of ["activate *A", "delete *A"])
    expect(await run("manage_lte_esim", { action: "delete", id: "*A", confirm_target })).toMatch(
      /^Error/,
    );
  expect(command).not.toHaveBeenCalled();
});

test.each(["signal", "firmware", "eid_suffix"])(
  "LTE %s uses only fixed queries or a masked EID",
  async (metric) => {
    const input = { id: "*A", metric };
    await expect(run("inspect_lte_modem", { ...input, metric: "AT" })).rejects.toThrow();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(`${"9".repeat(28)}1234`);
    const result = await run("inspect_lte_modem", input);
    expect(result).not.toContain("999999");
    if (metric === "eid_suffix") expect(result).toBe("EID ending in 1234");
    else expect(command.mock.calls[1]?.[0]).toContain(metric === "signal" ? "AT+CSQ" : "AT+CGMR");
  },
);

test("eSIM provisioning defaults to no activation and never echoes secrets or retries", async () => {
  const input = {
    id: "*A",
    confirm_modem: "*A",
    activation_secret: "private",
    confirmation_secret: "1234",
  };
  expect(await run("provision_lte_profile", { ...input, id: "*B" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("private"));
  const result = await run("provision_lte_profile", input);
  expect(result).toMatch(/^Error/);
  expect(result).not.toContain("private");
  expect(command).toHaveBeenCalledTimes(2);
  expect(command.mock.calls[1]?.[0]).toContain("activate=no proplist=status");
  const { auditArguments } = await import("../src/observability/event");
  expect(JSON.stringify(auditArguments("provision_lte_profile", input, false))).not.toMatch(
    /private|1234/,
  );
});

test.each(["lte", "ppp-client"])(
  "%s AT queries return only the allowed JSON reply and detect modem errors",
  async (interface_type) => {
    const name = "inspect_lte_modem";
    const input = { id: "*A", interface_type, metric: "signal", as_value: true };
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(
        JSON.stringify({ output: "+CSQ: 0,0\n123456789012345", eid: "hidden" }),
      );
    expect(await run(name, input)).toBe(JSON.stringify({ output: "+CSQ: 0,0\n[redacted]" }));
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      `/interface ${interface_type} at-chat number=*A input="AT+CSQ"${interface_type === "lte" ? " wait=yes" : ""} as-value]]`,
    );
    for (const raw of [
      '{"output":"OK\\r\\n+CME ERROR: unavailable"}',
      '{"output":0}',
      "not JSON",
    ]) {
      command.mockResolvedValueOnce("1").mockResolvedValueOnce(raw);
      expect(await run(name, input)).toBe("Error: Modem diagnostic unavailable.");
    }
  },
);

test("eSIM ID reads only the native eid and projects a four digit suffix", async () => {
  const input = { id: "*A", metric: "eid_suffix", as_value: true };
  const eid = `${"9".repeat(28)}0010`;
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(JSON.stringify({ eid, ".id": "private" }));
  expect(await run("inspect_lte_modem", input)).toBe('{"eid_suffix":"0010"}');
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "/interface lte esim esim-id interface=*A as-value]]",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce(JSON.stringify({ note: eid }));
  expect(await run("inspect_lte_modem", input)).toMatch(/^Error/);
});

test("check provisioning log support and destination before spending a carrier code", async () => {
  const input = {
    id: "*A",
    confirm_modem: "*A",
    activation_secret: "PRIVATE",
    progress_file: "lte.txt",
    append: true,
    once: true,
  };
  const provision = (confirm_file: string) =>
    run("provision_lte_profile", { ...input, confirm_file });
  expect(await provision("lte.txt")).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  const inspect = (keys: string[]) =>
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(
        ["self provision cmd", ...keys.map((k) => `child ${k} arg`)].join("\n"),
      );
  const flags = ["interface", "activation-code", "file", "append", "once"];
  inspect([...flags, "switch"]);
  expect(await provision("lte.txt append")).toContain("No carrier code submitted");
  expect(JSON.stringify(command.mock.calls)).not.toContain("PRIVATE");
  const supported = [...flags, "activate", "proplist"];
  inspect(supported).mockResolvedValueOnce("saved:84").mockResolvedValueOnce("sample");
  expect(await provision("lte.txt append")).toContain("sample saved");
  expect(command.mock.calls.at(-2)?.[0]).toContain(
    "activate=no once proplist=status file=lte.txt append",
  );
  inspect(supported).mockRejectedValueOnce(new Error("PRIVATE"));
  const failure = await provision("lte.txt append");
  expect(failure).toMatch(/^Error: Progress unconfirmed/);
  expect(failure).not.toContain("PRIVATE");
  expect(command.mock.calls.filter(([cmd]) => cmd.includes("PRIVATE"))).toHaveLength(2);
});

test("provisioning checks hidden status, masks identifiers and never replays a carrier token", async () => {
  const name = "provision_lte_profile";
  const base = {
    id: "*A",
    confirm_modem: "*A",
    activation_secret: "LPA:1$server.example.org$PRIVATE",
    confirmation_secret: "98765",
    as_value: true,
    proplist: ["spn", "name", "iccid"],
  };
  for (const options of [
    { once: true, interval: "1s" },
    { proplist: ["name", "name"] },
    { interval: "20.5ms" },
  ])
    expect(await run(name, { ...base, ...options })).toMatch(/^Error/);
  await expect(run(name, { ...base, proplist: ["activation-code"] })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  const reply = (value: object) =>
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(JSON.stringify(value));
  reply({
    status: "completed",
    spn: "Example",
    name: "PRIVATE 98765",
    iccid: "1234567890123456789",
    extra: "ignored",
  });
  const result = await run(name, {
    ...base,
    interval: "0.5s",
    freeze_frame_interval: "200ms",
    without_paging: true,
  });
  expect(JSON.parse(z.string().parse(result))).toEqual({
    spn: "Example",
    name: "[redacted]",
    iccid: "[redacted]",
  });
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "activate=no interval=500ms freeze-frame-interval=200ms without-paging as-value proplist=spn,name,iccid,status]]",
  );
  const { redactAuditText } = await import("../src/observability/event");
  expect(redactAuditText(command.mock.calls.at(-1)![0])).not.toMatch(/PRIVATE|98765/);
  reply({ status: "completed", name: "Example", spn: "private" });
  expect(await run(name, { ...base, once: true, as_value: false, proplist: ["name"] })).toBe(
    "name: Example",
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain("once as-value proplist=name,status");
  for (const status of ["failed PRIVATE", "could not download", undefined]) {
    reply({ status, spn: "example" });
    const message = await run(name, base);
    expect(message).toMatch(/^Error/);
    expect(message).not.toContain("PRIVATE");
  }
  expect(command).toHaveBeenCalledTimes(10);
});

test("eSIM deletion with deactivation requires its own target and approval", async () => {
  const input = {
    action: "delete",
    id: "*A",
    force_delete: true,
    confirm_delete: true,
    confirm_target: "delete *A force-delete",
  };
  const name = "manage_lte_esim";
  for (const changes of [
    { confirm_delete: false },
    { confirm_target: "delete *A" },
    { action: "activate", confirm_target: "activate *A force-delete" },
  ])
    expect(await run(name, { ...input, ...changes })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
  expect(await run(name, input)).toContain("accepted");
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    "/interface lte esim delete number=*A force-delete=yes",
  );
});

test("eSIM provisioning binds carrier server, confirmation and activation choices", async () => {
  const name = "provision_lte_profile";
  const target = { id: "*A", confirm_modem: "*A" };
  const input = {
    ...target,
    sm_dp_plus: "server.example.org",
    matching_id: "privateToken",
    sm_dp_plus_oid: "1.2.34",
    confirmation_secret: "98765",
  };
  for (const args of [
    target,
    { ...target, sm_dp_plus: input.sm_dp_plus },
    { ...target, matching_id: input.matching_id },
    { ...input, activation_secret: "full" },
    { ...input, activate: true },
    { ...input, force_confirmation: true },
  ])
    expect(await run(name, args)).toMatch(/^Error/);
  await expect(run(name, { ...input, sm_dp_plus: "https://server.example.org" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("status: completed");
  expect(
    await run(name, {
      ...input,
      confirm_modem: "*A activate force-confirmation",
      activate: true,
      force_confirmation: true,
    }),
  ).toContain("activation requested");
  const cmd = command.mock.calls.at(-1)![0];
  expect(cmd).toBe(
    "/interface lte esim provision interface=*A sm-dp-plus=server.example.org matching-id=privateToken sm-dp-plus-oid=1.2.34 confirmation-code=98765 activate=yes force-confirmation=yes proplist=status",
  );
  const { auditArguments, redactAuditText } = await import("../src/observability/event");
  const { redactSecrets } = await import("../src/utils/redact-secrets");
  for (const body of [
    auditArguments(name, input, false),
    auditArguments("invoke_tool", { tool: name, arguments: input }, true),
    redactAuditText(cmd),
    redactSecrets(cmd),
    redactSecrets('activation-code="LPA:1$server.example.org$privateToken"'),
  ])
    expect(JSON.stringify(body)).not.toMatch(/privateToken|98765/);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("status: failed privateToken");
  expect(await run(name, input)).toMatch(/^Error: Provisioning rejected/);
  expect(command).toHaveBeenCalledTimes(4);
});

test.each([
  [{ metric: "signal" }, "AT+CSQ"],
  [{ input: "AT+CGMR" }, "AT+CGMR"],
] as const)("PPP modem %j binds one stable client without LTE wait", async (options, at) => {
  expect(cliToolForQuery("/interface/ppp-client/at-chat number=*B input=AT+CSQ")).toBe(
    "inspect_lte_modem",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("output: OK 123456789012345");
  const result = await run("inspect_lte_modem", {
    id: "*B",
    interface_type: "ppp-client",
    ...options,
  });
  expect(result).toContain("[redacted]");
  expect(command.mock.calls[0]?.[0]).toBe("/interface ppp-client print count-only where .id=*B");
  expect(command.mock.calls[1]?.[0]).toBe(`/interface ppp-client at-chat number=*B input="${at}"`);
  expect(command).toHaveBeenLastCalledWith(expect.anything(), ctx, { maxMs: 10000 });
});

test.each([
  [{ metric: "signal" }, "AT+CSQ", "yes"],
  [{ metric: "firmware", wait: false }, "AT+CGMR", "no"],
  [{ input: "AT+CSQ", wait: false }, "AT+CSQ", "no"],
  [{ input: "AT+CGMR", wait: true }, "AT+CGMR", "yes"],
] as const)("LTE at-chat %j preserves wait", async (options, at, expected) => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("output: OK");
  await run("inspect_lte_modem", { id: "*B", ...options });
  expect(command).toHaveBeenLastCalledWith(
    `/interface lte at-chat number=*B input="${at}" wait=${expected}`,
    ctx,
    { maxMs: 10000 },
  );
});

test.each([true, false])(
  "rejects wait=%s outside LTE at-chat before device access",
  async (wait) => {
    for (const fields of [
      { interface_type: "ppp-client", input: "AT+CSQ" },
      { metric: "eid_suffix" },
    ])
      expect(await run("inspect_lte_modem", { id: "*B", wait, ...fields })).toContain(
        "Error: wait",
      );
    expect(command).not.toHaveBeenCalled();
  },
);

test("modem diagnostics refuse custom commands, ambiguous inputs and unavailable devices", async () => {
  const ppp = { id: "*B", interface_type: "ppp-client" };
  const inspect = (args: Record<string, string>) => run("inspect_lte_modem", { ...ppp, ...args });
  await expect(inspect({ input: "AT+OTHER" })).rejects.toThrow();
  for (const fields of [{}, { metric: "eid_suffix" }, { input: "AT+CSQ", metric: "firmware" }])
    expect(await run("inspect_lte_modem", { ...ppp, ...fields })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("0");
  expect(await inspect({ metric: "signal" })).toContain("unavailable");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("private diagnostic"));
  expect(await inspect({ input: "AT+CSQ" })).toBe("Error: Modem diagnostic unavailable.");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("output: +CME ERROR: 10");
  expect(await inspect({ input: "AT+CGMR" })).toBe("Error: Modem diagnostic unavailable.");
});

test.each([6, 7])(
  "PPP inventory on v%s requests stable IDs and excludes modem secrets",
  async (major) => {
    router.major = major;
    command
      .mockResolvedValueOnce('*B name=serial1 password="private" pin=9999')
      .mockResolvedValueOnce("");
    const result = await run("list_serial_ppp");
    expect(result).toContain("*B");
    expect(result).not.toMatch(/private|9999/);
    for (const [cmd] of command.mock.calls) {
      expect(cmd).toContain(major === 6 ? "print as-value" : "print detail show-ids proplist=");
      expect(cmd).toContain("data-channel");
      expect(cmd).not.toMatch(/password|modem-init|dial-command|pin|phone/);
    }
  },
);

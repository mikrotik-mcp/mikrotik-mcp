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

test("filters DHCP networks by exact prefix", async () => {
  command.mockResolvedValueOnce("address=192.0.2.0/24");
  expect(await run("list_dhcp_networks", { network: "192.0.2.0/24" })).toContain("192.0.2.0/24");
  expect(command.mock.calls[0]?.[0]).toBe(
    "/ip dhcp-server network print detail show-ids where address=192.0.2.0/24",
  );
});
test("does not mistake a denied DHCP query for an empty list", async () => {
  command.mockResolvedValueOnce("failure: no permission");
  expect(await run("list_dhcp_networks")).toContain("Error:");
});

test("DHCP alerts use a validated MAC list and verify the returned ID on the requested interface", async () => {
  await expect(
    run("add_dhcp_alert", { interface: "lan", valid_servers: ["bad"] }),
  ).rejects.toThrow();
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  expect(
    await run("add_dhcp_alert", {
      interface: "lan",
      valid_servers: ["02:00:00:00:00:ab"],
      disabled: true,
    }),
  ).toContain("verified");
  expect(command.mock.calls[0]?.[0]).toBe(
    ":put [/ip dhcp-server alert add interface=lan disabled=yes valid-server=02:00:00:00:00:AB]",
  );
  expect(command.mock.calls[1]?.[0]).toBe(
    "/ip dhcp-server alert print count-only where .id=*F and interface=lan",
  );
});
test("the valid-server CLI name accepts a MAC list without ambiguity", async () => {
  const input = { interface: "lab", valid_server: "02:00:00:00:00:aa,02:00:00:00:00:bb" };
  expect(await run("add_dhcp_alert", { ...input, valid_servers: ["02:00:00:00:00:cc"] })).toContain(
    "not both",
  );
  await expect(run("add_dhcp_alert", { ...input, valid_server: "bad" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("1");
  await run("add_dhcp_alert", input);
  expect(command.mock.calls[0]?.[0]).toContain("valid-server=02:00:00:00:00:AA,02:00:00:00:00:BB");
});
test.each([
  ["create_dhcp_server", "lease-script", "lease-time"],
  ["add_dhcp_client", "script", "use-peer-dns"],
  ["create_ipv6_dhcp_server", "binding-script", "address-pool"],
  ["add_ipv6_dhcp_client", "script", "request"],
  ["add_dhcp_alert", "on-alert", "valid-server"],
] as const)("%s checks source hooks and verifies the copied interface", async (tool, hook, key) => {
  const args = { name: "new-entry", interface: "lan", copy_from: "*A" };
  command.mockResolvedValueOnce("false");
  expect(await run(tool, args)).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledOnce();
  expect(command.mock.calls[0]?.[0]).toContain(`value-name=${hook}`);
  command
    .mockClear()
    .mockResolvedValueOnce("true")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true");
  expect(await run(tool, args)).toContain("verified *F");
  const write = command.mock.calls[2]?.[0];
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
  expect(command.mock.calls[4]?.[0]).toContain(".id=*F and interface=lan");
  expect(command.mock.calls[5]?.[0]).toContain(`value-name=${hook}`);
});
test("DHCPv4 server and client copies require new names, fresh servers can use native defaults", async () => {
  for (const tool of ["create_dhcp_server", "add_dhcp_client"])
    expect(await run(tool, { interface: "lan", copy_from: "*A" })).toContain("new name");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("*A X name=dhcp1 interface=lan lease-time=30m");
  expect(await run("create_dhcp_server", { interface: "lan" })).toContain("lease-time=30m");
  expect(command.mock.calls[0]?.[0]).toBe(":put [/ip dhcp-server add interface=lan]");
});
test("DHCPv6 allows static address bindings alongside a delegated prefix pool", async () => {
  command.mockResolvedValueOnce("*A").mockResolvedValueOnce("*A name=srv interface=lan");
  expect(
    await run("create_ipv6_dhcp_server", { name: "srv", interface: "lan", prefix_pool: "pd" }),
  ).toContain("success");
  expect(command.mock.calls[0]?.[0]).toContain("prefix-pool=pd");
  expect(command.mock.calls[0]?.[0]).not.toContain("address-pool=");
});
test("ND interface copies retain omission and explicit enable", async () => {
  for (const disabled of [undefined, false]) {
    command
      .mockClear()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1");
    expect(await run("add_ipv6_nd", { interface: "lan", copy_from: "*A", disabled })).toContain(
      "verified *F",
    );
    expect(command.mock.calls[1]?.[0]?.includes(" disabled=no")).toBe(disabled === false);
  }
});
test("an invalid alert ID is never reused as selector", async () => {
  command.mockResolvedValueOnce("*A *B");
  expect(await run("add_dhcp_alert", { interface: "lan" })).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(1);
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
    .mockResolvedValueOnce("*2")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true");
  expect(await run("add_dhcp_alert", { ...args, confirm_scripts: true })).toContain("verified");
  expect(command.mock.calls[1]?.[0]).toContain("on-alert=notify");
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

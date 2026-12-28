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

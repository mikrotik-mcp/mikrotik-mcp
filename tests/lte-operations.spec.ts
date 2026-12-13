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

test("eSIM provisioning never activates, forwards secrets, or retries", async () => {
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

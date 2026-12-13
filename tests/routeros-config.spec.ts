import { globalSetFields } from "../src/core/routeros-config-fields";
import type { FieldList } from "../src/core/routeros-config-fields";
import { cliToolForQuery } from "../src/core/tool-search";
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

function sample(spec: FieldList) {
  const flag = spec.switches?.split(" ")[0];
  return flag
    ? { properties: { [flag]: false }, expected: `${flag}=no` }
    : {
        properties: { [spec.values!.split(" ")[0]!]: 1 },
        expected: `${spec.values!.split(" ")[0]}=1`,
      };
}

test("each singleton previews its exact field set and emits only the confirmed property", async () => {
  for (const [menu, spec] of Object.entries(globalSetFields)) {
    command.mockClear();
    const preview = await run("configure_routeros_settings", { menu });
    expect(JSON.parse(preview as string).menu).toBe(menu);
    expect(command).not.toHaveBeenCalled();
    const { properties, expected } = sample(spec);
    expect(cliToolForQuery(`${menu}/set`)).toBe("configure_routeros_settings");
    command.mockResolvedValueOnce("");
    expect(
      await run("configure_routeros_settings", { menu, confirm_menu: menu, properties }),
    ).toContain("accepted");
    expect(command.mock.calls[0]?.[0]).toBe(
      `/${menu.slice(1).replaceAll("/", " ")} set ${expected}`,
    );
  }
});
test("rejects foreign menus, mixed fields, empty changes, secrets and wrong confirmations before I/O", async () => {
  const menu = "/ip/nat-pmp";
  await expect(run("configure_routeros_settings", { menu: "/system/script" })).rejects.toThrow();
  for (const properties of [
    {},
    { enabled: "true" },
    { enabled: true, password: "x" },
    { enabled: true, numbers: "*1" },
  ]) {
    expect(
      await run("configure_routeros_settings", { menu, confirm_menu: menu, properties }),
    ).toMatch(/^Error/);
  }
  expect(
    await run("configure_routeros_settings", {
      menu,
      confirm_menu: "/other",
      properties: { enabled: true },
    }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});
test("settings preserve explicit false values and fail closed on device rejection", async () => {
  command.mockResolvedValueOnce("failure: no permissions");
  const menu = "/ip/nat-pmp";
  expect(
    await run("configure_routeros_settings", {
      menu,
      properties: { enabled: false },
      confirm_menu: menu,
    }),
  ).toMatch(/^Error/);
  expect(command.mock.calls[0]?.[0]).toBe("/ip nat-pmp set enabled=no");
});

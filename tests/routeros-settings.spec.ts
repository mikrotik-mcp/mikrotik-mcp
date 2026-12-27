import { settingsFields } from "../src/core/routeros-menus";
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

test("every supported global settings menu selects literal fields on the device", async () => {
  for (const [menu, projection] of Object.entries(settingsFields)) {
    const first = projection.split(",")[0]!;
    expect(projection).toMatch(/^[a-z0-9.,-]+$/);
    // Wiliot exposes a numeric refresh interval, never the token itself.
    const fields = projection
      .split(",")
      .filter((k) => !(menu === "/iot/wiliot/options" && k === "token-refresh-handicap"));
    expect(fields.join(",")).not.toMatch(/password|passphrase|signature|token|secret|private-key/);
    expect(cliToolForQuery(`${menu}/print`)).toBe("read_routeros_settings");
    command.mockResolvedValueOnce(
      JSON.stringify({ [first]: false, password: "sensitive", unknown: true }),
    );
    const result = await run("read_routeros_settings", { menu });
    expect(JSON.parse(result as string)).toEqual({ menu, values: { [first]: false } });
    const cli = command.mock.calls.at(-1)?.[0];
    expect(cli).toContain(`[${menu.replaceAll("/", " ").trim().replace(/^/, "/")} print as-value]`);
    expect(cli).not.toContain("show-sensitive");
    expect(cli).toContain(`"${first}"`);
  }
});
test("fails closed on unknown settings paths and unrecognized replies", async () => {
  await expect(run("read_routeros_settings", { menu: "/system/script" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  for (const raw of ['{"password":"secret"}', "failure: command rejected", "[]", "bad JSON"]) {
    command.mockResolvedValueOnce(raw);
    expect(await run("read_routeros_settings", { menu: "/user-manager/database" })).toMatch(
      /^Error/,
    );
  }
});

test.each(["mode", "reset", "wps"])(
  "RouterBOARD %s button status excludes event scripts",
  async (button) => {
    const menu = `/system/routerboard/${button}-button`;
    command.mockResolvedValueOnce(
      JSON.stringify({ enabled: false, "hold-time": "3s", "on-event": "private" }),
    );
    const result = await run("read_routeros_settings", { menu });
    expect(JSON.parse(result as string).values).toEqual({ enabled: false, "hold-time": "3s" });
    expect(command.mock.calls[0]?.[0]).not.toContain("on-event");
  },
);

test("distinguishes empty projections and interrupted hardware reads from malformed settings", async () => {
  const menu = "/system/routerboard/settings";
  command
    .mockResolvedValueOnce("[]\r\n")
    .mockResolvedValueOnce("interrupted\n")
    .mockResolvedValueOnce("[1]");
  expect(await run("read_routeros_settings", { menu })).toMatch(
    /^Error: No supported settings returned/,
  );
  expect(await run("read_routeros_settings", { menu })).toMatch(
    /^Error: RouterOS interrupted.*hardware/,
  );
  expect(await run("read_routeros_settings", { menu })).toMatch(/^Error: Expected RouterOS JSON/);
});

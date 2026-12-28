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

test.each(["default", "caps-mode-script", "custom-script", "script"])(
  "default configuration %s never returns source",
  async (view) => {
    const meta = { length: 50, bridge: true, firewall: false, wifi: true, dhcp: false };
    command
      .mockResolvedValueOnce(JSON.stringify({ ...meta, source: "private" }))
      .mockResolvedValueOnce("private");
    expect(JSON.parse((await run("inspect_default_configuration", { view })) as string)).toEqual({
      view,
      ...meta,
    });
    expect(command.mock.calls[0]?.[0]).toContain(
      `[/system default-configuration${view === "default" ? "" : ` ${view}`} print as-value]`,
    );
    expect(command.mock.calls[0]?.[0]).not.toContain(":put $body");
    expect(await run("inspect_default_configuration", { view })).toMatch(/^Error/);
  },
);

test.each(["caps-mode-script", "custom-script", "script"])(
  "gets %s metadata on the root and matching subview without returning a script",
  async (value_name) => {
    const meta = { length: 50, bridge: false, firewall: true, wifi: false, dhcp: true };
    for (const view of ["default", value_name]) {
      command.mockResolvedValueOnce(JSON.stringify({ ...meta, source: "hidden" }));
      const reply = await run("inspect_default_configuration", {
        view,
        value_name,
        as_string: true,
        as_string_value: true,
      });
      expect(JSON.parse(reply as string)).toEqual({ view, value_name, ...meta });
      const query = command.mock.calls.at(-1)?.[0];
      expect(query).toContain(
        `:local body [/system default-configuration${view === "default" ? "" : ` ${view}`} get value-name=${value_name} as-string as-string-value]`,
      );
      expect(query).not.toMatch(/:put \$body|:execute|:parse/);
    }
  },
);
test("rejects mismatched configuration fields and unsupported get flags without I/O", async () => {
  for (const args of [
    { view: "script", value_name: "custom-script" },
    { view: "default", as_string: true },
  ])
    expect(await run("inspect_default_configuration", args)).toMatch(/^Error:/);
  await expect(
    run("inspect_default_configuration", { view: "default", value_name: "bad; /quit" }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test.each([
  ["/container/log/print", "time"],
  ["/user/ssh-keys/private/print", "user"],
  ["/system/ntp/monitor-peers", "offset"],
  ["/iot/mqtt/subscriptions/monitor-data", "broker"],
])("metadata for %s never forwards unrelated data", async (action, field) => {
  const input = { action, limit: 2 };
  command
    .mockResolvedValueOnce(
      JSON.stringify([
        { [field]: "ok", message: "private", key: "private", topic: "private", data: "private" },
      ]),
    )
    .mockResolvedValueOnce("private");
  expect(JSON.parse((await run("inspect_routeros_metadata", input)) as string)).toEqual([
    { [field]: "ok" },
  ]);
  const sample = command.mock.calls[0]?.[0] ?? "";
  expect(sample).toContain("[:pick $rows 0 2]");
  expect(sample).toContain(":set ($rows->$idx) $selected");
  expect(sample.indexOf(":local selected")).toBeLessThan(sample.indexOf(":serialize"));
  expect(command.mock.calls[0]?.[0]).not.toMatch(
    /[,=](?:message|data|topic|private-key|info)[, \]]/,
  );
  expect(await run("inspect_routeros_metadata", input)).toMatch(/^Error/);
});

test("limits NTP samples by peer rather than by property on a single-peer CHR", async () => {
  const input = { action: "/system/ntp/monitor-peers", limit: 1 };
  command.mockResolvedValueOnce('[{".id":"*1","address":"192.0.2.1","delay":41,"stratum":2}]');
  expect(JSON.parse((await run("inspect_routeros_metadata", input)) as string)).toEqual([
    { address: "192.0.2.1", delay: 41, stratum: 2 },
  ]);
  const query = command.mock.calls[0]?.[0] ?? "";
  expect(query).toContain('[:typeof ($rows->0)]!="array"');
  expect(query).toContain(":set rows {$rows}");
  expect(query.indexOf(":set rows")).toBeLessThan(query.indexOf("[:pick $rows 0 1]"));
});
test("empty metadata is serialized as an explicit array while invalid replies remain errors", async () => {
  const input = { action: "/user/ssh-keys/private/print" };
  command.mockResolvedValueOnce("[]").mockResolvedValueOnce("null");
  expect(await run("inspect_routeros_metadata", input)).toBe("[]");
  expect(command.mock.calls[0]?.[0]).toContain(':if ([:len $rows]=0) do={ :put "[]" }');
  expect(await run("inspect_routeros_metadata", input)).toMatch(/^Error/);
});

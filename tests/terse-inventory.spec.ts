import { expect, test, vi } from "vite-plus/test";
import { moduleCatalog } from "../src/tools";
import { z } from "zod";
const cmd = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: cmd }));
function call(name: string, args: Record<string, unknown>) {
  const t = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return t.handler(z.object(t.inputSchema ?? {}).parse(args) as never, {
    info: vi.fn(),
    error: vi.fn(),
  });
}
test.each(["list_routes", "list_interfaces", "list_containers", "get_system_health"])(
  "%s preserves terse layout with bounded redaction",
  async (name) => {
    cmd.mockResolvedValueOnce(
      `0 R name="two words" password="secret"${
        name === "list_containers" ? ' env="TOKEN=secret"' : ""
      }${"x".repeat(20000)}`,
    );
    const out = await call(name, { terse: true });
    expect(out).toContain('0 R name="two words"');
    expect(out).not.toContain("secret");
    expect(out).toContain("# truncated");
    expect(cmd.mock.calls.at(-1)?.[0]).toContain(
      "print terse without-paging from=[:pick $ids 0 100]",
    );
  },
);
test.each(["0", "1", "42"])(
  "count %s shares log predicates without reading bodies",
  async (count) => {
    const opts = {
      topics: "info,error",
      prefix_filter: "test",
      message_filter: "event",
      time_filter: "1h",
      print_as: "detail",
    };
    cmd.mockResolvedValueOnce("rows").mockResolvedValueOnce(count);
    await call("get_logs", opts);
    expect(await call("get_logs", { ...opts, count_only: true })).toBe(count);
    expect(cmd.mock.calls.at(-1)?.[0]).toBe(
      cmd.mock.calls.at(-2)?.[0].replace("print detail", "print count-only"),
    );
  },
);

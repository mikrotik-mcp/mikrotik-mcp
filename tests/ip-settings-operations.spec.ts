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

test.each(["ipv4", "ipv6"])("projects IDs and explicit negative filters for %s", async (family) => {
  command.mockResolvedValueOnce(" 0 .id=*A protocol=tcp");
  const tool = family === "ipv6" ? "list_ipv6_firewall_connections" : "list_firewall_connections";
  expect(
    await run(tool, { seen_reply: false, assured: true, show_ids: true, tcp_state: "established" }),
  ).toContain("*A");
  expect(command.mock.calls[0]?.[0]).toBe(
    `${family === "ipv6" ? "/ipv6" : "/ip"} firewall connection print terse show-ids where tcp-state="established" seen-reply=no assured=yes`,
  );
});
test("rejects malformed or denied connection counts", async () => {
  command.mockResolvedValueOnce("failure: no permission").mockResolvedValueOnce("unknown");
  for (const name of ["list_firewall_connections", "list_ipv6_firewall_connections"])
    expect(await run(name, { count_only: true })).toContain("Error:");
});

test.each(["ipv4", "ipv6"])("removes exactly one verified %s session", async (family) => {
  const input = { family, connection_id: "*2A", confirm: true };
  await expect(
    run("remove_firewall_connections", { ...input, connection_id: "*1,*2" }),
  ).rejects.toThrow();
  expect(await run("remove_firewall_connections", { ...input, confirm: false })).toContain(
    "Error:",
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("").mockResolvedValueOnce("0");
  expect(await run("remove_firewall_connections", input)).toContain("absent");
  expect(command.mock.calls[1]?.[0]).toBe(
    `${family === "ipv6" ? "/ipv6" : "/ip"} firewall connection remove numbers=*2A`,
  );
});
test("rechecks a stale entry without issuing a second removal", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0");
  expect(
    await run("remove_firewall_connections", {
      family: "ipv4",
      connection_id: "*A",
      confirm: true,
    }),
  ).toContain("absent");
  expect(command.mock.calls.filter(([cmd]) => String(cmd).includes(" remove "))).toHaveLength(1);
});
test("ignores an expired connection ID", async () => {
  command.mockResolvedValueOnce("0");
  expect(
    await run("remove_firewall_connections", {
      family: "ipv4",
      connection_id: "*F",
      confirm: true,
    }),
  ).toContain("expired");
  expect(command).toHaveBeenCalledTimes(1);
});

const flow = {
  client: "192.0.2.1",
  destination: "192.0.2.2",
  protocol: "udp",
  dst_port: 5004,
  interval_ms: 250,
};
test.each([false, true])(
  "isolates matched flow counters and neighbor metadata (v6 %s)",
  async (v6) => {
    const input = v6 ? { ...flow, client: "2001:db8::1", destination: "2001:db8::2" } : flow;
    command
      .mockResolvedValueOnce(
        '[{".id":"*1","connection-mark":"wan1","orig-bytes":120,"repl-bytes":30},{".id":"*2"}]',
      )
      .mockResolvedValueOnce(
        '[{".id":"*1","connection-mark":"wan1","orig-bytes":155,"repl-bytes":2},{".id":"*3"}]',
      )
      .mockResolvedValueOnce('[{"interface":"bridge","mac-address":"secret"}]');
    const out = (await run("sample_connection_counters", input)) as string;
    expect(out).not.toContain("secret");
    expect(JSON.parse(out)).toMatchObject({
      matched: 1,
      expired_or_changed: 1,
      new_or_changed: 1,
      client_interfaces: ["bridge"],
      by_connection_mark: {
        wan1: { "orig-bytes": 35, "repl-bytes": "reset", "orig-packets": "unavailable" },
      },
    });
    const first = command.mock.calls[0][0];
    expect(first).toContain(v6 ? "/ipv6 firewall" : "/ip firewall");
    expect(first).toContain(
      `where src-address=${input.client} and dst-address=${input.destination} and protocol=udp and dst-port=5004`,
    );
    expect(command.mock.calls[1][0]).toBe(first);
    expect(command.mock.calls[2][0]).toContain(`proplist=interface where address=${input.client}`);
  },
);
test("unsupported flow fields are distinct from an empty match", async () => {
  command.mockResolvedValueOnce("expected end of command").mockResolvedValueOnce("[]");
  expect(await run("sample_connection_counters", flow)).toContain("unavailable");
  expect(await run("sample_connection_counters", flow)).toContain("No matching");
  expect(await run("sample_connection_counters", { ...flow, client: "::1" })).toContain(
    "must match",
  );
  expect(command).toHaveBeenCalledTimes(2);
});

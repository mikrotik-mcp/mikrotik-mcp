import { expect, test, vi } from "vite-plus/test";
import { queueTools } from "../src/tools/queue";
const command = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
test("stats preserve filters, counters and the default configuration view", async () => {
  const call = (name: string, args: Record<string, unknown>) =>
    queueTools
      .find((t) => t.name === name)!
      .handler(args as never, { info: vi.fn(), error: vi.fn() });
  const stats = "rate=0 bytes=42 packets=1 dropped=0";
  command.mockResolvedValue(stats);
  expect(
    await call("list_queue_trees", { stats: true, parent_filter: "wan", disabled_only: true }),
  ).toContain(stats);
  expect(await call("get_queue_tree", { stats: true, name: "trial node" })).toContain(stats);
  await call("get_queue_tree", { name: "trial node" });
  await call("list_queue_trees", {});
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    '/queue tree print stats where parent="wan" disabled=yes',
    '/queue tree print stats where name="trial node"',
    '/queue tree print detail where name="trial node"',
    "/queue tree print",
  ]);
  command.mockResolvedValueOnce("failure: denied");
  expect(await call("list_queue_trees", { stats: true })).toMatchObject({ isError: true });
});

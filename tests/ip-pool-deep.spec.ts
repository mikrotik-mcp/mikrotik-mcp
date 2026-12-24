import { beforeEach, expect, test, vi } from "vite-plus/test";
import { ipPoolTools } from "../src/tools/ip-pool";

const execute = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: execute }));

const ctx = { device: "lab", info: vi.fn() };
async function call(name: string, args: Record<string, unknown>) {
  const tool = ipPoolTools.find((entry) => entry.name === name);
  if (!tool) throw new Error(`${name} missing`);
  return tool.handler(args as never, ctx as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  execute.mockResolvedValue("");
});

test("creation reports a router rejection", async () => {
  execute.mockResolvedValueOnce("failure: invalid range");
  expect(await call("create_ip_pool", { name: "bad", ranges: "bad" })).toContain(
    "Failed to create",
  );
});

test("update does not send a no-op and can clear the next-pool chain", async () => {
  expect(await call("update_ip_pool", { name: "clients" })).toBe("No updates specified.");
  expect(execute).not.toHaveBeenCalled();
  execute.mockResolvedValueOnce("").mockResolvedValueOnce("name=clients");
  expect(
    await call("update_ip_pool", { name: "clients", next_pool: "", comment: "managed" }),
  ).toContain("updated successfully");
  expect(execute.mock.calls[0][0]).toContain("!next-pool");
  expect(execute.mock.calls[0][0]).toContain("comment=managed");
});

test("remove refuses an occupied pool before any delete", async () => {
  execute.mockResolvedValueOnce("1").mockResolvedValueOnce("2");
  expect(await call("remove_ip_pool", { name: "clients" })).toContain(
    "addresses are currently in use",
  );
  expect(execute.mock.calls.some((args) => String(args[0]).includes("/ip pool remove"))).toBe(
    false,
  );
});

test("expansion reports absent or unparseable existing ranges", async () => {
  expect(
    await call("expand_ip_pool", { name: "missing", additional_ranges: "192.0.2.1-192.0.2.2" }),
  ).toContain("not found");
  execute.mockResolvedValueOnce("name=clients");
  expect(
    await call("expand_ip_pool", { name: "clients", additional_ranges: "192.0.2.1-192.0.2.2" }),
  ).toContain("Unable to determine");
});

import { afterEach, expect, test, vi } from "vite-plus/test";
import { getAccessPolicy, installAccessPolicy } from "../src/core/access";
import { createContext } from "../src/core/context";
import { toolGatewayTools } from "../src/tools/tool-gateway";
const saved = getAccessPolicy();
const base = {
  ts: 12345,
  device: "lab",
  tool: "invoke_tool",
  durationMs: 3,
  output: "",
  input: '{"name":"list_files"}',
};
const events = [
  {
    ...base,
    id: "visible",
    isError: true,
    error: "password=secret123",
    restFallback: "password=secret123",
    reason: "password=secret123",
    input: JSON.stringify({ name: "list_files", note: "a".repeat(360) }),
  },
  { ...base, id: "hidden", input: '{"name":"remove_file"}' },
  { ...base, id: "direct", tool: "remove_file" },
  { ...base, id: "invalid", input: "{" },
  { ...base, id: "missing", input: "{}" },
  { ...base, id: "unknown", device: undefined },
  { ...base, id: "elsewhere", device: "other" },
];
vi.mock("../src/observability/recorder", async (original) => ({
  ...(await original<object>()),
  getEventStore: () => ({
    get: (id: string) => events.find((e) => e.id === id),
    query: () => events,
    total: () => events.length,
  }),
}));
afterEach(() => installAccessPolicy(saved));
async function read(name: string, input: Record<string, unknown>) {
  const result = await toolGatewayTools
    .find((t) => t.name === name)!
    .handler(input as never, createContext());
  return JSON.parse(typeof result === "string" ? result : result.text);
}
test.each([{ devices: ["lab"] }, { denyDevices: ["other"] }])(
  "summaries and details enforce the same access restrictions for %j",
  async (scope) => {
    installAccessPolicy({ enabled: true, scope: { ...scope, denyTools: ["remove_file"] } });
    const list = await read("list_tool_calls", { since: 123, until: 23456, device: "lab" });
    expect(list.calls).toMatchObject([{ id: "visible", outcome: "error" }]);
    expect(list.calls[0].input).toHaveLength(301);
    const detail = await read("get_tool_call", { call_id: "visible" });
    expect(detail.call.id).toBe("visible");
    expect(JSON.stringify([list, detail])).not.toContain("secret123");
    for (const event of events.slice(1))
      await expect(read("get_tool_call", { call_id: event.id })).rejects.toThrow(/denied/i);
    await expect(read("list_tool_calls", { device: "other" })).rejects.toThrow(/denied/i);
  },
);

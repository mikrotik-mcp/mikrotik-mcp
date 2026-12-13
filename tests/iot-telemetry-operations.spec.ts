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

test.each(["connect", "disconnect", "subscribe", "unsubscribe"])(
  "MQTT %s uses an existing broker and one exact topic when required",
  async (action) => {
    const topic = action.endsWith("subscribe") ? "lab/sensor" : undefined;
    const qos = action === "subscribe" ? 0 : undefined;
    const input = {
      action,
      broker: "lab",
      topic,
      qos,
      confirm_target: [action, "lab", topic].filter(Boolean).join(" "),
    };
    await expect(run("manage_iot_mqtt_session", { ...input, topic: "#" })).rejects.toThrow();
    expect(await run("manage_iot_mqtt_session", { ...input, broker: "other" })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(await run("manage_iot_mqtt_session", input)).toContain("accepted");
    expect(command.mock.calls[1]?.[0]).toBe(
      `/iot mqtt ${action} broker=lab${topic ? " topic=lab/sensor" : ""}${qos === 0 ? " qos=0" : ""}`,
    );
  },
);

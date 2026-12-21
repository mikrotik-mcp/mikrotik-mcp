import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../src/config";
import type { ToolContext } from "../src/core/context";
import { getConfig, setConfig, setPluginDashboardUrl } from "../src/core/runtime";
import { deviceTools } from "../src/tools/devices";

const initial = getConfig();
const ctx: ToolContext = { device: "main", info: vi.fn(), error: vi.fn() };
beforeEach(() =>
  setConfig(
    MikrotikConfigSchema.parse({
      devices: {
        main: {
          host: "192.0.2.1",
          port: 2222,
          username: "admin",
          password: "hidden-password",
          description: "HQ",
        },
        backup: {
          host: "198.51.100.2",
          username: "operator",
          keyFilename: "/secrets/key",
          fallbackHosts: ["198.51.100.3"],
        },
      },
      defaultDevice: "main",
    }),
  ),
);
afterEach(() => setConfig(initial));

test("the plugin reports the bound dashboard address before a router is configured", async ({
  onTestFinished,
}) => {
  setConfig(MikrotikConfigSchema.parse({ devices: {} }));
  setPluginDashboardUrl("http://127.0.0.1:49152");
  onTestFinished(() => setPluginDashboardUrl(undefined));
  const result = await deviceTools[0].handler({} as never, ctx);
  expect(result).toContain("CONFIGURED MIKROTIK DEVICES (0)");
  expect(result).toContain("Dashboard: http://127.0.0.1:49152");
});

test("inventory reports names, default, auth and endpoints without credentials", async () => {
  const result = await deviceTools[0].handler({} as never, ctx);
  if (typeof result !== "string") throw new TypeError("Expected device inventory text");
  expect(result).toContain("CONFIGURED MIKROTIK DEVICES (2)");
  expect(result).toContain("main (default): admin@192.0.2.1:2222 [auth: password]");
  expect(result).toContain("backup: operator@198.51.100.2:22 [auth: key]");
  expect(result).toContain("198.51.100.3");
  expect(result).not.toContain("hidden-password");
  expect(result).not.toContain("/secrets/key");
});

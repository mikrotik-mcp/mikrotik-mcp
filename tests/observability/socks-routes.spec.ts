import { beforeEach, expect, test, vi } from "vite-plus/test";
import { executeMikrotikCommand } from "../../src/core/connector";
import { assertDeviceAccess } from "../../src/core/scoped-access";
import { socksRoutes } from "../../src/observability/socks-routes";

vi.mock("../../src/core/connector", () => ({ executeMikrotikCommand: vi.fn() }));
vi.mock("../../src/core/scoped-access", () => ({ assertDeviceAccess: vi.fn() }));
vi.mock("../../src/core/runtime", async (orig) => ({
  ...(await orig<typeof import("../../src/core/runtime")>()),
  resolveDeviceName: (id: string) => id,
  getDevice: () => ({
    socks5: { containerName: "customer-socks", publicHost: "proxy.example", publicPort: 1080 },
  }),
}));
vi.mock("../../src/observability/recorder", () => ({ recordToolCall: vi.fn() }));
const run = vi.mocked(executeMikrotikCommand);
beforeEach(() => vi.resetAllMocks());
async function request(body?: unknown, origin?: string) {
  const url = new URL("http://localhost/api/socks/service?device=home");
  return (await socksRoutes(
    new Request(
      url,
      body === undefined
        ? {}
        : {
            method: "POST",
            headers: { "content-type": "application/json", ...(origin && { origin }) },
            body: JSON.stringify(body),
          },
    ),
    url,
  ))!;
}
test("projects the configured service and never returns unrelated environment data", async () => {
  run.mockImplementation(async (command) => {
    if (command === "/ip socks print") return "enabled: no";
    if (command.startsWith(":local ids [/container find")) return "1\n*1";
    if (command.includes("/container print detail"))
      return 'Flags: R - RUNNING\n0 R ;;; managed\n name=customer-socks interface=veth-socks logging=yes start-on-boot=yes env-current="PRIVATE_VALUE"';
    if (command.includes("/interface veth print"))
      return "0 R name=veth-socks address=172.22.108.2/30";
    if (command.includes("/ip firewall mangle print"))
      return "0 ;;; Iran via fiber\n src-address=172.22.108.2 action=mark-routing new-routing-mark=FIBER_IR dst-address-list=IR\n1 ;;; unrelated\n src-address=172.1.1.2 action=mark-routing new-routing-mark=OTHER";
    if (command.includes("/container get *1 envlists")) return "HOME";
    if (command.includes("/container envs find where list=HOME key=RADIUS_SERVER"))
      return "172.22.108.1:1812";
    throw new Error("Unexpected command");
  });
  const body = await (await request()).json();
  expect(body).toMatchObject({
    configured: true,
    container: { name: "customer-socks", state: "running", logging: true },
    radiusServer: "172.22.108.1:1812",
    routing: [{ table: "FIBER_IR", destinationList: "IR" }],
  });
  expect(JSON.stringify(body)).not.toContain("PRIVATE_VALUE");
});
test("rejects foreign origins, selecting another container, and disallowed writes before SSH", async () => {
  expect((await request({ action: "stop" }, "https://other.example")).status).toBe(403);
  expect((await request({ action: "stop", name: "unrelated" })).status).toBe(400);
  vi.mocked(assertDeviceAccess).mockImplementation((_devices, tool) => {
    if (tool === "stop_container") throw new Error("denied");
  });
  expect((await request({ action: "stop" })).status).toBe(403);
  expect(run).not.toHaveBeenCalled();
});

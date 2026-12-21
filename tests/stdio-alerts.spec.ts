import { expect, test, vi } from "vite-plus/test";
import { runStdio } from "../src/transport/stdio";
const fake = vi.hoisted(() => ({
  alert: vi.fn(),
  log: vi.fn(async () => {}),
  connect: vi.fn(),
  disabled: false,
  update: vi.fn(),
}));
vi.mock("@modelcontextprotocol/sdk/server/stdio.js", () => ({ StdioServerTransport: class {} }));
vi.mock("../src/core/runtime", () => ({
  getConfig: () => ({ disableUpdateCheck: fake.disabled }),
}));
vi.mock("../src/core/update-check", () => ({ checkForUpdate: fake.update }));
vi.mock("../src/server", () => ({
  createServer: () => ({
    server: { connect: fake.connect, server: { sendLoggingMessage: fake.log } },
    toolCount: 3,
    promptCount: 2,
    uiViewCount: 1,
    readOnly: fake.disabled,
  }),
}));
vi.mock("../src/alerts/channels", () => ({ setMcpAlertSender: fake.alert }));
test("stdio forwards severity, optional context and available releases only", async () => {
  fake.disabled = true;
  await runStdio();
  expect(fake.update).not.toHaveBeenCalled();
  const send = fake.alert.mock.calls[0][0];
  for (const severity of ["critical", "high", "low"])
    send({
      kind: "load",
      title: "CPU",
      ruleId: "high-cpu",
      severity,
      ...(severity === "low" ? {} : { device: "lab", body: "hot" }),
    });
  expect(fake.log.mock.calls).toMatchObject([
    [{ level: "error", data: expect.stringContaining("lab") }],
    [{ level: "error", data: expect.stringContaining("hot") }],
    [{ level: "info", data: expect.not.stringContaining("undefined") }],
  ]);
  fake.disabled = false;
  fake.update
    .mockResolvedValueOnce({ release: null })
    .mockResolvedValueOnce({ release: { isNewer: true, version: "8.0.0", name: "Stable" } })
    .mockResolvedValueOnce({ release: { isNewer: true, version: "8.1.0" } });
  await runStdio();
  await runStdio();
  await runStdio();
  expect(fake.log).toHaveBeenCalledTimes(5);
  expect(fake.log).toHaveBeenCalledWith({ level: "info", data: expect.stringContaining("Stable") });
  expect(fake.log).toHaveBeenLastCalledWith({
    level: "info",
    data: expect.stringContaining("8.1.0"),
  });
});

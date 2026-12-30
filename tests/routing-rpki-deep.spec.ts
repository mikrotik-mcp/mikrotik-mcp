import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { routingRpkiTools } from "../src/tools/routing-rpki";

const command = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx = { device: "lab", info: vi.fn() };
function call(name: string, args: Record<string, unknown> = {}) {
  const tool = routingRpkiTools.find((item) => item.name === name);
  if (!tool) throw new Error(name);
  return tool.handler(z.object(tool.inputSchema!).parse(args) as never, ctx as never);
}
beforeEach(() => {
  command.mockReset().mockResolvedValue("");
});

test("listing distinguishes unsupported, empty, and filtered sessions", async () => {
  command
    .mockResolvedValueOnce("bad command name")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0 group=core");
  expect(await call("list_rpki_sessions")).toContain("not available");
  expect(await call("list_rpki_sessions")).toBe("No RPKI sessions found.");
  expect(await call("list_rpki_sessions", { group_filter: "core" })).toContain("group=core");
  expect(command.mock.calls[2][0]).toBe("/routing rpki print detail show-ids where group=core");
});

test("adding a session includes timing, VRF, and disabled state and reports device failure", async () => {
  command
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("failure: invalid cache");
  const args = {
    group: "core",
    address: "192.0.2.4",
    port: 8282,
    refresh_interval: "10m",
    retry_interval: "30s",
    expire_interval: "2h",
    vrf: "main",
    comment: "validator",
    disabled: true,
  };
  expect(await call("add_rpki_session", args)).toContain("verified *A");
  expect(command.mock.calls[0][0]).toContain(
    "refresh-interval=600 expire-interval=7200 retry-interval=30 vrf=main comment=validator disabled=yes",
  );
  expect(await call("add_rpki_session", args)).toContain("rejected creation");
});

test("update omits router call for no changes and reads details only after success", async () => {
  expect(await call("update_rpki_session", { session_id: "*A" })).toBe("No updates specified.");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("failure: denied");
  expect(await call("update_rpki_session", { session_id: "*A", disabled: false })).toContain(
    "Failed to update",
  );
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce("").mockResolvedValueOnce("0 group=core disabled=no");
  expect(
    await call("update_rpki_session", { session_id: "*A", comment: "", disabled: false }),
  ).toContain("disabled=no");
  expect(command.mock.calls[1][0]).toContain('comment="" disabled=no');
  expect(command.mock.calls[2][0]).toBe("/routing rpki print detail where .id=*A");
});

test("runtime filters resolve internal group IDs without returning configuration fields", async () => {
  const view = "state";
  const config = [{ group: "edge lab", address: "192.0.2.1", port: 323, comment: "private" }];
  const active = {
    address: "192.0.2.1",
    port: 323,
    group: "*F3FDE800",
    state: "sync",
    version: 2,
    serial: 0,
    expires: "2h",
  };
  const sessions = [active, { ...active, group: "other", port: 8282 }];
  command.mockResolvedValue(JSON.stringify({ config, sessions }));
  const result = await call("list_rpki_sessions", { view, group_filter: "edge lab" });
  expect(JSON.parse(z.string().parse(result))).toEqual({
    sessions: [{ ...active, group: "edge lab" }],
  });
  expect(command.mock.calls[0][0]).toContain("/routing rpki session print as-value");
  expect(command.mock.calls[0][0]).toContain("proplist=group,address,port where disabled=no");
  expect(command.mock.calls[0][0]).not.toContain("edge lab");
  expect(await call("list_rpki_sessions", { view, group_filter: "absent" })).toContain("No RPKI");
  expect(await call("list_rpki_sessions", { view, group_filter: "other" })).toContain("other");
});

test("shared validator addresses cannot silently mislabel sessions", async () => {
  const view = "state";
  const endpoint = { address: "192.0.2.1", port: 323 };
  const sessions = [{ ...endpoint, group: "*123", state: "error" }];
  const config = ["a", "b"].map((group) => ({ ...endpoint, group }));
  command.mockResolvedValue(JSON.stringify({ config, sessions }));
  expect(await call("list_rpki_sessions", { view, group_filter: "b" })).toMatch(
    /^Error:.*uniquely/,
  );
  expect(await call("list_rpki_sessions", { view })).toContain('"group_ref":"*123"');
  command.mockResolvedValue("failure: denied");
  expect(await call("list_rpki_sessions", { view })).toMatch(/^Error:/);
  expect(await call("list_rpki_sessions")).toMatch(/^Error:/);
});

test.each([
  { refresh_interval: 0 },
  { refresh_interval: "86401s" },
  { expire_interval: "599" },
  { expire_interval: 172801 },
  { retry_interval: 7201 },
  { retry_interval: "1.5s" },
  { address: "validator.example" },
  { group: " " },
])("rejects invalid RPKI fields before SSH %j", (patch) => {
  expect(() =>
    call("add_rpki_session", { group: "core", address: "192.0.2.1", ...patch }),
  ).toThrow();
  expect(() => call("update_rpki_session", { session_id: "*A", ...patch })).toThrow();
  expect(command).not.toHaveBeenCalled();
});

test("RPKI accepts IPv6 and interval limits and requires a returned row", async () => {
  command.mockResolvedValueOnce("").mockResolvedValueOnce("address=2001:db8::1");
  const input = {
    session_id: "*1",
    address: "2001:db8::1",
    refresh_interval: 86400,
    expire_interval: "2d",
    retry_interval: 7200,
  };
  expect(await call("update_rpki_session", input)).toContain("2001:db8::1");
  expect(command.mock.calls[0][0]).toContain(
    "refresh-interval=86400 expire-interval=172800 retry-interval=7200",
  );
  expect(await call("update_rpki_session", input)).toContain("unconfirmed");
  expect(await call("add_rpki_session", { address: "192.0.2.1", group: "lab" })).toContain(
    "unconfirmed",
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain("port=8282");
});

test("toggle and removal report unsupported or failed commands before success", async () => {
  command
    .mockResolvedValueOnce("failure: denied")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("bad command name");
  expect(await call("set_rpki_session_enabled", { session_id: "*A", enabled: false })).toContain(
    "Failed to update",
  );
  expect(command.mock.calls[0][0]).toBe("/routing rpki set numbers=*A disabled=yes");
  expect(await call("set_rpki_session_enabled", { session_id: "*A", enabled: true })).toContain(
    "enabled",
  );
  expect(command.mock.calls[1][0]).toBe("/routing rpki set numbers=*A disabled=no");
  expect(await call("remove_rpki_session", { session_id: "*A" })).toContain("removed successfully");
  expect(await call("remove_rpki_session", { session_id: "*A" })).toContain("not available");
});

import { z } from "zod";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import type { ToolContext } from "../src/core/context";
import { socksTools } from "../src/tools/socks";
import { userManagerTools } from "../src/tools/user-manager";

const execute = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: execute }));
const ctx: ToolContext = { device: "fixture", info: vi.fn(), error: vi.fn() };
const find = (name: string) => [...userManagerTools, ...socksTools].find((t) => t.name === name)!;
const run = (name: string, args = {}) => find(name).handler(args, ctx);
const nas = {
  name: "test-nas",
  address: "192.0.2.2",
  secret_directory: "disk1/service-private",
};
beforeEach(() => execute.mockReset());

test("SOCKS settings and RADIUS authentication groups use distinct read-only menus", async () => {
  execute.mockResolvedValueOnce("version: 5").mockResolvedValueOnce("outer-auths=pap,chap");
  expect(await run("get_socks_settings")).toContain("5");
  expect(await run("list_user_manager_user_groups", { name: "guest users" })).toContain("pap");
  expect(execute.mock.calls.map(([cmd]) => cmd)).toEqual([
    "/ip socks print",
    '/user-manager user group print proplist=name,allowed-auth-methods,offered-eap-methods,outer-auths,inner-auths where name="guest users"',
  ]);
});

test.each([
  ["1", "User exists."],
  ["0", "User does not exist."],
  ["", null],
  ["2", null],
  ["failure: denied", null],
])(
  "existence lookup returns a definite answer only on a verified count (%j)",
  async (out, expected) => {
    execute.mockResolvedValue(out);
    const result = await run("get_user_manager_user", { name: "exact", exists_only: true });
    if (expected) expect(result).toBe(expected);
    else expect(result).toMatchObject({ isError: true });
    expect(execute).toHaveBeenCalledExactlyOnceWith(
      "/user-manager user print count-only where name=exact",
      ctx,
    );
  },
);

test("full user detail redacts both password and OTP, and NAS lookup fetches only metadata", async () => {
  execute
    .mockResolvedValueOnce('name=foo password="hide-1" otp-secret=hide-2')
    .mockResolvedValueOnce("name=proxy address=192.0.2.1");
  expect(await run("get_user_manager_user", { name: "foo" })).not.toContain("hide");
  expect(await run("list_user_manager_routers", { name: "proxy", address: "192.0.2.1" })).toContain(
    "192.0.2.1",
  );
  expect(execute.mock.calls[1][0]).toContain(
    'proplist=name,address,protocol,coa-port,disabled,comment where name="proxy" address="192.0.2.1"',
  );
});

test("NAS counters use one exact router and a single monitor sample", async () => {
  execute.mockResolvedValueOnce("*F").mockResolvedValueOnce("access-requests: 17");
  expect(await run("monitor_user_manager_router", { name: "proxy" })).toContain("17");
  expect(execute.mock.calls.map(([cmd]) => cmd)).toEqual([
    ":put [/user-manager router find where name=proxy]",
    "/user-manager router monitor *F once",
  ]);
  execute.mockReset().mockResolvedValue("*A;*B");
  expect(await run("monitor_user_manager_router", { name: "dup" })).toMatchObject({
    isError: true,
  });
  expect(execute).toHaveBeenCalledTimes(1);
});

test.each(["..", "/usb1/service", "usb1/../service", "usb1/./service", "usb1", "usb1//a"])(
  "rejects a non-service directory %s",
  (path) => {
    expect(
      z.object(find("provision_user_manager_router_secret").inputSchema!).safeParse({
        ...nas,
        secret_directory: path,
      }).success,
    ).toBe(false);
  },
);

test("NAS provisioning generates and compares its private key on-device and compensates only its own writes", async () => {
  execute.mockResolvedValue("created");
  expect(
    await run("provision_user_manager_router_secret", { ...nas, comment: 'qa"; :put $nasKey' }),
  ).toMatch(/^Created/);
  expect(execute).toHaveBeenCalledTimes(1);
  const [cmd] = execute.mock.calls[0];
  expect(cmd).toContain(":local nasKey [:rndstr");
  expect(cmd).toContain('($secretDir . "/radius.secret")');
  expect(cmd).toContain("contents=$nasKey");
  expect(cmd).toContain("shared-secret=$nasKey");
  expect(cmd).toContain("on-error=");
  expect(cmd).toContain("[:len $storedKey] = 64");
  expect(cmd).toContain('!($storedKey ~ "[^a-zA-Z0-9]")');
  expect(cmd).toContain("($storedKey = [/user-manager router get $names shared-secret])");
  expect(cmd).toContain("disabled=yes");
  expect(cmd).toContain("/user-manager router enable $createdNas");
  expect(cmd).toContain(".id=$createdNas name=$nasName address=$nasAddress disabled=yes");
  expect(cmd).toContain("/user-manager router remove $createdNas");
  expect(cmd).toContain("([/file get $fileId contents] = $nasKey)) do={ /file remove $fileId }");
  expect(cmd).not.toContain(":put $nasKey");
  expect(cmd).toContain(String.raw`comment="qa\"; :put \$nasKey"`);
});

test("retries report verified matches, conflicting state and unverified outcomes separately", async () => {
  execute
    .mockResolvedValueOnce("matched")
    .mockResolvedValueOnce("conflict")
    .mockResolvedValueOnce("failure: confidential router error")
    .mockRejectedValueOnce(new Error("confidential transport response"));
  const tool = "provision_user_manager_router_secret";
  expect(await run(tool, nas)).toMatch(/^Verified the existing/);
  expect(await run(tool, nas)).toMatchObject({
    isError: true,
    text: expect.stringMatching(/incomplete/),
  });
  for (let i = 0; i < 2; i++) {
    const result = await run(tool, nas);
    expect(result).toMatchObject({
      isError: true,
      text: expect.stringMatching(/^Could not confirm/),
    });
    expect(JSON.stringify(result)).not.toContain("confidential");
  }
});

test.each(["missing-directory", "uncertain", "failed"])(
  "reports a provisioning failure (%s) to MCP",
  async (status) => {
    execute.mockResolvedValue(status);
    expect(await run("provision_user_manager_router_secret", nas)).toMatchObject({ isError: true });
  },
);

test.each(["get_socks_settings", "list_user_manager_user_groups", "list_user_manager_routers"])(
  "propagates read failures from %s",
  async (tool) => {
    execute.mockResolvedValue("failure: no permission");
    expect(await run(tool)).toMatchObject({ isError: true });
  },
);

test.each(["", "no such item", "failure: denied", "no counters"])(
  "refuses an unavailable monitor sample (%j)",
  async (sample) => {
    execute.mockResolvedValueOnce("*F").mockResolvedValueOnce(sample);
    expect(await run("monitor_user_manager_router", { name: "proxy" })).toMatchObject({
      isError: true,
    });
  },
);

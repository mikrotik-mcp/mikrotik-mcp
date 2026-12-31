import { beforeEach, expect, test, vi } from "vite-plus/test";
import { createContext } from "../src/core/context";
import { addAaaEntity, updateAaaEntity } from "../src/tools/aaa-data";
import { userManagerTools } from "../src/tools/user-manager";
import { quoteValue } from "../src/core/routeros";

const run = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: run }));
const ctx = createContext(undefined, "profile-test");
beforeEach(() => run.mockReset());

test("dashboard account changes resolve the full group before writing any user or assignment", async () => {
  run
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*2")
    .mockResolvedValueOnce("");
  expect((await addAaaEntity(ctx, "um-users", { name: "alice", group: "sta" })).ok).toBe(false);
  expect(
    (await updateAaaEntity(ctx, "um-users", "alice", { group: "sta", profile: "gold" })).ok,
  ).toBe(false);
  expect((await addAaaEntity(ctx, "um-users", { name: "alice", group: "staff" })).ok).toBe(true);
  expect(run.mock.calls.map(([cmd]) => cmd)).toEqual([
    ":put [/user-manager user group find where name=sta]",
    ":put [/user-manager user group find where name=sta]",
    ":put [/user-manager user group find where name=staff]",
    "/user-manager user add name=alice group=*2",
  ]);
});

test("creates an ordinary user unchanged when no initial profile is selected", async () => {
  run.mockResolvedValue("");
  expect(
    await addAaaEntity(ctx, "um-users", { name: "alice", password: "test", profile: "" }),
  ).toEqual({ ok: true, message: "Created." });
  expect(run).toHaveBeenCalledExactlyOnceWith(
    "/user-manager user add name=alice password=test",
    ctx,
  );
});

test("validates the profile first, creates once, assigns and verifies on the same device", async () => {
  run
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  const result = await addAaaEntity(ctx, "um-users", {
    name: "alice",
    password: "test",
    profile: "Monthly plan",
  });
  expect(result).toEqual({ ok: true, message: "User created and profile assigned." });
  expect(run.mock.calls).toEqual([
    ['/user-manager profile print count-only where name="Monthly plan"', ctx],
    ["/user-manager user add name=alice password=test", ctx],
    [
      expect.stringContaining(
        "/user-manager user-profile add user=[:pick $lhs 0] profile=[:pick $rhs 0]",
      ),
      ctx,
    ],
    [
      '/user-manager user-profile print count-only where .id=*F and ([:tostr $"user"]="alice") and ([:tostr $"profile"]="Monthly plan")',
      ctx,
    ],
  ]);
});

test.each(["0", "2", "failure: not enough permissions", "not a count"])(
  "refuses creation when the profile cannot be verified: %s",
  async (count) => {
    run.mockResolvedValue(count);
    const result = await addAaaEntity(ctx, "um-users", { name: "alice", profile: "monthly" });
    expect(result.ok).toBe(false);
    expect(result.created).toBeUndefined();
    expect(run).toHaveBeenCalledTimes(1);
  },
);

test("does not assign anything when creation fails or the user already exists", async () => {
  run.mockResolvedValueOnce("1").mockResolvedValueOnce("failure: user already exists");
  const result = await addAaaEntity(ctx, "um-users", { name: "alice", profile: "monthly" });
  expect(result.ok).toBe(false);
  expect(result.created).toBeUndefined();
  expect(run).toHaveBeenCalledTimes(2);
});

test.each(["rejected", "timeout", "unverified"])(
  "reports the created user without replay or removal if assignment is %s",
  async (failure) => {
    run.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    if (failure === "timeout") run.mockRejectedValueOnce(new Error("timeout"));
    else if (failure === "rejected") run.mockResolvedValueOnce("failure: not enough permissions");
    else run.mockResolvedValueOnce("*F").mockResolvedValueOnce("0");
    const result = await addAaaEntity(ctx, "um-users", { name: "alice", profile: "monthly" });
    expect(result).toMatchObject({ ok: false, created: true });
    expect(result.message).toContain("do not recreate");
    expect(run.mock.calls.filter(([cmd]) => cmd.startsWith("/user-manager user add"))).toHaveLength(
      1,
    );
    expect(run.mock.calls.some(([cmd]) => cmd.includes(" remove "))).toBe(false);
  },
);

test("quotes user and profile names in every command and never passes profile to user add", async () => {
  const name = 'alice; $test\n"';
  const profile = 'plan; /system reboot\n"';
  run
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("1");
  expect((await addAaaEntity(ctx, "um-users", { name, profile })).ok).toBe(true);
  const commands = run.mock.calls.map(([cmd]) => cmd as string);
  expect(commands[0]).toBe(
    `/user-manager profile print count-only where name=${quoteValue(profile)}`,
  );
  expect(commands[1]).toBe(`/user-manager user add name=${quoteValue(name)}`);
  expect(commands[2]).toContain(`/user-manager user find where name=${quoteValue(name)}`);
  expect(commands[2]).toContain(`/user-manager profile find where name=${quoteValue(profile)}`);
  expect(commands.every((cmd) => !cmd.includes("\n"))).toBe(true);
});

test("rejects malformed profile/name values before device I/O", async () => {
  expect((await addAaaEntity(ctx, "um-users", { profile: "monthly" })).ok).toBe(false);
  expect(
    (await addAaaEntity(ctx, "um-users", { name: "alice", profile: 5 as unknown as string })).ok,
  ).toBe(false);
  expect(run).not.toHaveBeenCalled();
});

test("scoped sessions bracket a single guarded unassignment", async () => {
  const call = (name: string, args: Record<string, string>) =>
    userManagerTools.find((t) => t.name === name)!.handler(args as never, ctx);
  const args = { id: "*A", user: "alice", profile: "gold" };
  run
    .mockResolvedValueOnce("active=yes")
    .mockResolvedValueOnce(".id=*A profile=gold\n.id=*B profile=shared")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("removed")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  await call("list_user_manager_sessions", { exact_user: "alice" });
  expect(await call("list_user_manager_user_profiles", { user_filter: "alice" })).toContain("*B");
  expect(await call("unassign_user_manager_profile", args)).toContain("removed");
  await call("list_user_manager_sessions", { exact_user: "alice" });
  expect(await call("unassign_user_manager_profile", args)).toContain("already absent");
  const cmds = run.mock.calls.map(([cmd]) => cmd);
  expect(cmds[0]).toBe('/user-manager session print where user="alice"');
  expect(cmds[5]).toBe(cmds[0]);
  expect(cmds.filter((c) => c.includes(" remove "))).toEqual([
    expect.stringContaining(
      'user-profile find where .id=*A and ([:tostr $"user"]="alice") and ([:tostr $"profile"]="gold")',
    ),
  ]);
  expect(cmds[3]).not.toContain("/user-manager profile remove");
});

const sessionTool = (name: string, args: Record<string, unknown>) =>
  userManagerTools.find((tool) => tool.name === name)!.handler(args as never, ctx);

test("filters accounting records by exact string ID and membership in the multi-value status", async () => {
  run.mockResolvedValueOnce("*F user=ops acct-session-id=00000086");
  const opts = {
    acct_session_id: "00000086",
    status_filter: "stop",
    ended_only: true,
    show_ids: true,
  };
  expect(await sessionTool("list_user_manager_sessions", opts)).toContain("*F");
  expect(run.mock.calls[0]?.[0]).toBe(
    '/user-manager session print show-ids where acct-session-id="00000086" and ("stop" in status) and !active and ended',
  );
  expect(await sessionTool("list_user_manager_sessions", { ...opts, active_only: true })).toContain(
    "Error:",
  );
  expect(run).toHaveBeenCalledTimes(1);
});

const sessionCopy = {
  copy_from: "*1",
  expected_user: "ops",
  expected_acct_session_id: "00000086",
  confirm_duplicate_accounting: true,
};
test("copies only a single ended accounting record with explicit approval and verifies both IDs", async () => {
  const copy = (opts = {}) => sessionTool("copy_user_manager_session", { ...sessionCopy, ...opts });
  expect(await copy({ confirm_duplicate_accounting: false })).toContain("Confirm");
  expect(run).not.toHaveBeenCalled();
  run.mockResolvedValueOnce("changed").mockResolvedValueOnce("*D").mockResolvedValueOnce("true");
  expect(await copy()).toContain("No copy made");
  expect(await copy()).toContain("as *D");
  const [guard, write, check] = run.mock.calls.map(([cmd]) => cmd);
  expect(guard).toBe(write);
  expect(write).toContain(
    '[:len [/user-manager session find where user="ops" and acct-session-id="00000086"]]=1',
  );
  expect(write).toContain('.id=*1 and !active and ended and user="ops"');
  expect(write).toContain("do={:put [/user-manager session add copy-from=*1]}");
  expect(check).toContain(".id=*1 and !active and ended");
  expect(check).toContain(".id=*D and !active and ended");
  expect(check).not.toContain(" add ");
});

test.each(["*1", "bad", "*F"])(
  "never retries an uncertain accounting copy (%s)",
  async (response) => {
    run.mockResolvedValueOnce(response).mockResolvedValueOnce("false");
    expect(
      await sessionTool("copy_user_manager_session", {
        ...sessionCopy,
        expected_user: 'a"b',
        expected_acct_session_id: "a\nb",
      }),
    ).toContain("unconfirmed");
    expect(run.mock.calls.filter(([cmd]) => cmd.includes(" add "))).toHaveLength(1);
    expect(run.mock.calls[0]?.[0]).toContain(
      `user=${quoteValue('a"b')} and acct-session-id=${quoteValue("a\nb")}`,
    );
  },
);

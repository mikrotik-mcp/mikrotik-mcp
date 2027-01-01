import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import type { ToolContext } from "../src/core/context";
import {
  UM_NOT_AVAILABLE,
  addAaaEntity,
  getRadiusIncoming,
  getUmSettings,
  listAaaEntity,
  removeAaaEntity,
  resetRadiusCounters,
  setRadiusIncoming,
  setUmSettings,
  toggleAaaEntity,
  updateAaaEntity,
} from "../src/tools/aaa-data";

const command = vi.hoisted(() => vi.fn<(cmd: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "fixture", info: vi.fn(), error: vi.fn() };
beforeEach(() => {
  command.mockReset();
  command.mockResolvedValue("");
});

describe("AAA data operations", () => {
  test("list joins stable ids and redacts secrets", async () => {
    command
      .mockResolvedValueOnce('0 address=192.0.2.1 secret="my secret" disabled=no')
      .mockResolvedValueOnce("*A");
    const result = await listAaaEntity(ctx, "radius");
    expect(result.available).toBe(true);
    expect(result.rows[0]?.[".id"]).toBe("*A");
    expect(result.rows[0]?.secret).toBe("••••••");
    expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
      "/radius print detail",
      ":put [/radius find]",
    ]);
  });

  test("empty, unavailable and rejected reads are distinct", async () => {
    command.mockResolvedValueOnce("");
    expect(await listAaaEntity(ctx, "radius")).toEqual({ available: true, rows: [] });
    command.mockResolvedValueOnce("bad command name user-manager");
    expect((await listAaaEntity(ctx, "um-users")).available).toBe(false);
    command.mockResolvedValueOnce("failure: denied");
    await expect(listAaaEntity(ctx, "radius")).rejects.toThrow("Router rejected");
  });

  test("AAA forms forward RadSec settings and check the exact incoming VRF", async () => {
    const fields = {
      address: "2001:db8::1@blue",
      service: "login,ppp",
      protocol: "radsec",
      certificate: "client",
      "radsec-timeout": "1500ms",
      "require-message-auth": "yes-for-request-resp",
    };
    expect((await addAaaEntity(ctx, "radius", fields)).ok).toBe(true);
    expect(command.mock.calls[0]?.[0]).toContain(
      "radsec-timeout=1500ms require-message-auth=yes-for-request-resp",
    );
    expect((await updateAaaEntity(ctx, "radius", "*1", { "require-message-auth": "no" })).ok).toBe(
      true,
    );
    expect(command.mock.calls[1]?.[0]).toContain("require-message-auth=no");
    command.mockResolvedValueOnce("0");
    expect((await setRadiusIncoming(ctx, { vrf: "missing" })).ok).toBe(false);
    command.mockResolvedValueOnce("1");
    expect((await setRadiusIncoming(ctx, { vrf: "blue", accept: "no", port: "4379" })).ok).toBe(
      true,
    );
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      "/radius incoming set accept=no port=4379 vrf=blue",
    );
  });

  test("RADIUS form errors never echo a submitted secret", async () => {
    const fields = { address: "192.0.2.1", secret: "fixture-never-return" };
    command
      .mockResolvedValueOnce(`failure: ${fields.secret}`)
      .mockRejectedValueOnce(new Error(fields.secret));
    for (const result of [
      await addAaaEntity(ctx, "radius", fields),
      await updateAaaEntity(ctx, "radius", "*1", fields),
    ]) {
      expect(result.ok).toBe(false);
      expect(result.message).not.toContain(fields.secret);
    }
  });

  test("invalid RADIUS form values stop before any router command", async () => {
    const invalid: Record<string, string>[] = [
      { "radsec-timeout": "10.1ms" },
      { "authentication-port": "65536" },
      { "require-message-auth": "yes" },
      { address: "router.invalid" },
      { service: "ppp,all" },
    ];
    for (const fields of invalid)
      expect((await updateAaaEntity(ctx, "radius", "*1", fields)).ok).toBe(false);
    expect((await addAaaEntity(ctx, "radius", { address: "192.0.2.1" })).ok).toBe(false);
    expect(
      (await addAaaEntity(ctx, "radius", { address: "192.0.2.1", protocol: "radsec" })).ok,
    ).toBe(false);
    expect((await setRadiusIncoming(ctx, { port: "0" })).ok).toBe(false);
    expect(command).not.toHaveBeenCalled();
  });

  test("add whitelists fields and quotes RouterOS values", async () => {
    const result = await addAaaEntity(ctx, "radius", {
      address: "192.0.2.1",
      secret: "two words",
      rogue: "ignored",
      comment: "branch office",
    });
    expect(result).toEqual({ ok: true, message: "Created." });
    expect(command.mock.calls[0]?.[0]).toContain('secret="two words"');
    expect(command.mock.calls[0]?.[0]).toContain('comment="branch office"');
    expect(command.mock.calls[0]?.[0]).not.toContain("rogue");
  });

  test("read-only and empty mutations issue no commands", async () => {
    expect((await addAaaEntity(ctx, "um-sessions", { name: "x" })).ok).toBe(false);
    expect((await updateAaaEntity(ctx, "radius", "*A", { rogue: "x" })).ok).toBe(false);
    expect((await setUmSettings(ctx, { rogue: "x" })).ok).toBe(false);
    expect((await setRadiusIncoming(ctx, { rogue: "x" })).ok).toBe(false);
    expect(command).not.toHaveBeenCalled();
  });

  test("update selects by id and reports RouterOS errors", async () => {
    command.mockResolvedValueOnce("failure: denied");
    const result = await updateAaaEntity(ctx, "radius", "*A", { comment: "updated value" });
    expect(result).toEqual({ ok: false, message: "failure: denied" });
    expect(command.mock.calls[0]?.[0]).toContain(
      '/radius set [find .id=*A] comment="updated value"',
    );
  });

  test("remove existence check prevents absent writes and reports failures", async () => {
    command.mockResolvedValueOnce("0");
    expect((await removeAaaEntity(ctx, "radius", "*A")).message).toContain("not found");
    expect(command).toHaveBeenCalledTimes(1);
    command.mockReset();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("failure: denied");
    expect((await removeAaaEntity(ctx, "radius", "*A")).ok).toBe(false);
    expect(command.mock.calls[1]?.[0]).toBe("/radius remove [find .id=*A]");
    command.mockReset();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect((await removeAaaEntity(ctx, "radius", "*A")).ok).toBe(true);
  });

  test("toggle expresses enable and disable through disabled flag", async () => {
    expect((await toggleAaaEntity(ctx, "radius", "*A", true)).message).toBe("Enabled.");
    expect(command.mock.calls[0]?.[0]).toBe("/radius set [find .id=*A] disabled=no");
    expect((await toggleAaaEntity(ctx, "radius", "*A", false)).message).toBe("Disabled.");
    expect(command.mock.calls[1]?.[0]).toBe("/radius set [find .id=*A] disabled=yes");
    expect((await toggleAaaEntity(ctx, "um-profiles", "x", true)).ok).toBe(false);
  });

  test("missing User Manager is surfaced on writes", async () => {
    command.mockResolvedValueOnce("bad command name user-manager");
    expect((await addAaaEntity(ctx, "um-profiles", { name: "gold" })).message).toBe(
      UM_NOT_AVAILABLE,
    );
  });

  test("user creation checks profile before writing and verifies assignment", async () => {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("1");
    const result = await addAaaEntity(ctx, "um-users", { name: "alice", profile: "gold" });
    expect(result.ok).toBe(true);
    expect(result.message).toContain("profile assigned");
    expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
      "/user-manager profile print count-only where name=gold",
      "/user-manager user add name=alice",
      expect.stringContaining(
        "/user-manager user-profile add user=[:pick $lhs 0] profile=[:pick $rhs 0]",
      ),
      '/user-manager user-profile print count-only where .id=*F and ([:tostr $"user"]="alice") and ([:tostr $"profile"]="gold")',
    ]);
  });

  test("unverifiable profile blocks create; failed confirmation reports partial creation", async () => {
    command.mockResolvedValueOnce("0");
    expect((await addAaaEntity(ctx, "um-users", { name: "alice", profile: "gold" })).ok).toBe(
      false,
    );
    expect(command).toHaveBeenCalledTimes(1);
    command.mockReset();
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("*F")
      .mockResolvedValueOnce("0");
    const partial = await addAaaEntity(ctx, "um-users", { name: "alice", profile: "gold" });
    expect(partial).toMatchObject({ ok: false, created: true });
  });

  test("singleton reads redact and settings writes whitelist fields", async () => {
    command.mockResolvedValueOnce("accept: yes\nport: 3799\nsecret: hidden");
    expect(await getRadiusIncoming(ctx)).toMatchObject({ secret: "••••••" });
    command.mockResolvedValueOnce("enabled: yes");
    expect((await getUmSettings(ctx)).available).toBe(true);
    expect((await setRadiusIncoming(ctx, { accept: "yes", port: "3799", rogue: "x" })).ok).toBe(
      true,
    );
    expect(command.mock.calls.at(-1)?.[0]).toBe("/radius incoming set accept=yes port=3799");
    expect((await setUmSettings(ctx, { enabled: "yes", rogue: "x" })).ok).toBe(true);
    expect(command.mock.calls.at(-1)?.[0]).toBe("/user-manager set enabled=yes");
    expect((await resetRadiusCounters(ctx)).ok).toBe(true);
    expect(command.mock.calls.at(-1)?.[0]).toBe("/radius reset-counters");
  });
});

test("AAA forms share profile and account validation and supply mandatory validity", async () => {
  const invalid: Record<string, string>[] = [
    { price: "01.20" },
    { price: "12.345" },
    { validity: "0s" },
    { "override-shared-users": "2147483648" },
  ];
  for (const fields of invalid) {
    expect((await addAaaEntity(ctx, "um-profiles", { name: "lab", ...fields })).ok).toBe(false);
    expect((await updateAaaEntity(ctx, "um-profiles", "lab", fields)).ok).toBe(false);
  }
  expect(
    (await addAaaEntity(ctx, "um-users", { name: "lab", "shared-users": "2147483648" })).ok,
  ).toBe(false);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValue("");
  await addAaaEntity(ctx, "um-profiles", { name: "plan", price: "1.99" });
  expect(command.mock.calls[0]?.[0]).toBe(
    "/user-manager profile add name=plan price=1.99 validity=unlimited",
  );
  await updateAaaEntity(ctx, "um-users", "lab", { "shared-users": "unlimited" });
  expect(command.mock.calls[1]?.[0]).toContain("shared-users=unlimited");
});

test("limitation forms preserve RouterOS counters and their local reset time", async () => {
  const slug = "um-limitations";
  command
    .mockResolvedValueOnce(
      " 0 name=plan reset-counters-start-time=2026-03-19 09:05:11 reset-counters-interval=weekly download-limit=9223372036854775807B rate-limit-tx=1500000B",
    )
    .mockResolvedValueOnce("*F");
  const [row] = (await listAaaEntity(ctx, slug)).rows;
  expect(row).toMatchObject({
    "reset-counters-start-time": "2026-03-19 09:05:11",
    "reset-counters-interval": "weekly",
    "download-limit": "9223372036854775807B",
  });
  expect((await updateAaaEntity(ctx, slug, "plan", row!)).ok).toBe(true);
  const write = command.mock.calls.at(-1)?.[0];
  expect(write).toContain('reset-counters-start-time="2026-03-19 09:05:11"');
  expect(write).toContain("download-limit=9223372036854775807B");
  expect(write).toContain("rate-limit-tx=1500000B");
});
test("limitation forms refuse timer aliases, truncated bytes and invalid rates before mutation", async () => {
  const invalid: Record<string, string>[] = [
    { "reset-counters-interval": "4294967292s" },
    { "reset-counters-interval": "7101w3d06:28:15" },
    { "download-limit": "9223372036854775808B" },
    { "rate-limit-burst-time-rx": "500ms" },
    { "rate-limit-rx": "4294967296B" },
    { "rate-limit-priority": "9" },
  ];
  for (const fields of invalid) {
    expect((await addAaaEntity(ctx, "um-limitations", { name: "plan", ...fields })).ok).toBe(false);
    expect((await updateAaaEntity(ctx, "um-limitations", "plan", fields)).ok).toBe(false);
  }
  expect(command).not.toHaveBeenCalled();
});

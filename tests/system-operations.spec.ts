import { mkdtempSync, readFileSync, readdirSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { cliToolForQuery } from "../src/core/tool-search";
import { bindings } from "../src/tools/operations/coverage";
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

test.each(["enable", "disable", "uninstall", "unschedule"])(
  "package %s only affects one selected package without a reboot",
  async (action) => {
    const input = { name: "wifi-qcom", action, confirm_target: `${action} wifi-qcom` };
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("name=wifi-qcom");
    expect(await run("schedule_routeros_package", input)).toContain("No reboot");
    expect(command.mock.calls[1]?.[0]).toBe(`/system package ${action} [find name=wifi-qcom]`);
    expect(command.mock.calls).toHaveLength(3);
  },
);
test("rejects unconfirmed or ambiguous package changes", async () => {
  const input = { name: "extra", action: "enable", confirm_target: "enable extra" };
  expect(await run("schedule_routeros_package", { ...input, action: "uninstall" })).toMatch(
    /^Error/,
  );
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("2");
  expect(await run("schedule_routeros_package", input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
});

test("package application requires reboot acknowledgement and the complete pending set", async () => {
  const apply = "apply_routeros_package_changes";
  const input = { packages: ["extra", "wifi-qcom"], confirm_reboot: true };
  await expect(run(apply, { ...input, confirm_reboot: false })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("extra");
  expect(await run(apply, input)).toContain("differs");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce("wifi-qcom\r\nextra\r\n").mockResolvedValueOnce("");
  expect(await run(apply, input)).toContain("requested");
  expect(command.mock.calls[2]?.[0]).toBe("/system package apply-changes");
  command.mockResolvedValueOnce("wifi-qcom\nextra").mockResolvedValueOnce("");
  await run(apply, { ...input, ignore_missing: true });
  expect(command.mock.calls[4]?.[0]).toBe("/system package apply-changes ignore-missing=yes");
  command.mockResolvedValueOnce("wifi-qcom\nextra").mockResolvedValueOnce("");
  await run(apply, { ...input, ignore_missing: "unset" });
  expect(command.mock.calls[6]?.[0]).toBe("/system package apply-changes !ignore-missing");
});

test("request release notes on the native check rather than a later settings print", async () => {
  command.mockResolvedValueOnce(
    "status: checking\nstatus: New version is available\nchangelog: sample release",
  );
  expect(await run("check_for_updates", { fetch_changelog: true })).toContain("sample release");
  expect(command.mock.calls.map(([text]) => text)).toEqual([
    "/system package update check-for-updates fetch-changelog",
  ]);
});

test("installation and support sampling require confirmation and stay scoped to those actions", async () => {
  const action = "/system/check-installation";
  const sample = {
    duration: "0.5s",
    interval: "100ms",
    without_paging: true,
    freeze_frame_interval: "0.2s",
  };
  for (const other of [
    "/disk/scan",
    "/system/check-disk",
    "/system/license/output",
    "/routing/nexthop/dump-dot",
  ])
    expect(
      await run("run_routeros_health_check", {
        action: other,
        confirm_target: other,
        maintenance_window: true,
        ...sample,
      }),
    ).toMatch(/^Error: Sampling/);
  expect(
    await run("run_routeros_health_check", { action, confirm_target: "other", ...sample }),
  ).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("status: checked 12%");
  expect(
    await run("run_routeros_health_check", { action, confirm_target: action, ...sample }),
  ).toBe("status: checked 12%");
  expect(command.mock.calls[0]?.[0]).toBe(
    "/system check-installation duration=500ms interval=100ms freeze-frame-interval=200ms without-paging",
  );
});

test("bounded checks reject conflicting times and duplicate or unrequested changelog fields", async () => {
  for (const args of [
    { once: true, duration: "1s" },
    { duration: "1s", interval: "20ms" },
    { duration: "20.5ms" },
    { interval: "20ms" },
    { proplist: ["status", "status"] },
    { proplist: ["changelog"] },
  ])
    expect(await run("check_for_updates", args)).toMatch(/^Error:/);
  for (const args of [
    { duration: "6s" },
    { interval: "19ms" },
    { proplist: ["password"] },
    { proplist: ["status; /quit"] },
  ])
    await expect(run("check_for_updates", args)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test("direct package handler requires confirmation even without registry parsing", async () => {
  const tool = moduleCatalog
    .flatMap((m) => m.tools)
    .find((t) => t.name === "apply_routeros_package_changes")!;
  expect(await tool.handler({ packages: ["extra"] } as never, ctx)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});

test.each([
  "/system/resource/hardware/power-reset",
  "/system/resource/hardware/usb-power-reset",
  "/system/routerboard/usb/power-reset",
])("USB reset binds %s, bus and duration without retry", async (menu) => {
  expect(cliToolForQuery(menu)).toBe("cycle_usb_bus_power");
  const input = { menu, bus: 1, seconds: 3, disks_safe: true, confirm_target: `${menu} 1 3` };
  expect(await run("cycle_usb_bus_power", { ...input, bus: 2 })).toMatch(/^Error/);
  await expect(run("cycle_usb_bus_power", { ...input, seconds: 0 })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("failure: no permissions");
  expect(await run("cycle_usb_bus_power", input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0]?.[0]).toBe(
    `/${menu.slice(1).replaceAll("/", " ")} bus=1 duration=3s`,
  );
});

test.each(["undo", "redo"])("%s requires review of the unchanged history", async (action) => {
  expect(cliToolForQuery(`/${action}`)).toBe("apply_routeros_history_step");
  const raw = JSON.stringify([{ action: "edit", undoable: true, redoable: true }]);
  command
    .mockResolvedValueOnce(raw)
    .mockResolvedValueOnce(raw.replace("edit", "other"))
    .mockResolvedValueOnce(raw)
    .mockResolvedValueOnce("");
  const { approval } = JSON.parse((await run("apply_routeros_history_step", { action })) as string);
  expect(approval).toHaveLength(64);
  expect(command.mock.calls[0]?.[0]).toContain("/system history print as-value]");
  expect(command.mock.calls[0]?.[0]).not.toMatch(/->"(undo|redo)"/);
  expect(await run("apply_routeros_history_step", { action, approval })).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(2);
  expect(await run("apply_routeros_history_step", { action, approval })).toContain("One history");
  expect(command.mock.calls[3]?.[0]).toBe(`/${action}`);
});
test("history commands refuse missing state", async () => {
  command.mockResolvedValueOnce("[]");
  expect(await run("apply_routeros_history_step", { action: "undo" })).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
});

test.each([
  "/disk/scan",
  "/system/check-installation",
  "/system/check-disk",
  "/system/sup-output",
  "/routing/nexthop/dump-dot",
])("diagnostic %s is bound to the confirmed action", async (action) => {
  const support = action === "/system/sup-output";
  const filename = support ? "lab.rif" : undefined;
  const input = { action, filename, confirm_target: action + (support ? " lab.rif" : "") };
  expect(await run("run_routeros_health_check", { ...input, confirm_target: "other" })).toMatch(
    /^Error/,
  );
  if (action === "/system/check-disk")
    expect(await run("run_routeros_health_check", input)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  if (support) command.mockResolvedValueOnce("0");
  command.mockResolvedValueOnce(support ? "created: 100%" : "ok");
  if (support) command.mockResolvedValueOnce("1");
  expect(
    await run("run_routeros_health_check", { ...input, maintenance_window: true }),
  ).not.toMatch(/^Error/);
  expect(command.mock.calls[support ? 1 : 0]?.[0]).toBe(
    `/${action.slice(1).replaceAll("/", " ")}${support ? " name=lab.rif" : ""}`,
  );
});

test("CHR ID changes require a never-licensed free instance and a matching ID", async () => {
  const input = {
    request: { action: "generate-new-id", never_licensed_clone: true },
    system_id: "a+bC/3d4e5F",
    confirm_target: "generate-new-id a+bC/3d4e5F",
  };
  for (const level of ["p1", "trial", "unknown"]) {
    command.mockResolvedValueOnce(JSON.stringify({ "system-id": "a+bC/3d4e5F", level }));
    expect(await run("manage_chr_license", input)).toMatch(/^Error/);
  }
  expect(command).toHaveBeenCalledTimes(3);
  command
    .mockResolvedValueOnce(JSON.stringify({ "system-id": "a+bC/3d4e5F", level: "free" }))
    .mockResolvedValueOnce("");
  expect(await run("manage_chr_license", input)).toContain("submitted");
  expect(command.mock.calls.at(-1)?.[0]).toBe("/system license generate-new-id");
});
test("CHR renewal requires separate log consent and never retries a rejected sample", async () => {
  const request = {
    action: "renew",
    account: "lab@example.org",
    password: "PRIVATE",
    level: "p1",
    progress_file: "license.txt",
    once: true,
    as_value: true,
  };
  const renew = (confirm_file: string) =>
    run("manage_chr_license", {
      system_id: "abc123",
      confirm_target: "renew abc123 p1",
      request: { ...request, confirm_file },
    });
  expect(await renew("license.txt append")).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  const log = (reply: string) =>
    command
      .mockResolvedValueOnce('{"system-id":"abc123","level":"free"}')
      .mockResolvedValueOnce("saved:0")
      .mockResolvedValueOnce(reply);
  log("sample");
  expect(await renew("license.txt")).toBe(
    '{"file":"license.txt","sample_only":true,"verified":false}',
  );
  expect(command.mock.calls.at(-2)?.[0]).toContain("level=p1 once file=license.txt");
  log("rejected");
  expect(await renew("license.txt")).toMatch(/^Error: Progress unconfirmed/);
  expect(command.mock.calls.filter(([cmd]) => cmd.includes("PRIVATE"))).toHaveLength(2);
});

test("CHR renewal returns only status after confirming the ID and level", async () => {
  const base = { system_id: "abc123", confirm_target: "renew abc123 p1" };
  const request = { action: "renew", account: "lab@example.org", password: "PRIVATE", level: "p1" };
  const renew = (opts: Record<string, unknown>) =>
    run("manage_chr_license", { ...base, request: { ...request, ...opts } });
  expect(await renew({ once: true, duration: "1s" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  const reply = (value: string) =>
    command
      .mockResolvedValueOnce('{"system-id":"abc123","level":"free"}')
      .mockResolvedValueOnce(value);
  reply('{"status":"contacting","account":"lab@example.org","password":"PRIVATE"}');
  expect(
    await renew({
      duration: "1s",
      interval: "0.5s",
      without_paging: true,
      freeze_frame_interval: "200ms",
      as_value: true,
    }),
  ).toBe('{"status":"contacting"}');
  expect(command.mock.calls.at(-1)?.[0]).toContain(
    "level=p1 duration=1000ms interval=500ms freeze-frame-interval=200ms without-paging as-value",
  );
  reply("account: lab@example.org\nstatus: contacting\npassword: PRIVATE");
  expect(await renew({ once: true })).toBe("status: contacting");
  for (const status of ["PRIVATE", "lab@example.org", "failed", ""]) {
    reply(JSON.stringify({ status }));
    const result = await renew({ as_value: true });
    expect(result).toMatch(/^Error/);
    expect(result).not.toMatch(/PRIVATE|lab@example/);
  }
  expect(command).toHaveBeenCalledTimes(12);
});

test("renewal does not echo credential or transport failures", async () => {
  const input = {
    request: { action: "renew", account: "example", password: "private", level: "p1" },
    system_id: "abc123",
    confirm_target: "renew abc123 p1",
  };
  command
    .mockResolvedValueOnce(JSON.stringify({ "system-id": "abc123", level: "p1" }))
    .mockRejectedValueOnce(new Error("private"));
  const result = await run("manage_chr_license", input);
  expect(result).toMatch(/^Error/);
  expect(result).not.toContain("private");
  expect(command).toHaveBeenCalledTimes(2);
});

test("downgrade refuses unreviewed packages or mixed versions", async () => {
  const pkg = "routeros-7.20-arm64.npk";
  const input = {
    request: {
      action: "downgrade",
      packages: [pkg],
      backup_verified: true,
      physical_recovery: true,
      confirm_reboot: true,
    },
    version: "7.20",
    confirm_target: "downgrade 7.20 reboot",
  };
  await expect(
    run("request_routeros_installation", {
      ...input,
      request: { ...input.request, confirm_reboot: false },
    }),
  ).rejects.toThrow();
  command
    .mockResolvedValueOnce(JSON.stringify([{ name: pkg }, { name: "extra-7.19.npk" }]))
    .mockResolvedValueOnce(JSON.stringify([{ name: pkg }]));
  expect(await run("request_routeros_installation", input)).toMatch(/^Error/);
  command.mockResolvedValueOnce("");
  expect(await run("request_routeros_installation", input)).toContain("sent");
  expect(command.mock.calls[2]?.[0]).toBe("/system package downgrade");
});
test("cache accepts channel defaults only with an exact package selection", async () => {
  const tool = "request_routeros_installation";
  const request = { action: "cache", arch: "arm64", packages: ["container", "ups"] };
  const input = { request, confirm_target: "cache latest arm64 container,ups" };
  for (const packages of [[], ["ups", "ups"], ["ups;quit"], ["unknown"]]) {
    await expect(run(tool, { ...input, request: { ...request, packages } })).rejects.toThrow();
  }
  expect(await run(tool, { ...input, confirm_target: "cache latest arm64" })).toContain("Confirm");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(JSON.stringify([{ ".id": "*1", status: "queued", url: "hidden" }]))
    .mockResolvedValueOnce("[]")
    .mockRejectedValueOnce(new Error("timeout"));
  expect(await run(tool, input)).toContain("Cache request sent");
  expect(command.mock.calls[0]?.[0]).toBe(
    "/tool netinstall cache add arch=arm64 packages=container,ups",
  );
  const structured = {
    request: { ...request, as_value: true },
    confirm_target: input.confirm_target,
  };
  expect(JSON.parse(z.string().parse(await run(tool, structured)))).toEqual({
    cache: [{ ".id": "*1", status: "queued" }],
  });
  expect(command.mock.calls[1]?.[0]).toContain("packages=container,ups as-value]]");
  expect(await run(tool, structured)).toContain("unconfirmed");
  expect(await run(tool, structured)).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(4);
});
test("cache copies bind the source ID and exact packages to the confirmed download", async () => {
  const tool = "request_routeros_installation";
  const request = {
    action: "cache",
    arch: "arm64",
    packages: ["container", "iot"],
    copy_from: "*A",
  };
  const input = {
    request,
    version: "7.25.3",
    confirm_target: "cache 7.25.3 arm64 container,iot copy-from=*A",
  };
  for (const extra of [
    { version: undefined },
    { request: { ...request, packages: undefined } },
    { request: { ...request, copy_from: "*B" } },
    { confirm_target: "cache 7.25.3 arm64 container,iot" },
  ])
    expect(await run(tool, { ...input, ...extra })).toMatch(/^Error:/);
  await expect(
    run(tool, { ...input, request: { ...request, copy_from: "*A;quit" } }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  const inspect = "self add cmd\nchild copy-from arg\nchild packages arg";
  command.mockResolvedValueOnce("self add cmd\nchild arch arg");
  expect(await run(tool, input)).toContain("support");
  command.mockResolvedValueOnce(inspect).mockResolvedValueOnce("0");
  expect(await run(tool, input)).toContain("inaccessible");
  expect(command.mock.calls[2]?.[0]).toBe("/tool netinstall cache print count-only where .id=*A");
  expect(command.mock.calls.flatMap(([c]) => c).some((c) => c.includes(" cache add "))).toBe(false);
  command
    .mockClear()
    .mockResolvedValueOnce(inspect)
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("");
  expect(await run(tool, input)).toContain("Cache request sent");
  expect(command.mock.calls[2]?.[0]).toBe(
    "/tool netinstall cache add copy-from=*A arch=arm64 version=7.25.3 packages=container,iot",
  );
  command
    .mockResolvedValueOnce(inspect)
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('{"status":"queued","url":"private"}');
  const result = await run(tool, { ...input, request: { ...request, as_value: true } });
  expect(result).not.toContain("private");
  expect(result).toContain("queued");
  expect(command.mock.calls[5]?.[0]).toContain("packages=container,iot as-value]]");
});
test("install requires the explicit version, exact packages and recovery consent", async () => {
  const tool = "request_routeros_installation";
  const request = {
    action: "install",
    id: "*A",
    mac: "02:11:22:33:44:55",
    extra_packages: ["container", "ups"],
    backup_verified: true,
    physical_recovery: true,
    confirm_erase: true,
  };
  const input = {
    request,
    version: "7.25.3",
    confirm_target: "install 7.25.3 *A 02:11:22:33:44:55 container,ups",
  };
  expect(await run(tool, { ...input, version: undefined })).toContain("explicit version");
  expect(await run(tool, { ...input, request: { ...request, extra_packages: ["ups"] } })).toContain(
    "Confirm",
  );
  for (const patch of [
    { extra_packages: ["routeros"] },
    { confirm_erase: false },
    { backup_verified: false },
    { physical_recovery: false },
  ]) {
    await expect(run(tool, { ...input, request: { ...request, ...patch } })).rejects.toThrow();
  }
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
  expect(await run(tool, input)).toContain("Request sent");
  expect(command.mock.calls[1]?.[0]).toBe(
    "/tool netinstall devices install numbers=*A version=7.25.3 extra-packages=container,ups auto-reboot=none",
  );
});

test.each(["reboot", "shutdown"])(
  "Netinstall binds %s to the reviewed client and packages",
  async (auto_reboot) => {
    const tool = "request_routeros_installation";
    const request = {
      action: "install",
      id: "*A",
      mac: "02:11:22:33:44:55",
      extra_packages: ["ups"],
      backup_verified: true,
      physical_recovery: true,
      confirm_erase: true,
      auto_reboot,
    };
    const target = "install 7.25.3 *A 02:11:22:33:44:55 ups";
    const input = { request, version: "7.25.3", confirm_target: target };
    expect(await run(tool, input)).toContain("Confirm");
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
    expect(
      await run(tool, { ...input, confirm_target: `${target} auto-reboot=${auto_reboot}` }),
    ).toContain("sent");
    expect(command.mock.calls[1]?.[0]).toBe(
      `/tool netinstall devices install numbers=*A version=7.25.3 extra-packages=ups auto-reboot=${auto_reboot}`,
    );
  },
);

test("Netinstall cache does not install and installation defaults to no automatic reboot", async () => {
  const input = {
    version: "7.25.3",
    request: { action: "cache", arch: "arm64" },
    confirm_target: "cache 7.25.3 arm64",
  };
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("");
  expect(await run("request_routeros_installation", input)).toContain("sent");
  expect(command.mock.calls[0]?.[0]).toBe("/tool netinstall cache add arch=arm64 version=7.25.3");
  const install = {
    ...input,
    request: {
      action: "install",
      id: "*A",
      mac: "02:11:22:33:44:55",
      backup_verified: true,
      physical_recovery: true,
      confirm_erase: true,
    },
    confirm_target: "install 7.25.3 *A 02:11:22:33:44:55",
  };
  expect(await run("request_routeros_installation", install)).toMatch(/^Error/);
  expect(await run("request_routeros_installation", install)).toContain("sent");
  expect(command.mock.calls[3]?.[0]).toBe(
    "/tool netinstall devices install numbers=*A version=7.25.3 auto-reboot=none",
  );
});

test("selective diagnostics only count private tables and preserve real zeros", async () => {
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockRejectedValueOnce(new Error("secret"))
    .mockResolvedValueOnce("value=secret")
    .mockResolvedValueOnce("2");
  const result = await run("diagnose_resource_usage", {
    sections: ["scripts", "user_sessions", "environment", "ppp_sessions", "dns_entries"],
  });
  expect(JSON.parse(result as string)).toEqual({
    scripts: 0,
    user_sessions: 1,
    environment: "unavailable",
    ppp_sessions: "unavailable",
    dns_entries: 2,
  });
  for (const [q] of command.mock.calls) expect(q).toMatch(/ print count-only$/);
});

test("resource probes keep available counters and discard unexpected fields", async () => {
  command
    .mockResolvedValueOnce("42KiB")
    .mockResolvedValueOnce("failure: no such item")
    .mockResolvedValueOnce('[{"pid":8,"private-mem-blocks":25,"source":"secret"}]')
    .mockResolvedValueOnce("bad command name");
  const out = (await run("diagnose_resource_usage", {
    sections: ["database", "processes", "proxy"],
  })) as string;
  expect(out).not.toContain("secret");
  expect(JSON.parse(out)).toMatchObject({
    database: { "db-size": "42KiB", "free-disk-space": "unavailable" },
    processes: [{ pid: "8", "private-mem-blocks": "25", rss: "unavailable" }],
    proxy: "unavailable",
  });
  expect(command.mock.calls[2][0]).toContain("proplist=pid,private-mem-blocks,shared-mem-blocks");
});

test("native support append requires a fresh confirmed filename even on routers that replace files", async () => {
  const action = "/system/sup-output";
  const submit = (confirm_target: string, target = action) =>
    run("run_routeros_health_check", {
      action: target,
      filename: "lab",
      confirm_target,
      append: true,
    });
  const confirmed = `${action} lab append`;
  expect(await submit(`${action} lab`)).toMatch(/^Error/);
  expect(await submit(confirmed, "/disk/scan")).toMatch(/only/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("1");
  expect(await submit(confirmed)).toContain("unavailable");
  expect(command).toHaveBeenCalledTimes(1);
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("guard");
  expect(await submit(confirmed)).toContain("unconfirmed");
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("created: 100%")
    .mockResolvedValueOnce("1");
  expect(await submit(confirmed)).toContain("Support file present");
  expect(command.mock.calls.at(-2)?.[0]).toContain(
    "[:len [/file find where name=lab.rif]]=0) do={ /system sup-output name=lab.rif append }",
  );
});

test("support file width is scoped to sup-output", async () => {
  const action = "/system/sup-output";
  const common = {
    filename: "lab.rif",
    action,
    confirm_target: `${action} lab.rif`,
    output_width: 300,
  };
  expect(
    await run("run_routeros_health_check", {
      action: "/disk/scan",
      confirm_target: "/disk/scan",
      output_width: 300,
    }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  for (const output_width of [79, 1000])
    await expect(run("run_routeros_health_check", { ...common, output_width })).rejects.toThrow();
  expect(await run("run_routeros_health_check", { ...common, unset_output_width: true })).toMatch(
    /^Error/,
  );
  expect(
    await run("run_routeros_health_check", {
      action: "/disk/scan",
      confirm_target: "/disk/scan",
      unset_output_width: true,
    }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("created: 100%")
    .mockResolvedValueOnce("1");
  expect(await run("run_routeros_health_check", common)).toContain("Support file present");
  expect(command.mock.calls[1]?.[0]).toBe("/system sup-output name=lab.rif output-width=300");
  command.mockResolvedValueOnce("0").mockResolvedValueOnce('{"created":0}');
  expect(
    await run("run_routeros_health_check", {
      ...common,
      output_width: undefined,
      unset_output_width: true,
      once: true,
      as_value: true,
    }),
  ).toBe('{"created":0,"verified":false}');
  expect(command.mock.calls.at(-1)?.[0]).toContain("name=lab.rif !output-width once as-value");
});

test("support snapshots require a fresh path and distinguish a sample from a complete file", async () => {
  const action = "/system/sup-output";
  const submit = (options = {}) =>
    run("run_routeros_health_check", {
      action,
      filename: "usb1/site",
      confirm_target: `${action} usb1/site`,
      as_value: true,
      ...options,
    });
  for (const filename of ["../site", "usb1//site", "site.auto.rsc", "/site.rif"])
    await expect(submit({ filename })).rejects.toThrow();
  for (const options of [
    { confirm_target: action },
    { once: true, duration: "1s" },
    { interval: "200ms" },
  ])
    expect(await submit(options)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("self sup-output cmd\nchild interval arg");
  expect(await submit({ freeze_frame_interval: "200ms" })).toContain("support not confirmed");
  command.mockResolvedValueOnce("0");
  expect(await submit()).toContain("directory");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await submit()).toContain("unavailable");
  expect(command.mock.calls.at(-1)?.[0]).toBe("/file print count-only where name=usb1/site.rif");
  command.mockReset();
  command
    .mockResolvedValueOnce("self sup-output cmd\nchild freeze-frame-interval arg")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce('{"created":2,"private":"secret"}');
  expect(
    await submit({
      output_width: 80,
      duration: "1s",
      interval: "250ms",
      without_paging: true,
      freeze_frame_interval: "200ms",
    }),
  ).toBe('{"created":2,"verified":false}');
  expect(command.mock.calls[3]![0]).toContain(
    "sup-output name=usb1/site.rif output-width=80 duration=1000ms interval=250ms freeze-frame-interval=200ms without-paging as-value",
  );
  expect(command).toHaveBeenCalledTimes(4);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("created: 0%\r\n\r\n created: 3%");
  expect(await submit({ duration: "1s", as_value: false })).toContain(
    "created: 3%\nFile not verified",
  );
  command.mockReset();
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce('{"created":100}')
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1");
  expect(
    await submit({
      filename: undefined,
      confirm_target: `${action} supout.rif`,
      output_width: 999,
    }),
  ).toBe('{"created":100,"verified":true,"filename":"supout.rif"}');
  expect(command.mock.calls[1]![0]).toContain(
    "sup-output name=supout.rif output-width=999 as-value",
  );
  expect(command.mock.calls[2]![0]).toContain("name=supout.rif and size>0");
  expect(command.mock.calls[3]![0]).toBe(command.mock.calls[2]![0]);
  expect(bindings(action, [])[0]?.fields).toEqual(
    expect.arrayContaining([
      "output-width",
      "once",
      "as-value",
      "without-paging",
      "duration",
      "interval",
      "freeze-frame-interval",
    ]),
  );
});

test("support output rejects ambiguous completion without exposing diagnostics or repeating the write", async () => {
  for (const result of [
    '{"created":101}',
    '{"created":"100"}',
    "secret",
    "{}",
    '{"created":100}',
  ]) {
    command.mockReset();
    command.mockResolvedValueOnce("0").mockResolvedValueOnce(result).mockResolvedValueOnce("2");
    const response = await run("run_routeros_health_check", {
      action: "/system/sup-output",
      filename: "safe.rif",
      confirm_target: "/system/sup-output safe.rif",
      once: true,
      as_value: true,
    });
    expect(response).toMatch(/^Error:/);
    expect(response).not.toContain("secret");
    expect(
      command.mock.calls.filter(([cmd]) => cmd.includes("sup-output name=safe.rif once as-value")),
    ).toHaveLength(1);
  }
});

test("USB slot zero is retained and bound to the hardware menu and approval", async () => {
  const menu = "/system/resource/hardware/usb-power-reset";
  const input = {
    menu,
    bus: 1,
    slot: 0,
    seconds: 2,
    disks_safe: true,
    confirm_target: "/system/resource/hardware/usb-power-reset 1 0 2",
  };
  const runReset = (overrides: Record<string, unknown>) =>
    run("cycle_usb_bus_power", { ...input, ...overrides });
  expect(await runReset({ slot: 2 })).toMatch(/^Error/);
  expect(
    await runReset({
      menu: "/system/routerboard/usb/power-reset",
      confirm_target: "/system/routerboard/usb/power-reset 1 0 2",
    }),
  ).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("");
  expect(await runReset({})).toContain("requested");
  expect(command.mock.calls[0]?.[0]).toBe(
    "/system resource hardware usb-power-reset bus=1 slot=0 duration=2s",
  );
});

test("license support output stays in a private local file on supported hardware", async () => {
  const action = "/system/license/output",
    name = "run_routeros_health_check";
  expect(cliToolForQuery(action)).toBe(name);
  const input = { action, confirm_target: `test ${action}` };
  const root = mkdtempSync(join(tmpdir(), "license-output-"));
  vi.stubEnv("MIKROTIK_BACKUP_DIR", root);
  try {
    for (const bad of [
      { confirm_target: action },
      { confirm_target: `other ${action}` },
      { filename: "lab.rif" },
      { output_width: 160 },
    ])
      expect(await run(name, { ...input, ...bad })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    const meta = { name: "output", type: "self", "node-type": "cmd" };
    for (const unsupported of [
      "null",
      "[]",
      "invalid",
      JSON.stringify({ ...meta, type: "child" }),
    ]) {
      command.mockResolvedValueOnce(unsupported);
      expect(await run(name, input)).toMatch(/^Error/);
    }
    expect(
      command.mock.calls.every(([cmd]) =>
        cmd.includes("/console inspect request=child path=system,license,output"),
      ),
    ).toBe(true);
    command
      .mockResolvedValueOnce(JSON.stringify(meta))
      .mockRejectedValueOnce(new Error("license-data"));
    expect(await run(name, input)).not.toContain("license-data");
    command
      .mockResolvedValueOnce(JSON.stringify(meta))
      .mockResolvedValueOnce("failure: license-data");
    expect(await run(name, input)).toMatch(/^Error/);
    expect(readdirSync(root)).toEqual([]);
    for (const supported of [meta, [meta]]) {
      command
        .mockResolvedValueOnce(JSON.stringify(supported))
        .mockResolvedValueOnce("private-license-data");
      const response = await run(name, input);
      expect(response).not.toContain("private-license-data");
      expect(command.mock.calls.at(-1)?.[0]).toBe("/system license output");
      const folder = readdirSync(root).find(
        (dir) => typeof response === "string" && response.includes(dir),
      );
      expect(folder).toMatch(/^license-/);
      const path = join(root, folder!, "support.txt");
      expect(readFileSync(path, "utf8")).toBe("private-license-data");
      if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
    }
    expect(readdirSync(root)).toHaveLength(2);
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});

/** Container lifecycle: logs, image upgrade that keeps data, and deploy from a description. */
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";

const command = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const { containerStackTools, hideEnvValue, serviceCommands } =
  await import("../src/tools/container-stack");

const ctx = { device: "edge", info() {}, error() {} };
const tool = (name: string) => containerStackTools.find((t) => t.name === name)!;
const run = async (name: string, args: Record<string, unknown>): Promise<string> => {
  const result = await (tool(name).handler as (a: unknown, c: unknown) => Promise<unknown>)(
    z.object(tool(name).inputSchema).parse(args),
    ctx,
  );
  return typeof result === "string" ? result : (result as { text: string }).text;
};
beforeEach(() => {
  command.mockReset();
});

const pihole = {
  name: "pihole",
  image: "pihole/pihole:latest",
  veth: {
    name: "veth-pihole",
    address: "172.20.0.2/24",
    gateway: "172.20.0.1",
    bridge: "containers",
  },
  env: { TZ: "Europe/Berlin", WEBPASSWORD: "s3cret pass" },
  mounts: [{ name: "pihole-etc", src: "/usb1/pihole/etc", dst: "/etc/pihole" }],
  root_dir: "usb1/pihole/root",
  logging: true,
  start_on_boot: true,
};

test("a service becomes veth, envs, mounts and the container, in that order", () => {
  expect(serviceCommands(pihole, false)).toEqual([
    '/interface veth add name=veth-pihole address=172.20.0.2/24 gateway=172.20.0.1 comment="stack: pihole"',
    '/interface bridge port add bridge=containers interface=veth-pihole comment="stack: pihole"',
    "/container envs add list=pihole key=TZ value=Europe/Berlin",
    '/container envs add list=pihole key=WEBPASSWORD value="s3cret pass"',
    "/container mounts add list=pihole src=/usb1/pihole/etc dst=/etc/pihole",
    '/container add name=pihole remote-image=pihole/pihole:latest interface=veth-pihole envlists=pihole mountlists=pihole root-dir=usb1/pihole/root logging=yes start-on-boot=yes comment="stack: pihole"',
  ]);
  const old = serviceCommands(pihole, true);
  expect(old[2]).toBe("/container envs add name=pihole key=TZ value=Europe/Berlin");
  expect(old[4]).toBe("/container mounts add name=pihole-etc src=/usb1/pihole/etc dst=/etc/pihole");
  expect(old.at(-1)).toContain("envlist=pihole mounts=pihole-etc");
  expect(hideEnvValue(old[3]!)).toBe(
    "/container envs add name=pihole key=WEBPASSWORD value=«hidden»",
  );
  expect(hideEnvValue(old[0]!)).toBe(old[0]);
});

const router =
  (opts: { containers?: string; parse?: (text: string) => string } = {}) =>
  async (cmd?: string): Promise<string> => {
    const text = String(cmd);
    if (text.startsWith(":put [:parse")) return opts.parse?.(text) ?? "(evl ok)";
    if (text.startsWith("/container print detail")) return opts.containers ?? "";
    return "";
  };

test("deploy shows a dry run with secrets hidden, then writes in order", async () => {
  command.mockImplementation(router());
  const dry = await run("deploy_container_stack", { services: [pihole] });
  expect(dry).toContain(
    "DRY RUN — 6 command(s) for 1 container(s). Every command is valid on this router.",
  );
  expect(dry).not.toContain("s3cret");
  const writes = () =>
    command.mock.calls
      .map((c) => String(c[0]))
      .filter((c) => / add /.test(c) && !c.startsWith(":put"));
  expect(writes()).toEqual([]);

  command.mockClear();
  const done = await run("deploy_container_stack", { services: [pihole], apply: true });
  expect(done).toContain("Created 1 container(s) with 6 command(s).");
  expect(done).not.toContain("s3cret");
  expect(writes()).toEqual(serviceCommands(pihole, false));
  // It does not start the container.
  expect(command.mock.calls.some((c) => String(c[0]).includes("/container start"))).toBe(false);
});

test("7.20 stacks use environment lists alongside individually named mounts", async () => {
  command.mockImplementation(
    router({
      parse: (t) =>
        t.includes("mountlists=")
          ? "(evl bad parameter mountlists (line 1 column 55))"
          : "(evl ok)",
    }),
  );
  const plan = await run("deploy_container_stack", { services: [pihole] });
  expect(plan).toContain("/container envs add list=pihole");
  expect(plan).toContain("/container mounts add name=pihole-etc");
  expect(plan).toContain("envlists=pihole mounts=pihole-etc");
  expect(plan).not.toContain("s3cret");
});

test("deploy uses the setting names the router knows, skips what exists, and stops before a bad command", async () => {
  // An older RouterOS: `envlists` is not a parameter.
  command.mockImplementation(
    router({
      parse: (t) =>
        t.includes("envlists=") ? "(evl bad parameter envlists (line 1 column 50))" : "(evl ok)",
    }),
  );
  expect(await run("deploy_container_stack", { services: [pihole] })).toContain(
    "envlist=pihole mounts=pihole-etc",
  );

  command.mockImplementation(router({ containers: ' 0 name="pihole" status=stopped' }));
  expect(await run("deploy_container_stack", { services: [pihole], apply: true })).toContain(
    "Nothing to do: every container already exists (pihole).",
  );

  command.mockReset();
  command.mockImplementation(
    router({
      parse: (t) =>
        t.includes("/interface veth")
          ? "(<%% bad command name veth (line 1 column 12))"
          : "(evl ok)",
    }),
  );
  const refused = await run("deploy_container_stack", { services: [pihole], apply: true });
  expect(refused).toContain("Nothing was written");
  expect(refused).toContain("bad command name veth");
  expect(command.mock.calls.some((c) => String(c[0]).startsWith("/interface veth add"))).toBe(
    false,
  );
});

test("repull validates the selected image before stopping and previews the exact tag", async () => {
  const input = { name: "app", remote_image: "registry.example:5000/app:2" };
  const name = "upgrade_container_image";
  expect(await run(name, { ...input, file: "disk/app.tar", apply: true, stop: true })).toMatch(
    /^Error/,
  );
  await expect(
    run(name, { ...input, remote_image: "user:pass@registry.example/app:2" }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockImplementation(
    router({ containers: ' 0 name="app" tag="app:1" status=stopped mountlists="data"' }),
  );
  expect(await run(name, input)).toContain("would pull registry.example:5000/app:2");
  expect(command.mock.calls.some(([cmd]) => String(cmd).startsWith("/container repull "))).toBe(
    false,
  );
  expect(await run(name, { ...input, apply: true })).toContain("being pulled");
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    '/container repull [find name="app"] remote-image=registry.example:5000/app:2',
  );
});
test("an image upgrade needs a mount, a stopped container and a router that can repull", async () => {
  const detail = (fields: string) => router({ containers: ` 0 name="app" tag="app:1" ${fields}` });
  command.mockImplementation(detail("status=stopped"));
  expect(await run("upgrade_container_image", { name: "app", apply: true })).toContain(
    "Not upgraded. Add a mount for the data first, or pass accept_data_loss=true.",
  );
  command.mockImplementation(detail('status=running mountlists="data"'));
  expect(await run("upgrade_container_image", { name: "app", apply: true })).toContain(
    "must be stopped",
  );
  command.mockImplementation(detail('status=stopped mountlists="data"'));
  expect(await run("upgrade_container_image", { name: "app" })).toContain(
    "DRY RUN — would pull app:1 again",
  );

  command.mockClear();
  const done = await run("upgrade_container_image", { name: "app", apply: true });
  expect(done).toContain("Mounts that keep data across the upgrade: data");
  expect(command.mock.calls.map((c) => String(c[0]))).toContain(
    '/container repull [find name="app"]',
  );

  command.mockImplementation(
    router({
      containers: ' 0 name="app" tag="app:1" status=stopped mountlists="data"',
      parse: () => "(<%% bad command name repull (line 1 column 12))",
    }),
  );
  expect(await run("upgrade_container_image", { name: "app", apply: true })).toContain(
    "has no /container repull",
  );
  command.mockImplementation(router());
  expect(await run("upgrade_container_image", { name: "nope" })).toContain(
    "No container named 'nope'",
  );
});

test("logs are read by topic, filtered, and limited to the newest lines", async () => {
  expect(tool("get_container_logs").annotations.readOnlyHint).toBe(true);
  command.mockResolvedValue("line 1\nline 2\nline 3\n");
  expect(await run("get_container_logs", { lines: 2, contains: "err or" })).toBe("line 2\nline 3");
  expect(command.mock.calls[0]![0]).toBe('/log print where topics~"container" message~"err or"');
  command.mockResolvedValue("");
  expect(await run("get_container_logs", {})).toContain("A container logs only with logging=yes");
});

test("only confirmed lifecycle flags permit a staged repull", async () => {
  const args = { name: "app", file: "disk/app.tar", apply: true, stop: true };
  command.mockImplementation(router({ containers: "0 X name=app mountlists=data" }));
  expect(await run("upgrade_container_image", args)).toContain("not confirmed");
  expect(command).toHaveBeenCalledTimes(1);
  command
    .mockResolvedValueOnce("0 S name=app mountlists=data")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("ok")
    .mockResolvedValueOnce("");
  expect(await run("upgrade_container_image", args)).toContain("status stopped");
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    '/container repull [find name="app"] file=disk/app.tar',
  );
});
test("binary checksum returns only verified range metadata", async () => {
  command.mockResolvedValueOnce(`10 ${"a".repeat(128)}`).mockResolvedValueOnce("sensitive");
  const args = { file: "app.tar", offset: 30, bytes: 10 };
  expect(await run("checksum_container_archive", args)).toContain("offset=30 bytes=10 sha512=");
  expect(command.mock.calls[0][0]).toContain("offset=30 chunk-size=10 as-value");
  expect(await run("checksum_container_archive", args)).not.toContain("sensitive");
});

test("cleanup preview identifies shared storage and never fetches script bodies", async () => {
  command.mockImplementation(async (cmd: string) => {
    if (cmd.includes("[/container find"))
      return JSON.stringify([
        { ".id": "*1", name: "app", interface: "veth1", "layer-dir": "usb/layers", env: "secret" },
        { ".id": "*2", name: "other", "layer-dir": "usb/layers" },
      ]);
    if (cmd.includes("/system script")) return '[{".id":"*3","source":"secret"}]';
    if (cmd.includes("/disk")) throw new Error("secret");
    return "[]";
  });
  const text = await run("preview_container_cleanup", {
    name: "app",
    global_layer_dir: "mnt",
    file: "disk/app.tar",
  });
  expect(text).not.toContain("secret");
  expect(JSON.parse(text)).toMatchObject({
    shared: [{ name: "other" }],
    references: { "/system script": [{ ".id": "*3" }] },
    scope: {
      stop: "*1",
      globalSet: { requiresSeparateApproval: true },
      fileRemoval: "disk/app.tar",
    },
    incomplete: ["/disk"],
    timingsMs: { "/disk": expect.any(Number) },
  });
  for (const [cmd, , opts] of command.mock.calls) {
    expect(cmd).not.toMatch(/\/(?:container|file)(?: config)? (?:set|stop|remove)\b/);
    expect(opts.maxMs).toBeLessThanOrEqual(3500);
  }
});

test("local stack archives exclude remote images and unsafe paths", async () => {
  const schema = z.object(tool("deploy_container_stack").inputSchema);
  const local = { ...pihole, image: undefined, file: "images/test.tar" };
  expect(schema.safeParse({ services: [local] }).success).toBe(true);
  expect(serviceCommands(local, false).at(-1)).toContain("file=images/test.tar");
  expect(serviceCommands(local, false).at(-1)).not.toContain("remote-image");
  for (const bad of [
    { ...local, image: "image" },
    { ...local, file: "../missing.tar" },
    { ...local, file: undefined },
  ])
    expect(schema.safeParse({ services: [bad] }).success).toBe(false);
});

test("preview pairs all named mounts and schedule metadata without starting a helper", async () => {
  command.mockImplementation(async (cmd: string) => {
    if (cmd.includes("[/container find"))
      return '[{".id":"*A","name":"helper","mountlists":"source;dest","interface":"v1"}]';
    if (cmd.includes("[/container mounts find"))
      return '[{".id":"*1","list":"source","src":"disk1/old","disabled":"false"},{".id":"*B","list":"dest","disabled":"false"}]';
    if (cmd.includes("[/system scheduler find"))
      return '[{".id":"*B","name":"job","disabled":"false","on-event":"secret"}]';
    return "[]";
  });
  const result = await run("preview_container_cleanup", {
    name: "helper",
    expected_mount_ids: ["*1", "*b"],
  });
  expect(result).not.toContain("secret");
  expect(JSON.parse(result)).toMatchObject({
    expectedMountsMatch: true,
    attached: [{ list: "source" }, { list: "dest" }],
    references: { "/system scheduler": [{ ".id": "*B", name: "job" }] },
  });
  expect(
    JSON.parse(
      await run("preview_container_cleanup", { name: "helper", expected_mount_ids: ["*1"] }),
    ).expectedMountsMatch,
  ).toBe(false);
  for (const [q] of command.mock.calls) expect(q).not.toMatch(/\/container (start|remove)/);
});

test.each([
  ["mount", "/container mounts", "mountlists"],
  ["tmpfs", "/disk", "/file find"],
  ["veth", "/interface veth", "/interface bridge port"],
])("temporary %s is scoped, checked and verified", async (kind, menu, consumer) => {
  const args = { kind, id: "*A", name: "helper", tag: "batch1" };
  command
    .mockResolvedValueOnce("verified")
    .mockResolvedValueOnce("verified")
    .mockResolvedValueOnce("0");
  const { confirm_target } = JSON.parse(await run("cleanup_migration_resource", args));
  expect(command.mock.calls[0][0]).not.toContain(" remove ");
  expect(await run("cleanup_migration_resource", { ...args, confirm_target })).toContain(
    "Removal verified",
  );
  const script = command.mock.calls[1][0] as string;
  expect(script).toContain(consumer);
  expect(script).toContain("comment=mcp-migration:batch1");
  expect(script).toContain(`${menu} remove [find where .id=*A and`);
  expect(script.indexOf(consumer)).toBeLessThan(script.indexOf(" remove "));
  expect(command.mock.calls[2][0]).toBe(`${menu} print count-only where .id=*A`);
});

test("in-use or unreadable migration resources fail closed", async () => {
  const args = { kind: "mount", id: "*A", name: "helper", tag: "batch1" };
  expect(
    await run("cleanup_migration_resource", { ...args, confirm_target: "remove all" }),
  ).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("blocked: /container/mountlists")
    .mockRejectedValueOnce(new Error("secret"));
  expect(await run("cleanup_migration_resource", args)).toContain("consumers");
  expect(await run("cleanup_migration_resource", args)).toContain("unconfirmed");
  for (const [q] of command.mock.calls) expect(q).not.toContain(" remove ");
});

test.each(["H", "U"])("flag %s still requires stopping before an image upgrade", async (flag) => {
  command.mockImplementation(
    router({ containers: `0 ${flag} name=app tag=app:1 mountlists=data` }),
  );
  expect(await run("upgrade_container_image", { name: "app", apply: true })).toContain(
    "must be stopped",
  );
  expect(command.mock.calls.some(([cmd]) => String(cmd).startsWith("/container repull "))).toBe(
    false,
  );
});

import { rootCertificates } from "node:tls";
import { primeCapabilities } from "../src/core/capability-cache";
import { unknownCapabilities } from "../src/core/capability";
import { parseVersion } from "../src/core/firmware-lifecycle";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../src/config";
import type { ToolContext } from "../src/core/context";
import { getConfig, setConfig } from "../src/core/runtime";
import { redactSecrets } from "../src/utils";
import { backupTools } from "../src/tools/backup";

const state = vi.hoisted(() => ({ low: false, downloaded: Buffer.from("backup-data") }));
const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
const download = vi.hoisted(() => vi.fn());
const upload = vi.hoisted(() => vi.fn());
vi.mock("../src/core/connector", () => ({
  executeMikrotikCommand: command,
  downloadFileFromDevice: download,
  uploadFileToDevice: upload,
}));
vi.mock("../src/backups/disk-check", () => ({
  checkDiskSpace: async () => ({ low: state.low, usedPct: state.low ? 94 : 20 }),
}));
vi.mock("../src/backups/vault", () => ({
  backupDir: () => "/fixture-vault",
  writeBinaryBackup: () => "saved.backup",
  writeBackup: () => "saved.rsc",
}));

const ctx: ToolContext = { device: "backup-fixture", info: vi.fn(), error: vi.fn() };
const original = getConfig();
function tool(name: string) {
  const found = backupTools.find((entry) => entry.name === name);
  if (!found) throw new Error(`Unknown backup tool ${name}`);
  return found;
}

beforeEach(() => {
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { "backup-fixture": { host: "192.0.2.1", port: 22 } },
      defaultDevice: "backup-fixture",
    }),
  );
  primeCapabilities(ctx.device, { ...unknownCapabilities(), version: parseVersion("7.17.2") });
  state.low = false;
  command.mockReset();
  download.mockReset().mockResolvedValue(state.downloaded);
  upload.mockReset().mockResolvedValue(undefined);
  command.mockImplementation(async (text) => {
    if (text.includes(' :put "written"')) return "written";
    if (text.includes("count-only")) return "1";
    if (text.startsWith("/file print detail")) return "0 name=fixture.backup size=11";
    if (text.startsWith("/file print proplist=name,type,size where name="))
      return "0 name=fixture.rsc size=11";
    return "";
  });
});
afterEach(() => setConfig(original));

test("backup creation confirms the file and reports a device-side failure", async () => {
  const ok = await tool("create_backup").handler(
    { name: "fixture", dont_encrypt: true, include_password: true },
    ctx,
  );
  expect(ok).toContain("Backup created successfully");
  expect(command.mock.calls.map(([text]) => text)).toContain(
    "/system backup save name=fixture dont-encrypt=yes",
  );
  expect(command.mock.calls.map(([text]) => text)).toContain(
    "/file print detail where name=fixture.backup",
  );

  command.mockImplementation(async (text) =>
    text.startsWith("/system backup save") ? "failure: no disk" : "",
  );
  expect(
    await tool("create_backup").handler({ dont_encrypt: true, name: "fixture" }, ctx),
  ).toContain("Failed to create backup: failure: no disk");
});

test("waits for the saved file without repeating backup creation", async () => {
  command.mockResolvedValueOnce("saved").mockResolvedValueOnce("0").mockResolvedValueOnce("1");
  expect(
    await tool("create_backup").handler({ name: "fixture", dont_encrypt: true }, ctx),
  ).toContain("Backup created successfully");
  const commands = command.mock.calls.map(([text]) => text);
  expect(commands.filter((text) => text.startsWith("/system backup save"))).toHaveLength(1);
  expect(
    commands.filter((text) => text === "/file print count-only where name=fixture.backup"),
  ).toHaveLength(2);
  command.mockResolvedValueOnce("saved").mockResolvedValueOnce("failure: denied");
  expect(
    await tool("create_backup").handler({ name: "fixture", dont_encrypt: true }, ctx),
  ).toMatchObject({ isError: true });
});
test("low disk backup is downloaded to local vault and removed only after successful transfer", async () => {
  state.low = true;
  const result = await tool("create_backup").handler(
    { dont_encrypt: true, name: "daily, home" },
    ctx,
  );
  expect(result).toContain("saved.backup");
  expect(download).toHaveBeenCalledWith(ctx.device, "daily, home.backup");
  expect(command.mock.calls.map(([text]) => text)).toContain(
    '/file remove [find where name="daily, home.backup"]',
  );

  command.mockClear();
  download.mockRejectedValueOnce(new Error("SFTP refused"));
  const failed = await tool("create_backup").handler({ dont_encrypt: true, name: "fixture" }, ctx);
  expect(failed).toContain("SFTP refused");
  expect(command.mock.calls.some(([text]) => text.startsWith("/file remove"))).toBe(false);
});

test("low disk backup reports the saved vault copy when the router declines cleanup", async () => {
  state.low = true;
  command.mockImplementation(async (text) =>
    text.startsWith("/file remove")
      ? "failure: insufficient permissions"
      : text.includes("count-only")
        ? "1"
        : "",
  );
  const result = await tool("create_backup").handler({ dont_encrypt: true, name: "fixture" }, ctx);
  expect(result).toContain("local vault as 'saved.backup'");
  expect(result).toContain(
    "device cleanup could not be confirmed: failure: insufficient permissions",
  );
  expect(result).not.toContain("removed from the device");
});

test("backup listing handles type and name filters and empty results", async () => {
  expect(
    await tool("list_backups").handler({ name_filter: "safe", include_exports: true }, ctx),
  ).toBe("No backup files found.");
  expect(command.mock.calls.at(-1)?.[0]).toContain("type=script");
  expect(command.mock.calls.at(-1)?.[0]).toContain('name~"safe"');
  command.mockResolvedValueOnce("0 name=safe.backup type=backup");
  expect(await tool("list_backups").handler({ include_exports: false }, ctx)).toContain(
    "BACKUP FILES",
  );
});

test("full export and section export use plain RouterOS script commands", async () => {
  const full = await tool("create_export").handler(
    {
      name: "full",
      file_format: "rsc",
      export_type: "full",
      hide_sensitive: true,
      verbose: false,
      compact: false,
    },
    ctx,
  );
  expect(full).toContain("Export created successfully");
  expect(command.mock.calls[0]?.[0]).toContain("do={ /export file=full;");
  const section = await tool("export_section").handler(
    { section: "ip address", name: "addresses", hide_sensitive: true, compact: true },
    ctx,
  );
  expect(section).toContain("Section export created successfully");
  expect(command.mock.calls.map(([text]) => text)).toContainEqual(
    expect.stringContaining("do={ /ip address export file=addresses compact;"),
  );
});

test("export_type selects a mode, keeps a single suffix and polls only the exact file", async () => {
  command
    .mockResolvedValueOnce("written")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("name=lab.rsc");
  const result = await tool("create_export").handler(
    {
      name: "lab.rsc",
      export_type: "verbose",
      compact: true,
      terse: true,
      path: ["ip firewall", "!/ip/firewall/nat"],
    },
    ctx,
  );
  expect(result).toContain("name=lab.rsc");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    ':if ([:len [/file find where name=lab.rsc]]=0) do={ /export file=lab verbose terse path=/ip/firewall,!/ip/firewall/nat; :put "written" } else={ :put "conflict" }',
    "/file print count-only where name=lab.rsc",
    "/file print count-only where name=lab.rsc",
    "/file print proplist=name,type,size where name=lab.rsc",
  ]);
});

test("export rejects unsupported formats, failed reads and incomplete sensitive output", async () => {
  const create = tool("create_export");
  expect(await create.handler({ name: "lab", file_format: "json" }, ctx)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("written").mockResolvedValueOnce("failure: denied");
  expect(await create.handler({ name: "lab", export_type: "compact" }, ctx)).toContain(
    "unconfirmed",
  );
  expect(command.mock.calls[0]?.[0]).toContain("/export file=lab compact;");
  state.low = true;
  command.mockResolvedValueOnce("/user add password=secret\n#error exporting /system");
  const result = await create.handler({ name: "lab", hide_sensitive: false }, ctx);
  expect(result).toContain("Failed");
  expect(result).not.toContain("secret");
});

const inspected = (name: string, ...children: string[]) =>
  JSON.stringify([
    { type: "self", name, "node-type": "dir" },
    { type: "child", name: "export", "node-type": "cmd" },
    ...children.map((name) => ({ type: "child", name, "node-type": "dir" })),
  ]);

test("filters exclude live submenus and fail closed on missing or incomplete console results", async () => {
  const input = {
    file: "selected",
    path: "/ip/hotspot",
    where: [{ field: "HTTPS", value: "yes" }],
  };
  for (const value of ["", "[]", inspected("address-list"), inspected("hotspot", "wrong;/")]) {
    command.mockResolvedValueOnce(value);
    expect(await tool("create_export").handler(input, ctx)).toMatch(/^Error/);
  }
  expect(
    command.mock.calls.every(([c]) =>
      c.includes("/console inspect request=child path=ip,hotspot as-value"),
    ),
  ).toBe(true);
  command.mockResolvedValueOnce(inspected("hotspot", "user", "profile"));
  expect(await tool("create_export").handler(input, ctx)).toContain("success");
  expect(command.mock.calls[5]?.[0]).toContain(
    '/ip hotspot export file=selected path=/,!/user,!/profile where $"HTTPS"',
  );
});

test("section exports use the same options on disk and in the vault", async () => {
  const input = {
    name: "lab",
    section: "ip firewall address-list",
    where: [{ field: "list", value: "my list" }],
    verbose: true,
    terse: true,
  };
  command.mockResolvedValueOnce(inspected("address-list"));
  await tool("export_section").handler(input, ctx);
  expect(command.mock.calls[1]?.[0]).toContain(
    '/ip firewall address-list export file=lab verbose terse where list="my list"',
  );
  state.low = true;
  command
    .mockResolvedValueOnce(inspected("address-list"))
    .mockResolvedValueOnce("/ip firewall address-list add list=lab");
  await tool("export_section").handler(input, ctx);
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    '/ip firewall address-list export verbose terse where list="my list"',
  );
});

test("export file alias checks the destination at execution and requires explicit replacement", async () => {
  const create = tool("create_export");
  const input = { file: "reports/site.rsc" };
  for (const extra of [
    { name: "other" },
    { confirm_overwrite: "site.rsc" },
    { file: "../site" },
    { file: "site.auto.rsc" },
    { file: "site.rsc.rsc" },
  ])
    expect(await create.handler({ ...input, ...extra }, ctx)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("conflict");
  expect(await create.handler(input, ctx)).toContain("confirm_overwrite");
  expect(command.mock.calls[0]?.[0]).toContain("[:len [/file find where name=reports/site.rsc]]=0");
  expect(command).toHaveBeenCalledTimes(1);
  expect(await create.handler({ ...input, confirm_overwrite: input.file }, ctx)).toContain(
    "success",
  );
  expect(command.mock.calls[1]?.[0]).toContain(
    "[:len [/file find where name=reports/site.rsc and type=script]]=1",
  );
  expect(command.mock.calls[1]?.[0]).toContain("/export file=reports/site;");
});
test("where needs one exact table and can never fall back to a full export", async () => {
  const where = [{ field: "list", value: "branch" }];
  for (const input of [
    { where },
    { where, path: ["/ip/address", "/ip/firewall/address-list"] },
    { path: "/ip/firewall/address-list", where: [{ field: "bogus", value: "unknown" }] },
  ])
    expect(await tool("create_export").handler({ name: "selected", ...input }, ctx)).toMatch(
      /^Error/,
    );
  expect(command).not.toHaveBeenCalled();
  state.low = true;
  command
    .mockResolvedValueOnce(inspected("address-list"))
    .mockResolvedValueOnce("/ip firewall address-list add list=branch");
  expect(
    await tool("create_export").handler(
      { file: "reports/Branch A", path: "/ip/firewall/address-list", where },
      ctx,
    ),
  ).toContain("LOCAL VAULT");
  expect(command.mock.calls[1]?.[0]).toBe('/ip firewall address-list export where list="branch"');
});
test("low disk exports stream text into the vault without writing a device file", async () => {
  state.low = true;
  command.mockResolvedValueOnce("/ip address\nadd address=192.0.2.1/24");
  expect(
    await tool("create_export").handler({ name: "full", hide_sensitive: true }, ctx),
  ).toContain("LOCAL VAULT");
  expect(command.mock.calls.map(([text]) => text)).toContain("/export");
  expect(command.mock.calls.some(([text]) => text.includes("file=full"))).toBe(false);
});

test("SFTP download and upload validate device file presence", async () => {
  command.mockResolvedValueOnce("0");
  expect(await tool("download_file").handler({ filename: "fixture.backup" }, ctx)).toContain(
    "not found",
  );
  expect(download).not.toHaveBeenCalled();
  expect(await tool("download_file").handler({ filename: "fixture.backup" }, ctx)).toBe(
    `FILE_CONTENT_BASE64:${state.downloaded.toString("base64")}`,
  );
  expect(
    await tool("upload_file").handler({ filename: "fixture.rsc", content_base64: "" }, ctx),
  ).toContain("Nothing to upload");
  expect(upload).not.toHaveBeenCalled();
  const uploaded = await tool("upload_file").handler(
    {
      filename: "fixture.rsc",
      content_base64: Buffer.from("/ip address print").toString("base64"),
    },
    ctx,
  );
  expect(uploaded).toContain("uploaded successfully");
  expect(upload).toHaveBeenCalledOnce();
});

test("loads an unencrypted CHR backup and recognizes its reboot response", async () => {
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("System configuration restored, rebooting now");
  const reply = await tool("restore_backup").handler({ filename: "fixture.backup" }, ctx);
  expect(reply).toContain("Verify the configuration");
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    '/system backup load name=fixture.backup password=""',
  );
});
test("restore, import and remove verify existence before any destructive command", async () => {
  for (const [name, args] of [
    ["restore_backup", { filename: "fixture.backup" }],
    ["import_configuration", { filename: "fixture.rsc" }],
    ["remove_file", { filename: "fixture.rsc" }],
  ] as const) {
    command.mockClear();
    command.mockResolvedValueOnce("0");
    expect(await tool(name).handler(args, ctx)).toContain("not found");
    expect(command).toHaveBeenCalledTimes(1);
  }
  expect(await tool("restore_backup").handler({ filename: "fixture.backup" }, ctx)).toContain(
    "System will reboot",
  );
  expect(await tool("import_configuration").handler({ filename: "fixture.rsc" }, ctx)).toContain(
    "imported successfully",
  );
  expect(await tool("remove_file").handler({ filename: "fixture.rsc" }, ctx)).toContain(
    "removed successfully",
  );
});

test("import supports partial execution and a bare dry-run without disclosing script contents", async () => {
  const run = tool("import_configuration");
  const filename = "lab config.rsc";
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("#line 3 password=secret\r\nNo syntax errors found in the import file");
  const reply = await run.handler({ filename, dry_run: true, from_line: 3 }, ctx);
  expect(reply).toContain("Syntax check passed");
  expect(reply).not.toContain("secret");
  expect(command.mock.calls[1]?.[0]).toBe(
    '/import file-name="lab config.rsc" verbose=yes from-line=3 dry-run',
  );
  await run.handler({ filename, verbose: "progress" }, ctx);
  expect(command.mock.calls[3]?.[0]).toBe('/import file-name="lab config.rsc" verbose=progress');
  await run.handler({ filename, from_line: 2 }, ctx);
  expect(command.mock.calls[5]?.[0]).toBe(
    '/import file-name="lab config.rsc" verbose=yes from-line=2',
  );
});

test("import rejects unsafe combinations and never falls back to running the whole file", async () => {
  const run = tool("import_configuration");
  const filename = "config.rsc";
  for (const flags of [
    { run_after_reset: true },
    { dry_run: true, verbose: false },
    { from_line: 5, verbose: "progress" },
  ])
    expect(await run.handler({ filename, ...flags }, ctx)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  for (const result of [
    "",
    "syntax error (line 1)",
    "failure: denied\nNo syntax errors found",
    "Script Error: private",
  ]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(result);
    expect(await run.handler({ filename, dry_run: true }, ctx)).toMatch(/^Error/);
  }
  const imports = command.mock.calls
    .map(([text]) => text)
    .filter((text) => text.startsWith("/import"));
  expect(imports).toHaveLength(4);
  for (const cmd of imports) expect(cmd).toBe("/import file-name=config.rsc verbose=yes dry-run");
});

test("restore and import stop before ambiguous or failed file checks", async () => {
  for (const name of ["restore_backup", "import_configuration"]) {
    for (const response of ["", "failure: denied", "2"]) {
      command.mockResolvedValueOnce(response);
      expect(await tool(name).handler({ filename: "fixture" }, ctx)).toMatch(/^Error/);
    }
  }
  expect(command.mock.calls.every(([cmd]) => cmd.startsWith("/file print count-only"))).toBe(true);
  await tool("restore_backup").handler(
    { filename: "old.backup", force_v6_to_v7_configuration_upgrade: true },
    ctx,
  );
  expect(command.mock.calls.at(-1)?.[0]).toContain("force-v6-to-v7-configuration-upgrade=yes");
});

test("backup info distinguishes missing metadata from a real file", async () => {
  command.mockResolvedValueOnce("");
  expect(await tool("backup_info").handler({ filename: "missing.backup" }, ctx)).toContain(
    "not found",
  );
  expect(await tool("backup_info").handler({ filename: "fixture.backup" }, ctx)).toContain(
    "size=11",
  );
  expect(command.mock.lastCall?.[0]).toContain("proplist=name,type,size,last-modified");
  command.mockResolvedValueOnce("input does not match any value of value-name");
  await tool("backup_info").handler({ filename: "legacy.txt" }, ctx);
  expect(command.mock.lastCall?.[0]).toContain("proplist=name,type,size,creation-time");
  await tool("list_files").handler({ name_filter: "usb1" }, ctx);
  expect(command.mock.lastCall?.[0]).toBe('/file print proplist=name,type,size where name~"usb1"');
});
test("exact file metadata distinguishes adjacent sizes, empty files and directories", async () => {
  const rows = [
    ["a", "file", "4096"],
    ["b", "file", "4097"],
    ["c", "file", "0"],
    ["d", "directory", ""],
  ];
  command.mockResolvedValueOnce(
    rows
      .flat()
      .map((v) => `${v.length}:${v},`)
      .join("\n"),
  );
  const result = await tool("list_files").handler(
    { name_filter: "a|b|c|d", size_bytes: true },
    ctx,
  );
  expect(JSON.parse(result as string)).toEqual(
    rows.map(([name, type], index) => ({
      name,
      type,
      size_bytes: [4096, 4097, 0, null][index],
    })),
  );
  expect(command.mock.lastCall?.[0]).toContain(
    '/file print as-value proplist=name,type,size where name~"a|b|c|d"',
  );
  expect(command.mock.lastCall?.[0]).not.toContain("contents");
  command.mockResolvedValueOnce("1:a,4:file,4:4KiB,");
  expect(await tool("list_files").handler({ size_bytes: true }, ctx)).toMatchObject({
    isError: true,
  });
});

test("SFTP errors and an unverified upload are reported to the caller", async () => {
  const args = { filename: "fixture.rsc", content_base64: "YQ==" };
  for (const err of [new Error("offline"), "offline"]) {
    download.mockRejectedValueOnce(err);
    expect(await tool("download_file").handler(args, ctx)).toContain("offline");
    upload.mockRejectedValueOnce(err);
    expect(await tool("upload_file").handler(args, ctx)).toContain("offline");
  }
  command.mockResolvedValue("0");
  expect(await tool("upload_file").handler(args, ctx)).toContain("did not appear");
});
test("a failed file listing or streamed export does not count as a backup", async () => {
  command.mockResolvedValue("failure: denied");
  expect(await tool("list_files").handler({ name_filter: "lab" }, ctx)).toMatchObject({
    isError: true,
  });
  state.low = true;
  expect(
    await tool("create_export").handler(
      { name: "lab", compact: true, verbose: true, hide_sensitive: false },
      ctx,
    ),
  ).toMatch(/fail|error/i);
});

test("encrypted backup resolves only dedicated secrets and never retries in plaintext", async () => {
  const create = tool("create_backup");
  const name = "protected";
  const password_ref = "env:MIKROTIK_BACKUP_PASSWORD_FIXTURE";
  vi.stubEnv("MIKROTIK_BACKUP_PASSWORD_FIXTURE", "");
  try {
    for (const args of [
      { name },
      { name, password_ref },
      { name, password_ref, dont_encrypt: true },
      { name, password_ref: "env:PATH" },
    ]) {
      expect(await create.handler(args, ctx)).toMatchObject({ isError: true });
    }
    expect(command).not.toHaveBeenCalled();
    const secret = 'fixture secret"$';
    vi.stubEnv("MIKROTIK_BACKUP_PASSWORD_FIXTURE", secret);
    command.mockResolvedValueOnce(`failure: password=${secret}`);
    const failed = await create.handler({ name, password_ref }, ctx);
    expect(failed).not.toContain("fixture secret");
    expect(command).toHaveBeenCalledTimes(1);
    const cmd = command.mock.calls[0][0];
    expect(cmd).toContain("encryption=aes-sha256 password=");
    expect(cmd).not.toContain("dont-encrypt");
    expect(redactSecrets(cmd)).not.toContain("fixture secret");
    expect(await create.handler({ name, password_ref }, ctx)).toContain("successfully");
  } finally {
    vi.unstubAllEnvs();
  }
});

test("a bounded SFTP download uses one budget and classifies failures", async () => {
  const args = { filename: "site.crt", timeout_ms: 2000 };
  download
    .mockRejectedValueOnce(new Error("connection timed out"))
    .mockRejectedValueOnce(new Error("permission denied"));
  expect(await tool("download_file").handler(args, ctx)).toContain("timed out");
  expect(await tool("download_file").handler(args, ctx)).toContain("access denied");
  expect(download).toHaveBeenCalledWith(ctx.device, args.filename, 2000);
  expect(command).not.toHaveBeenCalled();
});
test("public CRT mode rejects extra blocks, private data and oversized responses", async () => {
  const pem = rootCertificates[0].trim();
  const args = { filename: "site.crt", public_certificate: true };
  command.mockResolvedValueOnce(pem);
  expect(await tool("download_file").handler(args, ctx)).toBe(
    `FILE_CONTENT_BASE64:${Buffer.from(pem).toString("base64")}`,
  );
  for (const other of [
    `${pem}\n-----BEGIN PRIVATE KEY-----`,
    `${pem}\n${pem}`,
    "x".repeat(4096),
    "-----BEGIN CERTIFICATE-----\neA==\n-----END CERTIFICATE-----",
  ]) {
    command.mockResolvedValueOnce(other);
    expect(await tool("download_file").handler(args, ctx)).toMatch(/^Error:/);
  }
  expect(command.mock.calls[0][0]).toContain("size<=4095");
  expect(download).not.toHaveBeenCalled();
});

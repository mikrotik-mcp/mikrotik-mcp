import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { auditArguments } from "../src/observability/event";
import { redactSecrets } from "../src/utils/redact-secrets";
import { cliToolForQuery } from "../src/core/tool-search";
import { bindings } from "../src/tools/operations/coverage";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => {
  command.mockReset();
});

// Each precondition must stop the transfer immediately if the router disagrees.
async function rejectEachCheck(
  name: string,
  input: Record<string, unknown>,
  checks: readonly string[],
) {
  for (const [i, count] of checks.entries()) {
    command.mockReset();
    for (const n of checks.slice(0, i)) command.mockResolvedValueOnce(n);
    command.mockResolvedValueOnce(count === "0" ? "1" : "0");
    expect(await run(name, input)).toMatch(/^Error/);
    expect(command).toHaveBeenCalledTimes(i + 1);
  }
  command.mockReset();
  for (const n of checks) command.mockResolvedValueOnce(n);
  command.mockResolvedValueOnce("failure: refused");
  expect(await run(name, input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(checks.length + 1);
  command.mockReset();
}

test.each(["file", "directory"])("creates one new %s with a verified path", async (type) => {
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("create_router_file", { name: "flash/reports", type })).toContain("verified");
  expect(command.mock.calls[1]?.[0]).toBe(`/file add name=flash/reports type=${type}`);
  expect(command.mock.calls[0]?.[0]).toBe(command.mock.calls[2]?.[0]);
});
test("creates exact UTF-8 text with a stable, case-sensitive RouterOS file ID and verifies bytes", async () => {
  const input = { name: "flash/lab.txt", contents: 'سلام\n$input "quoted"' };
  command.mockResolvedValueOnce("0").mockResolvedValueOnce("**AbC").mockResolvedValueOnce("1");
  expect(await run("create_router_file", input)).toContain("Verified");
  expect(command.mock.calls[1]?.[0]).toBe(
    ':put [/file add name=flash/lab.txt type=file contents="سلام\\n\\$input \\"quoted\\""]',
  );
  expect(command.mock.calls[2]?.[0]).toContain(
    `name=flash/lab.txt and .id=**AbC and size=${Buffer.byteLength(input.contents)}`,
  );
  const { redactSecrets } = await import("../src/utils/redact-secrets");
  expect(redactSecrets(command.mock.calls[1]![0])).not.toContain("سلام");
  const { auditArguments } = await import("../src/observability/event");
  for (const name of ["create_router_file", "manage_router_file"]) {
    expect(JSON.stringify(auditArguments(name, input, false))).not.toContain("سلام");
    expect(
      JSON.stringify(auditArguments("invoke_tool", { name, arguments: input }, false)),
    ).not.toContain("سلام");
  }
});
test("refuses oversized UTF-8 data, directories, firmware, and startup scripts before I/O", async () => {
  const create = (name: string, type = "file") =>
    run("create_router_file", { name, type, contents: "x" });
  for (const name of ["job.auto.rsc", "AUTO.RSC", "flash/upgrade.npk", "disk/fw.fwf", "lab.dpk"])
    expect(await create(name)).toContain("Error:");
  expect(await create("data", "directory")).toContain("Error:");
  await expect(
    run("create_router_file", { name: "x.txt", contents: "آ".repeat(30720) }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("long escaped text extends only the new ID at the expected size and stops on a missed chunk", async () => {
  const input = { name: "data.txt", contents: `${"آ".repeat(30719)}X` };
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("**idA")
    .mockResolvedValueOnce("saved")
    .mockResolvedValueOnce("");
  expect(await run("create_router_file", input)).toContain("unconfirmed");
  expect(command).toHaveBeenCalledTimes(4);
  expect(command.mock.calls[2]?.[0]).toContain(".id=**idA and name=data.txt and size=20000");
  expect(command.mock.calls[3]?.[0]).toContain("size=40000");
  const { redactSecrets } = await import("../src/utils/redact-secrets");
  const { consoleCommand } = await import("../src/core/routeros");
  for (const [cmd] of command.mock.calls.slice(1)) {
    expect(consoleCommand(cmd).length).toBeLessThan(65535);
    expect(redactSecrets(cmd)).not.toContain("آ");
  }
});
test("file replacement binds the preview to the selected ID, checks size and hides failures", async () => {
  const input = { action: "write", source: "sample.txt", contents: "private" };
  await expect(run("manage_router_file", { ...input, type: "directory" })).rejects.toThrow(
    "file type",
  );
  expect(command).not.toHaveBeenCalled();
  const edit = (confirm_target?: string) => run("manage_router_file", { ...input, confirm_target });
  command.mockResolvedValueOnce("**v1").mockResolvedValueOnce("**v2");
  const preview = await edit();
  expect(preview).not.toContain("private");
  if (typeof preview !== "string") throw new TypeError("Missing file preview");
  const confirm = preview.split("Confirm ")[1];
  expect(confirm).toMatch(/^write sample\.txt \*\*v1 7 [a-f0-9]{64}$/);
  expect(await edit(confirm)).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(2);
  command.mockResolvedValueOnce("**v1");
  expect(
    await run("manage_router_file", { ...input, contents: "changed", confirm_target: confirm }),
  ).toContain("Error:");
  command.mockResolvedValueOnce("**v1").mockRejectedValueOnce(new Error("private"));
  expect(await edit(confirm)).toContain("unconfirmed");
  command.mockResolvedValueOnce("**v1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await edit(confirm)).toContain("Verified");
  expect(command.mock.calls.at(-2)?.[0]).toBe("/file set numbers=**v1 contents=private");
  expect(command.mock.calls.at(-1)?.[0]).toContain(".id=**v1 and size=7");
});

test("file reset discovery routes only effective fields to the dedicated file tool", async () => {
  const path = "/file/reset";
  expect(cliToolForQuery(path)).toBe("manage_router_file");
  expect(bindings(path, [])).toContainEqual({
    path,
    source: "dedicated",
    tool: "manage_router_file",
    fields: ["numbers", "name", "contents"],
  });
  const input = { menu: "/file", operation: "reset" };
  const doc = JSON.parse(z.string().parse(await run("describe_routeros_fields", input)));
  expect(doc.reset).toMatchObject({
    tool: "manage_router_file",
    selector_key: "source",
    fixed_arguments: { action: "reset" },
  });
  expect(doc.fields).toEqual([
    expect.objectContaining({ name: "name", input_key: "destination" }),
    expect.objectContaining({ name: "contents", input_key: "contents", sensitive: true }),
  ]);
  expect(await run("describe_routeros_fields", { ...input, field: "type" })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});

const resetArgs =
  "self reset cmd\nchild numbers arg\nchild name arg\nchild type arg\nchild contents arg";
test("file reset rejects unsafe destinations, ambiguous writes and incomplete source data", async () => {
  const request = { source: "flash/doc.txt", action: "reset" };
  const reset = (extra: Record<string, unknown>) =>
    run("manage_router_file", { ...request, ...extra });
  for (const extra of [
    {},
    { destination: "no.txt" },
    { destination: "flash/run.auto.rsc" },
    { source: "firmware.npk", contents: "x" },
  ])
    expect(await reset(extra)).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("self set cmd");
  expect(await reset({ contents: "x" })).toContain("Error:");
  for (const reply of ["", "**x:short", `**x;**y:${"a".repeat(128)}`]) {
    command.mockResolvedValueOnce(resetArgs).mockResolvedValueOnce(reply);
    expect(await reset({ contents: "x" })).toContain("Error:");
  }
  expect(command.mock.calls.every(([cmd]) => !cmd.includes("/file reset "))).toBe(true);
});

test.each([undefined, "", "private"])(
  "file reset binds old and new bytes, rechecks paths and verifies the result (%s)",
  async (contents) => {
    const source = "flash/old.txt",
      destination = "flash/new.txt";
    const request = { action: "reset", source, destination, contents };
    const reset = (confirm_target?: string, extra: Record<string, unknown> = {}) =>
      run("manage_router_file", { ...request, ...extra, confirm_target });
    const read = (hash = "a") =>
      command.mockResolvedValueOnce(resetArgs).mockResolvedValueOnce(`**AbC:${hash.repeat(128)}`);
    read();
    const preview = z.string().parse(await reset());
    expect(preview).not.toContain("private");
    expect(preview).not.toContain("a".repeat(128));
    const confirm = preview.split("Confirm ")[1];
    expect(confirm).toMatch(/^[a-f0-9]{64}$/);
    read("b");
    expect(await reset(confirm)).toContain("changed");
    read();
    expect(await reset(confirm, { contents: "changed" })).toContain("changed");
    read();
    expect(await reset(confirm, { destination: "flash/other.txt" })).toContain("changed");
    read().mockResolvedValueOnce("done").mockResolvedValueOnce("false");
    expect(await reset(confirm)).toContain("unconfirmed");
    read().mockRejectedValueOnce(new Error("private"));
    expect(await reset(confirm)).toContain("unconfirmed");
    read().mockResolvedValueOnce("done").mockResolvedValueOnce("true");
    expect(await reset(confirm)).toContain("Verified");
    const write = command.mock.calls.at(-2)![0],
      after = command.mock.calls.at(-1)![0];
    expect(write).toContain("name=flash/old.txt and !shared and type!=directory and type!=disk");
    expect(write).toContain('[:tostr ($item->".id")]="**AbC"');
    expect(write).toContain("[:len [/file find where name=flash/new.txt]]=0");
    expect(write).toContain(
      `/file reset numbers=**AbC name=flash/new.txt${contents === undefined ? "" : contents ? " contents=private" : ' contents=""'};`,
    );
    expect(redactSecrets(write)).not.toContain("private");
    expect(after).toContain("[:len [/file find where name=flash/old.txt]]=0");
    expect(after).toContain("transform=sha512");
    expect(after.includes("a".repeat(128))).toBe(contents === undefined);
  },
);
test("rejects traversal and refuses to replace an existing file", async () => {
  for (const name of ["../f", "/absolute", "flash/../x", "a;b"])
    await expect(run("create_router_file", { name, type: "file" })).rejects.toThrow();
  command.mockResolvedValueOnce("1");
  expect(await run("create_router_file", { name: "a.txt", type: "file" })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});

test.each(["copy", "rename"])(
  "local file %s checks for conflicts and verifies the result",
  async (action) => {
    const input = {
      source: "old.txt",
      destination: "new.txt",
      action,
      confirm_target: `${action} old.txt new.txt`,
    };
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
    expect(await run("manage_router_file", input)).toMatch(/^Error/);
    expect(command).toHaveBeenCalledTimes(2);
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(action === "copy" ? "1" : "0");
    expect(await run("manage_router_file", input)).toContain("Verified");
    expect(command.mock.calls[4]?.[0]).toBe(
      `/file ${action === "copy" ? "copy number" : "set numbers"}=old.txt name=new.txt`,
    );
  },
);
test("local file operations refuse script activation and paths", async () => {
  const input = { action: "copy", source: "old.txt", destination: "start.auto.rsc" };
  expect(await run("manage_router_file", input)).toMatch(/^Error/);
  await expect(
    run("manage_router_file", { ...input, destination: "../new.txt" }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test.each([
  ["head", "head number=stats.txt n=10"],
  ["tail", "tail number=stats.txt n=10"],
  ["read", "read file=stats.txt offset=0 chunk-size=1024"],
  ["tree", "recursive-print"],
] as const)("preview %s enforces bounds and masks known secrets", async (mode, expected) => {
  if (mode !== "tree") command.mockResolvedValueOnce("1");
  command.mockResolvedValueOnce(`password=hidden ${"a".repeat(5000)}`);
  const result = await run("preview_router_file", {
    mode,
    filename: mode === "tree" ? undefined : "stats.txt",
  });
  expect(command.mock.calls.at(-1)?.[0]).toBe(`/file ${expected}`);
  expect(result).not.toContain("hidden");
  expect(JSON.parse(result as string).truncated).toBe(true);
});
test("structured chunks keep file whitespace and error-like text without leaking extra fields", async () => {
  const input = { mode: "read", filename: "stats.txt", as_value: true, offset: 2, bytes: 48 };
  const data = "  001\r\n\nfailure: example  ";
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(JSON.stringify({ data, private: "drop" }));
  const result = await run("preview_router_file", input);
  expect(command.mock.calls[1]?.[0]).toContain(
    "[/file read file=stats.txt offset=2 chunk-size=48 as-value]",
  );
  expect(result).toEqual({
    isError: false,
    text: expect.any(String),
    structuredContent: { mode: "read", data, truncated: false, untrusted: true },
  });
  expect(JSON.stringify(result)).not.toContain("drop");
  for (const value of ["", "password=secret", "x".repeat(4097)]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(JSON.stringify({ data: value }));
    const response = await run("preview_router_file", input);
    expect(response).toMatchObject({ structuredContent: { truncated: value.length > 4096 } });
    expect(JSON.stringify(response)).not.toContain("secret");
  }
  for (const raw of [
    "{}",
    "failure: bad file",
    '{"data":1}',
    '{"data":"-----BEGIN PRIVATE KEY-----"}',
  ]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(raw);
    expect(await run("preview_router_file", input)).toMatch(/^Error/);
  }
  command.mockClear();
  expect(await run("preview_router_file", { mode: "tree", as_value: true })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
});

test.each(["head", "tail"])(
  "structured %s preserves lines and masks numbered secrets",
  async (mode) => {
    const request = { mode, filename: "stats.txt", lines: 3, as_value: true };
    for (const lines of [[], [""], [" 001 ", "", "رشت"], ["failure: example"]]) {
      command
        .mockResolvedValueOnce("1")
        .mockResolvedValueOnce(lines.length ? JSON.stringify({ lines, ignore: "private" }) : "[]");
      const result = await run("preview_router_file", request);
      expect(result).toMatchObject({
        isError: false,
        structuredContent: { mode, lines, untrusted: true, truncated: false },
      });
      expect(JSON.stringify(result)).not.toContain("private");
    }
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce('{"lines":["8: password: hidden","9: password=hidden","10: ok"]}');
    const safe = await run("preview_router_file", { ...request, numbered: true });
    expect(safe).toMatchObject({
      structuredContent: { lines: ["8: password: ***", '9: password="***"', "10: ok"] },
    });
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      `[/file ${mode} number=stats.txt n=3 numbered as-value]`,
    );
    expect(JSON.stringify(safe)).not.toContain("hidden");
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce(JSON.stringify({ lines: ["x".repeat(4095), "y"] }));
    expect(await run("preview_router_file", request)).toMatchObject({
      structuredContent: { lines: ["x".repeat(4095), ""], truncated: true },
    });
    for (const raw of [
      "null",
      "[{}]",
      '{"lines":[1]}',
      '{"lines":["a","b","c","d"]}',
      '{"lines":["1: -----BEGIN PRIVATE KEY-----"]}',
    ]) {
      command.mockResolvedValueOnce("1").mockResolvedValueOnce(raw);
      expect(await run("preview_router_file", request)).toMatch(/^Error:/);
    }
  },
);

test("older routers select and number complete files only when the verb is absent", async () => {
  const input = { mode: "tail", filename: "stats.txt", lines: 2, numbered: true, as_value: true };
  const missing = "bad command name tail (line 1 column 73)";
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(missing)
    .mockResolvedValueOnce("8:a\r\n\nxyz\n,");
  expect(await run("preview_router_file", input)).toMatchObject({
    structuredContent: { lines: ["2: ", "3: xyz"] },
  });
  expect(command.mock.calls[2]?.[0]).toContain("$size>4095");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce(missing).mockResolvedValueOnce("8:abc,");
  expect(await run("preview_router_file", input)).toMatch(/^Error:/);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("failure: no permissions");
  expect(await run("preview_router_file", input)).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledTimes(8);
});

test("file preview refuses traversal and unrelated mode arguments", async () => {
  for (const filename of ["key.pem", "../test.txt", "start.auto.rsc"])
    await expect(run("preview_router_file", { mode: "head", filename })).rejects.toThrow();
  expect(await run("preview_router_file", { mode: "tree", lines: 1 })).toMatch(/^Error/);
  expect(await run("preview_router_file", { mode: "read" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  const { auditOutput } = await import("../src/observability/event");
  expect(
    auditOutput("invoke_tool", { name: "preview_router_file" }, "sensitive output", false),
  ).not.toContain("sensitive output");
});

test.each(["upload", "download", "remove"])(
  "cloud %s has no implicit replace or restore",
  async (action) => {
    const input = {
      action,
      id: action === "upload" ? undefined : "*B",
      cloud_name: action === "upload" ? "new" : undefined,
      file: action === "remove" ? undefined : "local.backup",
      backup_verified: true,
      confirm_target:
        action === "remove"
          ? "remove *B"
          : action === "upload"
            ? "upload new local.backup"
            : "download *B local.backup",
    };
    expect(await run("manage_cloud_backup", { ...input, confirm_target: "other" })).toMatch(
      /^Error/,
    );
    if (action === "remove")
      expect(await run("manage_cloud_backup", { ...input, backup_verified: false })).toMatch(
        /^Error/,
      );
    expect(command).not.toHaveBeenCalled();
    await rejectEachCheck(
      "manage_cloud_backup",
      input,
      action === "remove" ? ["1"] : action === "upload" ? ["0", "1"] : ["1", "0"],
    );
    command.mockResolvedValueOnce(action === "upload" ? "0" : "1");
    if (action !== "remove") command.mockResolvedValueOnce(action === "upload" ? "1" : "0");
    command
      .mockResolvedValueOnce("status: working...\r\n\r\n  status: finished")
      .mockResolvedValueOnce(action === "remove" ? "0" : "1");
    const result = await run("manage_cloud_backup", input);
    expect(result).toContain("verified");
    expect(result).not.toContain("private");
    const suffix =
      action === "upload"
        ? "upload-file action=upload name=new src-file=local.backup"
        : action === "remove"
          ? "remove-file number=*B"
          : "download-file number=*B action=download dst-file=local";
    expect(command.mock.calls.at(-2)?.[0]).toBe(`/system backup cloud ${suffix}`);
  },
);

test.each([
  ["/dude/export-db", "lab.db", "backup-file=lab.db"],
  ["/dude/import-db", "old.db", "backup-file=old.db"],
  ["/user-manager/database/load", "old.umb", "name=old.umb"],
  ["/user-manager/database/migrate-legacy-db", "legacy", "database-path=legacy overwrite=no"],
])("database %s checks path and confirmation", async (action, path, options) => {
  const exporting = action === "/dude/export-db";
  const input = { action, path, confirm_target: `${action} ${path}` };
  if (!exporting) expect(await run("transfer_routeros_database", input)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  await rejectEachCheck("transfer_routeros_database", { ...input, backup_verified: true }, [
    exporting ? "0" : "1",
  ]);
  command.mockResolvedValueOnce(exporting ? "0" : "1").mockResolvedValueOnce("");
  if (exporting) command.mockResolvedValueOnce("1");
  expect(await run("transfer_routeros_database", { ...input, backup_verified: true })).toContain(
    "accepted",
  );
  expect(command.mock.calls[1]?.[0]).toBe(`/${action.slice(1).replaceAll("/", " ")} ${options}`);
});

test("legacy overwrite binds approval to the detected source, destination and operation", async () => {
  const tool = "transfer_routeros_database",
    action = "/user-manager/database/migrate-legacy-db",
    path = "/disk1/Old Manager";
  const req = { action, path, overwrite: true };
  const state = { path: "/user-manager5", enabled: false, payments: false };
  let current = state,
    detected = path,
    id = "**Example",
    reply = "";
  const writes: string[] = [];
  command.mockImplementation(async (c) => {
    if (c.startsWith(":put [:serialize")) return JSON.stringify(current);
    if (c.includes("/console inspect"))
      return "self migrate-legacy-db cmd\nchild database-path arg\nchild overwrite arg";
    if (c.startsWith(":put [/user-manager database get")) return detected;
    if (c.startsWith(":put [:tostr [/file find")) return id;
    if (c.includes(" do={ /user-manager database migrate-legacy-db")) {
      writes.push(c);
      return reply;
    }
    throw new Error("Unexpected request");
  });
  expect(
    await run(tool, { ...req, action: "/user-manager/database/load", path: "file.umb" }),
  ).toContain("Only legacy");
  expect(await run(tool, { ...req, confirm_target: "anything" })).toContain("backup");
  expect(command).not.toHaveBeenCalled();
  const plan = JSON.parse(z.string().parse(await run(tool, req)));
  expect(plan).toMatchObject({ source: path, current: state.path, overwrite: true });
  expect(plan.warning).toContain("Deletes");
  const apply = { ...req, backup_verified: true, confirm_target: plan.confirm_target };
  expect(await run(tool, { ...apply, confirm_target: `${action} ${path}` })).toContain("changed");
  current = { ...state, path: "elsewhere" };
  expect(await run(tool, apply)).toContain("changed");
  current = { ...state, enabled: true };
  expect(await run(tool, apply)).toContain("disable");
  current = state;
  detected = "other";
  expect(await run(tool, apply)).toContain("found-legacy-db-path");
  detected = path;
  id = "**Changed";
  expect(await run(tool, apply)).toContain("changed");
  expect(writes).toEqual([]);
  id = "**Example";
  expect(await run(tool, apply)).toContain("accepted");
  expect(writes[0]).toContain('name="disk1/Old Manager" and type=directory');
  expect(writes[0]).toContain(
    '[/user-manager database get found-legacy-db-path]="/disk1/Old Manager"',
  );
  expect(writes[0]).toContain('migrate-legacy-db database-path="/disk1/Old Manager" overwrite=yes');
  reply = "changed";
  expect(await run(tool, apply)).toContain("skipped");
  reply = "failure: legacy database not found";
  expect(await run(tool, apply)).toContain("may have been deleted");
  expect(writes).toHaveLength(3);
});
test("non-destructive migration accepts a nested source and checks its relative file name", async () => {
  const action = "/user-manager/database/migrate-legacy-db",
    path = "/disk1/Old Manager";
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("");
  expect(
    await run("transfer_routeros_database", {
      action,
      path,
      overwrite: false,
      backup_verified: true,
      confirm_target: `${action} ${path}`,
    }),
  ).toContain("accepted");
  expect(command.mock.calls[0]?.[0]).toContain('name="disk1/Old Manager" and type=directory');
  expect(command.mock.calls[1]?.[0]).toContain('database-path="/disk1/Old Manager" overwrite=no');
});
const vpnTool = "transfer_local_vpn_profile";
const wgText =
  "[Interface]\r\nPrivateKey = never-print-this\r\n# [Peer]\r\n[Peer]\r\nAllowedIPs = 192.0.2.0/24\r\n";
const wgInline = {
  request: { action: "wg-import", config_string: wgText },
  sensitive_file_approved: true,
};
test("inline profile confirmation is local, device-specific and tied to the complete text", async () => {
  const text = await run(vpnTool, wgInline);
  if (typeof text !== "string") throw new TypeError("Missing WireGuard preview");
  expect(text).toContain("1 peer");
  expect(text).not.toContain("never-print");
  const confirm_target = text.split("confirm_target: ")[1];
  expect(confirm_target).toMatch(/^wg-import inline [a-f0-9]{64}$/);
  const input = { ...wgInline, confirm_target };
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === vpnTool)!;
  expect(await tool.handler(input as never, { ...ctx, device: "other" })).toMatch(/^Error/);
  for (const patch of [
    { config_string: `${wgText} ` },
    { file: "a.conf" },
    { config_string: undefined },
    { config_string: "[Interface]\n[Interface]" },
  ])
    expect(await run(vpnTool, { ...input, request: { ...input.request, ...patch } })).toMatch(
      /^Error/,
    );
  expect(command).not.toHaveBeenCalled();
  for (const value of ["self wg-import cmd\nchild config-string arg", "*1", "", "*1\n*2", "1", "1"])
    command.mockResolvedValueOnce(value);
  expect(await run(vpnTool, input)).toContain("*2 added (disabled)");
  const issued = command.mock.calls[2]![0];
  expect(issued).toContain('/interface wireguard wg-import config-string="[Interface]\\r\\n');
  expect(issued).not.toMatch(/[\r\n]/);
  expect(command.mock.calls[4]![0]).toContain("interface=[/interface wireguard get *2 name]");
  expect(redactSecrets(issued)).not.toContain("never-print");
  expect(redactSecrets(wgText)).not.toContain("never-print");
  for (const broad of [true, false]) {
    expect(JSON.stringify(auditArguments(vpnTool, input, broad))).not.toContain("never-print");
    expect(
      JSON.stringify(auditArguments("invoke_tool", { name: vpnTool, arguments: input }, broad)),
    ).not.toContain("never-print");
  }
});

test.each([
  ["*1", ""],
  ["*1\n*2", "0"],
  ["*2\n*3", "1"],
  ["*1\n*2\n*3", "1"],
])(
  "empty ACK needs a single new WireGuard ID and the expected peer count (%s, %s)",
  async (after, peers) => {
    const preview = await run(vpnTool, wgInline);
    if (typeof preview !== "string") throw new TypeError("Missing WireGuard preview");
    const confirm_target = preview.split("confirm_target: ")[1];
    for (const value of ["self wg-import cmd\nchild config-string arg", "*1", "", after, peers])
      command.mockResolvedValueOnce(value);
    expect(await run(vpnTool, { ...wgInline, confirm_target })).toContain("unconfirmed");
    expect(command.mock.calls.filter(([cmd]) => cmd.includes(" wg-import "))).toHaveLength(1);
  },
);

test("WireGuard file imports count sections on device and verify a single new interface", async () => {
  const input = {
    request: { action: "wg-import", file: "flash/lab.conf" },
    confirm_target: "wg-import flash/lab.conf",
    sensitive_file_approved: true,
  };
  for (const value of [
    "1",
    "2",
    "self wg-import cmd\nchild config-file arg",
    "",
    "",
    "*B",
    "2",
    "0",
  ])
    command.mockResolvedValueOnce(value);
  expect(await run(vpnTool, input)).toContain("*B added (enabled)");
  expect(command.mock.calls[1]![0]).toContain('[:find $profile "[Peer]"]');
  expect(command.mock.calls[4]![0]).toBe(
    "/interface wireguard wg-import config-file=flash/lab.conf",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("failure: no interface");
  expect(await run(vpnTool, input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(10);
});

test.each(["../site.conf", "flash/../site", "update.auto.rsc", "boot.npk", "/profile", "wg//site"])(
  "invalid WireGuard export path %s",
  async (file) => {
    await expect(
      run(vpnTool, {
        request: { action: "wg-export", id: "*A", file },
        confirm_target: `wg-export *A ${file}`,
        sensitive_file_approved: true,
      }),
    ).rejects.toThrow();
    expect(command).not.toHaveBeenCalled();
  },
);
test("WireGuard exports require an available private key and matching file", async () => {
  const args = {
    request: { action: "peer-export", id: "*A", file: "peer.conf" },
    confirm_target: "peer-export *A peer.conf",
    sensitive_file_approved: true,
  };
  for (const value of ["0", "1", "0"]) command.mockResolvedValueOnce(value);
  expect(await run(vpnTool, args)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(3);
  for (const value of ["0", "1", "44", "", "1", "failure: key mismatch"])
    command.mockResolvedValueOnce(value);
  expect(await run(vpnTool, args)).toContain("unconfirmed");
  expect(command.mock.calls.at(-1)?.[0]).toContain("[:find $profile $material]");
});

test("legacy WireGuard file imports select file before writing and report only verified metadata", async () => {
  const input = {
    request: { action: "wg-import", file: "lab.conf", as_value: true },
    confirm_target: "wg-import lab.conf",
    sensitive_file_approved: true,
  };
  const legacy = "self wg-import cmd\nchild file arg\nchild as-value arg";
  for (const value of ["1", "2", legacy, "*1", "array:0", "*1\n*2", "2", "1"])
    command.mockResolvedValueOnce(value);
  expect(await run(vpnTool, input)).toBe('{"id":"*2","disabled":true,"peers":2}');
  expect(command.mock.calls[4]?.[0]).toContain("wg-import file=lab.conf as-value]");
  const preview = z.string().parse(await run(vpnTool, wgInline));
  command.mockResolvedValueOnce(legacy);
  expect(
    await run(vpnTool, { ...wgInline, confirm_target: preview.split("confirm_target: ")[1] }),
  ).toContain("No profile submitted");
  expect(command.mock.calls.filter(([line]) => line.includes(" wg-import "))).toHaveLength(1);
});

test.each(["array:1", "array:2", "conf=private;qr=private"])(
  "peer file verification with native receipt %s",
  async (receipt) => {
    const input = {
      request: { action: "peer-export", id: "*A", file: "peer.conf", as_value: true },
      confirm_target: "peer-export *A peer.conf",
      sensitive_file_approved: true,
    };
    for (const value of ["0", "1", "44", receipt, "1", "1"]) command.mockResolvedValueOnce(value);
    const result = await run(vpnTool, input);
    if (receipt.startsWith("array:")) expect(result).toBe('{"file":"peer.conf","peers":1}');
    else expect(result).toContain("unconfirmed");
    expect(result).not.toContain("private;");
    const line = command.mock.calls[3]![0];
    expect(line).toContain("/file find where name=peer.conf");
    expect(line).toContain("show-client-config number=*A file=peer.conf as-value]");
    expect(line).not.toContain(":put $receipt");
    expect(command.mock.calls.at(-1)?.[0]).toContain("[:find $profile $material]");
  },
);

test("explicit sensitive peer export requires confirmation and capability before writing", async () => {
  const input = {
    request: { action: "peer-export", id: "*A", file: "peer.conf", show_sensitive: true },
    confirm_target: "peer-export *A peer.conf",
    sensitive_file_approved: true,
  };
  expect(await run(vpnTool, input)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  input.confirm_target += " show-sensitive";
  const fields = "self show-client-config cmd\nchild file arg\nchild as-value arg";
  command.mockResolvedValueOnce(fields);
  expect(await run(vpnTool, input)).toContain("No profile exported");
  expect(command).toHaveBeenCalledTimes(1);
  for (const value of [`${fields}\nchild show-sensitive arg`, "0", "1", "44", "array:2", "1", "1"])
    command.mockResolvedValueOnce(value);
  expect(await run(vpnTool, input)).toContain("WireGuard file verified");
  expect(command.mock.calls[5]?.[0]).toContain("file=peer.conf show-sensitive as-value]");
});

test.each([
  ["wg-import", "config-file config-string file as-value"],
  ["wg-export", "number file as-value"],
  ["peers/show-client-config", "number file as-value show-sensitive"],
])("WireGuard argument bindings for %s", (suffix, fields) => {
  const path = `/interface/wireguard/${suffix}`;
  expect(cliToolForQuery(path)).toBe(vpnTool);
  expect(bindings(path, [])).toContainEqual(
    expect.objectContaining({ tool: vpnTool, fields: fields.split(" ") }),
  );
});

test.each([
  [
    { action: "wg-export", id: "*A", file: "vpn.conf" },
    "wg-export *A vpn.conf",
    ["0", "1", "44"],
    "wg-export number=*A file=vpn.conf",
  ],
  [
    { action: "peer-export", id: "*A", file: "peer.conf" },
    "peer-export *A peer.conf",
    ["0", "1", "44"],
    "show-client-config number=*A file=peer.conf",
  ],
  [
    { action: "ovpn-import", file: "vpn.ovpn", username: "lab", password: "secret" },
    "ovpn-import vpn.ovpn",
    ["1"],
    "import-ovpn-configuration file-name=vpn.ovpn",
  ],
  [
    {
      action: "ovpn-export",
      file: "vpn.ovpn",
      server: "main",
      address: "vpn.example.org",
      ca: "ca.crt",
      certificate: "test.crt",
      client_key: "test.key",
    },
    "ovpn-export main vpn.ovpn",
    ["0", "1", "1", "1", "1"],
    "export-client-configuration server=main",
  ],
] as const)(
  "VPN transfer %j returns no profile content",
  async (request, confirm_target, checks, commandText) => {
    const input = { request, confirm_target, sensitive_file_approved: true };
    await expect(
      run("transfer_local_vpn_profile", { ...input, sensitive_file_approved: false }),
    ).rejects.toThrow();
    expect(command).not.toHaveBeenCalled();
    expect(await run("transfer_local_vpn_profile", { ...input, confirm_target: "other" })).toMatch(
      /^Error/,
    );
    await rejectEachCheck("transfer_local_vpn_profile", input, checks);
    for (const n of checks) command.mockResolvedValueOnce(n);
    if (request.action === "ovpn-import") command.mockResolvedValueOnce("*A");
    command.mockResolvedValueOnce(
      request.action === "ovpn-import"
        ? "  progress: config 'ovpn-import12' was imported successfully\r\n"
        : request.action === "ovpn-export"
          ? "progress: ovpn client configuration 'client123.ovpn' file exported"
          : "PrivateKey=secret",
    );
    if (request.action === "wg-export") command.mockResolvedValueOnce("0");
    command.mockResolvedValueOnce(request.action === "ovpn-import" ? "*B" : "1");
    if (request.action !== "ovpn-import") command.mockResolvedValueOnce("1");
    const result = await run("transfer_local_vpn_profile", input);
    expect(result).not.toMatch(/secret|^Error/);
    expect(command.mock.calls.filter(([cmd]) => cmd.includes(commandText))).toHaveLength(1);
  },
);

test("OpenVPN import checks the final progress line and verifies exactly one client", async () => {
  const request = {
    action: "ovpn-import",
    file: "vpn.ovpn",
    username: "lab",
    password: "secret",
    skip_cert_import: true,
  };
  const submit = (options = {}) =>
    run("transfer_local_vpn_profile", {
      request: { ...request, ...options },
      confirm_target: "ovpn-import vpn.ovpn",
      sensitive_file_approved: true,
    });
  expect(await submit({ key_passphrase: "private" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  const warning =
    "  progress: config 'ovpn-import12' import completed with warnings, please see system log\r\n";
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce(`progress: reading\r\n${warning}`)
    .mockResolvedValueOnce("*B");
  expect(await submit()).toContain("with warnings");
  expect(command.mock.calls[2]?.[0]).toContain("skip-cert-import=yes");
  expect(command.mock.calls[3]?.[0]).toBe(
    ":put [/interface ovpn-client find where name=ovpn-import12 ]",
  );
  for (const progress of [
    "invalid protocol value 'secret'",
    "configuration error - missing ca certificate",
    "unknown secret",
    "config 'a;secret' was imported successfully",
  ]) {
    command.mockClear();
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(`${warning}  progress: ${progress}\r\n`);
    const result = await submit({ skip_cert_import: false, key_passphrase: "private" });
    const write = command.mock.calls[2]![0];
    expect(write).toContain("skip-cert-import=no key-passphrase=private");
    expect(redactSecrets(write)).not.toMatch(/secret|private/);
    expect(command).toHaveBeenCalledTimes(3);
    expect(result).toMatch(/^Error/);
    expect(result).not.toMatch(/secret|private/);
  }
  for (const id of ["", "*A", "*B;*C"]) {
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("*A")
      .mockResolvedValueOnce(warning)
      .mockResolvedValueOnce(id);
    expect(await submit()).toMatch(/not verified/);
  }
  command.mockReset();
  for (const opts of [
    { once: true, duration: "1s" },
    { interval: "1s" },
    { duration: "5s", interval: "20ms" },
  ])
    expect(await submit(opts)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(
      JSON.stringify({
        progress: "config 'ovpn-import12' import completed with warnings",
        raw: "secret",
      }),
    )
    .mockResolvedValueOnce("*D");
  expect(await submit({ as_value: true, once: true })).toBe('{"id":"*D","warnings":true}');
  expect(command.mock.calls[2]![0]).toContain("once as-value");
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("*D").mockResolvedValueOnce("occupied");
  expect(await submit()).toContain("No transfer started");
});

test("OpenVPN distinguishes the profile and append log and verifies a fresh client", async () => {
  const submit = (confirm_target: string, opts = {}) =>
    run(vpnTool, {
      request: {
        action: "ovpn-import",
        file: "site.ovpn",
        username: "lab",
        password: "secret",
        progress_file: "usb1/events.txt",
        append: true,
        ...opts,
      },
      sensitive_file_approved: true,
      confirm_target,
    });
  const target = "ovpn-import site.ovpn usb1/events.txt append";
  expect(await submit("ovpn-import site.ovpn usb1/events.txt")).toMatch(/^Error/);
  expect(await submit(target, { progress_file: undefined })).toMatch(/^Error/);
  await expect(submit(target, { progress_file: "site.ovpn" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  for (const next of ["*A", "*B"]) {
    command.mockReset();
    for (const answer of [
      "1",
      "*A",
      "saved:83\r\nstamp:120",
      "progress: config 'ovpn-import120' was imported successfully",
      next,
    ])
      command.mockResolvedValueOnce(answer);
    const result = await submit(target);
    expect(result).toMatch(next === "*A" ? /^Error/ : /client present/);
    expect(command.mock.calls[2]?.[0]).toContain("file-name=site.ovpn");
    expect(command.mock.calls[2]?.[0]).toContain("file=usb1/events.txt append");
    expect(command.mock.calls[3]?.[0]).toContain(":local start 83;");
    expect(command.mock.calls[3]?.[0]).not.toContain("secret");
    expect(command).toHaveBeenCalledTimes(5);
  }
});

test("OpenVPN export moves only the profile named by the final progress sample", async () => {
  const request = {
    action: "ovpn-export",
    server: "main",
    file: "reviewed.ovpn",
    address: "vpn.example.org",
    ca: "ca.crt",
    certificate: "client.crt",
    client_key: "client.key",
    as_value: true,
    duration: "2s",
    interval: "200ms",
    freeze_frame_interval: "100ms",
    without_paging: true,
  };
  const submit = (result: string, support = true) => {
    command.mockReset();
    command.mockResolvedValueOnce(
      `self export-client-configuration cmd\nchild ${support ? "freeze-frame-interval" : "duration"} arg`,
    );
    for (const n of ["0", "1", "1", "1", "1", result]) command.mockResolvedValueOnce(n);
    return run(vpnTool, {
      request,
      sensitive_file_approved: true,
      confirm_target: "ovpn-export main reviewed.ovpn",
    });
  };
  const done = JSON.stringify({
    progress: "ovpn client configuration 'client123.ovpn' file exported",
    extra: "secret",
  });
  for (const stamp of [90, 120, 125]) {
    command.mockReset();
    for (const answer of [
      "0",
      "1",
      "1",
      "1",
      "1",
      `saved:0\nstamp:${stamp}`,
      "progress: ovpn client configuration 'client123.ovpn' file exported",
      "1",
      "1",
    ])
      command.mockResolvedValueOnce(answer);
    const result = await run(vpnTool, {
      request: { ...request, freeze_frame_interval: undefined, progress_file: "audit.txt" },
      sensitive_file_approved: true,
      confirm_target: "ovpn-export main reviewed.ovpn audit.txt",
    });
    expect(result).toMatch(stamp === 120 ? /verified":true/ : /^Error/);
    expect(command.mock.calls[5]?.[0]).toContain("without-paging file=audit.txt");
    expect(command.mock.calls.filter(([c]) => c.includes("/file set numbers="))).toHaveLength(
      stamp === 120 ? 1 : 0,
    );
  }
  expect(await submit(done, false)).toContain("No transfer started");
  expect(command).toHaveBeenCalledTimes(1);
  const first = submit(done);
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await first).toBe('{"file":"reviewed.ovpn","verified":true}');
  const write = command.mock.calls[6]![0];
  expect(write).toContain(
    "duration=2000ms interval=200ms freeze-frame-interval=100ms without-paging as-value",
  );
  expect(write).not.toContain(" file=");
  expect(command.mock.calls[7]![0]).toContain("name=client123.ovpn");
  const move = command.mock.calls[8]![0];
  for (const part of [
    "client123.ovpn",
    "reviewed.ovpn",
    "ca.crt",
    "client.crt",
    "client.key",
    "remote vpn.example.org ",
    "destination occupied",
    "/file set numbers=",
  ])
    expect(move).toContain(part);
  expect(move).not.toContain(":put $profile");
  for (const progress of [
    "invalid secret",
    "ovpn client configuration 'old.ovpn' file exported",
    "working",
  ]) {
    const result = await submit(JSON.stringify({ progress }));
    expect(result).toMatch(/^Error/);
    expect(result).not.toContain("secret");
    expect(command).toHaveBeenCalledTimes(7);
  }
  const conflict = submit(done);
  command.mockResolvedValueOnce("1").mockRejectedValueOnce(new Error("secret"));
  expect(await conflict).toMatch(/^Error: .*client123\.ovpn/);
  expect(
    command.mock.calls.filter(([cmd]) => cmd.includes("export-client-configuration server=")),
  ).toHaveLength(1);
  for (const path of [
    "/interface/ovpn-client/import-ovpn-configuration",
    "/interface/ovpn-server/server/export-client-configuration",
  ])
    expect(bindings(path, [])[0]?.fields).toEqual(
      expect.arrayContaining([
        "file",
        "append",
        "as-value",
        "once",
        "duration",
        "interval",
        "freeze-frame-interval",
        "without-paging",
      ]),
    );
});

test("Back To Home confines the generated profile to a new router file", async () => {
  const input = {
    id: "*A",
    user: "alice",
    file: "home.conf",
    confirm_target: "*A alice home.conf",
    sensitive_file_approved: true,
  };
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("1");
  expect(await run("save_back_to_home_profile", input)).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(2);
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("PrivateKey=secret")
    .mockResolvedValueOnce("1");
  const result = await run("save_back_to_home_profile", input);
  expect(result).toContain("present");
  expect(result).not.toContain("secret");
  expect(command.mock.calls[4]?.[0]).toContain("show-client-config *A as-value");
  expect(command.mock.calls[4]?.[0]).toContain("contents=$profile");
  expect(command.mock.calls[4]?.[0]).not.toContain(":put");
});

test("tree preview on CHR bounds nested metadata and marks entries omitted on-device", async () => {
  command
    .mockResolvedValueOnce("bad command name recursive-print (line 1 column 7)")
    .mockResolvedValueOnce("101\r\n 0 name=lab/example.txt type=.txt file size=13\r\n");
  const data = JSON.parse((await run("preview_router_file", { mode: "tree" })) as string);
  expect(data.untrusted_text).toContain("lab/example.txt");
  expect(data.truncated).toBe(true);
  const query = command.mock.calls[1]?.[0];
  expect(query).toContain("proplist=name,type,size from=[:pick $ids 0 100]");
  expect(query).not.toContain("contents");
});
test("tree fallback accepts an empty router but never retries denied operations", async () => {
  command.mockResolvedValueOnce("bad command name recursive-print").mockResolvedValueOnce("0\r\n");
  expect(JSON.parse((await run("preview_router_file", { mode: "tree" })) as string)).toMatchObject({
    untrusted_text: "",
    truncated: false,
  });
  command.mockResolvedValueOnce("failure: no permission");
  expect(await run("preview_router_file", { mode: "tree" })).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(3);
});

test("head and tail pass numbered as a switch only for line previews", async () => {
  const filename = "stats.txt";
  expect(await run("preview_router_file", { mode: "read", filename, numbered: true })).toMatch(
    /^Error/,
  );
  await expect(
    run("preview_router_file", { mode: "tail", filename, lines: 1001 }),
  ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  for (const mode of ["head", "tail"]) {
    command.mockResolvedValueOnce("1").mockResolvedValueOnce(" 1: sample");
    await run("preview_router_file", { mode, filename, lines: 1000, numbered: mode === "head" });
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      `/file ${mode} number=stats.txt n=1000 ${mode === "head" ? "numbered" : "!numbered"}`,
    );
  }
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("x".repeat(32768));
  const result = await run("preview_router_file", { mode: "read", filename, bytes: 32768 });
  expect(command.mock.calls.at(-1)?.[0]).toContain("chunk-size=32768");
  expect(JSON.parse(result as string).untrusted_text).toHaveLength(4096);
});

test("cloud replacement checks the named slot and needs actual completion even for the same name", async () => {
  const name = "manage_cloud_backup";
  const input = {
    action: "create-and-upload",
    cloud_name: "daily",
    replace: "daily",
    password_ref: "env:MIKROTIK_BACKUP_PASSWORD_TEST",
    backup_verified: true,
    confirm_target: "create-and-upload daily replace daily",
  };
  vi.stubEnv("MIKROTIK_BACKUP_PASSWORD_TEST", "privatePass");
  try {
    for (const extra of [
      { password_ref: undefined },
      { backup_verified: false },
      { confirm_target: "create-and-upload daily" },
      { file: "extra.backup" },
      { id: "*A" },
    ])
      expect(await run(name, { ...input, ...extra })).toMatch(/^Error/);
    await expect(run(name, { ...input, password_ref: "env:PATH" })).rejects.toThrow();
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("1").mockResolvedValueOnce("status: working...");
    expect(await run(name, input)).toMatch(/^Error/);
    expect(command).toHaveBeenCalledTimes(2);
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("status: finished\r\n")
      .mockResolvedValueOnce("1");
    expect(await run(name, input)).toContain("verified");
    expect(command.mock.calls[0]?.[0]).toBe(
      "/system backup cloud print count-only where name=daily",
    );
    expect(command.mock.calls.at(-2)?.[0]).toBe(
      "/system backup cloud upload-file action=create-and-upload name=daily replace=daily password=privatePass",
    );
    const rename = {
      action: "upload",
      file: "new.backup",
      cloud_name: "new",
      replace: "daily",
      backup_verified: true,
      confirm_target: "upload new new.backup replace daily",
    };
    command.mockResolvedValueOnce("0").mockResolvedValueOnce("0");
    expect(await run(name, rename)).toMatch(/^Error/);
    expect(command.mock.calls.at(-1)?.[0]).toContain("where name=daily");
  } finally {
    vi.unstubAllEnvs();
  }
});

test("cloud progress sends a single request and returns only a verified status or a pending sample", async () => {
  const submit = (options = {}) =>
    run("manage_cloud_backup", {
      action: "upload",
      cloud_name: "new",
      file: "site.backup",
      confirm_target: "upload new site.backup",
      ...options,
    });
  for (const bad of [
    { once: true, duration: "2s" },
    { interval: "20ms" },
    { duration: "5s", interval: "20ms" },
  ])
    expect(await submit(bad)).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("self upload-file cmd\nchild interval arg");
  expect(await submit({ freeze_frame_interval: "200ms" })).toContain("No transfer started");
  expect(command).toHaveBeenCalledTimes(1);
  const setup = (result: string) => {
    command.mockReset();
    command.mockResolvedValueOnce("0").mockResolvedValueOnce("1").mockResolvedValueOnce(result);
  };
  setup('{"status":"working...","secret-download-key":"private"}');
  expect(await submit({ as_value: true, once: true })).toBe(
    '{"status":"working...","verified":false}',
  );
  expect(command).toHaveBeenCalledTimes(3);
  expect(command.mock.calls[2]![0]).toContain("src-file=site.backup once as-value");
  setup("status: working...");
  expect(await submit({ duration: "1s" })).toContain("still working");
  for (const raw of [
    "secret-download-key=private",
    "status: working...",
    "status: bad private\nstatus: finished",
    "status: finished\nstatus: failed",
  ]) {
    setup(raw);
    const result = await submit();
    expect(result).toMatch(/^Error/);
    expect(result).not.toContain("private");
    expect(command).toHaveBeenCalledTimes(3);
  }
  setup("failure: Cloud services not supported on CHR free licence");
  expect(await submit()).toContain("Cloud services not supported on CHR free");
  command.mockReset();
  command
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockRejectedValueOnce(
      new Error("failure: Cloud services not supported on CHR free license private"),
    );
  expect(await submit()).toBe("Error: Cloud services not supported on CHR free license.");
  command.mockReset();
  command
    .mockResolvedValueOnce("self upload-file cmd\nchild freeze-frame-interval arg")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('{"status":"finished","secret-download-key":"private"}')
    .mockResolvedValueOnce("1");
  expect(
    await submit({
      as_value: true,
      duration: "1s",
      interval: "200ms",
      freeze_frame_interval: "200ms",
      without_paging: true,
    }),
  ).toBe('{"status":"finished","verified":true}');
  expect(command.mock.calls[3]![0]).toContain(
    "duration=1000ms interval=200ms freeze-frame-interval=200ms without-paging as-value",
  );
  for (const verb of ["upload-file", "download-file", "remove-file"])
    expect(bindings(`/system/backup/cloud/${verb}`, [])[0]?.fields).toEqual(
      expect.arrayContaining([
        "as-value",
        "once",
        "duration",
        "interval",
        "freeze-frame-interval",
        "without-paging",
      ]),
    );
});

test.each(["upload", "download", "remove"])(
  "cloud %s discovers the status log without calling the router and verifies the new frame and entry",
  async (action) => {
    const menu = "/system/backup/cloud";
    const operation = `${action}-file`;
    const name = "manage_cloud_backup";
    const doc = JSON.parse(
      z.string().parse(await run("describe_routeros_fields", { menu, operation })),
    );
    expect(doc.fields).toEqual([{ name: "status" }]);
    expect(doc.monitor).toMatchObject({
      tool: name,
      fixed_arguments: { action, as_value: true },
      id_required: action === "remove",
      selector_key: action === "upload" ? "cloud_name" : "id",
    });
    expect(doc.file_output).toEqual({
      tool: name,
      input_key: "progress_file",
      append_key: "append",
      confirmation: "confirm_target",
    });
    expect(bindings(`${menu}/${operation}`, [])[0]?.fields).toEqual(
      expect.arrayContaining(["file", "append"]),
    );
    const target =
      action === "upload"
        ? "upload new site.backup"
        : action === "remove"
          ? "remove *B"
          : "download *B site.backup";
    const input = {
      action,
      id: action === "upload" ? undefined : "*B",
      cloud_name: action === "upload" ? "new" : undefined,
      file: action === "remove" ? undefined : "site.backup",
      backup_verified: true,
      progress_file: "log.txt",
      append: true,
      as_value: true,
      confirm_target: `${target} log.txt append`,
    };
    await expect(run(name, { ...input, progress_file: "../log.txt" })).rejects.toThrow();
    for (const extra of [
      { confirm_target: target },
      { confirm_target: `${target} log.txt` },
      { progress_file: undefined },
    ])
      expect(await run(name, { ...input, ...extra })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce(action === "upload" ? "0" : "1");
    if (action !== "remove") command.mockResolvedValueOnce(action === "upload" ? "1" : "0");
    command
      .mockResolvedValueOnce("saved:107")
      .mockResolvedValueOnce("status: finished")
      .mockResolvedValueOnce(action === "remove" ? "0" : "1");
    expect(await run(name, input)).toBe('{"status":"finished","verified":true}');
    const writes = command.mock.calls.filter(([cmd]) =>
      cmd.includes(`/system backup cloud ${operation}`),
    );
    expect(writes).toHaveLength(1);
    expect(writes[0]![0]).toContain("file=log.txt append");
    expect(writes[0]![0]).not.toContain("as-value");
    expect(command.mock.calls.at(-2)?.[0]).toContain(":local start 107;");
    expect(command.mock.calls.at(-1)?.[0]).toContain(
      action === "download" ? "size>0" : "cloud print count-only",
    );
  },
);

test("a cloud file never verifies completion from an old entry, error, or working sample", async () => {
  const input = {
    action: "remove",
    id: "*A",
    backup_verified: true,
    progress_file: "cloud.txt",
    confirm_target: "remove *A cloud.txt",
    as_value: true,
  };
  for (const status of ["rejected", "status: private", "status: working..."]) {
    command
      .mockReset()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("saved:0")
      .mockResolvedValueOnce(status);
    const result = await run("manage_cloud_backup", input);
    if (status.endsWith("...")) expect(result).toBe('{"status":"working...","verified":false}');
    else expect(result).toMatch(/^Error/);
    expect(result).not.toContain("private");
    expect(command).toHaveBeenCalledTimes(3);
  }
  command.mockReset().mockResolvedValueOnce("1").mockResolvedValueOnce("guard");
  expect(await run("manage_cloud_backup", input)).toContain("No cloud operation requested");
  expect(command).toHaveBeenCalledTimes(2);
});

test("cloud removal verifies absence even with a finished JSON status", async () => {
  const input = {
    action: "remove",
    id: "*B",
    confirm_target: "remove *B",
    backup_verified: true,
    as_value: true,
  };
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('{"status":"finished"}')
    .mockResolvedValueOnce("1");
  expect(await run("manage_cloud_backup", input)).toMatch(/^Error/);
  expect(command.mock.calls[1]![0]).toContain("remove-file number=*B as-value");
  command
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce('{"status":"finished"}')
    .mockResolvedValueOnce("0");
  expect(await run("manage_cloud_backup", input)).toBe('{"status":"finished","verified":true}');
});

test("cloud downloads by key skip owned ID lookup and never retry writes or echo credentials", async () => {
  const name = "manage_cloud_backup";
  const ref = "env:MIKROTIK_BACKUP_DOWNLOAD_KEY_TEST";
  const input = {
    action: "download",
    file: "new.backup",
    secret_download_key_ref: ref,
    confirm_target: `download ${ref} new.backup`,
  };
  vi.stubEnv("MIKROTIK_BACKUP_DOWNLOAD_KEY_TEST", "privateKey");
  try {
    expect(await run(name, { ...input, id: "*A" })).toMatch(/^Error/);
    expect(await run(name, { ...input, action: "remove" })).toMatch(/^Error/);
    await expect(run(name, { ...input, secret_download_key_ref: "env:PATH" })).rejects.toThrow();
    for (const extra of [
      { once: true },
      { without_paging: true },
      { progress_file: "key.txt", append: true },
    ])
      expect(await run(name, { ...input, ...extra })).toContain("For a download by key");
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("status: finished")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("1");
    expect(await run(name, input)).toContain("verified");
    const cmd = command.mock.calls[1]![0];
    expect(cmd).toBe(
      "/system backup cloud download-file secret-download-key=privateKey action=download dst-file=new",
    );
    const { redactSecrets } = await import("../src/utils/redact-secrets");
    expect(redactSecrets(cmd)).not.toContain("privateKey");
    expect(command.mock.calls[2]?.[0]).toContain("name=new.backup and size>0");
    expect(command.mock.calls[2]?.[0]).toBe(command.mock.calls[3]?.[0]);
    command.mockResolvedValueOnce("0").mockRejectedValueOnce(new Error("privateKey"));
    const result = await run(name, input);
    expect(result).toMatch(/^Error/);
    expect(result).not.toContain("privateKey");
    expect(command).toHaveBeenCalledTimes(6);
    command.mockResolvedValueOnce("0").mockResolvedValueOnce("status: working...");
    expect(await run(name, { ...input, as_value: true, duration: "1s" })).toBe(
      '{"status":"working...","verified":false}',
    );
    expect(command.mock.calls.at(-1)?.[0]).toBe(`${cmd} duration=1000ms`);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("cloud restore binds reboot to an approved backup and never assumes a disconnect means success", async () => {
  const name = "manage_cloud_backup";
  const input = {
    action: "download-and-apply",
    file: "new.backup",
    id: "*A",
    password_ref: "env:MIKROTIK_BACKUP_PASSWORD_TEST",
    backup_verified: true,
    confirm_target: "download-and-apply *A new.backup reboot",
  };
  vi.stubEnv("MIKROTIK_BACKUP_PASSWORD_TEST", "privatePass");
  try {
    for (const extra of [
      { confirm_target: "download *A new.backup" },
      { confirm_target: "download-and-apply *A new.backup" },
      { password_ref: undefined },
      { backup_verified: false },
    ])
      expect(await run(name, { ...input, ...extra })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockRejectedValueOnce(new Error("reboot"));
    expect(await run(name, input)).toMatch(/^Error/);
    expect(command).toHaveBeenCalledTimes(3);
    expect(command.mock.calls[2]?.[0]).toBe(
      "/system backup cloud download-file number=*A action=download-and-apply dst-file=new password=privatePass",
    );
    command
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce('{"status":"finished"}');
    expect(await run(name, { ...input, as_value: true })).toBe(
      '{"status":"finished","restore_requested":true,"verified":false}',
    );
  } finally {
    vi.unstubAllEnvs();
  }
});

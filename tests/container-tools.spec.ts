import { rootCertificates } from "node:tls";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { executeMikrotikCommand } from "../src/core/connector";
import { containerTools } from "../src/tools/container";
import { quoteValue } from "../src/core/routeros";
import { toRequest } from "../src/rest/bridge";
import { buildEvent } from "../src/observability/event";
import { formatLogMessage } from "../src/logger";
import { containerCommandForLog, redactContainerText } from "../src/utils/container-redaction";

vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: vi.fn() }));
const exec = vi.mocked(executeMikrotikCommand);
const ctx = { info: vi.fn(), error: vi.fn(), device: "chosen-router" };
const calls = () => exec.mock.calls.map(([command]) => command);
async function run(name: string, args: Record<string, unknown> = {}) {
  const tool = containerTools.find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(args), ctx);
}
beforeEach(() => {
  exec.mockReset();
  exec.mockResolvedValue("");
});

describe("container target and lifecycle safety", () => {
  test.each(["start", "stop", "remove", "update"])(
    "%s rejects ambiguous and unreadable resolution",
    async (action) => {
      for (const output of ["0", "2", "1\n*A\n*B", "1\nnot-an-id", "", "failure: denied"]) {
        exec.mockReset();
        exec.mockResolvedValue(output);
        await expect(
          run(`${action}_container`, { tag: "same-image:1", comment: "test" }),
        ).rejects.toThrow();
        expect(exec).toHaveBeenCalledTimes(1);
        expect(calls()[0]).toContain("tag=same-image:1");
        expect(calls()[0]).not.toContain("tag~");
      }
    },
  );
  test.each([{ id: "0" }, { id: "*A; /system reboot" }, { name: "a", tag: "b" }, {}])(
    "rejects bad selector before I/O: %j",
    async (args) => {
      await expect(run("stop_container", args)).rejects.toThrow();
      expect(exec).not.toHaveBeenCalled();
    },
  );
  test.each(["start", "remove", "update"])(
    "%s requires positively stopped state",
    async (action) => {
      exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("not-confirmed-stopped");
      await expect(run(`${action}_container`, { id: "*A", env: "K=secret" })).rejects.toThrow(
        "fully stopped",
      );
      expect(exec).toHaveBeenCalledTimes(2);
    },
  );
  test("start uses stable id and reports pending observed state, not health", async () => {
    exec
      .mockResolvedValueOnce("1\n*A")
      .mockResolvedValueOnce("confirmed-stopped")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce('name=app status=starting env="TOKEN=private"');
    const result = await run("start_container", { name: "app" });
    expect(calls()[2]).toBe("/container start numbers=*A");
    expect(result).toContain("pending");
    expect(result).toContain("status=starting");
    expect(result).not.toContain("private");
    for (const [, context] of exec.mock.calls) expect(context.device).toBe("chosen-router");
  });
  test("remove verifies exact absence and never deletes files", async () => {
    exec
      .mockResolvedValueOnce("1\n*AB")
      .mockResolvedValueOnce("confirmed-stopped")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("0");
    expect(await run("remove_container", { id: "*AB" })).toContain("removal verified");
    expect(calls()[2]).toBe("/container remove numbers=*AB");
    expect(calls()[3]).toBe("/container print count-only where .id=*AB");
    expect(calls().join("\n")).not.toContain("/file");
  });
  test.each([
    ["Flags: F - DOWNLOAD/EXTRACT FAILED\r\n1 F .id=*A", true],
    ["Flags: R - RUNNING\r\n1 R .id=*A", false],
    ["Flags: E - EXTRACTING, F - DOWNLOAD/EXTRACT FAILED\r\n1 EF .id=*A", false],
    ["Flags: F - DOWNLOAD/EXTRACT FAILED\r\n1 FR .id=*A", false],
  ])("removes a terminal failed extraction only when its flags agree: %s", async (row, allowed) => {
    exec
      .mockResolvedValueOnce("1\n*A")
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("0");
    const result = run("remove_container", { id: "*A" });
    if (allowed) await expect(result).resolves.toContain("removal verified");
    else await expect(result).rejects.toThrow("fully stopped");
    expect(calls()[1]).toContain("/container print detail proplist=name where .id=*A");
  });
  test("failed read-back does not report a confirmed removal", async () => {
    exec
      .mockResolvedValueOnce("1\n*A")
      .mockResolvedValueOnce("confirmed-stopped")
      .mockResolvedValueOnce("")
      .mockRejectedValueOnce(new Error("offline"));
    expect(await run("remove_container", { id: "*A" })).toContain("UNVERIFIED");
    expect(exec).toHaveBeenCalledTimes(4);
  });
  test("ambiguous write is not replayed or leaked", async () => {
    exec
      .mockResolvedValueOnce("1\n*A")
      .mockResolvedValueOnce("confirmed-stopped")
      .mockRejectedValueOnce(new Error("timeout env=hidden-secret"));
    await expect(run("update_container", { id: "*A", env: "TOKEN=hidden-secret" })).rejects.toThrow(
      "outcome UNKNOWN",
    );
    expect(exec).toHaveBeenCalledTimes(3);
  });
  test("metadata-only updates need no stop and empty updates do no I/O", async () => {
    expect(await run("update_container", { id: "*A" })).toBe("No updates specified.");
    expect(exec).not.toHaveBeenCalled();
    exec
      .mockResolvedValueOnce("1\n*A")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("comment=ok");
    expect(await run("update_container", { id: "*A", comment: "ok" })).toContain("update accepted");
    expect(calls()[1]).toBe("/container set numbers=*A comment=ok");
  });
  test("a VETH change needs a stopped container and a verified replacement on the same ID", async () => {
    await expect(run("update_container", { id: "*A", interface: "" })).rejects.toThrow();
    exec
      .mockResolvedValueOnce("1\n*A")
      .mockResolvedValueOnce("confirmed-stopped")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("0");
    expect(await run("update_container", { id: "*A", interface: "veth2" })).toContain("unverified");
    expect(calls().at(-1)).toBe("/container print count-only where .id=*A and interface=veth2");
  });
  test("container rename checks a stopped unique target and verifies the new name by ID", async () => {
    exec
      .mockResolvedValueOnce("1\n*A")
      .mockResolvedValueOnce("confirmed-stopped")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("name=new");
    expect(await run("update_container", { name: "old", new_name: "new" })).toContain(
      "update accepted",
    );
    expect(calls().slice(2, 5)).toEqual([
      "/container print count-only where name=new",
      "/container set numbers=*A name=new",
      "/container print count-only where .id=*A and name=new",
    ]);
  });
  test("container rename rejects duplicate names and never retries unverified writes", async () => {
    const args = { id: "*A", new_name: "taken" };
    exec
      .mockResolvedValueOnce("1\n*A")
      .mockResolvedValueOnce("confirmed-stopped")
      .mockResolvedValueOnce("1");
    await expect(run("update_container", args)).rejects.toThrow("already exists");
    expect(exec).toHaveBeenCalledTimes(3);
    exec
      .mockResolvedValueOnce("1\n*A")
      .mockResolvedValueOnce("confirmed-stopped")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockRejectedValueOnce(new Error("offline"));
    expect(await run("update_container", args)).toContain("unverified");
    expect(calls().filter((c) => c.startsWith("/container set"))).toHaveLength(1);
  });
  test("explicit empty env clears overrides instead of silently omitting the update", async () => {
    exec
      .mockResolvedValueOnce("1\n*A")
      .mockResolvedValueOnce("confirmed-stopped")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce('env=""');
    await run("update_container", { id: "*A", env: "" });
    expect(calls()[2]).toBe('/container set numbers=*A env=""');
  });
});

describe("container source settings and copies", () => {
  const base = { name: "newbox", root_dir: "disk/box", interface: "veth-copy", file: "disk/a.tar" };
  const source = { id: "*A", confirm_image_source: true };
  const replies = (...rows: string[]) => {
    for (const r of rows) exec.mockResolvedValueOnce(r);
  };
  test("runtime changes keep the restart policy and use exact binary sizes", async () => {
    replies("1\n*A\non-failure", "confirmed-stopped", "", "1", "stopped");
    const settings = {
      id: "*A",
      memory_high: "1.5M",
      memory_max: "0",
      swap_max: "1.5MiB",
      shm_size: "512K",
      stop_time: "1s",
      restart_interval: "3s",
      healthcheck_timeout: "1.1s",
      healthcheck_start_period: "500ms",
      healthcheck_retries: 4294967295,
    };
    expect(await run("update_container", settings)).toContain("update accepted");
    for (const cmd of calls().slice(2, 4)) {
      for (const field of [
        "restart-policy=on-failure",
        "memory-high=1572864",
        "memory-max=0",
        "swap-max=1572864",
        "healthcheck-retries=4294967295",
        "healthcheck-start-period=500ms",
      ])
        expect(cmd).toContain(field);
    }
    replies("1\n*A\nalways", "confirmed-stopped", "", "0");
    expect(await run("update_container", { id: "*A", restart_policy: "no" })).toContain(
      "unverified",
    );
    expect(calls().at(-2)).toContain("restart-policy=no");
  });
  test("reject silently rounded container settings before looking up the row", async () => {
    for (const input of [
      { memory_max: "1000000" },
      { memory_high: "256K" },
      { shm_size: "0.1B" },
      { stop_time: "1500ms" },
      { restart_interval: "4294967296s" },
      { healthcheck_interval: "999ms" },
      { healthcheck_timeout: "1000500us" },
      { healthcheck_start_period: "4294967296ms" },
      { healthcheck_start_interval: "0s" },
      { healthcheck_retries: 4294967296 },
    ])
      await expect(run("update_container", { id: "*A", ...input })).rejects.toThrow();
    expect(exec).not.toHaveBeenCalled();
  });
  test("invalid source changes and elevated privileges fail before device access", async () => {
    for (const input of [
      { id: "*A", remote_image: "repo:2" },
      { ...source, file: "ok.tar", remote_image: "repo:2" },
      { ...source, file: "ok.tar", start_on_boot: true },
    ])
      expect(await run("update_container", input)).toContain("exactly one");
    await expect(run("update_container", { ...source, file: "../bad.tar" })).rejects.toThrow();
    await expect(run("update_container", { id: "*A", privileged: true })).rejects.toThrow();
    await expect(run("add_container", { ...base, privileged: true })).rejects.toThrow();
    expect(exec).not.toHaveBeenCalled();
  });
  test("local source checks the archive and stopped row, clears remote and confirms both fields", async () => {
    replies("1\n*A", "confirmed-stopped", "1", "1", "", "1");
    expect(await run("update_container", { ...source, file: "disk/a.tar" })).toContain(
      "Source setting verified",
    );
    expect(calls()[2]).toContain("name=disk/a.tar and type!=directory and size>0");
    expect(calls()[3]).toContain(
      "stopped=yes and privileged=no and start-on-boot=no and restart-policy=no",
    );
    expect(calls()[4]).toBe(
      '/container set numbers=*A file=disk/a.tar remote-image="" restart-policy=no',
    );
    expect(calls()[5]).toContain('and file=disk/a.tar and remote-image=""');
  });
  test("remote reference keeps TLS verification and reports a retained local archive", async () => {
    replies("1\n*A", "confirmed-stopped", "1", "", "1", "0");
    expect(
      await run("update_container", { ...source, remote_image: "registry.example/app:2" }),
    ).toContain("local archive");
    expect(calls()[3]).toBe(
      "/container set numbers=*A remote-image=registry.example/app:2 check-certificate=yes ignore-remote-image-change=yes restart-policy=no",
    );
    expect(calls()[4]).toContain(
      "and remote-image=registry.example/app:2 and check-certificate=yes and ignore-remote-image-change=yes",
    );
    expect(calls()[5]).toContain('file=""');
  });
  test("unconfirmed or rejected sources never trigger a retry or repull", async () => {
    const input = { ...source, file: "disk/new.tar" };
    replies("1\n*A", "confirmed-stopped", "0");
    expect(await run("update_container", input)).toContain("archive");
    replies("1\n*A", "confirmed-stopped", "1", "0");
    expect(await run("update_container", input)).toContain("unprivileged");
    replies("1\n*A", "confirmed-stopped", "1", "1", "", "0");
    expect(await run("update_container", input)).toContain("unconfirmed");
    expect(calls().filter((c) => c.startsWith("/container set"))).toHaveLength(1);
    expect(calls().join(" ")).not.toContain("repull");
  });
  test("reject ineffective storage moves before committing a mixed container update", async () => {
    for (const field of ["layer_dir", "root_dir"])
      await expect(
        run("update_container", { id: "*A", comment: "keep", [field]: "disk/new" }),
      ).rejects.toThrow(/when creating/);
    expect(exec).not.toHaveBeenCalled();
  });
  test("reject derived state and malformed DNS before applying any other settings", async () => {
    for (const fields of [
      { default_dns: "192.0.2.1" },
      { healthcheck_status: "good" },
      { dns: "example.org" },
      { dns: "192.0.2.1," },
      { dns: "192.0.2.1,\n::1" },
    ]) {
      await expect(run("add_container", { ...base, ...fields })).rejects.toThrow(/Read-only|IPv4/);
      await expect(
        run("update_container", { id: "*A", comment: "keep", ...fields }),
      ).rejects.toThrow(/Read-only|IPv4/);
    }
    expect(exec).not.toHaveBeenCalled();
  });
  test("normalize and verify host mappings and temporary mounts on both writes", async () => {
    const hosts = "api=192.0.2.1,cache=2001:db8::12";
    const tmpfs = "12M@/run,64M@/tmp,/app:1MiB:0700";
    const hostList = quoteValue("api:192.0.2.1,cache:2001:db8::12");
    const mountList = quoteValue("/run:12M:0755,/tmp:64M:01777,/app:1MiB:0700");
    replies("0", "", "1", "stopped");
    expect(await run("add_container", { ...base, hosts, tmpfs })).toContain("add accepted");
    expect(calls()[1]).toContain(`hosts=${hostList} tmpfs=${mountList}`);
    expect(calls()[2]).toContain(`name=newbox and hosts=${hostList} and tmpfs=${mountList}`);
    replies("1\n*A", "confirmed-stopped", "", "0");
    expect(await run("update_container", { id: "*A", hosts: "", tmpfs: "" })).toContain(
      "unverified",
    );
    expect(calls().slice(6)).toEqual([
      '/container set numbers=*A hosts="" tmpfs=""',
      '/container print count-only where .id=*A and hosts="" and tmpfs=""',
    ]);
  });
  test("reject ambiguous tmpfs sizes, modes, paths and malformed host entries before I/O", async () => {
    for (const fields of [
      ...[
        " ",
        "/tmp:64M",
        "/tmp:32M:755",
        "/tmp:1.5M:0700",
        "/tmp:8E:0700",
        "1M@/../etc",
        "1M@/",
        "1M@/a;1M@/b",
        "/a:1M:0755,",
      ].map((tmpfs) => ({ tmpfs })),
      ...["api=", "web=example.org", "api:192.0.2.1,\ncache:192.0.2.2", "=192.0.2.1", " "].map(
        (hosts) => ({ hosts }),
      ),
    ]) {
      await expect(run("add_container", { ...base, ...fields })).rejects.toThrow();
      await expect(run("update_container", { id: "*A", ...fields })).rejects.toThrow();
    }
    expect(exec).not.toHaveBeenCalled();
  });
  test("verify the complete DNS override or inheritance on the exact container", async () => {
    replies("0", "", "1", "stopped");
    const dns = "192.0.2.53,2001:db8::53";
    expect(await run("add_container", { ...base, privileged: false, dns })).toContain(
      "add accepted",
    );
    expect(calls()[1]).toContain(`dns=${quoteValue(dns)}`);
    expect(calls()[2]).toContain(`name=newbox and privileged=no and dns=${quoteValue(dns)}`);
    replies("1\n*A", "confirmed-stopped", "", "0");
    expect(await run("update_container", { id: "*A", dns: "" })).toContain("unverified");
    expect(calls().slice(6)).toEqual([
      '/container set numbers=*A dns=""',
      '/container print count-only where .id=*A and dns=""',
    ]);
  });
  test("explicit unprivileged mode is verified on create and update", async () => {
    replies("0", "", "1", "stopped");
    await run("add_container", { ...base, privileged: false });
    expect(calls()[1]).toContain("privileged=no");
    expect(calls()[2]).toContain("name=newbox and privileged=no");
    replies("1\n*A", "confirmed-stopped", "", "0");
    expect(await run("update_container", { id: "*A", privileged: false })).toContain("unverified");
    expect(calls()[6]).toBe("/container set numbers=*A privileged=no");
    expect(calls()[7]).toContain(".id=*A and privileged=no");
  });
  test("copies require clean resources and independently verified storage, VETH and image", async () => {
    replies("0", "1", "1", "1", "0", "0", "", "1", "0");
    expect(await run("add_container", { ...base, copy_from: "*A" })).toContain("pending or failed");
    expect(calls()[1]).toContain(
      ".id=*A and stopped=yes and privileged=no and !mount and !mountlists and !devices and !env and !envlists",
    );
    expect(calls()[3]).toContain("name=veth-copy and disabled=yes");
    expect(calls()[5]).toContain("interface=veth-copy or root-dir=/disk or root-dir=/disk/box");
    expect(calls()[6]).toBe(
      '/container add copy-from=*A name=newbox interface=veth-copy root-dir=disk/box file=disk/a.tar remote-image="" privileged=no check-certificate=yes start-on-boot=no restart-policy=no comment=""',
    );
    expect(calls()[7]).toContain("root-dir=/disk/box and file=disk/a.tar");
    expect(calls()[8]).toContain("and stopped=yes");
  });
  test("no copy of active, customized or overlapping containers", async () => {
    const copy = { ...base, copy_from: "*A" };
    replies("0", "0", "0", "0", "0", "1", "1", "1", "0", "1");
    expect(await run("add_container", { ...copy, cmd: "override" })).toContain("Supply only");
    expect(await run("add_container", { ...copy, root_dir: "../shared" })).toContain("relative");
    expect(await run("add_container", copy)).toContain("stopped");
    expect(await run("add_container", copy)).toContain("unused");
    expect(calls().some((c) => c.startsWith("/container add"))).toBe(false);
  });
});

describe("container input validation and current/legacy command fields", () => {
  test("VETH inventory and exact lookup use the container-side interface menu", async () => {
    exec.mockResolvedValue("name=veth-app address=172.22.108.2/30 gateway=172.22.108.1");
    expect(await run("list_veth_interfaces")).toContain("172.22.108.2/30");
    const name = 'veth-"$value';
    await run("list_veth_interfaces", { name, detail: true });
    expect(calls()).toEqual([
      "/interface veth print proplist=name,address,gateway",
      `/interface veth print detail where name=${quoteValue(name)}`,
    ]);
  });
  test("VETH creation checks global name uniqueness and verifies the exact target", async () => {
    const args = {
      name: "veth-app",
      address: ["172.22.108.2/30", "fd00::2/64"],
      gateway: "172.22.108.1",
      gateway6: "fd00::1",
      comment: "app network",
    };
    exec.mockResolvedValueOnce("1");
    await expect(run("create_veth_interface", args)).rejects.toThrow("exists");
    expect(exec).toHaveBeenCalledTimes(1);
    exec.mockClear();
    exec
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("name=veth-app");
    expect(await run("create_veth_interface", args)).toContain("name=veth-app");
    expect(calls()).toEqual([
      "/interface print count-only where name=veth-app",
      '/interface veth add name=veth-app address=172.22.108.2/30,fd00::2/64 gateway=172.22.108.1 gateway6=fd00::1 comment="app network"',
      "/interface veth print detail where name=veth-app",
    ]);
  });
  const add = { name: "app", interface: "veth-app", root_dir: "disk1/app" };
  test.each([
    {},
    { remote_image: "image:1", file: "image.tar" },
    { remote_image: "image:1", envlist: "old", envlists: "new" },
    { remote_image: "image:1", mounts: "old", mountlists: "new" },
  ])("rejects invalid add before I/O: %j", async (args) => {
    await expect(run("add_container", { ...add, ...args })).rejects.toThrow();
    expect(exec).not.toHaveBeenCalled();
  });
  test("add requires identity, VETH, storage and verified uniqueness", async () => {
    await expect(run("add_container", { remote_image: "image:1" })).rejects.toThrow();
    exec.mockResolvedValue("failure: denied");
    await expect(run("add_container", { ...add, remote_image: "image:1" })).rejects.toThrow();
    expect(exec).toHaveBeenCalledTimes(1);
  });
  test.each([
    { envlists: "env", mountlists: "data", cmd: "status" },
    { envlist: "env", mounts: "data" },
  ])("explicit syntax is preserved, no fallback writes: %j", async (fields) => {
    exec
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("status=extracting");
    expect(await run("add_container", { ...add, remote_image: "image:1", ...fields })).toContain(
      "asynchronous",
    );
    for (const [key, value] of Object.entries(fields))
      expect(calls()[1]).toContain(`${key}=${value}`);
    expect(exec).toHaveBeenCalledTimes(3);
  });
  test.each(["memory_high", "ram_high"])("%s maps to real memory-high", async (field) => {
    await run("set_container_config", { [field]: "256M" });
    expect(calls()[0]).toBe("/container config set memory-high=256M");
    expect(calls()[0]).not.toContain("ram-high");
  });
  test("global memory and swap limits convert binary fractions and verify exact saved byte counts", async () => {
    const limits = { memory_high: "1M", memory_max: "1.5M", swap_max: "4KiB" };
    exec
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("true")
      .mockResolvedValueOnce("memory-max: 1536KiB");
    expect(await run("set_container_config", limits)).toContain("accepted");
    expect(calls()[0]).toBe(
      "/container config set memory-max=1572864 swap-max=4096 memory-high=1M",
    );
    expect(calls()[1]).toContain("get memory-max]=1572864");
    exec.mockResolvedValueOnce("").mockResolvedValueOnce("false");
    expect(await run("set_container_config", limits)).toContain("unconfirmed");
    expect(calls().filter((c) => c.startsWith("/container config set"))).toHaveLength(2);
  });
  test.each(["0.5MiB", "1000000", "0.1M", "-1", "1MB"])(
    "rejects invalid memory size %s before writing",
    async (memory_max) => {
      await expect(run("set_container_config", { memory_max })).rejects.toThrow();
      expect(exec).not.toHaveBeenCalled();
    },
  );
  test("conflicting memory aliases are rejected", async () => {
    await expect(
      run("set_container_config", { memory_high: "256M", ram_high: "128M" }),
    ).rejects.toThrow();
    expect(exec).not.toHaveBeenCalled();
  });
  test.each(["list", "name"])("mount uses explicit %s grouping", async (field) => {
    exec.mockResolvedValueOnce("0").mockResolvedValueOnce("").mockResolvedValueOnce("1");
    expect(
      await run("add_container_mount", { [field]: "data", src: "disk1/data", dst: "/data" }),
    ).toContain("verified");
    expect(calls()[1]).toBe(`/container mounts add ${field}=data src=disk1/data dst=/data`);
  });
  test("migration resources can be identified after the helper has gone", async () => {
    exec.mockResolvedValue("*A");
    await run("list_container_mounts", { show_ids: true, list_filter: "temporary" });
    await run("list_veth_interfaces", { show_ids: true, name: "temp" });
    expect(calls()[0]).toContain("show-ids where list=temporary");
    expect(calls()[1]).toContain("show-ids where name=temp");
  });
  test("temporary mounts verify canonical paths and their tag without repeating an add", async () => {
    exec.mockResolvedValueOnce("0").mockResolvedValueOnce("").mockResolvedValueOnce("1");
    expect(
      await run("add_container_mount", {
        list: "helper",
        src: "disk1/data/",
        dst: "tmp/",
        comment: "mcp-migration:batch1",
      }),
    ).toContain("verified");
    expect(calls()[0]).toBe("/container mounts print count-only where list=helper dst=/tmp");
    expect(calls()[2]).toBe(
      "/container mounts print count-only where list=helper src=/disk1/data dst=/tmp comment=mcp-migration:batch1",
    );
  });
  test("a read-only mount's mode is verified after writing and excluded from the duplicate guard", async () => {
    exec.mockResolvedValueOnce("0").mockResolvedValueOnce("").mockResolvedValueOnce("0");
    expect(
      await run("add_container_mount", {
        list: "certs",
        src: "usb1/certs",
        dst: "/run/certs",
        mode: "ro",
      }),
    ).toContain("UNVERIFIED");
    expect(calls()).toEqual([
      "/container mounts print count-only where list=certs dst=/run/certs",
      "/container mounts add list=certs src=usb1/certs dst=/run/certs mode=ro",
      "/container mounts print count-only where list=certs src=/usb1/certs dst=/run/certs mode=ro",
    ]);
  });
  test("multi-entry mount lists are not bulk-deleted", async () => {
    exec.mockResolvedValue("2");
    await expect(run("remove_container_mount", { list: "data" })).rejects.toThrow("Ambiguous");
    expect(exec).toHaveBeenCalledTimes(1);
  });
  test("regex and mount selectors escape quotes, dollar substitutions and newlines", async () => {
    const injection = 'x"; /system reboot\n$bad';
    await run("list_containers", { name_filter: injection, tag_filter: "x" });
    expect(calls()[0]).toContain(`name~${quoteValue(injection)}`);
    expect(calls()[0]).not.toContain("\n");
    exec.mockReset();
    exec.mockResolvedValue("0");
    await expect(run("remove_container_mount", { name: injection })).rejects.toThrow("not found");
    expect(calls()[0]).toContain(`name=${quoteValue(injection)}`);
  });
});

describe("container secret boundaries", () => {
  test("env reads request metadata only and mask an unexpected echoed value", async () => {
    exec.mockResolvedValue('list=app key=TOKEN value="secret"');
    const result = await run("list_container_envs", { list_filter: "app" });
    expect(calls()[0]).toContain(" show-ids proplist=list,key,disabled");
    expect(calls()[0]).not.toContain(" .proplist=");
    expect(toRequest(calls()[0])?.query).toEqual({
      ".proplist": ".id,list,key,disabled",
      list: "app",
    });
    expect(result).not.toContain("secret");
    expect(result).toContain("TOKEN");
  });
  test("masks RouterOS environment continuation lines and keeps sibling properties", () => {
    const reply = [
      '     interface=veth-app env-current="HOSTNAME=app"',
      "        PATH=/usr/bin",
      "        SHIPPING=secret",
      "        wrapped-secret-tail",
      "     envlists=app",
    ].join("\r\n");
    expect(redactContainerText(reply)).toBe(
      '     interface=veth-app env-current="***"\r\n     envlists=app',
    );
  });
  test.each([
    'env="TOKEN=secret\\\"suffix"',
    'env-current="K=secret\nmore"',
    "value=secret",
    'password="secret"',
    'config-json="{secret}"',
    'default-cmd="secret"',
    'env="secret',
  ])("masks escaped, multiline and unquoted attributes: %s", (input) => {
    expect(redactContainerText(input)).not.toContain("secret");
  });
  test("logs omit arguments without changing original command bytes", () => {
    const command = '/container envs add list=app key=TOKEN value="secret"';
    expect(containerCommandForLog(command)).not.toContain("secret");
    expect(formatLogMessage(`Failed ${command}`)).not.toContain("secret");
    expect(command).toContain('value="secret"');
    expect(containerCommandForLog("/ip route print")).toBe("/ip route print");
    expect(formatLogMessage(`[router] Executing MikroTik command: ${command}`)).toContain(
      "[router] Executing MikroTik command: /container envs add",
    );
  });
  test("singleton config print masks colon-style credentials", async () => {
    exec.mockResolvedValue(
      "registry-url: https://registry.example\npassword: secret\nmemory-high: 256M",
    );
    const result = await run("get_container_config");
    expect(result).not.toContain("secret");
    expect(result).toContain("memory-high: 256M");
  });
  test("activity history redacts generic env/value/cmd fields", () => {
    const event = buildEvent(
      {
        tool: "add_container_env",
        title: "Env",
        risk: "WRITE",
        ts: 1,
        durationMs: 1,
        isError: false,
        args: {
          list: "app",
          key: "TOKEN",
          value: "secret",
          env: "K=hidden",
          cmd: "sensitive",
          shell: "private-shell",
          healthcheck_cmd: "private-probe",
        },
        output: "Created",
        hasStructured: false,
      },
      "test",
      { captureBody: true, maxBodyBytes: 4000 },
    );
    expect(event.input).not.toContain("secret");
    expect(event.input).not.toContain("hidden");
    expect(event.input).not.toContain("sensitive");
    expect(event.input).not.toContain("private-");
    expect(event.input).toContain("TOKEN");
  });
});

test("env edits resolve one ID, omit secrets from read-back and never restart", async () => {
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  const result = await run("update_container_env", {
    list: "app",
    key: "TOKEN",
    value: "sensitive",
    confirm: true,
  });
  expect(result).toContain("Value omitted");
  expect(result).not.toContain("sensitive");
  expect(calls()[1]).toBe("/container envs set numbers=*A value=sensitive");
  expect(calls()[2]).toBe("/container envs print count-only where .id=*A");
  expect(calls()).toHaveLength(3);
  expect(containerCommandForLog(calls()[1]!)).not.toContain("sensitive");
});
test("env edits reject ambiguous IDs and collisions before writing", async () => {
  const input = { id: "*A", value: "", confirm: true };
  for (const patch of [{ confirm: false }, { key: "x" }, { new_list: "next" }])
    expect(await run("update_container_env", { ...input, ...patch })).toMatch(/^Error/);
  expect(calls()).toHaveLength(0);
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("1");
  expect(await run("update_container_env", { ...input, new_list: "app", new_key: "B" })).toContain(
    "Destination",
  );
  expect(calls().some((x) => x.includes("envs set"))).toBe(false);
});

test("container diagnostic has no arbitrary commands, shell input or implicit starts", async () => {
  const input = { id: "*A", diagnostic: "architecture", confirm: true };
  await expect(run("exec_container_command", { ...input, diagnostic: "env" })).rejects.toThrow();
  expect(await run("exec_container_command", { ...input, confirm: false })).toMatch(/^Error/);
  expect(calls()).toHaveLength(0);
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("1").mockResolvedValueOnce("aarch64");
  expect(await run("exec_container_command", input)).toBe("aarch64");
  expect(calls()[2]).toBe('/container shell *A no-sh cmd="uname -m" timeout=5');
  expect(calls()).toHaveLength(3);
});
const memoryInput = { name: "app", diagnostic: "memory", confirm: true };
test("memory checks exactly one running container and only returns numeric fields", async () => {
  exec
    .mockResolvedValueOnce("1\n*B")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("memory 4096 8192 0 2048\r\nrss 1 4\r\nrss 2 -\r\nend 0");
  const out = await run("exec_container_command", memoryInput);
  expect(JSON.parse(out as string)).toEqual({
    cgroup: { current_bytes: 4096, limit_bytes: 8192, anonymous_bytes: 0, file_bytes: 2048 },
    procfs: {
      processes: [
        { pid: 1, rss_bytes: 4096 },
        { pid: 2, rss_bytes: "unavailable" },
      ],
      truncated: false,
    },
  });
  expect(calls()[0]).toContain("where name=app");
  expect(calls()[1]).toContain("/container get *B");
  expect(calls()[2]).toMatch(/^\/container shell \*B cmd=.* timeout=5$/);
  expect(calls()[2]).toContain("memory.stat");
  expect(calls()[2]).not.toMatch(/cmdline|environ/);
});
test("memory distinguishes unavailable, zero and unlimited counters", async () => {
  exec
    .mockResolvedValueOnce("1\n*B")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("memory 0 max - -\nend 0");
  const out = await run("exec_container_command", memoryInput);
  expect(JSON.parse(out as string)).toEqual({
    cgroup: {
      current_bytes: 0,
      limit_bytes: "unlimited",
      anonymous_bytes: "unavailable",
      file_bytes: "unavailable",
    },
    procfs: "unavailable",
  });
});
test("memory enforces the process bound and suppresses unexpected or partial output", async () => {
  const prefix = "memory - - - -\n";
  const rows = Array.from({ length: 32 }, (_, i) => `rss ${i + 1} 12\n`).join("");
  const probe = async (reply: string) => {
    exec.mockResolvedValueOnce("1\n*B").mockResolvedValueOnce("1").mockResolvedValueOnce(reply);
    return run("exec_container_command", memoryInput);
  };
  const full = await probe(`${prefix + rows}end 1`);
  expect(JSON.parse(full as string).procfs.truncated).toBe(true);
  for (const reply of [
    `${prefix + rows}rss 33 12\nend 1`,
    `${prefix}rss 1 8`,
    `${prefix}TOKEN=secret\nend 0`,
    "x".repeat(4097),
  ]) {
    const result = await probe(reply);
    expect(result).toMatch(/^Error:/);
    expect(result).not.toContain("secret");
  }
});
test("memory refuses ambiguous container selectors before shell execution", async () => {
  exec.mockResolvedValueOnce("2");
  await expect(run("exec_container_command", memoryInput)).rejects.toThrow("Ambiguous");
  expect(exec).toHaveBeenCalledOnce();
});
test("container diagnostic stops before execution on a stopped target", async () => {
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("0");
  expect(
    await run("exec_container_command", { id: "*A", diagnostic: "storage", confirm: true }),
  ).toContain("running");
  expect(calls()).toHaveLength(2);
});

test.each(["run", "kill", "update", "save"])(
  "container maintenance restricts %s arguments and target state",
  async (action) => {
    const archive = action === "save" ? "image.tar" : undefined;
    const input = {
      action,
      id: "*A",
      archive,
      confirm_target: [action, "*A", archive].filter(Boolean).join(" "),
    };
    exec
      .mockResolvedValueOnce("1\n*A")
      .mockResolvedValueOnce(action === "kill" ? "1" : "confirmed-stopped");
    if (archive) exec.mockResolvedValueOnce("0");
    exec.mockResolvedValueOnce("");
    expect(await run("maintain_container", input)).toContain("accepted");
    const suffix = archive
      ? " file=image.tar"
      : action === "kill"
        ? " signal=15-SIGTERM"
        : action === "run"
          ? " detach"
          : "";
    expect(calls().at(-1)).toBe(`/container ${action} number=*A${suffix}`);
  },
);
test("container signals require matching confirmation and a running ID", async () => {
  const input = {
    action: "kill",
    id: "*A",
    signal: "1-SIGHUP",
    confirm_target: "kill *A 1-SIGHUP",
  };
  const name = "maintain_container";
  await expect(run(name, { ...input, signal: "SIGHUP" })).rejects.toThrow();
  expect(await run(name, { ...input, signal: "9-SIGKILL" })).toMatch(/^Error/);
  expect(
    await run(name, { ...input, action: "update", confirm_target: "update *A 1-SIGHUP" }),
  ).toMatch(/^Error/);
  expect(exec).not.toHaveBeenCalled();
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("0");
  expect(await run(name, input)).toContain("running");
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("1").mockResolvedValueOnce("");
  expect(await run(name, input)).toContain("accepted");
  expect(calls().at(-1)).toBe("/container kill number=*A signal=1-SIGHUP");
});
test("container maintenance refuses overwrite, unknown state and stale approval", async () => {
  const input = {
    action: "save",
    id: "*A",
    archive: "image.tar",
    confirm_target: "save *A image.tar",
  };
  expect(await run("maintain_container", { ...input, id: "*B" })).toMatch(/^Error/);
  expect(exec).not.toHaveBeenCalled();
  exec
    .mockResolvedValueOnce("1\n*A")
    .mockResolvedValueOnce("confirmed-stopped")
    .mockResolvedValueOnce("1");
  expect(await run("maintain_container", input)).toMatch(/^Error/);
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("unknown");
  await expect(run("maintain_container", input)).rejects.toThrow(/not confirmed/);
  expect(calls().some((s) => s.startsWith("/container save"))).toBe(false);
});

test("mount path changes require explicit review and verify the exact saved paths", async () => {
  const input = {
    id: "*A",
    confirm_target: "*A",
    list: "data",
    src: "disk1/app data/",
    dst: "tmp/app/",
    disabled: true,
  };
  expect(await run("update_container_mount", input)).toContain("confirm_shared_mount");
  expect(exec).not.toHaveBeenCalled();
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("update_container_mount", { ...input, confirm_shared_mount: true })).toContain(
    "verified",
  );
  expect(calls()[1]).toBe(
    '/container mounts set numbers=*A list=data src="disk1/app data/" dst=tmp/app/ disabled=yes',
  );
  expect(calls()[2]).toBe(
    '/container mounts print count-only where .id=*A and list=data and src="/disk1/app data" and dst=/tmp/app and disabled=yes',
  );
});
test("mount writes reject root, traversal and ambiguous data paths before I/O", async () => {
  for (const field of ["src", "dst"])
    for (const path of ["/", "///", "a/../b", "./x", "a\\b", "abc\nx"]) {
      await expect(
        run("add_container_mount", { list: "tmp", src: "disk/data", dst: "/tmp", [field]: path }),
      ).rejects.toThrow();
      await expect(
        run("update_container_mount", {
          id: "*A",
          confirm_target: "*A",
          confirm_shared_mount: true,
          [field]: path,
        }),
      ).rejects.toThrow();
    }
  expect(exec).not.toHaveBeenCalled();
});
test("mount creation checks destination uniqueness and verifies the explicit disabled flag", async () => {
  const input = { list: "shared", src: "disk1/src", dst: "tmp/", disabled: true };
  exec.mockResolvedValueOnce("1");
  await expect(run("add_container_mount", input)).rejects.toThrow("exists");
  expect(calls()).toEqual(["/container mounts print count-only where list=shared dst=/tmp"]);
  exec.mockResolvedValueOnce("0").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("add_container_mount", input)).toContain("verified");
  expect(calls()[2]).toContain("disabled=yes");
  expect(calls()[3]).toContain("src=/disk1/src dst=/tmp disabled=yes");
});

test("mount edits check the exact ID, preserve unset fields and verify each change", async () => {
  const input = { id: "*A", confirm_target: "*A" };
  expect(await run("update_container_mount", input)).toMatch(/^Error/);
  expect(
    await run("update_container_mount", { ...input, disabled: false, confirm_target: "*B" }),
  ).toMatch(/^Error/);
  expect(exec).not.toHaveBeenCalled();
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(await run("update_container_mount", { ...input, mode: "ro", disabled: false })).toContain(
    "verified",
  );
  expect(calls()[1]).toBe("/container mounts set numbers=*A mode=ro disabled=no");
  expect(calls()[2]).toBe(
    "/container mounts print count-only where .id=*A and disabled=no and mode=ro",
  );
});
test.each(["0", "1"])(
  "removal only reports verified absence on a zero count (%s)",
  async (count) => {
    for (const [name, args] of [
      ["remove_veth_interface", { name: "veth1" }],
      ["remove_container_env", { id: "*A" }],
      ["remove_container_env", { list: "app", key: "LANG" }],
      ["remove_container_mount", { list: "data" }],
    ] as const) {
      exec.mockResolvedValueOnce("1\n*A");
      if (name === "remove_veth_interface") exec.mockResolvedValueOnce("0");
      exec.mockResolvedValueOnce("").mockResolvedValueOnce(count);
      const result = await run(name, args);
      expect(result).toMatch(count === "0" ? / verified/i : /unverified/i);
    }
  },
);
test("VETH removal stops if a consumer is still present", async () => {
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("1");
  await expect(run("remove_veth_interface", { name: "busy" })).rejects.toThrow("unused");
  expect(exec).toHaveBeenCalledTimes(2);
});
test("environment and mount comments have explicit set, unset and conflicting paths", async () => {
  const mount = { id: "*A", confirm_target: "*A" };
  expect(
    await run("update_container_mount", { ...mount, comment: "a", unset: ["comment"] }),
  ).toMatch(/^Error/);
  for (const change of [{ comment: "lab" }, { unset: ["comment"] }]) {
    exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("").mockResolvedValueOnce("0");
    expect(await run("update_container_mount", { ...mount, ...change })).toMatch(
      /unconfirmed|unverified/i,
    );
    expect(calls().at(-1)).toContain("comment=");
  }
  exec
    .mockResolvedValueOnce("1\n*A")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("0");
  expect(
    await run("update_container_env", {
      id: "*A",
      confirm: true,
      new_list: "lab",
      new_key: "MODE",
      disabled: false,
      comment: "ok",
    }),
  ).toContain("unconfirmed");
  expect(calls().at(-1)).toContain("key=MODE");
});
test.each(["1", "0"])(
  "environment creation checks the final count (%s) without returning the value",
  async (count) => {
    exec.mockResolvedValueOnce("0").mockResolvedValueOnce("").mockResolvedValueOnce(count);
    const result = await run("add_container_env", {
      list: "lab",
      key: "TOKEN",
      value: "private",
      comment: "lab only",
      disabled: true,
    });
    expect(calls()[1]).toContain('comment="lab only" disabled=yes');
    expect(result).toMatch(count === "1" ? / verified/ : /UNVERIFIED/);
    expect(result).not.toContain("private");
  },
);

test("per-container memory settings require positive stopped evidence and matching read-back", async () => {
  const args = { id: "*A", memory_high: "134217728", memory_max: "268435456" };
  await expect(run("update_container", { ...args, memory_max: "-1" })).rejects.toThrow();
  await expect(run("update_container", { ...args, memory_max: "512" })).rejects.toThrow();
  await expect(run("update_container", { ...args, memory_max: "512KiB" })).rejects.toThrow();
  expect(exec).not.toHaveBeenCalled();
  for (const count of ["0", "1"]) {
    exec.mockClear();
    exec
      .mockResolvedValueOnce("1\n*A")
      .mockResolvedValueOnce("confirmed-stopped")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(count)
      .mockResolvedValue("memory-high=134217728 memory-max=268435456");
    const result = await run("update_container", args);
    expect(result).toContain(count === "1" ? "update accepted" : "unverified");
    expect(calls()[1]).toContain('"stopped"');
    expect(calls()[2]).toBe("/container set numbers=*A memory-high=134217728 memory-max=268435456");
    expect(calls()[3]).toBe(
      "/container print count-only where .id=*A and memory-high=134217728 and memory-max=268435456",
    );
    expect(calls().join(" ")).not.toContain("/container config");
  }
});

test("container memory reads keep zero distinct from unavailable without entering the image", async () => {
  exec.mockResolvedValueOnce(
    "*1 name=web memory-current=0\n*2 name=db memory-current=<unavailable>",
  );
  const rows = await run("list_containers", { memory_only: true, flag_filter: "running" });
  expect(rows).toContain("memory-current=0");
  expect(rows).toContain("memory-current=<unavailable>");
  expect(calls()[0]).toContain("[/container find where running=yes]");
  expect(calls()[0]).toContain('->"memory-current"');
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("memory-current=1024");
  expect(await run("get_container", { id: "*A", runtime_fields: true })).toContain(
    "memory-current=1024",
  );
  expect(calls().at(-1)).toContain('"memory-current"');
  expect(calls().join(" ")).not.toContain("/container shell");
  expect(await run("list_containers", { memory_only: true, terse: true })).toContain("Error:");
});

test("matches container names literally without accepting a second regex", async () => {
  expect(await run("list_containers", { exact_name: "web", name_filter: "web" })).toContain(
    "Error:",
  );
  expect(exec).not.toHaveBeenCalled();
  await run("list_containers", { exact_name: "web.1", flag_filter: "running" });
  expect(calls()[0]).toBe('/container print where name="web.1" and running=yes');
});
test("stages an addressless VETH and filters by explicit flags", async () => {
  exec.mockResolvedValueOnce("0").mockResolvedValueOnce("").mockResolvedValueOnce("name=veth1");
  await run("create_veth_interface", { name: "veth1" });
  expect(calls()[1]).toBe("/interface veth add name=veth1");
  exec.mockResolvedValueOnce("0").mockResolvedValueOnce("").mockResolvedValueOnce("name=veth2");
  await run("create_veth_interface", { name: "veth2", disabled: true });
  expect(calls()[4]).toBe("/interface veth add name=veth2 disabled=yes");
  await run("list_containers", { flag_filter: "stopped" });
  expect(calls().at(-1)).toContain("where stopped=yes");
  await expect(run("list_containers", { flag_filter: "S or running" })).rejects.toThrow();
});
test("listener probe is fixed and requires positive running evidence", async () => {
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("1").mockResolvedValueOnce("LISTEN");
  await run("exec_container_command", { id: "*A", diagnostic: "listeners", confirm: true });
  expect(calls()[1]).toContain('->"running"');
  expect(calls()[1]).toContain('->"healthy"');
  expect(calls()[1]).toContain('->"unhealthy"');
  expect(calls()[2]).toContain('cmd="netstat -lnt"');
});
const peer = { id: "*A", diagnostic: "tls_peer", host: "resolver.example", confirm: true };
test.each([
  "bad;id.example",
  "-bad.example",
  "bad.example:443",
  "https://bad.example",
  "bad.example\n",
  "bad.example'",
])("rejects TLS shell input %j", async (host) => {
  await expect(run("exec_container_command", { ...peer, host })).rejects.toThrow();
  expect(exec).not.toHaveBeenCalled();
});
test("TLS verifies one hostname and exposes only public chain metadata", async () => {
  exec
    .mockResolvedValueOnce("1\n*A")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(`secret\n${rootCertificates[0]}\n${rootCertificates[1]}\nverified`);
  const out = await run("exec_container_command", peer);
  expect(calls()[2]).toContain("/container shell *A ");
  expect(calls()[2]).toContain(
    "-servername 'resolver.example' -verify_hostname 'resolver.example' -verify_return_error",
  );
  expect(calls()[2]).toContain("timeout=5");
  const cert = {
    subject: expect.any(String),
    issuer: expect.any(String),
    validFrom: expect.any(String),
    validTo: expect.any(String),
  };
  expect(JSON.parse(out as string)).toEqual({ verification: "verified", chain: [cert, cert] });
});
test.each([
  ["sh: openssl: not found", "unavailable"],
  ["verification failed", "verification failed"],
  ["verified", "unavailable"],
])("TLS distinguishes %s", async (reply, expected) => {
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("1").mockResolvedValueOnce(reply);
  expect(await run("exec_container_command", peer)).toContain(expected);
});

test("save binds image name and root changes to explicit confirmation", async () => {
  const input = {
    action: "save",
    id: "*A",
    archive: "image.tar",
    image_name: "lab:v1",
    commit: true,
    confirm_target: "save *A image.tar lab:v1",
  };
  expect(await run("maintain_container", input)).toMatch(/^Error/);
  expect(
    await run("maintain_container", {
      action: "run",
      id: "*A",
      commit: true,
      confirm_target: "run *A",
    }),
  ).toMatch(/^Error/);
  expect(exec).not.toHaveBeenCalled();
  exec
    .mockResolvedValueOnce("1\n*A")
    .mockResolvedValueOnce("confirmed-stopped")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("");
  expect(
    await run("maintain_container", { ...input, confirm_target: `${input.confirm_target} commit` }),
  ).toContain("accepted");
  expect(calls().at(-1)).toBe("/container save number=*A file=image.tar name=lab:v1 commit");
});

test.each([
  [
    "add_container_env",
    "envs",
    { list: "new", key: "LAB", value: "", disabled: false },
    'list=new key=LAB value="" disabled=no',
  ],
  [
    "add_container_mount",
    "mounts",
    { list: "new", src: "disk1/data", dst: "/data", disabled: false },
    "list=new src=disk1/data dst=/data disabled=no",
  ],
] as const)(
  "copies %s by ID while overriding the destination",
  async (tool, scope, input, expected) => {
    const args = { ...input, copy_from: "*B" };
    exec.mockResolvedValueOnce("0");
    await expect(run(tool, args)).rejects.toThrow("not found");
    expect(calls()).toHaveLength(1);
    expect(calls()[0]).toContain(`/container ${scope} find where .id=*B`);
    exec
      .mockResolvedValueOnce("1\n*B")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("1");
    expect(await run(tool, args)).toContain("verified");
    expect(calls()[3]).toBe(`/container ${scope} add copy-from=*B ${expected}`);
    expect(calls()[4]).not.toContain("value=");
  },
);

test.each([
  ["dns", "ok 12 0", '{"dns":"ok","elapsed_ms":12,"http_status":null}'],
  ["https", "ok 30 503", '{"dns":"ok","elapsed_ms":30,"http_status":503}'],
  ["https", "ok 10 302", '"http_status":302'],
  ["https", "dns 3 0", "DNS resolution"],
  ["https", "tls 24 0", "TLS verification"],
  ["https", "unavailable", "unavailable"],
  ["dns", "ok 10 0\nAuthorization: secret", "unavailable"],
])(
  "fixed dependency %s accepts only bounded status output %s",
  async (diagnostic, reply, expected) => {
    exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("1").mockResolvedValueOnce(reply);
    const out = await run("exec_container_command", { ...peer, diagnostic });
    expect(out).toContain(expected);
    expect(out).not.toContain("secret");
    const probe = calls()[2];
    expect(probe).toContain("timeout 4 python3 -I -B -S");
    expect(probe).toContain("timeout=5");
    if (diagnostic === "dns") expect(probe).not.toContain("conn.request");
    else {
      expect(probe).toContain("ssl.create_default_context()");
      expect(probe).toContain("HEAD");
      expect(probe).not.toMatch(/\.read\(|getheaders|Location/);
    }
  },
);
test("dependency probes require a single approved hostname", async () => {
  for (const diagnostic of ["dns", "https"]) {
    expect(await run("exec_container_command", { ...peer, diagnostic, host: undefined })).toContain(
      "Error:",
    );
    await expect(
      run("exec_container_command", { ...peer, diagnostic, host: "bad.example/path" }),
    ).rejects.toThrow();
  }
  expect(exec).not.toHaveBeenCalled();
});

const fileCheck = {
  id: "*A",
  diagnostic: "file_metadata",
  path: "/opt/service/config.json",
  confirm: true,
};
test.each([
  "/proc/self/environ",
  "/app/.env",
  "/app/../etc/shadow",
  "/opt/link//file",
  "/srv/x;id",
  "/app/evil'",
  "/usr/local/$(id)",
  "relative",
])("rejects unsafe file path %j before contact", async (path) => {
  await expect(run("exec_container_command", { ...fileCheck, path })).rejects.toThrow();
  expect(exec).not.toHaveBeenCalled();
});
test("file diagnostics only return whole-file metadata", async () => {
  const sha256 = "a".repeat(64);
  exec
    .mockResolvedValueOnce("1\n*A")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce(`1001 20 0640 123 ${sha256}`);
  const out = await run("exec_container_command", fileCheck);
  expect(JSON.parse(out as string)).toEqual({
    uid: 1001,
    gid: 20,
    mode: 0o640,
    mode_octal: "0640",
    size_bytes: 123,
    sha256,
  });
  expect(calls()[2]).toContain("O_NOFOLLOW");
  expect(calls()[2]).toContain("dir_fd=parent");
  expect(calls()[2]).toContain("len(data)!=before.st_size");
  expect(calls()[2]).toContain("timeout=5");
});
test.each(["oversized", "missing", "inaccessible", "restricted", "changed", "unavailable"])(
  "file diagnostic reports %s without content",
  async (reply) => {
    exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("1").mockResolvedValueOnce(reply);
    expect(await run("exec_container_command", fileCheck)).toContain(reply);
  },
);
test("rejects unverified digests and unrelated parameters", async () => {
  for (const reply of [
    "0 0 0644 1 abc",
    `0 0 0644 8388609 ${"a".repeat(64)}`,
    `0 0 0644 1 ${"a".repeat(64)}\nsecret`,
  ]) {
    exec.mockResolvedValueOnce("1\n*A").mockResolvedValueOnce("1").mockResolvedValueOnce(reply);
    expect(await run("exec_container_command", fileCheck)).toContain("unavailable");
  }
  expect(await run("exec_container_command", { ...fileCheck, diagnostic: "uptime" })).toContain(
    "Error:",
  );
  expect(await run("exec_container_command", { ...fileCheck, path: undefined })).toContain(
    "Error:",
  );
});

test("container reads request public columns and omit healthcheck stdout", async () => {
  const reply =
    "0 U name=app healthcheck-cmd=echo test-private\r\n healthcheck-status=failed with exit code 1, output: test-private";
  expect(redactContainerText(reply)).not.toContain("test-private");
  exec.mockResolvedValueOnce("1\n*A").mockResolvedValue(reply);
  expect(await run("get_container", { id: "*A" })).not.toContain("test-private");
  expect(await run("list_containers", { detail: true, flag_filter: "unhealthy" })).not.toContain(
    "test-private",
  );
  expect(await run("list_containers", { terse: true, flag_filter: "healthy" })).not.toContain(
    "test-private",
  );
  for (const cmd of calls().slice(1)) {
    expect(cmd).toMatch(/proplist=[^\s]*default-dns/);
    expect(cmd).not.toMatch(/healthcheck-(cmd|status)|env-current|config-json/);
  }
  expect(calls()[2]).toContain("where unhealthy=yes");
  expect(calls()[3]).toContain("where healthy=yes");
});

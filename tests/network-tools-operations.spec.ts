import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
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

test("fetch verifies HTTPS and avoids body output and disk writes", async () => {
  command.mockResolvedValueOnce("status: finished\ndownloaded: 32KiB\ndata: private");
  const result = await run("fetch_from_router", {
    url: "https://example.org/status",
    method: "head",
  });
  expect(result).toContain("finished");
  expect(result).not.toContain("private");
  expect(command.mock.calls[0]?.[0]).toContain(
    "http-method=head http-max-redirect-count=0 duration=10s idle-timeout=5s output=none check-certificate=yes",
  );
});
test.each([
  "ftp://example.org",
  "https://user:pass@example.org",
  "https://example.org?token=secret",
])("rejects unsafe URLs before device I/O", async (url) => {
  expect(await run("fetch_from_router", { url })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
});
test.each(["http1_1", "http2", "http2-forced"])(
  "fetch selects IPv6 and %s without changing transfer safeguards",
  async (http_version) => {
    command.mockResolvedValueOnce("status: connecting\r\nstatus: finished\r\n");
    const reply = await run("fetch_from_router", {
      url: "https://[2001:db8::1]/",
      src_address: "2001:db8::2",
      ip_type: "ipv6",
      http_version,
    });
    expect(reply).toContain("finished");
    expect(command.mock.calls[0]?.[0]).toContain(
      `http-max-redirect-count=0 duration=10s idle-timeout=5s output=none src-address=2001:db8::2 ip-type=ipv6 http-version=${http_version} check-certificate=yes`,
    );
  },
);
test("fetch refuses conflicting address families and invalid protocol choices before I/O", async () => {
  for (const options of [
    { url: "https://[::1]/", src_address: "127.0.0.1" },
    { url: "https://192.0.2.1/", ip_type: "ipv6" },
    { url: "https://example.org/", ip_type: "ipv4", src_address: "2001:db8::2" },
  ])
    expect(await run("fetch_from_router", options)).toMatch(/^Error/);
  for (const options of [{ ip_type: "ip" }, { http_version: "h3" }])
    await expect(
      run("fetch_from_router", { url: "https://example.org", ...options }),
    ).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("fetch accepts separate endpoint fields and still bounds transfers without an idle timer", async () => {
  command.mockResolvedValueOnce("status: finished\ndata: private");
  const reply = await run("fetch_from_router", {
    mode: "http",
    address: "::1@main",
    host: "example.org",
    port: 8080,
    src_path: "/ready",
    http_percent_encoding: false,
    idle_timeout: "none",
    duration_seconds: 4,
  });
  expect(reply).toBe("status: finished");
  const cmd = command.mock.calls[0]![0];
  expect(cmd).not.toContain("url=");
  for (const field of [
    "mode=http",
    "address=::1@main",
    "port=8080",
    "host=example.org",
    "src-path=/ready",
    "http-percent-encoding=no",
    "http-max-redirect-count=0 duration=4s idle-timeout=none output=none",
  ])
    expect(cmd).toContain(field);
});
test("fetch uses the URL hostname with a pinned address and verifies separate HTTPS transfers", async () => {
  for (const [input, field] of [
    [
      { url: "https://example.org/", address: "192.0.2.1@main", port: 8443 },
      "address=192.0.2.1@main",
    ],
    [{ url: "https://[::1]:443/", address: "0:0:0:0:0:0:0:1@main", port: 443 }, "port=443"],
    [{ url: "https://example.org", address: "@blue" }, "address=@blue"],
    [{ mode: "https", address: "example.org", src_path: "/status" }, "host=example.org"],
    [{ mode: "https", address: "127.0.0.1@main", host: "example.org" }, "host=example.org"],
  ] as const) {
    command.mockResolvedValueOnce("status: finished");
    expect(
      await run("fetch_from_router", { ...input, idle_timeout: 1, http_percent_encoding: true }),
    ).toContain("finished");
    const cmd = command.mock.calls.at(-1)![0];
    for (const value of [
      field,
      "idle-timeout=1s",
      "http-percent-encoding=yes",
      "check-certificate=yes",
    ])
      expect(cmd).toContain(value);
  }
});
test("fetch moves a DNS name into the URL when a VRF is specified", async () => {
  command.mockResolvedValueOnce("status: finished");
  expect(
    await run("fetch_from_router", {
      mode: "https",
      address: "fetch.local.test@blue",
      port: 8443,
      src_path: "/ready",
    }),
  ).toContain("finished");
  const cmd = command.mock.calls[0]![0];
  expect(cmd).toContain("https://fetch.local.test/ready");
  expect(cmd).toContain("address=@blue port=8443");
  expect(cmd).toContain("check-certificate=yes");
  expect(cmd).not.toMatch(/src-path=|host=|test@blue/);
});
test("fetch rejects conflicting or incomplete endpoint choices before I/O", async () => {
  const url = "https://example.org:443/";
  for (const options of [
    {},
    { mode: "https" },
    { address: "localhost" },
    { mode: "http", address: "@blue" },
    { mode: "http", address: "999.0.0.1" },
    { mode: "http", address: "a@b@c" },
    { mode: "https", address: "example.org@main", host: "other" },
    { url, port: 8080 },
    { url, src_path: "/other" },
    { url, mode: "http" },
    { url, host: "other" },
    { url, address: "evil.org" },
    { url, address: "@bad;cmd" },
    { url, address: "::1@main", ip_type: "ipv4" },
    { url: "http://[::1]/", address: "::2" },
    { url: "http://127.0.0.1/", address: "127.0.0.2" },
    { url: "https://@example.org/" },
    { url: "https://example.org/#" },
    { url: "https://example.org:0/" },
  ])
    expect(await run("fetch_from_router", options)).toMatch(/^Error/);
  for (const options of [
    { port: 0 },
    { port: 65536 },
    { duration_seconds: 11 },
    { idle_timeout: 0 },
    { idle_timeout: 604801 },
    { idle_timeout: 1.5 },
    { src_path: "/a?secret" },
    { src_path: "/a\nb" },
    { address: "::1%bad" },
    { mode: "ftp" },
  ])
    await expect(run("fetch_from_router", { url, ...options })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test("fetch omits a remote path echoed by a failed transport", async () => {
  command.mockRejectedValueOnce(new Error("failure: /private-token"));
  const result = await run("fetch_from_router", {
    mode: "https",
    address: "example.org",
    src_path: "/private-token",
  });
  expect(result).toMatch(/^Error/);
  expect(result).not.toContain("private-token");
});

test("fetch requires the last transfer status to be finished", async () => {
  command.mockResolvedValueOnce("status: finished\nstatus: connecting");
  expect(await run("fetch_from_router", { url: "http://example.org", ip_type: "any" })).toMatch(
    /^Error/,
  );
});
test("traceroute sends an explicit negative DNS choice", async () => {
  command.mockResolvedValueOnce("1 192.0.2.1");
  await run("traceroute", { address: "192.0.2.1", use_dns: false });
  expect(command.mock.calls[0]?.[0]).toContain("use-dns=no");
});
test("fetch never reports a partial transfer as success", async () => {
  command.mockResolvedValueOnce("status: downloading");
  expect(await run("fetch_from_router", { url: "http://example.org" })).toContain("Error:");
});

test("updates a single Netwatch host with explicit false", async () => {
  command.mockResolvedValueOnce("*F").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  expect(
    await run("update_netwatch", { host: "example.org", disabled: false, interval: "30s" }),
  ).toContain("accepted");
  expect(command.mock.calls.map(([cmd]) => cmd)).toEqual([
    ":put [/tool netwatch find where host=example.org]",
    "/tool netwatch set interval=30s disabled=no numbers=*F",
    "/tool netwatch print count-only where .id=*F and host=example.org",
  ]);
});
test("rejects empty patches and ambiguous hosts", async () => {
  const input = { host: "example.org" };
  expect(await run("update_netwatch", input)).toContain("No changes");
  command.mockResolvedValueOnce("*1;*2");
  expect(await run("update_netwatch", { ...input, disabled: true })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});

test("allows clearing source address without conflicting changes", async () => {
  const input = { host: "example.org", unset: ["src_address"] };
  expect(await run("update_netwatch", { ...input, src_address: "192.0.2.3" })).toContain("Error:");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("*1").mockResolvedValueOnce("").mockResolvedValueOnce("1");
  await run("update_netwatch", input);
  expect(command.mock.calls[1]?.[0]).toContain("!src-address");
});

test.each(["remove_netwatch", "update_netwatch"])(
  "%s never repeats a host search inside the write",
  async (name) => {
    for (const raw of ["*A;*B", "*C", "failure: denied", ""]) {
      command.mockResolvedValueOnce(raw);
      expect(await run(name, { id: "*B", host: "192.0.2.1", disabled: true })).toMatch(/^Error:/);
    }
    expect(command).toHaveBeenCalledTimes(4);
    for (const [cmd] of command.mock.calls)
      expect(cmd).toBe(":put [/tool netwatch find where host=192.0.2.1 and .id=*B]");
  },
);
test("Netwatch can move one matching probe to a new host and rejects stale readback", async () => {
  for (const rows of ["1", "0"]) {
    command
      .mockReset()
      .mockResolvedValueOnce("*b")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(rows);
    const out = await run("update_netwatch", {
      id: "*B",
      host: "192.0.2.1",
      new_host: "192.0.2.2",
    });
    expect(command.mock.calls[1]?.[0]).toBe("/tool netwatch set host=192.0.2.2 numbers=*b");
    expect(command.mock.calls[2]?.[0]).toContain("where .id=*b and host=192.0.2.2");
    expect(out).toContain(rows === "1" ? "accepted" : "unconfirmed");
  }
});
test("Netwatch detail uses the returned ID and excludes script bodies at the router", async () => {
  command
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("*B host=192.0.2.2")
    .mockResolvedValueOnce("*B host=192.0.2.2");
  expect(await run("add_netwatch", { host: "192.0.2.2", disabled: true })).toContain("*B");
  await run("get_netwatch", { host: "192.0.2.2", id: "*B" });
  const [, added, get] = command.mock.calls;
  expect(added?.[0]).toContain("where .id=*B");
  expect(get?.[0]).toContain("where host=192.0.2.2 and .id=*B");
  for (const line of [added?.[0], get?.[0]]) {
    expect(line).toContain("show-ids proplist=");
    expect(line).not.toContain("-script");
  }
});

test("Netwatch binds a saved script once, checks policy, and verifies all references on the device", async () => {
  const args = {
    host: "127.0.0.1",
    id: "*B",
    test_script: "notify",
    up_script: "notify",
    down_script: "notify",
  };
  expect(await run("update_netwatch", args)).toContain("confirm_scripts");
  await expect(
    run("add_netwatch", {
      host: "127.0.0.1",
      test_script: ":log info test",
      confirm_scripts: true,
    }),
  ).rejects.toThrow();
  expect(
    await run("update_netwatch", { ...args, unset: ["up-script"], confirm_scripts: true }),
  ).toContain("conflicting");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("*F")
    .mockResolvedValueOnce("read;test")
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("true");
  expect(await run("update_netwatch", { ...args, confirm_scripts: true })).toContain("accepted");
  const calls = command.mock.calls.map(([cmd]) => cmd);
  expect(calls[0]).toBe(
    ":put [/system script find where name=notify and dont-require-permissions=no]",
  );
  expect(calls[1]).toBe(":put [/system script get number=*F value-name=policy]");
  expect(calls[3]).toContain("test-script=notify up-script=notify down-script=notify numbers=*B");
  expect(calls[5]).toContain("get number=*B value-name=test-script");
  expect(calls.join(" ")).not.toContain("source");
});
test("Netwatch rejects missing or overprivileged hooks without creating a probe", async () => {
  const args = { host: "127.0.0.1", test_script: "notify", confirm_scripts: true };
  command
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("*2")
    .mockResolvedValueOnce("read;write;policy");
  expect(await run("add_netwatch", args)).toContain("single saved");
  expect(await run("add_netwatch", args)).toContain("limited");
  expect(command.mock.calls.every(([cmd]) => cmd.startsWith(":put [/system script "))).toBe(true);
});
test("Netwatch rejects unverified script writes and clears", async () => {
  command
    .mockResolvedValueOnce("*3")
    .mockResolvedValueOnce("read")
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("*B status=unknown")
    .mockResolvedValueOnce("false");
  expect(
    await run("add_netwatch", { host: "127.0.0.1", test_script: "notify", confirm_scripts: true }),
  ).toContain("unconfirmed");
  expect(command.mock.calls[2]?.[0]).toContain("test-script=notify");
  command
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("false");
  expect(
    await run("update_netwatch", {
      host: "127.0.0.1",
      unset: ["test_script", "up-script", "down_script"],
    }),
  ).toContain("unconfirmed");
  expect(command.mock.calls.at(-3)?.[0]).toContain("!test-script !up-script !down-script");
});
test("Netwatch inline script bodies stay out of traces, audit inputs and errors", async () => {
  const { auditArguments } = await import("../src/observability/event");
  const { redactSecrets } = await import("../src/utils/redact-secrets");
  const name = "add_netwatch",
    args = {
      host: "127.0.0.1",
      up_script: ':log info "private-value"',
      down_script: ":log info private-value",
    };
  command.mockRejectedValueOnce(new Error(args.up_script));
  expect(await run(name, args)).not.toContain("private-value");
  expect(redactSecrets(command.mock.calls[0]![0])).not.toContain("private-value");
  expect(JSON.stringify(auditArguments(name, args, false))).not.toContain("private-value");
  expect(
    JSON.stringify(auditArguments("invoke_tool", { name, arguments: args }, false)),
  ).not.toContain("private-value");
});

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

test("fetch projects only allowlisted public JSON fields on the router", async () => {
  const args = { url: "https://example.org/status", json_fields: ["ok", "count"] };
  command.mockResolvedValueOnce('{"ok":false,"count":0,"other":"secret"}');
  expect(await run("fetch_from_router", args)).toBe('{"ok":false,"count":0}');
  const text = command.mock.calls[0][0];
  for (const fragment of [
    "output=user",
    "http-max-redirect-count=0",
    "check-certificate=yes",
    "32768",
    ":deserialize",
    "value=$selected",
  ])
    expect(text).toContain(fragment);
  for (const bad of ["secret", '{"ok":true}', '{"ok":true,"count":{"key":"secret"}}']) {
    command.mockResolvedValueOnce(bad);
    expect(await run("fetch_from_router", args)).toMatch(/^Error: Could not verify/);
  }
  command.mockClear();
  for (const invalid of [
    { method: "head" },
    { url: "http://example.org" },
    { url: "https://example.org?q=x" },
  ])
    expect(await run("fetch_from_router", { ...args, ...invalid })).toMatch(/^Error:/);
  await expect(run("fetch_from_router", { ...args, json_fields: ["token"] })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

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
  expect(cmd).not.toMatch(/src-path=| host=/);
  for (const field of [
    "mode=http",
    "address=::1@main",
    "port=8080",
    "http://example.org/ready",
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
    [{ mode: "https", address: "example.org", src_path: "/status" }, "https://example.org/status"],
    [{ mode: "https", address: "127.0.0.1@main", host: "example.org" }, "https://example.org/"],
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

test("Fetch verifies omitted status and HTTP code before projecting rounded KiB counters", async () => {
  const args = {
    url: "https://example.org/ready",
    proplist: ["downloaded"],
    check_certificate: true,
    http_max_redirect_count: 0,
    without_paging: true,
  };
  const meta = {
    status: "finished",
    code: 200,
    downloaded: 0,
    data: "private",
    "http-headers": { cookie: "private" },
  };
  command.mockResolvedValueOnce(JSON.stringify(meta)).mockResolvedValueOnce(JSON.stringify(meta));
  expect(await run("fetch_from_router", args)).toBe("downloaded: 0KiB");
  expect(await run("fetch_from_router", { ...args, as_value: true })).toBe('{"downloaded":0}');
  for (const [cmd] of command.mock.calls) {
    expect(cmd).toContain("proplist=downloaded,status,code as-value");
    expect(cmd).toContain("without-paging");
    expect(cmd).toContain("http-max-redirect-count=0");
    expect(cmd).toContain("check-certificate=yes");
  }
  for (const invalid of [
    { code: 302 },
    { code: undefined },
    { status: "connecting" },
    { status: "failed" },
  ]) {
    command.mockResolvedValueOnce(JSON.stringify({ ...meta, ...invalid }));
    expect(await run("fetch_from_router", args)).toMatch(/^Error: [^/]+$/);
  }
  expect(command).toHaveBeenCalledTimes(6);
});

test("Fetch once reports progress without assuming completion or sending a second request", async () => {
  const args = { url: "http://example.org/status", once: true, proplist: ["status"] };
  command
    .mockResolvedValueOnce('{"status":"connecting","data":"private"}')
    .mockResolvedValueOnce('{"status":"downloading","code":200}')
    .mockResolvedValueOnce('{"status":"finished"}');
  expect(await run("fetch_from_router", args)).toBe("status: connecting");
  expect(command.mock.calls[0]?.[0]).toContain("proplist=status,code once as-value");
  expect(await run("fetch_from_router", { ...args, as_value: true })).toBe(
    '{"status":"downloading"}',
  );
  expect(await run("fetch_from_router", args)).toMatch(/^Error:/);
  expect(command).toHaveBeenCalledTimes(3);
});

test("Fetch rejects ambiguous projections, response secrets and unsafe transport options before I/O", async () => {
  const url = "https://example.org/status";
  for (const patch of [
    { proplist: [] },
    { proplist: ["status", "status"] },
    { proplist: ["data"] },
    { proplist: ["http-headers"] },
    { http_max_redirect_count: 1 },
    { check_certificate: false },
  ])
    await expect(run("fetch_from_router", { url, ...patch })).rejects.toThrow();
  for (const patch of [
    { url: "http://example.org", check_certificate: true },
    { once: true, proplist: ["code"] },
    { json_fields: ["ok"], once: true },
    { json_fields: ["ok"], proplist: ["status"] },
    { json_fields: ["ok"], as_value: false },
  ])
    expect(await run("fetch_from_router", { url, ...patch })).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});

test("separate IPv6 endpoints use a bracketed URI and keep the VRF outside it", async () => {
  command.mockResolvedValueOnce("status: finished");
  await run("fetch_from_router", { mode: "http", address: "2001:db8::1@main", src_path: "/ready" });
  const line = command.mock.calls[0]![0];
  expect(line).toContain("http://[2001:db8::1]/ready");
  expect(line).toContain("address=2001:db8::1@main");
  expect(line).not.toContain("src-path=");
});

const fileTool = "transfer_router_file";
const fileArgs = {
  mode: "sftp",
  address: "192.0.2.1",
  src_path: "sample.txt",
  dst_path: "data/copy.txt",
  user: "transfer",
  password: "example-password",
  expected_fingerprint: `SHA256:${"A".repeat(43)}`,
  confirm_request: "DOWNLOAD sftp 192.0.2.1 22 sample.txt data/copy.txt",
};
test("SFTP checks the active pin inside the download guard and only promotes a finished file", async () => {
  command
    .mockResolvedValueOnce('{"status":"finished","downloaded":1,"data":"private"}')
    .mockResolvedValueOnce("15");
  const result = await run(fileTool, fileArgs);
  expect(JSON.parse(z.string().parse(result))).toEqual({
    status: "finished",
    downloaded: 1,
    size_bytes: 15,
  });
  const first = command.mock.calls[0]![0];
  for (const field of [
    "known-hosts-validation]=true",
    "known-hosts-trusted-subnets]]=0",
    "host=192.0.2.1",
    "fingerprint=SHA256:",
    "sftp-known-hosts-ignore=no",
    "sftp://192.0.2.1:22/sample.txt",
    "upload=no",
    "dst-path=data/fetch-",
    "duration=10s idle-timeout=5s",
  ])
    expect(first).toContain(field);
  expect(first).not.toMatch(/src-path=|ascii=|dst-path=data\/copy/);
  expect(command.mock.calls[1]![0]).toContain("name=data/copy.txt");
});
test("uploads require a matching source size and do not claim remote file verification", async () => {
  command.mockResolvedValueOnce('{"status":"finished","uploaded":1,"password":"secret"}');
  const result = await run(fileTool, {
    ...fileArgs,
    upload: true,
    expected_size_bytes: 12,
    confirm_request: fileArgs.confirm_request.replace("DOWNLOAD", "UPLOAD-REPLACE"),
  });
  expect(JSON.parse(z.string().parse(result))).toEqual({ status: "finished", uploaded: 1 });
  const line = command.mock.calls[0]![0];
  expect(line).toContain("name=sample.txt and type!=directory and type!=disk and size=12");
  expect(line).toContain("sftp://192.0.2.1:22/data/copy.txt");
  expect(line).toContain("upload=yes src-path=sample.txt");
  expect(line).not.toMatch(/dst-path=|output=|file set/);
  expect(command).toHaveBeenCalledTimes(1);
});
test.each([
  ["ftp", 21, true],
  ["tftp", 69, false],
] as const)("explicit plaintext %s preserves ASCII mode", async (mode, port, ascii) => {
  command.mockResolvedValueOnce('{"status":"finished"}').mockResolvedValueOnce("0");
  const result = await run(fileTool, {
    mode,
    address: "192.0.2.1",
    src_path: "one",
    dst_path: "two",
    acknowledge_plaintext: true,
    ascii,
    confirm_request: `DOWNLOAD ${mode} 192.0.2.1 ${port} one two`,
  });
  expect(JSON.parse(z.string().parse(result)).size_bytes).toBe(0);
  const line = command.mock.calls[0]![0];
  expect(line).toContain(`ascii=${ascii ? "yes" : "no"}`);
  expect(line).not.toMatch(/sftp-known| user=| password=/);
});
test("misdirected transfers and incompatible options never reach the router", async () => {
  for (const changes of [
    { port: 2222 },
    { src_path: "other" },
    { expected_size_bytes: 1 },
    { expected_fingerprint: undefined },
    { ascii: false },
    { password: undefined },
    { user: undefined },
    { acknowledge_plaintext: true },
    {
      upload: true,
      confirm_request: fileArgs.confirm_request.replace("DOWNLOAD", "UPLOAD-REPLACE"),
    },
  ])
    expect(await run(fileTool, { ...fileArgs, ...changes })).toMatch(/^Error/);
  const plain = {
    mode: "tftp",
    address: "192.0.2.1",
    src_path: "one",
    dst_path: "two",
    confirm_request: "DOWNLOAD tftp 192.0.2.1 69 one two",
  };
  for (const changes of [
    {},
    { acknowledge_plaintext: true, user: "guest", password: "unused" },
    {
      acknowledge_plaintext: true,
      upload: true,
      expected_size_bytes: 0,
      confirm_request: plain.confirm_request.replace("DOWNLOAD", "UPLOAD-REPLACE"),
    },
  ])
    expect(await run(fileTool, { ...plain, ...changes })).toMatch(/^Error/);
  for (const invalid of [
    { sftp_known_hosts_ignore: true },
    { address: "bad;print" },
    { src_path: "../key" },
    { dst_path: "flash/auto.rsc" },
    { dst_path: "flash/file.npk" },
  ])
    await expect(run(fileTool, { ...fileArgs, ...invalid })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
test.each(["occupied", "failure: private", '{"status":"failed","data":"private"}'])(
  "no rename or retry on transfer errors",
  async (raw) => {
    command.mockResolvedValueOnce(raw);
    const result = await run(fileTool, fileArgs);
    expect(result).toMatch(/^Error:/);
    expect(result).not.toMatch(/private|sample.txt|example-password/);
    expect(command).toHaveBeenCalledTimes(1);
  },
);

const requestTool = "send_routeros_https_request";
test("Fetch tools identify their external destinations and retain their risk levels", () => {
  for (const name of [fileTool, requestTool, "fetch_from_router"]) {
    const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name);
    expect(tool?.annotations).toMatchObject({
      openWorldHint: true,
      destructiveHint: name !== "fetch_from_router",
    });
  }
});
const url = "https://example.org/ready";
const post = { url, method: "post", confirm_request: `POST ${url}` };

test("confirmed transfers cannot stop at a progress snapshot or skip verification", async () => {
  await expect(run(fileTool, { ...fileArgs, once: true })).rejects.toThrow();
  await expect(run(fileTool, { ...fileArgs, proplist: ["code"] })).rejects.toThrow();
  for (const patch of [
    { once: true },
    { check_certificate: false },
    { http_max_redirect_count: 1 },
    { proplist: ["data"] },
  ])
    await expect(run(requestTool, { ...post, ...patch })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test.each(["post", "put", "patch", "delete", "get", "head"])(
  "confirmed HTTPS %s is bounded and returns only transfer metadata",
  async (method) => {
    const address = "192.0.2.1@main";
    command.mockResolvedValueOnce(
      "status: connecting\r\nstatus: finished\r\ncode: 200\r\ndownloaded: 1KiB\r\ndata: private",
    );
    const result = await run(requestTool, {
      url,
      method,
      address,
      confirm_request: [method.toUpperCase(), url, address].join(" "),
    });
    expect(result).toContain("finished");
    expect(result).not.toContain("private");
    expect(command).toHaveBeenCalledTimes(1);
    const cmd = command.mock.calls[0]![0];
    expect(cmd).toContain(`/tool fetch url=${url}`);
    expect(cmd).toContain("address=192.0.2.1@main");
    expect(cmd).toContain(
      `http-method=${method} http-max-redirect-count=0 duration=10s idle-timeout=5s output=none check-certificate=yes`,
    );
  },
);

test("fetch validates a client key and preserves UTF-8 data, commas and quoted credentials", async () => {
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("status: finished");
  await run(requestTool, {
    ...post,
    certificate: "client",
    http_data: 'پیام "$x"',
    http_header_field: [
      { name: "Accept", value: "application/json, text/plain" },
      { name: "Content-Type", value: "application/json" },
    ],
    http_content_encoding: "gzip",
    http_auth_scheme: "digest",
    user: "alice",
    password: "$key",
  });
  expect(command.mock.calls[0]![0]).toBe(
    "/certificate print count-only where name=client and private-key=yes and !expired and !revoked",
  );
  const cmd = command.mock.calls[1]![0];
  expect(cmd).toContain("certificate=client");
  expect(cmd).toContain(
    'http-header-field="Accept:application/json\\\\, text/plain,Content-Type:application/json"',
  );
  expect(cmd).toContain('http-data="پیام \\"\\$x\\""');
  expect(cmd).toContain(
    'http-content-encoding=gzip http-auth-scheme=digest user="alice" password="\\$key"',
  );
});
test("fetch stops on a missing certificate and never echoes transport details", async () => {
  command
    .mockResolvedValueOnce("0")
    .mockRejectedValueOnce(new Error("/private-token"))
    .mockResolvedValueOnce("status: finished\ncode: 403\ndata: /private-token");
  expect(await run(requestTool, { ...post, certificate: "ca" })).toContain("private key");
  expect(command).toHaveBeenCalledTimes(1);
  expect(await run(requestTool, post)).toMatch(/^Error: HTTPS request unconfirmed\.[^/]+$/);
  expect(await run(requestTool, post)).toBe("Error: Endpoint returned HTTP 403.");
});
test("fetch rejects ambiguous destinations and invalid option combinations before SSH", async () => {
  const header = { name: "Accept", value: "text/plain" };
  for (const input of [
    { confirm_request: `PUT ${url}` },
    { address: "@main" },
    { user: "u", password: "p" },
    { http_auth_scheme: "basic" },
    { http_header_field: [header, header] },
    { http_content_encoding: "gzip", http_data: "" },
    { method: "get", confirm_request: `GET ${url}`, http_data: "body" },
    {
      method: "patch",
      confirm_request: `PATCH ${url}`,
      http_data: "data",
      http_content_encoding: "deflate",
    },
    ...[
      "http://example.org",
      `${url}/../other`,
      `${url}/%2e%2e/other`,
      `${url}?id=1`,
      "https://u:p@example.org/",
    ].map((target) => ({ url: target, confirm_request: `POST ${target}` })),
  ])
    expect(await run(requestTool, { ...post, ...input })).toMatch(/^Error:/);
  for (const input of [
    { confirm_request: undefined },
    { method: "trace" },
    { http_data: "\0" },
    { http_data: "آ".repeat(32769) },
    { http_header_field: [{ name: "Host", value: "example.org" }] },
    ...["x\r\nHost: test", "x\\,hidden"].map((value) => ({
      http_header_field: [{ ...header, value }],
    })),
  ])
    await expect(run(requestTool, { ...post, ...input })).rejects.toThrow();
  await expect(run("fetch_from_router", post)).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});
const save = {
  url,
  method: "get",
  dst_path: "reports/current.bin",
  confirm_request: `GET ${url} file reports/current.bin`,
};
const transfer = JSON.stringify({
  status: "finished",
  code: 200,
  downloaded: 68,
  total: 68,
  duration: "00:00:01",
  data: "private",
  "http-headers": { "set-cookie": "private" },
});

test.each([fileTool, requestTool])(
  "%s keeps exact file size when a caller selects only downloaded KiB",
  async (name) => {
    const args = name === fileTool ? fileArgs : { ...save, as_value: true };
    command.mockResolvedValueOnce(transfer).mockResolvedValueOnce("70416");
    const result = await run(name, { ...args, proplist: ["downloaded"], without_paging: true });
    expect(JSON.parse(z.string().parse(result))).toEqual({ downloaded: 68, size_bytes: 70416 });
    const first = command.mock.calls[0]![0];
    expect(first).toContain("without-paging");
    expect(first).toContain(
      name === fileTool ? "proplist=downloaded,status " : "proplist=downloaded,status,code ",
    );
    expect(command.mock.calls[1]?.[0]).toContain("size=$bytes");
    expect(command).toHaveBeenCalledTimes(2);
  },
);

test.each([{ output: "file" }, { keep_result: true }, {}])(
  "saves HTTPS responses only after confirmed completion and checks exact bytes %j",
  async (options) => {
    command.mockResolvedValueOnce(transfer).mockResolvedValueOnce("70416");
    const reply = await run(requestTool, { ...save, ...options, as_value: true });
    expect(JSON.parse(z.string().parse(reply))).toEqual({
      status: "finished",
      code: 200,
      downloaded: 68,
      total: 68,
      duration: "00:00:01",
      size_bytes: 70416,
    });
    const [request, rename] = command.mock.calls.map(([c]) => c);
    expect(request).toContain("/file find where name=reports and (type=directory or type=disk)");
    expect(request).toContain("/file find where name=reports/current.bin");
    expect(request).toContain("http-max-redirect-count=0");
    expect(request).toContain("check-certificate=yes");
    const tmp = request!.match(/dst-path=(reports\/fetch-[a-f0-9-]+\.part) as-value/)![1]!;
    expect(request).toContain(`/file find where name=${tmp}`);
    if ("keep_result" in options) {
      expect(request).toContain("keep-result=yes");
      expect(request).not.toContain("output=");
    } else expect(request).toContain("output=file");
    expect(rename).toContain(`/file find where name=${tmp} and type!=directory and type!=disk`);
    expect(rename).toContain("[/file find where name=reports/current.bin]]=0");
    expect(rename).toContain("/file set numbers=$incoming name=reports/current.bin");
    expect(rename).toContain("name=reports/current.bin and size=$bytes");
    expect(rename).not.toContain("/tool fetch");
    expect(command).toHaveBeenCalledTimes(2);
  },
);

test("HTTPS file output binds the path and method to confirmation and rejects unsafe combinations", async () => {
  for (const extra of [
    { dst_path: "another.txt" },
    { confirm_request: `GET ${url}` },
    { method: "head", confirm_request: `HEAD ${url} file reports/current.bin` },
    { output: "none" },
    { keep_result: false },
    { keep_result: true, output: "file" },
    { dst_path: undefined, output: "file", confirm_request: `GET ${url}` },
    { dst_path: undefined, keep_result: true, confirm_request: `GET ${url}` },
  ])
    expect(await run(requestTool, { ...save, ...extra })).toMatch(/^Error:/);
  for (const dst_path of [
    "",
    "/report",
    "../path",
    "flash/a/../b",
    "flash/double//path",
    "a;b",
    "x$y",
    "file.",
    "flash/update.NPK",
    "flash/auto.rsc",
    "r.auto.rsc",
    "file.dpk",
    "file.fwf",
  ])
    await expect(run(requestTool, { ...save, dst_path })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
});

test.each([
  "occupied",
  "failure: private",
  JSON.stringify({ status: "downloading", code: 200 }),
  JSON.stringify({ status: "finished", code: 302 }),
  "{}",
])("failed transfer never renames or retries: %s", async (result) => {
  command.mockResolvedValueOnce(result);
  const response = await run(requestTool, save);
  expect(response).toMatch(/^Error:/);
  expect(response).not.toContain("private");
  expect(command).toHaveBeenCalledTimes(1);
});

test("failed rename reports a temporary filename without leaking a private URL or retrying", async () => {
  command.mockResolvedValueOnce(transfer).mockRejectedValueOnce(new Error("private"));
  const result = await run(requestTool, save);
  expect(result).toMatch(/^Error: .*fetch-[a-f0-9-]+\.part/);
  expect(result).not.toMatch(/private|reports|example\.org/);
  expect(command).toHaveBeenCalledTimes(2);
});

test("zero bytes is a valid file size. Non-file requests keep only public metadata", async () => {
  command
    .mockResolvedValueOnce(JSON.stringify({ status: "finished", code: 204, downloaded: 0 }))
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce(transfer);
  expect(await run(requestTool, save)).toContain("verified 0 bytes");
  const result = await run(requestTool, { ...post, as_value: true, keep_result: false });
  expect(result).not.toMatch(/private|http-headers|size_bytes/);
  expect(command.mock.calls[2]![0]).toContain("keep-result=no");
  expect(command.mock.calls[2]![0]).not.toMatch(/output=|dst-path=|\/file /);
});

test("fetch discovery routes explicit saves and advanced methods to the confirmed tool", async () => {
  const { cliToolForQuery } = await import("../src/core/tool-search");
  for (const suffix of [
    "dst-path=report.txt",
    "output=file",
    "keep-result=yes",
    "http-method=post",
    "certificate=client",
  ])
    expect(cliToolForQuery(`/tool/fetch url=https://example.org/data ${suffix}`)).toBe(requestTool);
  expect(cliToolForQuery("/tool fetch url=https://example.org/data")).toBe("fetch_from_router");
  expect(cliToolForQuery("/tool fetch url=https://example.org/data as-value once")).toBe(
    "fetch_from_router",
  );
  expect(cliToolForQuery("/tool fetch url=https://example.org/data as-value output=file")).toBe(
    requestTool,
  );
  for (const variant of [
    "mode=tftp ascii=yes",
    "url=sftp://192.0.2.1/data user=file",
    "mode=ftp dst-path=data",
    "upload=yes",
    "sftp-known-hosts-ignore=no",
  ])
    expect(cliToolForQuery(`/tool fetch ${variant}`)).toBe(fileTool);
});

test("fetch exposes the separate HTTPS binding for authenticated requests", async () => {
  const { bindings } = await import("../src/tools/operations/coverage");
  expect(bindings("/tool/fetch", [])).toContainEqual(
    expect.objectContaining({
      tool: fileTool,
      fields: expect.arrayContaining([
        "ascii",
        "upload",
        "sftp-known-hosts-ignore",
        "proplist",
        "without-paging",
      ]),
    }),
  );
  expect(bindings("/tool/fetch", [])).toContainEqual(
    expect.objectContaining({
      tool: "fetch_from_router",
      fields: expect.arrayContaining([
        "once",
        "as-value",
        "without-paging",
        "proplist",
        "check-certificate",
        "http-max-redirect-count",
      ]),
    }),
  );
  expect(bindings("/tool/fetch", [])).toContainEqual(
    expect.objectContaining({
      tool: requestTool,
      fields: expect.arrayContaining([
        "dst-path",
        "output",
        "keep-result",
        "as-value",
        "http-data",
        "http-content-encoding",
        "http-header-field",
        "certificate",
        "user",
        "password",
        "http-auth-scheme",
        "check-certificate",
        "http-max-redirect-count",
        "proplist",
        "without-paging",
      ]),
    }),
  );
});

test.each(["ping", "traceroute"])(
  "%s rejects invalid output options and short IPv6 probes",
  async (name) => {
    for (const options of [
      { proplist: [] },
      { proplist: [".id"] },
      { proplist: ["sent", "sent"] },
      { proplist: [name === "ping" ? "address" : "host"] },
      { src_address: "bad" },
      ...(name === "ping"
        ? [{ interval: "5001ms" }, { interval: "10.5ms" }]
        : [
            { duration: "0s" },
            { duration: "31s" },
            { timeout: "9ms" },
            { timeout: "3001ms" },
            { freeze_frame_interval: "19ms" },
            { freeze_frame_interval: "31s" },
          ]),
    ])
      await expect(run(name, { address: "127.0.0.1", ...options })).rejects.toThrow();
    expect(await run(name, { address: "fe80::1%ether1", size: 47 })).toContain("48 bytes");
    expect(command).not.toHaveBeenCalled();
  },
);

test("ARP and ND ping require an interface and accept a scoped destination", async () => {
  expect(await run("ping", { address: "192.0.2.1", arp_ping: true })).toContain("interface");
  expect(await run("ping", { address: "::1", nd_ping: true })).toContain("interface");
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("sent=1");
  await run("ping", { address: "::1%lo", nd_ping: true, count: 1 });
  expect(command.mock.calls[0]?.[0]).toContain("nd-ping=yes");
  expect(command.mock.calls[0]?.[0]).toContain("/ping ::1 count=1 nd-ping=yes interface=lo");
});

test("ping refuses conflicting selectors, missing scopes and incompatible probe families before sending", async () => {
  for (const input of [
    { address: "fe80::1" },
    { address: "FEBF::2@main" },
    { address: "192.0.2.2%lan", interface: "wan" },
    { address: "192.0.2.2@blue", vrf: "red" },
    { address: "192.0.2.2%lan%wan" },
    { address: "192.0.2.2@blue@blue" },
    { address: "192.0.2.2%@blue" },
    { address: "192.0.2.2@" },
    { address: "%lan" },
    { address: "2001:db8::1%lan", arp_ping: true },
    { address: "192.0.2.2%lan", nd_ping: true },
    { address: "02:aB:00:00:00:12%lan", arp_ping: true },
    { address: "fe80::1%lan", src_address: "192.0.2.2" },
    { address: "192.0.2.2@main", src_address: "::1" },
  ])
    expect(await run("ping", input)).toMatch(/^Error:/);
  expect(command).not.toHaveBeenCalled();
});

test("ping checks exact names in the probe command and keeps the original scoped label", async () => {
  const mac = "02:00:00:00:00:05";
  command
    .mockResolvedValueOnce('{"host":"02:00:00:00:00:05"}')
    .mockResolvedValueOnce("error: use the exact interface and VRF names");
  const address = `${mac}%guest LAN@blue`;
  expect(
    await run("ping", {
      address,
      interface: "guest LAN",
      vrf: "blue",
      count: 1,
      as_value: true,
      proplist: ["host"],
    }),
  ).toBe(`PING ${address}:\n\n{"host":"${mac}"}`);
  const sent = command.mock.calls[0][0];
  expect(sent).toContain('/interface find where name="guest LAN"');
  expect(sent).toContain('/ip vrf find where name="blue"');
  expect(sent).toContain(
    `[/ping ${mac} count=1 vrf=blue interface="guest LAN" proplist=host as-value]`,
  );
  expect(await run("ping", { address: "192.0.2.2@bl%guest" })).toContain("Failed to ping");
  expect(command).toHaveBeenCalledTimes(2);
});

test("ping keeps subsecond times and projects only requested fields on single and multiple replies", async () => {
  const options = {
    address: "::1",
    interval: "00:00:00.015",
    proplist: ["seq", "time"],
    as_value: true,
    without_paging: true,
  };
  const first = { seq: 0, time: "00:00:00.000225" };
  command
    .mockResolvedValueOnce(JSON.stringify({ ".id": "*0", host: "::1", ...first }))
    .mockResolvedValueOnce(JSON.stringify([first, { seq: 1, status: "timeout" }]));
  expect(await run("ping", { ...options, count: 1 })).toBe(`PING ::1:\n\n${JSON.stringify(first)}`);
  const sent = command.mock.calls[0]?.[0];
  expect(sent).toContain(
    "[/ping ::1 count=1 interval=15ms proplist=seq,time without-paging as-value]",
  );
  expect(sent).toContain("[:tostr $row]");
  expect(sent).toContain("[:tostr $v]");
  expect(await run("ping", { ...options, count: 2 })).toBe(
    `PING ::1:\n\n${JSON.stringify([first, { seq: 1 }])}`,
  );
});

test("status-only replies can have no status while malformed JSON fails closed", async () => {
  const args = { address: "127.0.0.1", proplist: ["status"], as_value: true };
  command
    .mockResolvedValueOnce('[{".id":"*0"},{".id":"*1"}]')
    .mockResolvedValueOnce("truncated")
    .mockResolvedValueOnce("42");
  expect(await run("ping", args)).toBe("PING 127.0.0.1:\n\n[{},{}]");
  expect(await run("ping", args)).toMatch(/^Error: Invalid ping JSON/);
  expect(await run("traceroute", args)).toMatch(/^Error: Invalid traceroute JSON/);
  expect(command).toHaveBeenCalledTimes(3);
});

test("traceroute stops by count or duration and preserves native hop lists and zero loss", async () => {
  command
    .mockResolvedValueOnce('{"address":["::1"],"sent":2,"loss":0,".id":"*1"}')
    .mockResolvedValueOnce("ADDRESS SENT")
    .mockResolvedValueOnce("ok");
  const args = {
    address: "::1",
    duration: "2s",
    freeze_frame_interval: "200ms",
    timeout: "10ms",
    without_paging: true,
  };
  expect(await run("traceroute", { ...args, proplist: ["address", "loss"], as_value: true })).toBe(
    'TRACEROUTE ::1:\n\n{"address":["::1"],"loss":0}',
  );
  expect(command.mock.calls[0]?.[0]).toContain(
    "[/tool traceroute ::1 duration=2s freeze-frame-interval=200ms timeout=10ms proplist=address,loss without-paging as-value]",
  );
  await run("traceroute", { ...args, count: 2, proplist: ["address", "sent"] });
  expect(command.mock.calls[1]?.[0]).toBe(
    "/tool traceroute ::1 count=2 duration=2s freeze-frame-interval=200ms timeout=10ms proplist=address,sent without-paging",
  );
  await run("traceroute", { address: "::1" });
  expect(command.mock.calls[2]?.[0]).toBe("/tool traceroute ::1 count=3");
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

test("Netwatch checks saved up/down scripts on create and compares every hook", async () => {
  const args = { host: "127.0.0.1", up_script: "notify", down_script: "notify", disabled: true };
  expect(await run("add_netwatch", args)).toContain("confirm_scripts");
  expect(command).not.toHaveBeenCalled();
  command
    .mockResolvedValueOnce("*3")
    .mockResolvedValueOnce("read;test")
    .mockResolvedValueOnce("*B")
    .mockResolvedValueOnce("*B status=unknown")
    .mockResolvedValueOnce("false");
  expect(await run("add_netwatch", { ...args, confirm_scripts: true })).toContain("unconfirmed");
  expect(command.mock.calls.filter(([cmd]) => cmd.includes("script find"))).toHaveLength(1);
  const check = command.mock.lastCall![0];
  expect(check).toContain("value-name=up-script");
  expect(check).toContain("value-name=down-script");
});
test("Netwatch request paths are redacted in audit arguments and command traces", async () => {
  const { auditArguments, redact, redactAuditText } = await import("../src/observability/event");
  const http_path = "/ready?token=private-value";
  expect(
    redactAuditText(`/tool netwatch print count-only where http-path="${http_path}"`),
  ).not.toContain("private-value");
  expect(JSON.stringify(redact({ properties: { "http-path": http_path } }))).not.toContain(
    "private-value",
  );
  for (const name of ["add_netwatch", "update_netwatch"]) {
    expect(JSON.stringify(auditArguments(name, { http_path }, false))).not.toContain(
      "private-value",
    );
    expect(
      JSON.stringify(auditArguments("invoke_tool", { name, arguments: { http_path } }, false)),
    ).not.toContain("private-value");
  }
});

import { auditArguments } from "../src/observability/event";
import { generateKeyPairSync, X509Certificate } from "node:crypto";
import { rootCertificates } from "node:tls";
import { redactSecrets } from "../src/utils/redact-secrets";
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
function publicRows(value: unknown) {
  if (typeof value !== "string") throw new TypeError("Expected JSON text");
  return JSON.parse(value);
}

const trustTool = "configure_builtin_trust_store";
const settings = (current: string, defaults = ["fetch", "dns"]) =>
  JSON.stringify({ "builtin-trust-store": current, "current-defaults": defaults });
test("explicit scopes omit defaults until returning to default mode on CHR", async () => {
  const explicit = JSON.stringify({ "builtin-trust-store": "dns,www" });
  const input = { builtin_trust_store: "default" };
  command.mockResolvedValueOnce(explicit);
  const { confirm_target } = publicRows(await run(trustTool, input));
  for (const ok of [false, true]) {
    command
      .mockResolvedValueOnce(explicit)
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce(
        ok ? settings("default") : JSON.stringify({ "builtin-trust-store": "default" }),
      );
    expect(await run(trustTool, { ...input, confirm_target })).toContain(
      ok ? "verified" : "unconfirmed",
    );
  }
});

test("built-in trust changes bind the device, current defaults and complete service list", async () => {
  const input = { builtin_trust_store: ["www", "dns"] };
  for (const value of [[], ["dns", "dns"], ["all", "dns"], "other", "dns;other"])
    await expect(run(trustTool, { builtin_trust_store: value })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce(settings("default"));
  const preview = publicRows(await run(trustTool, input));
  expect(preview).toMatchObject({ current: "default", defaults: "dns,fetch", proposed: "dns,www" });
  const submit = (extra = {}) =>
    run(trustTool, { ...input, confirm_target: preview.confirm_target, ...extra });
  command
    .mockResolvedValueOnce(settings("fetch"))
    .mockResolvedValueOnce(settings("default", ["fetch"]))
    .mockResolvedValueOnce(settings("default"));
  expect(await submit()).toContain("Preview again");
  expect(await submit()).toContain("Preview again");
  expect(await submit({ builtin_trust_store: "all" })).toContain("Preview again");
  expect(command.mock.calls.every(([c]) => c.includes("settings print"))).toBe(true);
  command
    .mockClear()
    .mockResolvedValueOnce(settings("default", ["dns", "fetch"]))
    .mockResolvedValueOnce("")
    .mockResolvedValueOnce(settings("www,dns"));
  expect(await submit()).toContain("verified");
  expect(command.mock.calls[1]?.[0]).toBe("/certificate settings set builtin-trust-store=dns,www");
  expect(command).toHaveBeenCalledTimes(3);
});
test.each(["default", "all", "untrusted", "fetch"])(
  "built-in scope %s fails closed on unsupported or unconfirmed writes",
  async (value) => {
    const input = { builtin_trust_store: value };
    command.mockResolvedValueOnce("{}");
    expect(await run(trustTool, input)).toContain("Cannot verify");
    command.mockResolvedValueOnce(settings("dns"));
    const { confirm_target } = publicRows(await run(trustTool, input));
    for (const failure of ["timeout", "mismatch", "ok"]) {
      command.mockClear().mockResolvedValueOnce(settings("dns"));
      if (failure === "timeout") command.mockRejectedValueOnce(new Error("timeout"));
      else
        command
          .mockResolvedValueOnce("")
          .mockResolvedValueOnce(settings(failure === "ok" ? value : "www"));
      expect(await run(trustTool, { ...input, confirm_target })).toContain(
        failure === "ok" ? "verified" : "unconfirmed",
      );
      expect(command.mock.calls.filter(([c]) => c.includes("settings set"))).toHaveLength(1);
    }
  },
);
test("public PEM remains the default and refuses overwrite on the router", async () => {
  for (const value of ["0", "sent", "1"]) command.mockResolvedValueOnce(value);
  expect(await run("export_certificate", { name: "site CA", file_name: "site" })).toContain(
    "site.crt",
  );
  const script = command.mock.calls[1]![0];
  expect(script).toContain('/certificate find where name="site CA" and fingerprint~');
  expect(script).toContain("/file find where name=site.crt");
  expect(script).toContain("/certificate export-certificate numbers=$cert type=pem file-name=site");
  expect(script).not.toMatch(/export-passphrase|!private-key/);
  expect(command.mock.calls[2]?.[0]).toBe("/file print count-only where name=site.crt");
});

test("PKCS#12 selects public-only certificates, checks the .p12 path and never retries", async () => {
  const input = { name: "site", file_name: "site", type: "pkcs12" };
  for (const status of ["blocked", "timeout", "sent"]) {
    command.mockReset().mockResolvedValueOnce("0").mockResolvedValueOnce(status);
    if (status === "sent") command.mockResolvedValueOnce("1");
    const result = await run("export_certificate", input);
    const script = command.mock.calls[1]![0];
    expect(script).toContain("and !private-key]");
    expect(script).toContain("/file find where name=site.p12");
    expect(script).toContain("type=pkcs12 file-name=site");
    expect(script).not.toContain("export-passphrase");
    expect(result).toContain(status === "sent" ? "site.p12" : "Error:");
    expect(command).toHaveBeenCalledTimes(status === "sent" ? 3 : 2);
  }
  await expect(run("export_certificate", { ...input, type: "der" })).rejects.toThrow();
});
test("refuses path traversal and existing files", async () => {
  await expect(run("export_certificate", { name: "site", file_name: "../x" })).rejects.toThrow();
  command.mockResolvedValueOnce("1");
  expect(await run("export_certificate", { name: "site", file_name: "site" })).toContain("Error:");
  expect(command).toHaveBeenCalledTimes(1);
});

test.each([
  [
    { action: "acme", name: "vpn", domain: "vpn.example.org" },
    "acme vpn vpn.example.org",
    ["0"],
    "add-acme name=vpn domain-names=vpn.example.org",
  ],
  [
    {
      action: "scep",
      name: "vpn",
      template: "test",
      url: "https://ca.example.org/scep",
      challenge_password: "private",
    },
    "scep vpn ca.example.org",
    ["0", "1"],
    "add-scep name=vpn template=test",
  ],
  [
    { action: "create", template: "test", key_passphrase: "private-123456" },
    "create test",
    ["1", "0", "0"],
    "create-certificate-request template=test",
  ],
  [
    { action: "sign", file: "req.csr", ca: "root", days: 90, subject_verified: true },
    "sign root req.csr",
    ["1", "1"],
    "sign-certificate-request ca=root file-name=req.csr days-valid=90 digest-algorithm=sha256",
  ],
  [
    { action: "grant", id: "*A", fingerprint: "a".repeat(64) },
    `grant *A ${"a".repeat(64)}`,
    ["1"],
    "scep-server requests grant numbers=*A",
  ],
] as const)(
  "certificate operation %j checks target before any action",
  async (request, confirm_target, checks, expected) => {
    expect(
      await run("request_certificate_operation", { request, confirm_target: "other" }),
    ).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    for (const reply of checks) command.mockResolvedValueOnce(reply);
    command.mockResolvedValueOnce("private");
    const result = await run("request_certificate_operation", { request, confirm_target });
    expect(result).toContain("submitted");
    expect(result).not.toContain("private");
    expect(command.mock.calls.at(-1)?.[0]).toContain(`/certificate ${expected}`);
  },
);
test("SCEP grants stop on a changed fingerprint", async () => {
  const fingerprint = "a".repeat(64);
  command.mockResolvedValueOnce("0");
  expect(
    await run("request_certificate_operation", {
      request: { action: "grant", id: "*1", fingerprint },
      confirm_target: `grant *1 ${fingerprint}`,
    }),
  ).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
});

test.each(["card-verify", "card-reinstall"])(
  "card operation %s never retries or echoes a PIN",
  async (action) => {
    const request =
      action === "card-verify"
        ? { action, pin_secret: "1234" }
        : { action, pin_secret: "1234", recovery_verified: true };
    command.mockRejectedValueOnce(new Error("pin=1234"));
    const result = await run("manage_local_certificate_access", {
      request,
      confirm_action: action,
    });
    expect(result).toMatch(/^Error/);
    expect(result).not.toContain("1234");
    expect(command).toHaveBeenCalledTimes(1);
    const { auditArguments } = await import("../src/observability/event");
    expect(
      JSON.stringify(auditArguments("manage_local_certificate_access", { request }, false)),
    ).not.toContain("1234");
  },
);
test("SCEP challenge returns only a local issuance acknowledgement", async () => {
  const input = { request: { action: "scep-otp", minutes: 5 }, confirm_action: "scep-otp" };
  command.mockResolvedValueOnce("true").mockResolvedValueOnce("private");
  expect(await run("manage_local_certificate_access", input)).toContain("generated");
  expect(command.mock.calls[0]?.[0]).toContain("otp generate minutes-valid=5");
  expect(command.mock.calls[0]?.[0]).toContain("as-string");
  expect(await run("manage_local_certificate_access", input)).toMatch(/^Error/);
});
test("installed public details keep stable IDs across reordering and exact lookup", async () => {
  const rows = [
    { ".id": "*A", name: "site CA", "private-key": "hidden", passphrase: "hidden" },
    { ".id": "*B", name: "other" },
  ];
  for (const values of [rows, [...rows].reverse(), [rows[0]]])
    command.mockResolvedValueOnce(JSON.stringify(values));
  for (const name of ["list_certificates", "list_certificates", "get_certificate"]) {
    const result = await run(name, { name: "site CA" });
    expect(publicRows(result).find((row: { name: string }) => row.name === "site CA")).toEqual({
      ".id": "*A",
      name: "site CA",
    });
  }
  expect(command.mock.calls[2]?.[0]).toContain('where name="site CA"');
});
test("trust settings and filtered built-ins expose only public fields and distinguish missing menus", async () => {
  command
    .mockResolvedValueOnce('{"crl-use":false,"current-defaults":["dns"],"secret":"hidden"}')
    .mockResolvedValueOnce('[{"common-name":"site CA","private-key":"hidden"}]')
    .mockResolvedValueOnce("[]")
    .mockRejectedValueOnce(new Error("bad command name builtin"));
  expect(publicRows(await run("get_certificate_settings"))).toEqual({
    "crl-use": false,
    "current-defaults": ["dns"],
  });
  expect(publicRows(await run("list_builtin_certificates", { name_filter: "site CA" }))).toEqual([
    { "common-name": "site CA" },
  ]);
  expect(command.mock.calls[1]?.[0]).toContain('where common-name~"site CA"');
  expect(await run("list_builtin_certificates")).toMatch(/^No matching/);
  expect(await run("list_builtin_certificates")).toContain("unsupported");
});
const importInput = { file_name: "ca.crt", passphrase: 'not "public" secret' };
test.each([true, false])("sets trusted=%s on import and verifies by new ID", async (trusted) => {
  command
    .mockResolvedValueOnce(`(evl /certificate/importfile-name=probe.crt;trusted=${trusted})`)
    .mockResolvedValueOnce('[{".id":"*C","name":"old"}]')
    .mockResolvedValueOnce("certificates-imported: 1\nsecret")
    .mockResolvedValueOnce(
      JSON.stringify([
        { ".id": "*F", trusted },
        { ".id": "*C", trusted: !trusted },
      ]),
    );
  const result = await run("import_certificate", { ...importInput, trusted });
  expect(result).toContain("verified");
  expect(result).toContain("*F");
  expect(result).not.toContain("secret");
  expect(command.mock.calls[0]?.[0]).not.toContain("secret");
  const cmd = command.mock.calls[2]![0];
  expect(cmd).toContain(`trusted=${trusted ? "yes" : "no"}`);
  expect(redactSecrets(cmd)).not.toContain("secret");
  expect(command).toHaveBeenCalledTimes(4);
});
test.each(["(evl bad parameter trusted (line 1 column 10))", "", "failure: denied"])(
  "refuses unsupported or inconclusive import before mutation: %s",
  async (reply) => {
    command.mockResolvedValueOnce(reply);
    expect(await run("import_certificate", { ...importInput, trusted: false })).toContain(
      "Nothing imported",
    );
    expect(command).toHaveBeenCalledTimes(1);
    expect(command.mock.calls[0]?.[0]).toMatch(/^:put \[:parse/);
  },
);
test("omitted trust preserves default and never echoes import errors", async () => {
  command.mockResolvedValueOnce("failure: secret");
  expect(await run("import_certificate", importInput)).not.toContain("secret");
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0]?.[0]).not.toContain("trusted=");
});
test("old matching IDs cannot mask new trust mismatch", async () => {
  command
    .mockResolvedValueOnce("(evl /certificate/importfile-name=probe.crt;trusted=false)")
    .mockResolvedValueOnce('[{".id":"*C"}]')
    .mockResolvedValueOnce("certificates-imported: 1")
    .mockResolvedValueOnce('[{".id":"*C","trusted":false},{".id":"*D","trusted":true}]');
  expect(await run("import_certificate", { ...importInput, trusted: false })).toContain(
    "could not verify",
  );
});
const pem = "-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----";
const passphrase = "fixture-only";
const testKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
  .privateKey.export({
    type: "pkcs8",
    format: "pem",
    cipher: "aes-256-cbc",
    passphrase,
  })
  .toString()
  .trim();
const publicPem = rootCertificates[0]!.trim();
const pair = [publicPem, testKey].join("\r\n\r\n");
const stats = {
  "certificates-imported": 1,
  "private-keys-imported": 1,
  "files-imported": 1,
  "decryption-failures": 0,
  "keys-with-no-certificate": 0,
};

test("pair order, key, passphrase and certificate-only boundaries are checked locally", async () => {
  for (const text of [
    [testKey, publicPem],
    [publicPem, publicPem],
    [pair, testKey],
  ].map((x) => x.join("\n")))
    await expect(run("import_certificate", { pem: text })).rejects.toThrow();
  await expect(run("create_certificate", { name: "public", pem: pair })).rejects.toThrow();
  expect(await run("import_certificate", { pem: pair, passphrase })).toContain("does not match");
  expect(await run("import_certificate", { pem: pair, passphrase: "wrong" })).toContain(
    "Nothing imported",
  );
  expect(command).not.toHaveBeenCalled();
});

test("paired import checks the key flag and fingerprint of the new ID and hides secrets", async () => {
  const fingerprint = new X509Certificate(publicPem).fingerprint256
    .replaceAll(":", "")
    .toLowerCase();
  const match = vi.spyOn(X509Certificate.prototype, "checkPrivateKey").mockReturnValue(true);
  try {
    for (const mismatch of [{ fingerprint: "unknown" }, { "private-key": false }, {}]) {
      command
        .mockReset()
        .mockResolvedValueOnce(
          "(evl /certificate/importas-value=true;no-key-export=true;pem=probe;trusted=false)",
        )
        .mockResolvedValueOnce("[]")
        .mockResolvedValueOnce(JSON.stringify({ ...stats, extra: passphrase }))
        .mockResolvedValueOnce(
          JSON.stringify([
            { ".id": "*F", trusted: false, "private-key": true, fingerprint, ...mismatch },
          ]),
        );
      const input = { pem: pair, passphrase, as_value: true };
      const response = await run("import_certificate", input);
      if (Object.keys(mismatch).length) expect(response).toContain("could not verify");
      else expect(publicRows(response)).toEqual(stats);
      const cmd = command.mock.calls[2]![0];
      expect(cmd).toContain("trusted=no no-key-export=yes as-value");
      expect(cmd).toContain("BEGIN ENCRYPTED PRIVATE KEY");
      for (const value of [
        response,
        command.mock.calls[0]![0],
        redactSecrets(cmd),
        JSON.stringify(auditArguments("import_certificate", input, false)),
      ]) {
        expect(value).not.toContain(testKey.split("\n")[1]!);
        expect(value).not.toContain(passphrase);
      }
    }
    const probe = "(evl /certificate/importno-key-export=true;pem=probe;trusted=false)";
    command
      .mockReset()
      .mockResolvedValueOnce(probe)
      .mockResolvedValueOnce(JSON.stringify([{ ".id": "*1", fingerprint }]));
    expect(await run("import_certificate", { pem: pair, passphrase })).toContain(
      "already installed",
    );
    expect(command).toHaveBeenCalledTimes(2);
    command
      .mockReset()
      .mockResolvedValueOnce(probe)
      .mockResolvedValueOnce("[]")
      .mockResolvedValueOnce("certificates-imported: 1\nprivate-keys-imported: 0");
    expect(await run("import_certificate", { pem: pair, passphrase })).toContain("incomplete");
    expect(command).toHaveBeenCalledTimes(3);
  } finally {
    match.mockRestore();
  }
});

test("as-value requires parser support and returns only valid counters", async () => {
  const args = { file_name: "site.crt", as_value: true };
  command.mockResolvedValueOnce("(evl /certificate/importfile-name=probe.crt)");
  expect(await run("import_certificate", args)).toContain("Nothing imported");
  expect(command).toHaveBeenCalledTimes(1);
  for (const result of [
    "{}",
    JSON.stringify({ ...stats, "decryption-failures": 1 }),
    JSON.stringify({ ...stats, "private-keys-imported": -1 }),
  ]) {
    command
      .mockReset()
      .mockResolvedValueOnce("(evl /certificate/importas-value=true;file-name=probe.crt)")
      .mockResolvedValueOnce(result);
    expect(await run("import_certificate", args)).toMatch(/unconfirmed|Failed/);
    expect(command).toHaveBeenCalledTimes(2);
  }
});

test("set pem is a silent no-op on CHR. Direct callers to supported tools without writing", async () => {
  for (const [name, input] of [
    ["describe_routeros_fields", { menu: "/certificate", operation: "set", field: "pem" }],
    [
      "edit_routeros_item",
      { menu: "/certificate", id: "*1", confirm_target: "/certificate *1", properties: { pem } },
    ],
  ] as const) {
    const result = await run(name, input);
    expect(result).toContain("create_certificate");
    expect(result).toContain("import_certificate");
  }
  expect(command).not.toHaveBeenCalled();
});

test("PEM capability checks use a placeholder and reject ambiguous input before import", async () => {
  const name = "import_certificate";
  for (const args of [{}, { file_name: "ca.crt", pem }])
    expect(await run(name, args)).toMatch(/^Error:/);
  await expect(run(name, { pem: "malformed" })).rejects.toThrow();
  for (const trust_store of [["fetch", "all"], ["fetch", "fetch"], "unknown"])
    await expect(run(name, { pem, trust_store })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("(evl bad parameter pem (line 1 column 30) /certificate/import)");
  expect(await run(name, { pem })).toContain("Nothing imported");
  expect(command).toHaveBeenCalledTimes(1);
  expect(command.mock.calls[0]?.[0]).toContain("pem=probe");
  expect(command.mock.calls[0]?.[0]).not.toContain("QUJD");
});
test("inline import verifies scoped trust independent of service order, without echoing PEM or passphrase", async () => {
  const args = {
    pem,
    passphrase: "hidden",
    trust_store: ["www", "fetch"],
    trusted: false,
    no_key_export: true,
  };
  for (const services of ["fetch,www", "all"]) {
    command
      .mockReset()
      .mockResolvedValueOnce(
        "(evl /certificate/importpem=probe;no-key-export=true;trust-store=www;fetch;trusted=false)",
      )
      .mockResolvedValueOnce("[]")
      .mockResolvedValueOnce("certificates-imported: 1")
      .mockResolvedValueOnce(
        JSON.stringify([{ ".id": "*A", trusted: false, "trust-store": services }]),
      );
    const result = await run("import_certificate", args);
    expect(result).toContain(services === "all" ? "could not verify" : "verified");
    expect(command.mock.calls[0]?.[0]).not.toMatch(/hidden|QUJD/);
    const cmd = command.mock.calls[2]![0];
    expect(cmd).toContain("trusted=no trust-store=www,fetch no-key-export=yes");
    expect(cmd).not.toContain("file-name");
    expect(cmd).toContain("QUJD");
    expect(redactSecrets(cmd)).not.toMatch(/hidden|QUJD/);
  }
});
test("an unsupported export restriction or empty import never reports success", async () => {
  command
    .mockResolvedValueOnce("(evl /certificate/importfile-name=probe.crt)")
    .mockResolvedValueOnce("certificates-imported: 0\nprivate-keys-imported: 0")
    .mockResolvedValueOnce("certificates-imported: 1\nkeys-with-no-certificate: 1");
  expect(await run("import_certificate", { ...importInput, no_key_export: true })).toContain(
    "Nothing imported",
  );
  expect(await run("import_certificate", importInput)).toContain("did not import");
  expect(await run("import_certificate", importInput)).toContain("Failed to import");
});
function templateRow(fields: Record<string, string> = {}) {
  const keys = [
    ".id",
    "name",
    "common-name",
    "organization",
    "unit",
    "locality",
    "state",
    "country",
    "key-size",
    "days-valid",
    "key-usage",
    "digest-algorithm",
    "subject-alt-name",
    "trust-store",
    "trusted",
    "private-key",
    "serial-number",
    "fingerprint",
  ];
  const row: Record<string, string> = {
    ".id": "*C",
    name: "copy",
    "common-name": "lab.test",
    "days-valid": "17",
    "key-size": "prime256v1",
    "trust-store": "www,fetch",
    "private-key": "false",
    ...fields,
  };
  return keys
    .map((k) => row[k] ?? "")
    .map((v) => `${Buffer.byteLength(v)}:${v},`)
    .join("\r\n");
}
test("certificate copies preserve validity and key settings, check a new ID and never inherit a private key", async () => {
  const input = { name: "copy", copy_from: "*B" };
  const source = templateRow({
    ".id": "*B",
    name: "base",
    "private-key": "true",
    fingerprint: "abc",
  });
  command
    .mockResolvedValueOnce(source)
    .mockResolvedValueOnce("*C")
    .mockResolvedValueOnce(templateRow());
  const result = await run("create_certificate", input);
  expect(result).toContain("created successfully");
  expect(result).not.toContain("abc");
  expect(command.mock.calls[1]?.[0]).toBe(":put [/certificate add name=copy copy-from=*B]");
  expect(command.mock.calls[2]?.[0]).toContain("where .id=*C");
  for (const fields of [
    { ".id": "*D" },
    { "days-valid": "365" },
    { "key-size": "2048" },
    { "private-key": "true" },
    { "serial-number": "123" },
    { "trust-store": "all" },
  ] as Record<string, string>[]) {
    command
      .mockResolvedValueOnce(source)
      .mockResolvedValueOnce("*C")
      .mockResolvedValueOnce(templateRow(fields));
    expect(await run("create_certificate", input)).toContain("unconfirmed");
  }
  command
    .mockResolvedValueOnce(source)
    .mockResolvedValueOnce("*C")
    .mockResolvedValueOnce(templateRow());
  expect(
    await run("create_certificate", { ...input, subject_alt_name: "DNS:other.test" }),
  ).toContain("unconfirmed");
});
test("certificate creation requires a template subject or an exact existing source", async () => {
  await expect(run("create_certificate", { name: "name", copy_from: "*1;bad" })).rejects.toThrow();
  expect(await run("create_certificate", { name: "name" })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce(templateRow({ ".id": "*D" }));
  expect(await run("create_certificate", { name: "name", copy_from: "*B" })).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(1);
  command
    .mockResolvedValueOnce("*C")
    .mockResolvedValueOnce(templateRow({ "days-valid": "365", "key-size": "2048" }));
  expect(
    await run("create_certificate", { name: "copy", common_name: "lab.test", trusted: false }),
  ).toContain("trust was not verified");
  expect(command.mock.calls[1]?.[0]).toContain("key-size=2048 days-valid=365 trusted=no");
});
test("certificate add probes inline PEM support before transmitting one public certificate", async () => {
  const input = { name: "copy", pem: rootCertificates[0]! };
  const fingerprint = new X509Certificate(input.pem).fingerprint256
    .replaceAll(":", "")
    .toLowerCase();
  const probe = "(evl /certificate/addpem=probe;trusted=false)";
  await expect(
    run("create_certificate", {
      name: "copy",
      pem: "-----BEGIN PRIVATE KEY-----\nQUJD\n-----END PRIVATE KEY-----",
    }),
  ).rejects.toThrow();
  for (const extra of [{ copy_from: "*1" }, { days_valid: 30 }, { common_name: "bad" }, { pem }])
    expect(await run("create_certificate", { ...input, ...extra })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  command.mockResolvedValueOnce("(evl bad parameter pem (line 1 column 27) /certificate/add)");
  expect(await run("create_certificate", input)).toContain("No certificate added");
  expect(command.mock.calls[0]?.[0]).not.toContain("BEGIN");
  command.mockResolvedValueOnce(probe).mockResolvedValueOnce("1");
  expect(await run("create_certificate", input)).toContain("new certificate fingerprint");
  expect(command).toHaveBeenCalledTimes(3);
  for (const fields of [
    { trusted: "false", fingerprint },
    { trusted: "true", fingerprint },
    { trusted: "false", fingerprint: "bad" },
  ]) {
    command.mockClear();
    command
      .mockResolvedValueOnce(probe)
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("*C")
      .mockResolvedValueOnce(templateRow(fields));
    const result = await run("create_certificate", input);
    expect(result).not.toContain("BEGIN");
    expect(typeof result === "string" && result.includes("created successfully")).toBe(
      fields.trusted === "false" && fields.fingerprint === fingerprint,
    );
    expect(command.mock.calls[2]?.[0]).toContain("trusted=no");
    expect(redactSecrets(command.mock.calls[2]![0])).not.toContain("BEGIN");
  }
});
test("elliptic curve templates and signing use separate template and output names", async () => {
  const args = {
    name: "root",
    common_name: "root.invalid",
    key_size: "secp256r1",
    digest_algorithm: "sha384",
    trust_store: ["fetch", "www"],
  };
  await expect(run("create_certificate", { ...args, key_size: 3072 })).rejects.toThrow();
  command.mockResolvedValueOnce("*C").mockResolvedValueOnce(
    templateRow({
      name: "root",
      "common-name": "root.invalid",
      "digest-algorithm": "sha384",
      "days-valid": "365",
    }),
  );
  expect(await run("create_certificate", args)).toContain("created successfully");
  expect(command.mock.calls[0]?.[0]).toContain(
    "key-size=prime256v1 digest-algorithm=sha384 trust-store=fetch,www",
  );
  command.mockResolvedValueOnce("1").mockResolvedValueOnce("progress: done");
  await run("sign_certificate", {
    name: "root",
    signed_name: "root-ca",
    ca_crl_host: ["192.0.2.1", "ca.example.org"],
    ca_on_smart_card: false,
  });
  expect(command.mock.calls.at(-1)?.[0]).toBe(
    "/certificate sign root name=root-ca ca-crl-host=192.0.2.1,ca.example.org ca-on-smart-card=no",
  );
});
test.each([
  [
    {
      action: "acme",
      name: "vpn",
      domain: "site.test,*.lab.test",
      directory_url: "https://ca.test/dir",
      eab_kid: "tenant",
      eab_key_b64: "YWJjZA",
    },
    "acme vpn site.test,*.lab.test https://ca.test/dir",
    ["0"],
    "eab-kid=tenant eab-key-b64=YWJjZA",
  ],
  [
    {
      action: "scep",
      name: "vpn",
      template: "lab",
      url: "https://ca.test/scep",
      ca_identity: "org",
      on_smart_card: false,
      refresh: true,
    },
    "scep vpn ca.test",
    ["0", "1"],
    "ca-identity=org on-smart-card=no refresh=yes",
  ],
  [
    {
      action: "create",
      template: "server",
      key_passphrase: "private-123456",
      challenge_passphrase: "hidden",
    },
    "create server",
    ["1", "0", "0"],
    "challenge-passphrase=hidden",
  ],
  [
    {
      action: "sign",
      ca: "local",
      file: "signed.csr",
      subject_verified: true,
      days: 10,
      digest_algorithm: "sha512",
    },
    "sign local signed.csr",
    ["1", "1"],
    "digest-algorithm=sha512",
  ],
] as const)(
  "enrollment %j carries explicit options without returning credentials",
  async (request, confirm_target, checks, part) => {
    for (const reply of checks) command.mockResolvedValueOnce(reply);
    command.mockResolvedValueOnce("submitted");
    expect(await run("request_certificate_operation", { request, confirm_target })).toContain(
      "submitted",
    );
    const cmd = command.mock.calls.at(-1)![0];
    expect(cmd).toContain(part);
    expect(redactSecrets(cmd)).not.toMatch(/tenant|YWJjZA|private-123456|hidden/);
  },
);

test("public export and private backup have separate risks and CLI field bindings", async () => {
  const { bindings } = await import("../src/tools/operations/coverage");
  const { cliToolForQuery } = await import("../src/core/tool-search");
  const { riskOf } = await import("../src/observability/event");
  const path = "/certificate/export-certificate";
  expect(cliToolForQuery(path)).toBe("export_certificate");
  expect(cliToolForQuery(`${path} export-passphrase=example`)).toBe("backup_certificate");
  expect(bindings(path, [])).toContainEqual(
    expect.objectContaining({
      tool: "backup_certificate",
      fields: ["numbers", "file-name", "type", "export-passphrase"],
    }),
  );
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === "backup_certificate")!;
  expect(riskOf(tool.annotations!)).toBe("DANGEROUS");
});

test.each(["pem", "pkcs12"])(
  "certificate backup %s checks identity, uses an env secret and never replays the write",
  async (type) => {
    const { MikrotikConfigSchema } = await import("../src/config");
    const { getConfig, setConfig } = await import("../src/core/runtime");
    const original = getConfig();
    const env = "MIKROTIK_CERT_EXPORT_PASSPHRASE_TEST",
      secret = 'test "phrase$\\; secure';
    const request = { id: "*A", file_name: "fixture", type, export_passphrase_ref: `env:${env}` };
    const row = JSON.stringify([{ ".id": "*A", name: "lab", fingerprint: "ab".repeat(32) }]);
    try {
      setConfig(
        MikrotikConfigSchema.parse({
          devices: { test: { host: "192.0.2.1" } },
          defaultDevice: "test",
        }),
      );
      vi.stubEnv(env, secret);
      for (const bad of [
        { id: "*A;*B" },
        { file_name: "../x" },
        { export_passphrase_ref: "env:PATH" },
        { export_passphrase_ref: secret },
      ])
        await expect(run("backup_certificate", { ...request, ...bad })).rejects.toThrow();
      expect(command).not.toHaveBeenCalled();
      command.mockResolvedValueOnce(row).mockResolvedValueOnce("true");
      const { confirm_target, files } = publicRows(await run("backup_certificate", request));
      expect(files).toEqual(type === "pem" ? ["fixture.crt", "fixture.key"] : ["fixture.p12"]);
      expect(confirm_target).toContain("ab".repeat(32));
      expect(confirm_target).not.toContain(secret);
      const execute = () => run("backup_certificate", { ...request, confirm_target });
      command.mockClear().mockResolvedValueOnce(row.replace("abab", "1234"));
      expect(await execute()).toContain("changed");
      expect(command).toHaveBeenCalledOnce();
      command.mockClear().mockResolvedValueOnce(row).mockResolvedValueOnce("false");
      expect(await execute()).toContain("unused");
      expect(command).toHaveBeenCalledTimes(2);
      vi.stubEnv(env, "short");
      command.mockClear().mockResolvedValueOnce(row).mockResolvedValueOnce("true");
      expect(await execute()).toMatch(/^Error/);
      expect(command).toHaveBeenCalledTimes(2);
      vi.stubEnv(env, secret);
      for (const scenario of ["timeout", "blocked", "bad-check", "verified"]) {
        command.mockReset().mockResolvedValueOnce(row).mockResolvedValueOnce("true");
        if (scenario === "timeout") command.mockRejectedValueOnce(new Error(secret));
        else if (scenario === "blocked") command.mockResolvedValueOnce("blocked");
        else
          command
            .mockResolvedValueOnce("sent")
            .mockResolvedValueOnce(scenario === "verified" ? "true" : "unknown");
        const reply = await execute();
        expect(reply).not.toContain(secret);
        expect(reply).toContain(scenario === "verified" ? "Backup on router" : "Error:");
        const writes = command.mock.calls.filter(([cmd]) =>
          cmd.includes("/certificate export-certificate"),
        );
        expect(writes).toHaveLength(1);
        const cmd = writes[0]![0];
        expect(cmd).toContain("find where .id=*A and private-key and fingerprint=");
        for (const file of files) expect(cmd).toContain(`/file find where name=${file}`);
        expect(cmd).toContain(" export-passphrase=");
        expect(redactSecrets(cmd)).not.toContain("phrase$");
        expect(redactSecrets(cmd)).toContain('export-passphrase="***"');
        if (scenario === "verified") {
          const check = command.mock.calls.at(-1)![0];
          expect(check).toContain("size>0");
          expect(check.includes("BEGIN ENCRYPTED PRIVATE KEY")).toBe(type === "pem");
          expect(check).not.toContain(secret);
        }
      }
    } finally {
      vi.unstubAllEnvs();
      setConfig(original);
    }
  },
);

test("logged CSR checks both new PEM headers even when the file contains only a spinner", async () => {
  const request = {
    action: "create",
    template: "site",
    key_passphrase: "private-123456",
    challenge_passphrase: "sensitive",
    progress_file: "request.txt",
    confirm_file: "request.txt",
    as_value: true,
  };
  const submit = (extra = {}) =>
    run("request_certificate_operation", {
      request: { ...request, ...extra },
      confirm_target: "create site",
    });
  expect(await submit({ append: true })).toMatch(/^Error/);
  await expect(submit({ progress_file: "certificate-request.pem" })).rejects.toThrow();
  expect(command).not.toHaveBeenCalled();
  for (const proof of ["true", "unknown"]) {
    command.mockReset();
    for (const v of ["1", "0", "0", "interrupted\r\nsaved:0", "pending", "false", proof])
      command.mockResolvedValueOnce(v);
    const result = await submit();
    expect(result).toMatch(proof === "true" ? /"verified":true/ : /^Error/);
    expect(result).not.toMatch(/sensitive|private-123456/);
    const calls = command.mock.calls.map(([c]) => c);
    expect(calls.filter((c) => c.includes("/certificate create-certificate-request"))).toHaveLength(
      1,
    );
    expect(calls[3]).toContain("name=certificate-request_key.pem]]=0");
    expect(calls[3]).toContain("file=request.txt");
    expect(calls.at(-1)).toContain("BEGIN CERTIFICATE REQUEST");
    expect(calls.at(-1)).toContain("BEGIN ENCRYPTED PRIVATE KEY");
  }
});

test("CSR sampling never leaks the readable challenge or resubmits after a timeout", async () => {
  const input = {
    action: "create",
    template: "site",
    key_passphrase: "private-123456",
    as_value: true,
  };
  const create = (options: Record<string, unknown>) =>
    run("request_certificate_operation", {
      request: { ...input, ...options },
      confirm_target: "create site",
    });
  expect(await create({ challenge_passphrase: input.key_passphrase })).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  for (const raw of [
    '{"progress":"done","passphrase":"secret"}',
    '{"progress":"secret"}',
    '{"progress":"[error] denied"}',
    "failure: Process is uninterruptible, it will finish in background",
  ]) {
    command
      .mockReset()
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce(raw)
      .mockResolvedValueOnce("false")
      .mockResolvedValueOnce("true");
    const out = await create({ challenge_passphrase: "secret", once: true });
    expect(out).not.toContain("secret");
    if (raw.includes("done")) expect(out).toBe('{"progress":"done"}');
    else if (raw.includes("background")) expect(out).toContain("background");
    else expect(out).toMatch(/^Error/);
    expect(command.mock.calls[3]?.[0]).toContain("challenge-passphrase=secret once as-value");
    expect(command).toHaveBeenCalledTimes(raw.includes("done") ? 6 : 4);
    if (raw.includes("done")) {
      expect(command.mock.calls[4]?.[0]).toContain("BEGIN ENCRYPTED PRIVATE KEY");
      expect(command.mock.calls[4]?.[0]).toBe(command.mock.calls[5]?.[0]);
      expect(command.mock.calls[4]?.[0]).not.toContain("secret");
    }
  }
  command
    .mockReset()
    .mockResolvedValueOnce("1")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce("0")
    .mockResolvedValueOnce('{"progress":"done"}')
    .mockResolvedValueOnce("unknown");
  expect(await create({})).toMatch(/^Error/);
  expect(command).toHaveBeenCalledTimes(5);
});

test("HTTP SCEP requires the full destination, explicit transport approval and no password", async () => {
  const url = "http://ca.example.org:8080/scep";
  const opts = {
    action: "scep",
    name: "client",
    template: "vpn",
    url,
    allow_http: true,
    as_value: true,
  };
  const enroll = (override: Record<string, unknown>, confirm_target = `scep client ${url}`) =>
    run("request_certificate_operation", { request: { ...opts, ...override }, confirm_target });
  for (const override of [
    { allow_http: false },
    { challenge_password: "private" },
    { url: `${url}?key=private` },
    { url: "http://user:pass@ca.example.org/scep" },
  ])
    expect(await enroll(override)).toMatch(/^Error/);
  expect(await enroll({}, "scep client ca.example.org")).toMatch(/^Error/);
  expect(command).not.toHaveBeenCalled();
  for (const id of ["*A", "*1;*2"]) {
    command
      .mockReset()
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("[]")
      .mockResolvedValueOnce(id);
    const out = await enroll({});
    if (id === "*A") expect(out).toBe('{".id":"*A"}');
    else expect(out).toMatch(/^Error/);
    expect(command.mock.calls[2]?.[0]).toContain("add-scep name=client template=vpn");
    expect(command.mock.calls[2]?.[0]).toContain(url);
    expect(command.mock.calls[3]?.[0]).toContain("find where name=client");
    expect(command).toHaveBeenCalledTimes(4);
  }
});

test("ACME and signed CSR return a local id without echoing account or key data", async () => {
  for (const [request, confirm_target, checks] of [
    [{ action: "acme", name: "test", domain: "site.test" }, "acme test site.test", ["0"]],
    [
      { action: "sign", file: "site.csr", ca: "local", days: 10, subject_verified: true },
      "sign local site.csr",
      ["1", "1"],
    ],
  ] as const) {
    for (const x of checks) command.mockResolvedValueOnce(x);
    command.mockResolvedValueOnce('{".id":"*B","key":"secret"}');
    expect(
      await run("request_certificate_operation", {
        request: { ...request, as_value: true },
        confirm_target,
      }),
    ).toBe('{".id":"*B"}');
    expect(command.mock.calls.at(-1)?.[0]).toContain(" as-value]");
  }
});

test("native OTP and card output cannot release secrets or prove a card is attached", async () => {
  const local = (request: { action: string }) =>
    run("manage_local_certificate_access", {
      request,
      confirm_action: request.action,
      as_value: true,
    });
  const otp = { action: "scep-otp", minutes: 2 };
  const card = { action: "card-verify", pin_secret: "3456" };
  command
    .mockResolvedValueOnce("true")
    .mockResolvedValueOnce("[]")
    .mockResolvedValueOnce('{"pin":"3456"}');
  expect(await local(otp)).toBe('{"generated":true}');
  expect(command.mock.calls[0]?.[0]).toContain("otp generate minutes-valid=2 as-value]");
  expect(command.mock.calls[0]?.[0]).toContain('[:len ($issued->"password")]');
  expect(await local(card)).toBe('{"submitted":true,"verified":false}');
  const out = await local(card);
  expect(out).toMatch(/^Error/);
  expect(out).not.toContain("3456");
  expect(command).toHaveBeenCalledTimes(3);
});

test.each(["list_certificates", "get_certificate_settings"])(
  "%s distinguishes transport, rejection and malformed data without echoes",
  async (name) => {
    command
      .mockRejectedValueOnce(new Error("timeout hidden"))
      .mockResolvedValueOnce("failure: hidden")
      .mockResolvedValueOnce("broken hidden");
    for (const reason of ["transport", "rejected", "Malformed"]) {
      const result = await run(name);
      expect(result).toContain(reason);
      expect(result).not.toContain("hidden");
    }
  },
);
test("certificate projection preserves scope, status and key presence on exact and list reads", async () => {
  const row = {
    ".id": "*C",
    "trust-store": "vpn",
    "acme-status": "generating private key",
    "private-key": "false",
  };
  for (const name of ["list_certificates", "get_certificate"]) {
    command.mockResolvedValueOnce(
      JSON.stringify([{ ...row, "private-key": false, pem: "hidden" }]),
    );
    expect(publicRows(await run(name, { name: "site" }))).toEqual([row]);
  }
  command
    .mockRejectedValueOnce(
      new Error(
        "MikroTik command failed (exit code 1): input does not match any value of value-name",
      ),
    )
    .mockResolvedValueOnce('[{".id":"*C","trust-store":""}]');
  expect(publicRows(await run("list_certificates"))).toEqual([{ ".id": "*C", "trust-store": "" }]);
  command.mockResolvedValueOnce('[{"name":"site"}]');
  expect(await run("list_certificates")).toContain("stable ID");
});
test("certificate write diagnostics separate definite rejection, lost response and failed verification", async () => {
  const input = { name: "site", common_name: "example.test" };
  command
    .mockRejectedValueOnce(
      new Error("MikroTik command failed (exit code 1): failure: Name exists, hidden"),
    )
    .mockRejectedValueOnce(new Error("timeout hidden"))
    .mockResolvedValueOnce("*A")
    .mockResolvedValueOnce("");
  for (const reason of [
    /rejected.*Name exists/,
    /transport.*get_certificate/,
    /Readback failed.*get_certificate/,
  ]) {
    const result = await run("create_certificate", input);
    expect(result).toMatch(reason);
    expect(result).not.toContain("hidden");
  }
  expect(command).toHaveBeenCalledTimes(4);
});

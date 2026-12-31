import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { certStewardTools } from "../src/tools/cert-steward";

const mocks = vi.hoisted(() => ({
  command: vi.fn<(cmd: string, ctx: ToolContext) => Promise<string>>(),
}));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: mocks.command }));
const ctx: ToolContext = { device: "fixture", info: vi.fn(), error: vi.fn() };
async function run(name: string, args: Record<string, unknown> = {}) {
  const tool = certStewardTools.find((item) => item.name === name);
  if (!tool) throw new Error(name);
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(args) as never, ctx);
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.command.mockResolvedValue("");
});

describe("certificate steward", () => {
  test("reports device read failure and empty store", async () => {
    mocks.command.mockResolvedValueOnce("failure: denied").mockResolvedValueOnce("");
    expect(await run("audit_certificate_expiry")).toContain("Failed to read certificates");
    expect(await run("audit_certificate_expiry")).toBe(
      "No certificates are installed on this device.",
    );
    expect(mocks.command.mock.calls.map(([cmd]) => cmd)).toEqual([
      "/certificate print detail",
      "/certificate print detail",
    ]);
  });

  test("groups expired, soon, valid and undated certificates", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-10-24T00:00:00Z"));
      mocks.command.mockResolvedValue(
        ` 0 name="expired" invalid-after=2026-10-20 00:00:00\n 1 name="soon" invalid-after=2026-10-30 00:00:00\n 2 name="valid" invalid-after=2027-01-01 00:00:00\n 3 name="unsigned"`,
      );
      const text = await run("audit_certificate_expiry", { warn_within_days: 10 });
      expect(text).toContain("EXPIRED (1)");
      expect(text).toContain("EXPIRING SOON (1)");
      expect(text).toContain("OK (1)");
      expect(text).toContain("NO EXPIRY (1)");
    } finally {
      vi.useRealTimers();
    }
  });

  test("quotes ACME DNS names and reports device error or empty success", async () => {
    mocks.command.mockResolvedValueOnce("failure: challenge failed").mockResolvedValueOnce("");
    expect(
      await run("request_letsencrypt_certificate", { dns_name: "vpn.example; bad" }),
    ).toContain("Failed to request Let's Encrypt certificate");
    expect(mocks.command.mock.calls[0]?.[0]).toContain('dns-name="vpn.example; bad"');
    expect(await run("request_letsencrypt_certificate", { dns_name: "vpn.example" })).toContain(
      "(device returned no output)",
    );
  });

  test("schema rejects fractional audit threshold without I/O", async () => {
    await expect(run("audit_certificate_expiry", { warn_within_days: 1.5 })).rejects.toThrow();
    expect(mocks.command).not.toHaveBeenCalled();
  });
});

test("switches to modern ACME only on explicit migration and does not retry unknown outcomes", async () => {
  const migration =
    "progress: [error] ACME certificates have moved to 'certificate' component. Please use /certificate/add-acme command.";
  const name = "request_letsencrypt_certificate",
    input = { dns_name: "router.test" };
  for (const thrown of [false, true]) {
    mocks.command.mockReset();
    if (thrown) mocks.command.mockRejectedValueOnce(new Error(migration));
    else mocks.command.mockResolvedValueOnce(migration);
    mocks.command.mockResolvedValueOnce("");
    expect(await run(name, input)).toContain("request submitted");
    expect(mocks.command.mock.calls[1]?.[0]).toMatch(
      /^\/certificate add-acme directory-url="?https:\/\/acme-v02\.api\.letsencrypt\.org\/directory"? domain-names=router\.test$/,
    );
    expect(mocks.command).toHaveBeenCalledTimes(2);
  }
  mocks.command.mockReset().mockRejectedValueOnce(new Error("lost session"));
  await expect(run(name, input)).rejects.toThrow("lost session");
  expect(mocks.command).toHaveBeenCalledOnce();
});
test("requires both migration phrases in order on the same line", async () => {
  const name = "request_letsencrypt_certificate";
  const input = { dns_name: "router.test" };
  const moved = "ACME certificates have moved";
  const use = "use /certificate/add-acme";
  for (const message of [moved, use, `${use} before ${moved}`, `${moved}\r\n${use}`]) {
    mocks.command.mockReset().mockResolvedValueOnce(`[error] ${message}`);
    expect(await run(name, input)).toContain("Failed to request");
    expect(mocks.command).toHaveBeenCalledOnce();
    const error = new Error(message);
    mocks.command.mockReset().mockRejectedValueOnce(error);
    await expect(run(name, input)).rejects.toBe(error);
    expect(mocks.command).toHaveBeenCalledOnce();
  }
  mocks.command
    .mockReset()
    .mockResolvedValueOnce(`header\n${moved}. Please ${use}`.toUpperCase())
    .mockResolvedValueOnce("");
  expect(await run(name, input)).toContain("request submitted");
  expect(mocks.command).toHaveBeenCalledTimes(2);
});

test("alternate ACME requires a trusted HTTPS URL and never tries the public CA", async () => {
  const name = "request_letsencrypt_certificate",
    dns_name = "router.test";
  for (const directory_url of [
    "malformed",
    "http://lab.test/dir",
    "https://u:p@lab.test/dir",
    "https://lab.test/dir?token=bad",
    "https://lab.test/dir#fragment",
  ]) {
    await expect(run(name, { dns_name, directory_url })).rejects.toThrow();
  }
  expect(mocks.command).not.toHaveBeenCalled();
  mocks.command.mockResolvedValueOnce("progress: [error] rejected");
  expect(await run(name, { dns_name, directory_url: "https://lab.test:14000/dir" })).toContain(
    "Failed to request ACME",
  );
  expect(mocks.command).toHaveBeenCalledOnce();
  expect(mocks.command.mock.calls[0]?.[0]).toContain("lab.test:14000/dir");
});
test("ACME external account binding follows explicit migration and never reflects credentials", async () => {
  const name = "request_letsencrypt_certificate",
    dns_name = "vpn.test";
  const args = { dns_name, eab_kid: "account", eab_hmac_key: "YWJjZA" };
  const migration = "ACME certificates have moved. Please use /certificate/add-acme";
  expect(await run(name, { dns_name, eab_kid: "account" })).toContain("Error:");
  expect(await run(name, { ...args, reset_private_key: true })).toContain("Error:");
  expect(mocks.command).not.toHaveBeenCalled();
  mocks.command.mockResolvedValueOnce(migration).mockResolvedValueOnce("failure: YWJjZA");
  expect(await run(name, { ...args, reset_private_key: false })).not.toContain("YWJjZA");
  expect(mocks.command.mock.calls[0]?.[0]).toContain(
    "eab-kid=account eab-hmac-key=YWJjZA reset-private-key=no",
  );
  expect(mocks.command.mock.calls[1]?.[0]).toContain("eab-kid=account eab-key-b64=YWJjZA");
  mocks.command.mockReset().mockResolvedValueOnce(migration);
  expect(
    await run(name, { ...args, reset_private_key: true, confirm_dns_name: dns_name }),
  ).toContain("cannot reset");
  expect(mocks.command).toHaveBeenCalledTimes(1);
  mocks.command.mockReset().mockRejectedValueOnce(new Error("failure: YWJjZA"));
  expect(await run(name, args)).not.toContain("YWJjZA");
});

test("legacy challenge types and log files never fall through to a second ACME request", async () => {
  const name = "request_letsencrypt_certificate",
    args = {
      dns_name: "vpn.test",
      progress_file: "acme.txt",
      confirm_file: "acme.txt append",
      append: true,
      once: true,
      as_value: true,
    };
  expect(await run(name, { ...args, confirm_file: "other" })).toContain("Confirm");
  await expect(run(name, { ...args, type: "dns-01" })).rejects.toThrow();
  expect(mocks.command).not.toHaveBeenCalled();
  mocks.command.mockResolvedValueOnce("self enable-ssl-certificate cmd\nchild file arg");
  expect(await run(name, { ...args, type: "cloud-dns" })).toContain("No request submitted");
  expect(mocks.command).toHaveBeenCalledTimes(1);
  for (const [frame, pattern] of [
    ["migration", /No replacement/],
    ["failed", /^Error/],
    ["working", /"verified":false/],
    ["unexpected secret", /unknown/],
  ] as const) {
    mocks.command.mockReset();
    for (const response of ["self enable-ssl-certificate cmd\nchild type arg", "saved:71", frame])
      mocks.command.mockResolvedValueOnce(response);
    const result = await run(name, {
      ...args,
      type: "http-01",
      directory_url: "https://ca.test/dir",
    });
    expect(result).toMatch(pattern);
    expect(result).not.toContain("secret");
    expect(mocks.command.mock.calls[1]?.[0]).toContain("type=http-01 directory-url=");
    expect(mocks.command.mock.calls[1]?.[0]).toContain("once file=acme.txt append");
    expect(mocks.command).toHaveBeenCalledTimes(3);
  }
});

test("legacy ACME progress and modern record IDs are separate results", async () => {
  const name = "request_letsencrypt_certificate",
    input = { dns_name: "router.test", as_value: true };
  const migration = JSON.stringify({
    progress:
      "[error] ACME certificates have moved to 'certificate' component. Please use /certificate/add-acme command.",
  });
  mocks.command.mockResolvedValueOnce(
    '{"progress":"[working] resolving domains","password":"private"}',
  );
  expect(await run(name, { ...input, once: true })).toBe(
    '{"progress":"[working] resolving domains"}',
  );
  expect(mocks.command.mock.calls[0]?.[0]).toContain("once as-value]");
  mocks.command.mockReset().mockResolvedValueOnce(migration);
  expect(await run(name, { ...input, duration: "2s", interval: "1s" })).toContain(
    "does not sample",
  );
  expect(mocks.command).toHaveBeenCalledOnce();
  mocks.command
    .mockReset()
    .mockResolvedValueOnce(migration)
    .mockResolvedValueOnce('{".id":"*A","key":"private"}');
  expect(await run(name, input)).toBe('{".id":"*A"}');
  expect(mocks.command.mock.calls[1]?.[0]).toContain("domain-names=router.test as-value]");
  mocks.command.mockReset().mockResolvedValueOnce("Error: secret");
  const out = await run(name, {
    dns_name: "router.test",
    eab_kid: "tenant",
    eab_hmac_key: "YWJjZA",
  });
  expect(out).not.toContain("secret");
  expect(mocks.command).toHaveBeenCalledOnce();
});

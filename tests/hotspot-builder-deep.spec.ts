import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { cliToolForQuery } from "../src/core/tool-search";
import type { ToolContext } from "../src/core/context";
import { hotspotBuilderTools } from "../src/tools/hotspot-builder";

const mocks = vi.hoisted(() => ({
  command: vi.fn<(cmd: string, ctx: ToolContext) => Promise<string>>(),
}));
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: mocks.command }));
const ctx: ToolContext = { device: "fixture", info: vi.fn(), error: vi.fn() };

async function run(name: string, args: Record<string, unknown>) {
  const tool = hotspotBuilderTools.find((item) => item.name === name);
  if (!tool) throw new Error(name);
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(args) as never, ctx);
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.command.mockResolvedValue("");
});

describe("hotspot builder", () => {
  test("previews default network and optional garden without router I/O", async () => {
    const text = await run("build_guest_hotspot", {
      interface: "guest bridge",
      walled_garden: ["pay.example", "*.login.example"],
    });
    expect(text).toContain("DRY RUN");
    expect(text).toContain("9 command(s)");
    expect(text).toContain("ranges=10.5.50.10-10.5.50.254");
    expect(text).toContain('interface="guest bridge"');
    expect(text).toContain("dst-host=pay.example");
    expect(mocks.command).not.toHaveBeenCalled();
  });

  test("applies all commands in order with custom network", async () => {
    mocks.command.mockResolvedValueOnce("0").mockResolvedValueOnce("0");
    const text = await run("build_guest_hotspot", {
      interface: "guest",
      subnet: "192.0.2.0/24",
      gateway: "192.0.2.1",
      pool_range: "192.0.2.20-192.0.2.30",
      dns_name: "guest.example",
      rate_limit: "2M/2M",
      apply: true,
    });
    expect(text).toContain("Guest hotspot built");
    expect(mocks.command).toHaveBeenCalledTimes(9);
    expect(mocks.command.mock.calls[2]?.[0]).toContain("address=192.0.2.1/24");
    expect(mocks.command.mock.calls[3]?.[0]).toContain("ranges=192.0.2.20-192.0.2.30");
    expect(mocks.command.mock.calls[5]?.[0]).toBe(
      "/ip hotspot user profile add name=hs-guest-users rate-limit=2M/2M",
    );
    expect(mocks.command.mock.calls[6]?.[0]).toContain("dns-name=guest.example");
    expect(mocks.command.mock.calls[6]?.[0]).not.toContain("rate-limit");
    expect(mocks.command.mock.calls[8]?.[0]).toContain("/ip dhcp-server add");
  });

  test("stops after partial device failure", async () => {
    mocks.command
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("failure: pool conflict");
    expect(await run("build_guest_hotspot", { interface: "guest", apply: true })).toContain(
      "Built 1/7 commands, then FAILED",
    );
    expect(mocks.command).toHaveBeenCalledTimes(4);
  });
  test("setup scopes masquerade and guest rules, keeps secrets local and separates the two queue limits", async () => {
    expect(cliToolForQuery("/ip hotspot setup")).toBe("build_guest_hotspot");
    const options = {
      interface: "guest",
      subnet: "192.0.2.64/28",
      ssl_cert: "portal",
      dns_name: "guest.example",
      server_rate_limit: "7M/7M",
      smtp_server: "0.0.0.0",
      username: "visitor",
      password: "secretguest",
      masq: true,
      wan_interface: "wan",
      use_dnscache: false,
      dns_server: ["192.0.2.2"],
      walled_garden: ["shop.example"],
    };
    const plan = await run("build_guest_hotspot", options);
    for (const text of [
      "address=192.0.2.65/28",
      "ranges=192.0.2.74-192.0.2.78",
      "rate-limit=5M/5M",
      "install-hotspot-queue=yes rate-limit=7M/7M",
      "ssl-certificate=portal login-by=cookie,https",
      "smtp-server=0.0.0.0",
      "server=hs-guest profile=hs-guest-users name=visitor",
      "server=hs-guest dst-host=shop.example",
      "src-address=192.0.2.64/28 out-interface=wan action=masquerade",
      "/ip dns set servers=192.0.2.2",
      "dns-server=192.0.2.2",
    ])
      expect(plan).toContain(text);
    expect(plan).not.toContain(options.password);
    expect(mocks.command).not.toHaveBeenCalled();
    mocks.command.mockImplementation(async (command) => {
      if (command.startsWith("/certificate print") || command.startsWith("/interface print"))
        return "1";
      if (command.includes("print count-only")) return "0";
      if (command.includes("password=")) throw new Error(options.password);
      return "";
    });
    const result = await run("build_guest_hotspot", { ...options, apply: true });
    expect(result).toMatch(/^Error/);
    expect(result).not.toContain(options.password);
    expect(mocks.command.mock.calls.at(-1)?.[0]).toContain("password=secretguest");
  });
  test("reuse only a verified DHCP network and pool on an addressed guest interface", async () => {
    const options = {
      interface: "guest",
      existing_pool: "shared-pool",
      existing_dhcp: "lan",
      apply: true,
    };
    mocks.command.mockResolvedValueOnce("0");
    expect(await run("build_guest_hotspot", options)).toContain("pool name");
    mocks.command
      .mockReset()
      .mockResolvedValue("")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1")
      .mockResolvedValueOnce("1");
    expect(await run("build_guest_hotspot", options)).toContain("built");
    expect(mocks.command.mock.calls.slice(4).map(([cmd]) => cmd)).toEqual([
      "/ip hotspot user profile add name=hs-guest-users rate-limit=5M/5M",
      "/ip hotspot profile add name=hs-guest hotspot-address=10.5.50.1",
      "/ip hotspot add name=hs-guest interface=guest address-pool=shared-pool profile=hs-guest addresses-per-mac=2 disabled=no",
    ]);
  });
  test.each([
    { username: "visitor" },
    { password: "secret" },
    { masq: true },
    { masq: true, wan_interface: "guest" },
    { ssl_cert: "cert" },
    { subnet: "192.0.2.1/24" },
    { subnet: "192.0.2.0/28", pool_range: "192.0.2.10-192.0.2.254" },
    { existing_dhcp: "lan" },
  ])("invalid setup combinations stop before writing %j", async (options) => {
    expect(
      await run("build_guest_hotspot", { interface: "guest", ...options, apply: true }),
    ).toMatch(/^Error/);
    expect(mocks.command).not.toHaveBeenCalled();
  });

  test("imports a staged HTTPS identity only after preflights and verifies its key before setup", async () => {
    const options = {
      interface: "guest",
      ssl_cert: "import-other-certificate",
      dns_name: "guest.example",
      certificate_file: "guest.p12",
      passphrase: "hidden-secret",
    };
    const plan = await run("build_guest_hotspot", options);
    expect(plan).toContain("ssl-certificate=hs-guest-tls");
    expect(plan).toContain("trusted=no and no-key-export=yes");
    expect(plan).not.toContain(options.passphrase);
    expect(mocks.command).not.toHaveBeenCalled();
    mocks.command
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce(
        "(evl /certificate/importfile-name=probe.crt;no-key-export=true;trusted=false)",
      )
      .mockResolvedValueOnce("[]")
      .mockResolvedValueOnce("certificates-imported: 1\nprivate-keys-imported: 1")
      .mockResolvedValueOnce('[{".id":"*F","name":"hs-guest-tls","trusted":false}]')
      .mockResolvedValueOnce("1");
    const result = await run("build_guest_hotspot", { ...options, apply: true });
    expect(result).toContain("built");
    expect(result).not.toContain(options.passphrase);
    expect(mocks.command.mock.calls[5]?.[0]).toBe(
      "/certificate import file-name=guest.p12 passphrase=hidden-secret name=hs-guest-tls trusted=no no-key-export=yes",
    );
    expect(mocks.command.mock.calls[7]?.[0]).toContain(
      "name=hs-guest-tls and private-key=yes and !expired and !revoked",
    );
    expect(mocks.command.mock.calls[8]?.[0]).toContain("/ip address add");
  });
  test("staged certificate import rejects unused secrets and existing certificate names", async () => {
    const input = {
      interface: "guest",
      apply: true,
      ssl_cert: "import-other-certificate",
      dns_name: "guest.example",
    };
    for (const args of [
      input,
      { ...input, ssl_cert: "installed", passphrase: "sensitive" },
      { ...input, ssl_cert: "none", certificate_file: "guest.p12" },
    ])
      expect(await run("build_guest_hotspot", args)).toMatch(/^Error/);
    expect(mocks.command).not.toHaveBeenCalled();
    mocks.command.mockResolvedValueOnce("0").mockResolvedValueOnce("0").mockResolvedValueOnce("1");
    expect(await run("build_guest_hotspot", { ...input, certificate_file: "guest.p12" })).toContain(
      "Nothing imported",
    );
    expect(mocks.command).toHaveBeenCalledTimes(3);
  });

  test("voucher preview and applied codes use one code as name and password", async () => {
    expect(await run("generate_hotspot_vouchers", { count: 2 })).toContain(
      "DRY RUN — 2 voucher(s)",
    );
    expect(mocks.command).not.toHaveBeenCalled();
    const text = await run("generate_hotspot_vouchers", {
      count: 2,
      code_prefix: "vip-",
      uptime_limit: "1h",
      profile: "visitors",
      apply: true,
    });
    expect(text).toContain("Created 2 hotspot voucher(s) (1h each)");
    expect(mocks.command).toHaveBeenCalledTimes(2);
    for (const [cmd] of mocks.command.mock.calls) {
      const code = cmd.match(/name=(vip-[a-f0-9]{6})/)?.[1];
      expect(code).toBeDefined();
      expect(cmd).toContain(`password=${code}`);
      expect(cmd).toContain("limit-uptime=1h");
      expect(cmd).toContain("profile=visitors");
    }
  });

  test("voucher failure reports created count and count validation blocks I/O", async () => {
    mocks.command.mockResolvedValueOnce("").mockResolvedValueOnce("failure: no space");
    expect(await run("generate_hotspot_vouchers", { count: 3, apply: true })).toContain(
      "Created 1/3 vouchers, then FAILED",
    );
    expect(mocks.command).toHaveBeenCalledTimes(2);
    await expect(run("generate_hotspot_vouchers", { count: 201, apply: true })).rejects.toThrow();
    expect(mocks.command).toHaveBeenCalledTimes(2);
  });
});

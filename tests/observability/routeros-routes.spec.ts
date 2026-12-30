import { beforeEach, expect, test, vi } from "vite-plus/test";
import { MikrotikConfigSchema } from "../../src/config";
import { setConfig } from "../../src/core/runtime";
import { routerosRoutes } from "../../src/observability/routeros-routes";

const command = vi.hoisted(() => vi.fn());
vi.mock("../../src/core/connector", () => ({ executeMikrotikCommand: command }));
function configure(settings: Record<string, unknown> = {}) {
  setConfig(
    MikrotikConfigSchema.parse({
      devices: { lab: {}, other: {}, off: { disabled: true } },
      defaultDevice: "other",
      ...settings,
    }),
  );
}
beforeEach(() => {
  command.mockReset();
  configure();
});
const menu = "/interface/dot1x/server/active";
const read = { device: "lab", tool: "read_routeros_table", args: { menu } };
async function call(body?: unknown, origin = "https://lab.invalid", review = false) {
  const url = new URL(
    review ? "/api/routeros/review" : body ? "/api/routeros/run" : "/api/routeros/catalog",
    "https://lab.invalid",
  );
  const request = new Request(
    url,
    body
      ? {
          method: "POST",
          body: JSON.stringify(body),
          headers: { "content-type": "application/json", origin },
        }
      : {},
  );
  const res = await routerosRoutes(request, url);
  return { status: res.status, ...(await res.json()) };
}
test("a registered snapshot targets the selected router, projects fields and supplies its audit ID", async () => {
  configure({ readOnly: true });
  const catalog = await call();
  expect(catalog.routers).toEqual(["lab", "other"]);
  expect(catalog.tables).toContain("/ip/proxy/cache-contents");
  command.mockResolvedValue(
    JSON.stringify({ total: 1, rows: [{ ".id": "*8", interface: "ether1", password: "secret" }] }),
  );
  const result = await call(read);
  expect(result).toMatchObject({ status: 200, callId: expect.any(String) });
  expect(JSON.parse(result.text).rows).toEqual([{ ".id": "*8", interface: "ether1" }]);
  expect(command.mock.calls[0]?.[1].device).toBe("lab");
});
test("singleton snapshots omit unrelated properties", async () => {
  command.mockResolvedValue(JSON.stringify({ "time-zone": "+03:30", private: "secret" }));
  const result = await call({
    ...read,
    tool: "read_routeros_settings",
    args: { menu: "/system/clock/manual" },
  });
  expect(JSON.parse(result.text).values).toEqual({ "time-zone": "+03:30" });
});
test("reject disabled modules, unlisted tools, invalid targets, oversized input and unsafe origins before I/O", async () => {
  for (const patch of [
    { device: "off" },
    { device: "missing" },
    { tool: "run_routeros_command" },
    { tool: "invoke_tool" },
    { args: { menu, device: "other" } },
    { args: { menu, limit: 101 } },
    { args: { menu: "/system/script" } },
  ]) {
    expect((await call({ ...read, ...patch })).status).toBeGreaterThanOrEqual(400);
  }
  expect((await call(read, "https://other.invalid")).status).toBe(403);
  expect((await call({ ...read, args: { menu: "a".repeat(66000) } })).status).toBe(413);
  configure({ tools: { disabledModules: ["routeros-inventory"] } });
  expect((await call()).tables).toEqual([]);
  expect((await call(read)).status).toBe(403);
  expect(command).not.toHaveBeenCalled();
});

test("exposes enabled inspection forms and keeps file previews under dashboard.files", async () => {
  configure({ dashboard: { files: false }, readOnly: true });
  const catalog = await call();
  expect(catalog.operations).toHaveLength(15);
  expect(catalog.operations.every((item: { risk: string }) => item.risk === "READ")).toBe(true);
  expect(
    (await call({ ...read, tool: "preview_router_file", args: { mode: "tree" } })).status,
  ).toBe(403);
  const url = new URL("https://lab.invalid/api/routeros/schema?tool=inspect_routeros_command");
  const response = await routerosRoutes(new Request(url), url);
  expect((await response.json()).properties.path.type).toBe("string");
  command.mockResolvedValue("dns");
  const result = await call({ ...read, tool: "inspect_routeros_command", args: { path: "/ip" } });
  expect(result.text).toContain("dns");
  expect(command.mock.calls[0]?.[0]).toContain("request=child");
});

const change = {
  device: "lab",
  tool: "reset_interface_counters",
  args: { id: "*1", confirm: true },
};
const review = (body: unknown) => call(body, undefined, true);

test("only one reviewed submission can change the selected device", async () => {
  expect((await call(change)).status).toBe(409);
  const { confirmation } = await review(change);
  expect(confirmation).toBeTruthy();
  expect(command).not.toHaveBeenCalled();
  command.mockImplementation(async (cmd: string) => (cmd.includes("count-only") ? "1" : ""));
  const result = await call({ ...change, confirmation });
  expect(result.text).toContain("Counter reset accepted");
  expect(result.callId).toBeTruthy();
  expect((await call({ ...change, confirmation })).status).toBe(409);
  expect(command.mock.calls.filter(([cmd]) => cmd.includes("reset-counters"))).toHaveLength(1);
});
test("reject edits, retargeting, revoked permissions and stale reviews", async () => {
  const token = async () => ({ ...change, confirmation: (await review(change)).confirmation });
  expect((await call({ ...(await token()), args: { ...change.args, id: "*2" } })).status).toBe(409);
  expect((await call({ ...(await token()), device: "other" })).status).toBe(409);
  const expired = await token();
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 125000);
  try {
    expect((await call(expired)).status).toBe(409);
  } finally {
    now.mockRestore();
  }
  const pending = await token();
  configure({ devices: { lab: { host: "changed.invalid" } } });
  expect((await call(pending)).status).toBe(409);
  configure({ readOnly: true });
  expect((await review(change)).status).toBe(403);
  expect((await call(pending)).status).toBe(403);
  expect(command).not.toHaveBeenCalled();
});
test("protects the review of high-impact operations and never echoes credentials", async () => {
  const item = {
    device: "lab",
    tool: "update_container_env",
    args: { id: "*A", value: "secret-fixture", confirm: true },
  };
  const result = await review(item);
  expect(result.confirmation).toBeTruthy();
  expect(JSON.stringify(result)).not.toContain("secret-fixture");
  const action = {
    device: "lab",
    tool: "remove_routeros_item",
    args: {
      menu: "/ip/dns/forwarders",
      id: "*1",
      confirm_target: "/ip/dns/forwarders *1",
      reason: " ",
    },
  };
  expect((await review(action)).status).toBe(400);
  expect(command).not.toHaveBeenCalled();
});
test("all reviewed operations expose a live schema with an audit reason when required", async () => {
  const catalog = await call();
  expect(catalog.operations).toHaveLength(105);
  for (const op of catalog.operations) {
    const url = new URL(`https://lab.invalid/api/routeros/schema?tool=${op.name}`);
    const res = await routerosRoutes(new Request(url), url);
    expect(res.status, op.name).toBe(200);
    const schema = await res.json();
    if (op.risk === "DANGEROUS") expect(schema.required, op.name).toContain("reason");
    if (op.name === "edit_routeros_item")
      expect(schema.menuFields["/ip/dns/forwarders"]).toBeDefined();
  }
});

test("row reviews bind management keys to the exact target and hide them", async () => {
  const tool = "edit_routeros_item";
  const url = new URL("https://lab.invalid/api/routeros/schema?tool=edit_routeros_item");
  const schema = await (await routerosRoutes(new Request(url), url)).json();
  const menu = "/interface/wireless/security-profiles";
  expect(schema.credentialMenus.management_protection_key.sort()).toEqual([
    "/interface/wireless/access-list",
    menu,
  ]);
  expect(schema.credentialMenus.hkdf_secret).toEqual(["/system/keymat-provider"]);
  expect(schema.credentialMenus.mtik_key).toEqual(["/iot/bluetooth/peripheral-devices"]);
  expect(schema.credentialMenus.mschapv2_password).toEqual([menu]);
  const args = {
    menu,
    id: "*A",
    confirm_target: `${menu} *A`,
    management_protection_key: "fixture-key",
    reason: "Rotate lab key",
  };
  const request = { device: "lab", tool, args };
  expect((await review({ ...request, args: { ...args, confirm_target: "wrong" } })).status).toBe(
    400,
  );
  const { summary, confirmation } = await review(request);
  expect(confirmation).toBeTruthy();
  expect(JSON.stringify(summary)).not.toContain("fixture-key");
  expect(
    (
      await call({
        ...request,
        confirmation,
        args: { ...args, management_protection_key: "changed" },
      })
    ).status,
  ).toBe(409);
  expect(command).not.toHaveBeenCalled();
});
test("settings reviews bind hidden User Manager inputs to their selected menu", async () => {
  const tool = "configure_routeros_settings";
  const url = new URL("https://lab.invalid/api/routeros/schema?tool=configure_routeros_settings");
  const schema = await (await routerosRoutes(new Request(url), url)).json();
  const menu = "/user-manager/advanced";
  expect(schema.credentialMenus).toMatchObject({
    paypal_signature: [menu],
    paypal_password: [menu],
    web_private_password: [menu],
    secret: expect.arrayContaining([
      "/ip/dhcp-server/config",
      "/system/package/local-update/mirror",
    ]),
  });
  const args = {
    menu,
    confirm_menu: menu,
    paypal_signature: "fixture-signature",
    paypal_password: "fixture-password",
    reason: "Change lab credentials",
  };
  const request = { device: "lab", tool, args };
  expect((await review({ ...request, args: { ...args, confirm_menu: "wrong" } })).status).toBe(400);
  expect(
    (await review({ ...request, args: { ...args, menu: "/snmp", confirm_menu: "/snmp" } })).status,
  ).toBe(400);
  const { summary, confirmation } = await review(request);
  expect(confirmation).toBeTruthy();
  expect(JSON.stringify(summary)).not.toContain("fixture");
  expect(
    (await call({ ...request, confirmation, args: { ...args, paypal_signature: "changed" } }))
      .status,
  ).toBe(409);
  expect(command).not.toHaveBeenCalled();
  command.mockImplementation(async (cmd: string) =>
    cmd.includes("/user-manager advanced set") ? "updated" : "",
  );
  expect(
    (await call({ ...request, confirmation: (await review(request)).confirmation })).status,
  ).toBe(200);
  expect(
    command.mock.calls.filter(([cmd]) => cmd.includes("/user-manager advanced set")),
  ).toHaveLength(1);
});

test("WireGuard review conceals inline keys and binds the profile", async () => {
  const request = {
    action: "wg-import",
    config_string: "[Interface]\nPrivateKey = sensitive-profile",
  };
  const args = { request, sensitive_file_approved: true, reason: "Import a lab profile" };
  const body = { device: "lab", tool: "transfer_local_vpn_profile", args };
  const { confirmation, summary } = await review(body);
  expect(confirmation).toBeTruthy();
  expect(summary.request.action).toBe("wg-import");
  expect(JSON.stringify(summary)).not.toContain("sensitive-profile");
  expect(
    (
      await call({
        ...body,
        confirmation,
        args: { ...args, request: { ...request, config_string: `${request.config_string} ` } },
      })
    ).status,
  ).toBe(409);
  expect(command).not.toHaveBeenCalled();
});

test("confirmed HTTPS review masks secrets and binds the exact body", async () => {
  const tool = "send_routeros_https_request";
  const url = "https://example.org/private";
  const args = {
    url,
    confirm_request: `POST ${url}`,
    method: "post",
    http_data: "private",
    user: "alice",
    password: "private",
    http_auth_scheme: "basic",
    reason: "Submit the lab check",
  };
  const body = { device: "lab", tool, args };
  const { confirmation, summary } = await review(body);
  expect(confirmation).toBeTruthy();
  expect(summary.method).toBe("post");
  expect(JSON.stringify(summary)).not.toMatch(/private|alice/);
  expect(
    (await call({ ...body, confirmation, args: { ...args, http_data: "changed" } })).status,
  ).toBe(409);
  configure({ dashboard: { files: false } });
  expect((await call()).operations).not.toContainEqual(expect.objectContaining({ name: tool }));
  expect(command).not.toHaveBeenCalled();
});

test("file transfers require file access and review binds both paths", async () => {
  const tool = "transfer_router_file";
  const args = {
    mode: "sftp",
    address: "192.0.2.1",
    src_path: "private.txt",
    dst_path: "copy.txt",
    user: "alice",
    password: "private",
    expected_fingerprint: `SHA256:${"A".repeat(43)}`,
    confirm_request: "DOWNLOAD sftp 192.0.2.1 22 private.txt copy.txt",
    reason: "Receive one fixture",
  };
  const body = { device: "lab", tool, args };
  const { confirmation, summary } = await review(body);
  expect(confirmation).toBeTruthy();
  expect(summary.mode).toBe("sftp");
  expect(JSON.stringify(summary)).not.toMatch(/private|alice|192\.0|copy\.txt|SHA256/);
  expect(
    (await call({ ...body, confirmation, args: { ...args, dst_path: "changed.txt" } })).status,
  ).toBe(409);
  configure({ dashboard: { files: false } });
  expect((await call()).operations).not.toContainEqual(expect.objectContaining({ name: tool }));
  expect(command).not.toHaveBeenCalled();
});

test("HTTPS file review binds the destination without disclosing it", async () => {
  const url = "https://example.org/summary";
  const request = (dst_path: string) => ({
    device: "lab",
    tool: "send_routeros_https_request",
    args: {
      method: "get",
      url,
      output: "file",
      dst_path,
      confirm_request: `GET ${url} file ${dst_path}`,
      reason: "Save a reviewed report",
    },
  });
  const first = request("reports/private.txt");
  const { confirmation, summary } = await review(first);
  expect(confirmation).toBeTruthy();
  expect(summary.output).toBe("file");
  expect(JSON.stringify(summary)).not.toMatch(/private|reports|example\.org/);
  expect((await call({ ...request("reports/different.txt"), confirmation })).status).toBe(409);
  expect(command).not.toHaveBeenCalled();
});

test("snapshot actions respect menu support and current write permissions", async () => {
  const actions = async (menu: string) => {
    const { operations } = await call();
    return operations
      .filter((t: { menus?: string[] }) => t.menus?.includes(menu))
      .map((t: { name: string }) => t.name);
  };
  expect(await actions("/ip/dns/forwarders")).toEqual(
    expect.arrayContaining([
      "add_routeros_item",
      "edit_routeros_item",
      "set_routeros_item_enabled",
    ]),
  );
  for (const runtime of [
    menu,
    "/ip/proxy/cache-contents",
    "/interface/wifi/registration-table",
    "/caps-man/remote-cap",
  ])
    expect(await actions(runtime)).toEqual(["remove_routeros_item"]);
  expect(await actions("/ip/ipsec/settings")).toContain("configure_routeros_settings");
  configure({ readOnly: true });
  expect(await actions("/ip/dns/forwarders")).toEqual([]);
});

test("menu-only discovery remains valid but changes require the matching target before review", async () => {
  const menu = "/ip/dns/forwarders";
  const base = { device: "lab", tool: "edit_routeros_item" };
  const input = { menu, reason: "Change a lab forwarder" };
  expect((await review({ ...base, args: input })).confirmation).toBeTruthy();
  const clear = { ...input, menu: "/ip/firewall/filter", id: "*2", unset: ["dscp"] };
  expect((await review({ ...base, args: clear })).status).toBe(400);
  expect(
    (await review({ ...base, args: { ...clear, confirm_target: `${clear.menu} *2` } }))
      .confirmation,
  ).toBeTruthy();
  const wifi = {
    ...clear,
    menu: "/interface/wifi",
    unset: ["security.passphrase"],
    confirm_target: "/interface/wifi *2",
  };
  expect((await review({ ...base, args: wifi })).status).toBe(400);
  const approved = { ...wifi, confirm_target: `${wifi.confirm_target} security.passphrase` };
  expect((await review({ ...base, args: approved })).confirmation).toBeTruthy();
  expect(
    (await review({ ...base, args: { ...approved, unset: ["security.eap-password"] } })).status,
  ).toBe(400);
  const edit = { ...input, id: "*2", properties: { name: "lab" } };
  for (const confirm_target of [undefined, menu, `${menu} *1`])
    expect((await review({ ...base, args: { ...edit, confirm_target } })).status).toBe(400);
  expect(
    (await review({ ...base, args: { ...edit, confirm_target: `${menu} *2` } })).confirmation,
  ).toBeTruthy();
  for (const [tool, path, properties] of [
    ["add_routeros_item", menu, { name: "lab" }],
    ["configure_routeros_settings", "/ip/ipsec/settings", { accounting: false }],
  ] as const) {
    const args = { ...input, menu: path, properties };
    expect((await review({ ...base, tool, args })).status).toBe(400);
    expect(
      (await review({ ...base, tool, args: { ...args, confirm_menu: path, properties: {} } }))
        .status,
    ).toBe(400);
    expect(
      (await review({ ...base, tool, args: { ...args, confirm_menu: path } })).confirmation,
    ).toBeTruthy();
  }
  expect(command).not.toHaveBeenCalled();
});
test("unknown schemas, malformed forms and unnecessary review are rejected before execution", async () => {
  const url = new URL("https://lab.invalid/api/routeros/schema");
  expect((await routerosRoutes(new Request(url), url)).status).toBe(403);
  url.pathname = "/api/routeros/run";
  expect((await routerosRoutes(new Request(url), url)).ok).toBe(false);
  expect((await call({})).status).toBe(400);
  expect((await review(read)).status).toBe(400);
  expect(command).not.toHaveBeenCalled();
});

test("MACsec reviews bind hidden CAK and CKN to the approved change", async () => {
  const menu = "/interface/macsec";
  const properties = { interface: "ether3", cak: "ab".repeat(16), ckn: "cd".repeat(32) };
  const args = { menu, confirm_menu: menu, properties, reason: "Configure lab link" };
  const request = { device: "lab", tool: "add_routeros_item", args };
  for (const field of ["cak", "ckn"] as const) {
    const result = await review(request);
    expect(result.confirmation).toBeTruthy();
    expect(JSON.stringify(result)).not.toContain(properties[field]);
    expect(
      (
        await call({
          ...request,
          confirmation: result.confirmation,
          args: { ...args, properties: { ...properties, [field]: "45".repeat(32) } },
        })
      ).status,
    ).toBe(409);
  }
  expect(command).not.toHaveBeenCalled();
});

test("native app approval hides secret values and binds the submitted list", async () => {
  const secret = { name: "db_password", as_file: true, value: "private-example" };
  const request = {
    action: "add",
    name: "labdemo",
    image: "example/demo:1",
    secrets: [secret],
    configs: [{ source: "settings", target: "/etc/demo", content: "private-config" }],
    healthcheck: { test: ["CMD", "test", "-f", "/private-probe"] },
    command: "private-command",
    additional_services: [
      {
        name: "worker",
        image: "example/worker:1",
        command: "private-worker",
        environment: [{ key: "MODE", value: "private-lab" }],
      },
    ],
  };
  const args = {
    request,
    confirm_target: "add labdemo example/demo:1 reviewed",
    reason: "Configure a disabled app",
  };
  const item = { device: "lab", tool: "prepare_routeros_app", args };
  const reviewResult = await review(item);
  expect(reviewResult.confirmation).toBeTruthy();
  expect(JSON.stringify(reviewResult)).not.toContain("private-example");
  expect(JSON.stringify(reviewResult)).not.toMatch(/private-(config|probe|command|worker|lab)/);
  const changed = { ...request, secrets: [{ ...secret, value: "changed" }] };
  expect(
    (
      await call({
        ...item,
        confirmation: reviewResult.confirmation,
        args: { ...args, request: changed },
      })
    ).status,
  ).toBe(409);
  expect(command).not.toHaveBeenCalled();
});

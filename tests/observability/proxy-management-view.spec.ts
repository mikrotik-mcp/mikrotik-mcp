// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { api, postJson } from "../../ui/observability/api";
import { MtProxyView } from "../../ui/observability/mtproxy";
import { SocksProxyView } from "../../ui/observability/socks-proxy";
import type { DevicesPayload } from "../../ui/observability/types";

vi.mock("../../ui/observability/api", () => ({ api: vi.fn(), postJson: vi.fn() }));
const devices = (name = "home") =>
  ({ server: "test", defaultDevice: name, devices: [{ name }] }) as DevicesPayload;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const mt = {
  configured: true,
  canIssue: true,
  canUpdate: true,
  canRotate: true,
  canRevoke: true,
  users: [
    { username: "maryam", enabled: true, expiresAt: new Date(Date.now() + 3600_000).toISOString() },
  ],
};
const socks = {
  configured: true,
  container: {
    name: "socks",
    state: "running",
    interface: "veth1",
    startOnBoot: true,
    logging: false,
    memoryMax: "192MiB",
    memoryCurrent: "50MiB",
  },
  endpoint: { host: "example.test", port: 1080 },
  capabilities: { start: true, stop: true, settings: true },
  routing: [
    {
      comment: "Domestic destinations",
      destinationList: "iran",
      action: "mark-routing",
      table: "fiber",
    },
  ],
  native: { enabled: "no" },
};
function button(name: string, scope: ParentNode = document) {
  const match = [...scope.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === name,
  );
  if (!match) throw new Error(`Missing button ${name}`);
  return match;
}
async function click(name: string, scope?: ParentNode) {
  await act(async () => button(name, scope).click());
}
function load(inventory: unknown) {
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/api/devices" ? devices() : inventory,
  );
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

test("asks before rotating, delivers the personal link once and clears it on a router change", async () => {
  load(mt);
  const link = "tg://proxy?server=example.test&port=443&secret=fixture-secret";
  vi.mocked(postJson).mockResolvedValue({ ok: true, pending: true, links: [link] });
  await act(async () => root.render(h(MtProxyView, { devices: devices() })));
  await click("Rotate secret");
  expect(postJson).not.toHaveBeenCalled();
  await click("Rotate secret", document.querySelector("form")!);
  expect(postJson).toHaveBeenCalledWith("/api/mtproxy/rotate?device=home", { username: "maryam" });
  expect(document.querySelector<HTMLInputElement>("input[readonly]")?.value).toBe(link);
  expect(host.textContent).toContain("pending");
  await act(async () => root.render(h(MtProxyView, { devices: devices("branch") })));
  expect(document.querySelector("input[readonly]")).toBeNull();
  expect(api).toHaveBeenCalledWith("/api/mtproxy/users?device=branch", expect.anything());
});

test("honors separate credential management permissions", async () => {
  load({ ...mt, canIssue: false, canUpdate: true, canRotate: false, canRevoke: false });
  await act(async () => root.render(h(MtProxyView, { devices: devices() })));
  for (const label of ["Issue link", "Rotate secret", "Revoke"])
    expect(button(label).disabled).toBe(true);
  expect(button("Change expiry").disabled).toBe(false);
  expect(postJson).not.toHaveBeenCalled();
});

test("submits only changed container settings and requires confirmation to disconnect clients", async () => {
  load(socks);
  vi.mocked(postJson).mockResolvedValue({ ok: true });
  await act(async () => root.render(h(SocksProxyView, { devices: devices() })));
  expect(host.textContent).toContain("example.test");
  expect(button("Start").disabled).toBe(true);
  await click("Settings");
  const loggingLabel = [...document.querySelectorAll("label")].find(
    (label) => label.textContent?.trim() === "Container logging",
  );
  await act(async () => loggingLabel!.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
  await click("Save settings");
  expect(postJson).toHaveBeenCalledWith("/api/socks/service?device=home", {
    action: "settings",
    logging: true,
  });
  await click("Stop");
  expect(postJson).toHaveBeenCalledTimes(1);
  await click("Stop container");
  expect(postJson).toHaveBeenCalledWith("/api/socks/service?device=home", { action: "stop" });
  await click("Traffic paths");
  expect(host.textContent).toContain("Domestic destinations");
  await click("Native RouterOS");
  expect(host.textContent).toContain("Native RouterOS SOCKS");
});

test("issues a future-dated link for the exact username and handles renewal and revocation", async () => {
  load(mt);
  vi.mocked(postJson).mockResolvedValue({
    ok: true,
    pending: false,
    links: ["tg://proxy?server=example.test&port=443&secret=fixture-secret"],
  });
  await act(async () => root.render(h(MtProxyView, { devices: devices() })));
  await click("Issue link");
  const name = document.querySelector<HTMLInputElement>("form input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      name,
      "ali@example.net",
    );
    name.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Issue personal link", document.querySelector("form")!);
  expect(postJson).toHaveBeenCalledWith("/api/mtproxy/issue?device=home", {
    username: "ali@example.net",
    expiresAt: expect.any(String),
  });
  const issued = vi.mocked(postJson).mock.calls[0]?.[1] as { expiresAt: string };
  expect(Date.parse(issued.expiresAt)).toBeGreaterThan(Date.now());
  expect(Date.parse(issued.expiresAt)).toBeLessThanOrEqual(Date.now() + 86_400_000);
  await click("Done");
  expect(document.querySelector("input[readonly]")).toBeNull();
  await click("Change expiry");
  await click("Change expiry", document.querySelector("form")!);
  expect(postJson).toHaveBeenCalledWith("/api/mtproxy/expiry?device=home", {
    username: "maryam",
    expiresAt: expect.any(String),
  });
  await click("Revoke");
  await click("Revoke access", document.querySelector("form")!);
  expect(postJson).toHaveBeenCalledWith("/api/mtproxy/revoke?device=home", { username: "maryam" });
});

test("shows the configured expiry limit and recent automatic revocations", async () => {
  load({
    ...mt,
    maxCredentialHours: 72,
    sync: {
      intervalSeconds: 60,
      status: "ok",
      lastCheckedAt: new Date().toISOString(),
      revoked: 1,
      disabled: 1,
      deleted: 0,
      recentRevocations: [
        { username: "archived-user", accountStatus: "disabled", at: new Date().toISOString() },
      ],
    },
  });
  await act(async () => root.render(h(MtProxyView, { devices: devices() })));
  expect(host.textContent).toContain("archived-user");
  expect(host.textContent).toContain("1 revoked");
  await click("Issue link");
  expect(document.querySelector("form")?.textContent).toContain("72 hours");
});

test("SOCKS5 controls change only a single exact account with per-user pending feedback", async () => {
  const inventory = {
    configured: true,
    canEdit: true,
    users: [
      { username: "Ali", enabled: true, globalDisabled: false },
      { username: "ali", enabled: false, globalDisabled: true },
    ],
  };
  vi.mocked(api).mockImplementation(async (path) =>
    path.startsWith("/api/socks/access?")
      ? structuredClone(inventory)
      : path.startsWith("/api/socks/service?")
        ? socks
        : devices(),
  );
  let confirm: () => void = () => {};
  vi.mocked(postJson).mockImplementation(async () => {
    await new Promise<void>((done) => {
      confirm = done;
    });
    inventory.users[0]!.enabled = false;
    return { ok: true, username: "Ali", enabled: false };
  });
  await act(async () => root.render(h(SocksProxyView, { devices: devices() })));
  await click("User access");
  const toggle = (name: string) =>
    host.querySelector<HTMLButtonElement>(
      `[role="switch"][aria-label="SOCKS5 access for ${name}"]`,
    )!;
  expect(host.textContent).toContain("Global RADIUS account disabled");
  expect(toggle("ali").disabled).toBe(false);
  await act(async () => toggle("Ali").click());
  expect(toggle("Ali").getAttribute("aria-busy")).toBe("true");
  expect(toggle("Ali").getAttribute("aria-checked")).toBe("true");
  expect(toggle("Ali").disabled).toBe(true);
  expect(toggle("ali").disabled).toBe(false);
  expect(postJson).toHaveBeenCalledExactlyOnceWith("/api/socks/access?device=home", {
    username: "Ali",
    enabled: false,
  });
  await act(async () => confirm());
  expect(toggle("Ali").getAttribute("aria-checked")).toBe("false");
  expect(host.textContent).toContain("Change confirmed.");
  expect(postJson).toHaveBeenCalledTimes(1);
});

test("rejects an unconfirmed reply and surfaces the error beside only the affected user", async () => {
  const inventory = {
    configured: true,
    canEdit: true,
    users: [
      { username: "alice", enabled: true, globalDisabled: false },
      { username: "bob", enabled: true, globalDisabled: false },
    ],
  };
  vi.mocked(api).mockImplementation(async (path) =>
    path.startsWith("/api/socks/access?")
      ? inventory
      : path.startsWith("/api/socks/service?")
        ? socks
        : devices(),
  );
  vi.mocked(postJson).mockResolvedValue({ ok: true, username: "bob", enabled: false });
  await act(async () => root.render(h(SocksProxyView, { devices: devices() })));
  await click("User access");
  const toggle = host.querySelector<HTMLButtonElement>(
    '[role="switch"][aria-label="SOCKS5 access for alice"]',
  )!;
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(toggle.closest("li")?.querySelector('[role="alert"]')?.textContent).toContain(
    "did not confirm",
  );
  expect(
    host
      .querySelector('[aria-label="SOCKS5 access for bob"]')
      ?.closest("li")
      ?.querySelector('[role="alert"]'),
  ).toBeNull();
  expect(postJson).toHaveBeenCalledTimes(1);
});

test("read-only policy disables writes and a router without a policy shows no permission switches", async () => {
  const inventory = {
    configured: true,
    canEdit: false,
    users: [{ username: "alice", enabled: true, globalDisabled: false }],
  };
  vi.mocked(api).mockImplementation(async (path) =>
    path.startsWith("/api/socks/access?device=home")
      ? inventory
      : path.startsWith("/api/socks/access?")
        ? { configured: false, canEdit: false, users: [] }
        : path.startsWith("/api/socks/service?")
          ? socks
          : devices(),
  );
  await act(async () => root.render(h(SocksProxyView, { devices: devices() })));
  await click("User access");
  expect(host.querySelector<HTMLButtonElement>('[role="switch"]')?.disabled).toBe(true);
  expect(host.textContent).toContain("read-only access");
  await act(async () => root.render(h(SocksProxyView, { devices: devices("branch") })));
  await click("User access");
  expect(host.textContent).toContain("not configured on this router");
  expect(host.querySelector('[role="switch"]')).toBeNull();
  expect(postJson).not.toHaveBeenCalled();
});

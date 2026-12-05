// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { api, postJson } from "../../ui/observability/api";
import { RadiusMtproxyAccess } from "../../ui/observability/radius-mtproxy-access";
import { telegramConnection } from "../../ui/observability/telegram-connection";
import { AaaView } from "../../ui/observability/aaa";
import { parseViewHash, protocolAccessHash } from "../../ui/observability/navigation";
import { SocksUserAccess, WhatsAppUserAccess } from "../../ui/observability/socks-user-access";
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
    path === "/api/devices"
      ? devices()
      : path.startsWith("/api/aaa/list/um-users?")
        ? {
            available: true,
            rows: [
              { name: "ali@example.net" },
              { name: "Maryam" },
              { name: "maryam" },
              { name: "inactive", flags: "X" },
            ],
          }
        : inventory,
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
  await act(async () => root.render(h(RadiusMtproxyAccess, { key: "home", device: "home" })));
  await click("Rotate secret");
  expect(postJson).not.toHaveBeenCalled();
  await click("Rotate secret", document.querySelector("form")!);
  expect(postJson).toHaveBeenCalledWith("/api/mtproxy/rotate?device=home", { username: "maryam" });
  expect(document.querySelector<HTMLInputElement>("input[readonly]")?.value).toBe(link);
  expect(host.textContent).toContain("pending");
  await act(async () => root.render(h(RadiusMtproxyAccess, { key: "branch", device: "branch" })));
  expect(document.querySelector("input[readonly]")).toBeNull();
  expect(api).toHaveBeenCalledWith("/api/mtproxy/users?device=branch", expect.anything());
});

test("honors separate credential management permissions", async () => {
  load({ ...mt, canIssue: false, canUpdate: true, canRotate: false, canRevoke: false });
  await act(async () => root.render(h(RadiusMtproxyAccess, { key: "home", device: "home" })));
  for (const label of ["Issue link", "Rotate secret", "Revoke"])
    expect(button(label).disabled).toBe(true);
  expect(button("Change expiry").disabled).toBe(false);
  expect(postJson).not.toHaveBeenCalled();
});

test("issues a future-dated link for the exact username and handles renewal and revocation", async () => {
  load(mt);
  vi.mocked(postJson).mockResolvedValue({
    ok: true,
    pending: false,
    links: ["tg://proxy?server=example.test&port=443&secret=fixture-secret"],
  });
  await act(async () => root.render(h(RadiusMtproxyAccess, { key: "home", device: "home" })));
  await click("Issue link");
  const pickUser = document.querySelector<HTMLButtonElement>('form button[role="combobox"]')!;
  expect(button("Issue personal link", document.querySelector("form")!).disabled).toBe(true);
  await act(async () => pickUser.click());
  const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  expect(
    options.find((el) => el.textContent?.includes("inactive"))?.getAttribute("aria-disabled"),
  ).toBe("true");
  expect(
    options.find((el) => el.textContent?.startsWith("maryam"))?.getAttribute("aria-disabled"),
  ).toBe("true");
  expect(
    options.find((el) => el.textContent?.startsWith("Maryam"))?.getAttribute("aria-disabled"),
  ).not.toBe("true");
  expect(document.querySelector('[aria-label="Search User Manager username"]')).not.toBeNull();
  await act(async () =>
    options.find((opt) => opt.textContent?.includes("ali@example.net"))!.click(),
  );
  await click("Issue personal link", document.querySelector("form")!);
  expect(postJson).toHaveBeenCalledWith("/api/mtproxy/issue?device=home", {
    username: "ali@example.net",
    expiresAt: expect.any(String),
  });
  const issued = vi.mocked(postJson).mock.calls[0]?.[1] as { expiresAt: string };
  expect(Date.parse(issued.expiresAt)).toBeGreaterThan(Date.now());
  expect(Date.parse(issued.expiresAt)).toBeLessThanOrEqual(Date.now() + 86_400_000);
  expect(document.querySelector<HTMLImageElement>('img[alt*="QR code"]')?.src).toMatch(
    /^data:image\/gif/,
  );
  expect(document.querySelector('a[href^="tg://proxy?"]')).not.toBeNull();
  expect(document.querySelector('[aria-label="Manual connection"]')?.textContent).toContain(
    "Add Proxy",
  );
  const values = [...document.querySelectorAll<HTMLInputElement>("input[readonly]")].map(
    (el) => el.value,
  );
  expect(values).toEqual(expect.arrayContaining(["example.test", "443", "fixture-secret"]));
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
  await act(async () => root.render(h(RadiusMtproxyAccess, { key: "home", device: "home" })));
  expect(host.textContent).toContain("archived-user");
  expect(host.textContent).toContain("1 revoked");
  await click("Issue link");
  expect(document.querySelector("form")?.textContent).toContain("72 hours");
});

test.each([
  ["SOCKS5", "socks", SocksUserAccess],
  ["WhatsApp", "whatsapp", WhatsAppUserAccess],
] as const)(
  "%s controls change only a single exact account with per-user pending feedback",
  async (label, route, Component) => {
    const inventory = {
      configured: true,
      canEdit: true,
      users: [
        { username: "Ali", enabled: true, globalDisabled: false },
        { username: "ali", enabled: false, globalDisabled: true },
      ],
    };
    vi.mocked(api).mockImplementation(async (path) =>
      path.startsWith(`/api/${route}/access?`) ? structuredClone(inventory) : devices(),
    );
    let confirm: () => void = () => {};
    vi.mocked(postJson).mockImplementation(async () => {
      await new Promise<void>((done) => {
        confirm = done;
      });
      inventory.users[0]!.enabled = false;
      return { ok: true, username: "Ali", enabled: false };
    });
    await act(async () => root.render(h(Component, { key: "home", device: "home" })));
    const toggle = (name: string) =>
      host.querySelector<HTMLButtonElement>(
        `[role="switch"][aria-label="${label} access for ${name}"]`,
      )!;
    expect(host.textContent).toContain("Global RADIUS account disabled");
    expect(toggle("ali").disabled).toBe(false);
    await act(async () => toggle("Ali").click());
    expect(toggle("Ali").getAttribute("aria-busy")).toBe("true");
    expect(toggle("Ali").getAttribute("aria-checked")).toBe("true");
    expect(toggle("Ali").disabled).toBe(true);
    expect(toggle("ali").disabled).toBe(false);
    expect(postJson).toHaveBeenCalledExactlyOnceWith(`/api/${route}/access?device=home`, {
      username: "Ali",
      enabled: false,
    });
    await act(async () => confirm());
    expect(toggle("Ali").getAttribute("aria-checked")).toBe("false");
    expect(host.textContent).toContain("Change confirmed.");
    expect(postJson).toHaveBeenCalledTimes(1);
  },
);

test.each([
  ["socks", SocksUserAccess],
  ["whatsapp", WhatsAppUserAccess],
] as const)(
  "%s applies bulk changes only to matching accounts needing the change",
  async (route, Component) => {
    const path = `/api/${route}/access?device=home`;
    const users = [
      { username: "Alice", enabled: false, globalDisabled: false },
      { username: "alice", enabled: true, globalDisabled: false },
      { username: "albert", enabled: false, globalDisabled: true },
      { username: "alfred", enabled: true, globalDisabled: true },
      { username: "bob", enabled: false, globalDisabled: false },
    ];
    vi.mocked(api).mockImplementation(async () => ({
      configured: true,
      canEdit: true,
      users: structuredClone(users),
    }));
    vi.mocked(postJson).mockImplementation(async (_path, body) => {
      const change = body as { username: string; enabled: boolean };
      users.find((user) => user.username === change.username)!.enabled = change.enabled;
      return { ok: true, ...change };
    });
    await act(async () => root.render(h(Component, { device: "home" })));
    const input = host.querySelector<HTMLInputElement>("input")!;
    async function filter(value: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          value,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await filter("AL");
    await click("Select all");
    const granted = route === "socks" ? ["Alice", "albert"] : ["Alice"];
    expect(postJson).toHaveBeenCalledTimes(granted.length);
    for (const username of granted)
      expect(postJson).toHaveBeenCalledWith(path, { username, enabled: true });
    expect(button("Select all").disabled).toBe(true);

    vi.mocked(postJson).mockClear();
    await click("Deselect all");
    const revoked = [...granted, "alice", "alfred"];
    expect(postJson).toHaveBeenCalledTimes(revoked.length);
    for (const username of revoked)
      expect(postJson).toHaveBeenCalledWith(path, { username, enabled: false });
    expect(button("Deselect all").disabled).toBe(true);
    await filter("no matching username");
    expect(button("Select all").disabled).toBe(true);
    expect(button("Deselect all").disabled).toBe(true);
  },
);

test("bounds concurrent router writes and prevents duplicate bulk submissions", async () => {
  const users = Array.from({ length: 8 }, (_, index) => ({
    username: `test-${index}`,
    enabled: false,
    globalDisabled: false,
  }));
  vi.mocked(api).mockImplementation(async () => ({
    configured: true,
    canEdit: true,
    users: structuredClone(users),
  }));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let active = 0;
  let peak = 0;
  vi.mocked(postJson).mockImplementation(async (_path, body) => {
    const change = body as { username: string; enabled: boolean };
    peak = Math.max(peak, ++active);
    await gate;
    active--;
    users.find((user) => user.username === change.username)!.enabled = change.enabled;
    return { ok: true, ...change };
  });
  await act(async () => root.render(h(SocksUserAccess, { device: "home" })));
  await click("Select all");
  expect(active).toBeGreaterThan(0);
  expect(button("Select all").disabled).toBe(true);
  await click("Select all");
  await act(async () => release());
  expect(peak).toBeLessThanOrEqual(3);
  expect(postJson).toHaveBeenCalledTimes(users.length);
  expect(users.every((user) => user.enabled)).toBe(true);
});

test("retries only unconfirmed bulk access changes", async () => {
  const users = [
    { username: "alice", enabled: false, globalDisabled: false },
    { username: "bob", enabled: false, globalDisabled: false },
  ];
  vi.mocked(api).mockImplementation(async () => ({
    configured: true,
    canEdit: true,
    users: structuredClone(users),
  }));
  let failBob = true;
  vi.mocked(postJson).mockImplementation(async (_path, body) => {
    const { username, enabled } = body as { username: string; enabled: boolean };
    if (username === "bob" && failBob) throw new Error("Policy unavailable");
    users.find((user) => user.username === username)!.enabled = enabled;
    return { ok: true, username, enabled };
  });
  await act(async () => root.render(h(SocksUserAccess, { device: "home" })));
  await click("Select all");
  expect(postJson).toHaveBeenCalledTimes(2);
  const bob = host.querySelector('[aria-label="SOCKS5 access for bob"]')!;
  expect(bob.getAttribute("aria-checked")).toBe("false");
  expect(bob.closest("li")?.querySelector('[role="alert"]')?.textContent).toContain(
    "Policy unavailable",
  );
  failBob = false;
  vi.mocked(postJson).mockClear();
  await click("Select all");
  expect(postJson).toHaveBeenCalledExactlyOnceWith("/api/socks/access?device=home", {
    username: "bob",
    enabled: true,
  });
  expect(button("Select all").disabled).toBe(true);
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
    path.startsWith("/api/socks/access?") ? inventory : devices(),
  );
  vi.mocked(postJson).mockResolvedValue({ ok: true, username: "bob", enabled: false });
  await act(async () => root.render(h(SocksUserAccess, { key: "home", device: "home" })));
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
        : devices(),
  );
  await act(async () => root.render(h(SocksUserAccess, { key: "home", device: "home" })));
  expect(host.querySelector<HTMLButtonElement>('[role="switch"]')?.disabled).toBe(true);
  expect(button("Select all").disabled).toBe(true);
  expect(button("Deselect all").disabled).toBe(true);
  expect(host.textContent).toContain("read-only access");
  await act(async () => root.render(h(SocksUserAccess, { key: "branch", device: "branch" })));
  expect(host.textContent).toContain("not configured on this router");
  expect(host.querySelector('[role="switch"]')).toBeNull();
  expect(postJson).not.toHaveBeenCalled();
});

test("deep links both protocols to the specified RADIUS router and honours browser navigation", async () => {
  const branch = "branch & north";
  const routers = {
    server: "test",
    defaultDevice: "home",
    devices: [{ name: "home" }, { name: branch }],
  };
  vi.mocked(api).mockImplementation(async (path) => (path === "/api/devices" ? routers : mt));
  const target = protocolAccessHash(branch, "mtproxy");
  expect(parseViewHash(target)).toBe("aaa");
  expect(parseViewHash("#aaa/not-a-tab")).toBeNull();
  history.replaceState(null, "", target);
  try {
    await act(async () => root.render(h(AaaView)));
    expect(host.textContent).toContain("MTProxy personal links");
    expect(api).toHaveBeenCalledWith(
      `/api/mtproxy/users?device=${encodeURIComponent(branch)}`,
      expect.anything(),
    );
    expect(api).not.toHaveBeenCalledWith(expect.stringContaining("device=home"), expect.anything());
    await act(async () => {
      history.replaceState(null, "", "#aaa/protocol-access?device=missing");
      window.dispatchEvent(new Event("hashchange"));
    });
    expect(host.textContent).toContain("Select an enabled router");
    expect(host.querySelector('[role="switch"]')).toBeNull();
  } finally {
    history.replaceState(null, "", "#aaa");
  }
});

test.each(["socks5", "whatsapp"] as const)(
  "adopted %s policy replaces the native access switches",
  async (protocol) => {
    const routers = { server: "test", defaultDevice: "home", devices: [{ name: "home" }] };
    const policy = {
      enabled: true,
      defaultAllow: false,
      revision: 1,
      adopted: true,
      canEdit: true,
      accounts: [{ username: "alice", globalDisabled: false }],
      overrides: [],
      pending: [],
      profiles: [],
    };
    vi.mocked(api).mockImplementation(async (path) => (path === "/api/devices" ? routers : policy));
    history.replaceState(null, "", protocolAccessHash("home", protocol));
    try {
      await act(async () => root.render(h(AaaView)));
      expect(host.textContent).toContain("Proxy portal access");
      expect(host.textContent).toContain("alice");
      expect(host.textContent).not.toContain("Select all");
      expect(api).not.toHaveBeenCalledWith(
        expect.stringContaining(
          protocol === "socks5" ? "/api/socks/access" : "/api/whatsapp/access",
        ),
        expect.anything(),
      );
    } finally {
      history.replaceState(null, "", "#aaa");
    }
  },
);

test("camera and app links carry the same Telegram server, port and exact secret", () => {
  const connection = telegramConnection(
    "tg://proxy?secret=dd00000000000000000000000000000000&port=2443&server=2001%3Adb8%3A%3A1",
  )!;
  expect(connection.webLink).toBe(
    "https://t.me/proxy?server=2001%3Adb8%3A%3A1&port=2443&secret=dd00000000000000000000000000000000",
  );
  expect(new URL(connection.appLink).search).toBe(new URL(connection.webLink).search);
  expect(telegramConnection("tg://proxy?server=a&port=80&secret=x&secret=y")).toBeNull();
  expect(telegramConnection("https://example.test/proxy?server=a&port=443&secret=x")).toBeNull();
});

// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { api, postJson } from "../../ui/observability/services/api";
import { RadiusMtproxyAccess } from "../../ui/observability/pages/proxies/radius-mtproxy-access";
import { telegramConnection } from "../../ui/observability/pages/alerts/telegram-connection";
import { matrixProtocolLabels } from "../../ui/observability/pages/portal/portal-matrix-model";
import { PortalPolicyPanel } from "../../ui/observability/pages/portal/portal-policy";
import { DashboardContext } from "../../ui/observability/hooks/use-dashboard";
import { PortalAtlasView } from "../../ui/observability/pages/portal/portal-atlas";
import type { PortalUserRule } from "../../src/observability/portal-access";
import { AaaView } from "../../ui/observability/pages/aaa/aaa";
import { parseViewHash, protocolAccessHash } from "../../ui/observability/routing/navigation";
import {
  SocksUserAccess,
  WhatsAppUserAccess,
} from "../../ui/observability/pages/proxies/socks-user-access";
import type { DevicesPayload } from "../../ui/observability/types";

vi.mock("../../ui/observability/services/api", () => ({ api: vi.fn(), postJson: vi.fn() }));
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

const testProtocols = ["openvpn", "wireguard", "socks5", "mtproxy", "whatsapp"] as const;

function loadProtocolMatrix(routers: DevicesPayload, usernames = ["alice"]) {
  const policies = {
    enabled: true,
    defaultAllow: false,
    revision: 1,
    adopted: true,
    canEdit: true,
    overrides: [],
    pending: [],
    profiles: [],
  };
  vi.mocked(api).mockImplementation(async (path) => {
    const { pathname } = new URL(path, "https://dashboard.test");
    if (pathname === "/api/devices") return routers;
    if (pathname === "/api/portal-admin/matrix")
      return {
        accounts: usernames.map((username) => ({ username, globalDisabled: false })),
        protocols: Object.fromEntries(testProtocols.map((p) => [p, policies])),
      };
    if (pathname === "/api/mtproxy/users") return mt;
    return {};
  });
}

function reads(pathname: string) {
  return vi
    .mocked(api)
    .mock.calls.map(([path]) => new URL(path, "https://dashboard.test"))
    .filter((url) => url.pathname === pathname);
}

test("deep links into the specified router and protocol and invalidates the matrix on browser navigation", async () => {
  const branch = "branch & north";
  loadProtocolMatrix({
    server: "test",
    defaultDevice: "home",
    devices: [{ name: "home" }, { name: branch }],
  } as DevicesPayload);
  const target = protocolAccessHash(branch, "mtproxy");
  expect(parseViewHash(target)).toBe("aaa");
  expect(parseViewHash("#aaa/not-a-tab")).toBeNull();
  history.replaceState(null, "", target);
  try {
    await act(async () => root.render(h(AaaView)));
    const matrix = host.querySelector("table");
    expect(
      matrix
        ?.querySelector('button[aria-label^="Telegram MTProxy router policy"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(host.textContent).toContain("MTProxy personal links");
    expect(
      reads("/api/mtproxy/users").some((url) => url.searchParams.get("device") === branch),
    ).toBe(true);
    const matrixReads = reads("/api/portal-admin/matrix");
    expect(matrixReads.length).toBeGreaterThan(0);
    expect(matrixReads.every((url) => url.searchParams.get("device") === branch)).toBe(true);
    expect(
      reads("/api/portal-admin/operations").some(
        (url) =>
          url.searchParams.get("protocol") === "mtproxy" &&
          url.searchParams.get("device") === branch,
      ),
    ).toBe(true);
    await act(async () => {
      history.replaceState(null, "", "#aaa/protocol-access?device=missing");
      window.dispatchEvent(new Event("hashchange"));
    });
    expect(host.textContent).toContain("Select an enabled router");
    expect(host.querySelector('button[aria-label^="alice,"]')).toBeNull();
    expect(postJson).not.toHaveBeenCalled();
  } finally {
    history.replaceState(null, "", "#aaa");
  }
});

test.each(["socks5", "whatsapp"] as const)(
  "adopted %s policy shows all five protocols and opens the account report without writing a grant",
  async (protocol) => {
    loadProtocolMatrix(devices());
    history.replaceState(null, "", protocolAccessHash("home", protocol));
    try {
      await act(async () => root.render(h(AaaView)));
      const cells = host.querySelectorAll<HTMLButtonElement>('table button[aria-label^="alice,"]');
      expect(cells).toHaveLength(5);
      const label = protocol === "socks5" ? "SOCKS5" : "WhatsApp Proxy";
      const chosen = Array.from(cells).find((cell) =>
        cell.getAttribute("aria-label")?.startsWith(`alice, ${label}:`),
      )!;
      await act(async () => chosen.click());
      for (const endpoint of ["operations", "history"]) {
        const scoped = reads(`/api/portal-admin/${endpoint}`).some(
          (url) =>
            url.searchParams.get("username") === "alice" &&
            url.searchParams.get("protocol") === protocol &&
            url.searchParams.get("device") === "home",
        );
        expect(scoped).toBe(true);
      }
      expect(chosen.getAttribute("aria-pressed")).toBe("true");
      expect(postJson).not.toHaveBeenCalled();
      expect(
        reads(protocol === "socks5" ? "/api/socks/access" : "/api/whatsapp/access"),
      ).toHaveLength(0);
    } finally {
      history.replaceState(null, "", "#aaa");
    }
  },
);

const baseColumn = () => ({
  enabled: true,
  defaultAllow: false,
  revision: 4,
  adopted: true,
  canEdit: true,
  overrides: [] as { username: string; rule: PortalUserRule }[],
  pending: [] as { username: string; enabled: number; issue: string }[],
  profiles: [],
});
function editableMatrix() {
  const snapshot = {
    inventoryRevision: "a".repeat(64),
    accounts: [
      { username: "Ali", globalDisabled: false },
      { username: "ali", globalDisabled: false },
      { username: "disabled", globalDisabled: true },
      { username: "replaced", globalDisabled: true, identityChanged: true },
    ],
    protocols: Object.fromEntries(testProtocols.map((p) => [p, baseColumn()])) as Record<
      (typeof testProtocols)[number],
      ReturnType<typeof baseColumn>
    >,
  };
  vi.mocked(api).mockImplementation(async (path) =>
    path.startsWith("/api/portal-admin/matrix?") ? structuredClone(snapshot) : {},
  );
  return snapshot;
}
const drawEditableMatrix = (protocol: (typeof testProtocols)[number] = "socks5") =>
  act(async () =>
    root.render(
      h(PortalPolicyPanel, {
        device: "branch & north",
        protocol,
        selectProtocol: vi.fn(),
      }),
    ),
  );
function inlineSwitch(protocol: string, username: string) {
  return host.querySelector<HTMLButtonElement>(
    `table [role="switch"][aria-label="${protocol} access for ${username}"]`,
  );
}

test("inline toggle updates exactly one account and protocol, then restores inheritance with the new revision", async () => {
  const snapshot = editableMatrix();
  const view = snapshot.protocols.whatsapp;
  let finish: () => void = () => {};
  vi.mocked(postJson).mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    view.revision++;
    view.overrides.push({ username: "Ali", rule: "allow" });
    return { ok: true };
  });
  await drawEditableMatrix();
  const toggle = inlineSwitch("WhatsApp Proxy", "Ali")!;
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  await act(async () => {
    toggle.click();
    toggle.click();
  });
  expect(postJson).toHaveBeenCalledTimes(1);
  expect(postJson).toHaveBeenCalledWith("/api/portal-admin/policy?device=branch%20%26%20north", {
    scope: "user",
    protocol: "whatsapp",
    username: "Ali",
    rule: "allow",
    revision: 4,
  });
  expect(host.querySelector(".portal-selection-trigger")?.getAttribute("aria-expanded")).toBe(
    "false",
  );
  await act(async () => finish());
  expect(inlineSwitch("WhatsApp Proxy", "Ali")?.getAttribute("aria-checked")).toBe("true");
  expect(inlineSwitch("WhatsApp Proxy", "ali")?.getAttribute("aria-checked")).toBe("false");
  expect(inlineSwitch("SOCKS5", "Ali")?.getAttribute("aria-checked")).toBe("false");
  expect(
    reads("/api/portal-admin/operations").every((url) => !url.searchParams.has("username")),
  ).toBe(true);
  vi.mocked(postJson).mockImplementationOnce(async () => {
    view.overrides = [];
    view.revision++;
    return { ok: true };
  });
  const resetLabel = "Use WhatsApp Proxy default for Ali";
  const reset = host.querySelector<HTMLButtonElement>(`table button[aria-label="${resetLabel}"]`)!;
  await act(async () => reset.click());
  expect(postJson).toHaveBeenLastCalledWith(
    "/api/portal-admin/policy?device=branch%20%26%20north",
    {
      scope: "user",
      protocol: "whatsapp",
      username: "Ali",
      rule: "inherit",
      revision: 5,
    },
  );
  expect(inlineSwitch("WhatsApp Proxy", "Ali")?.getAttribute("aria-checked")).toBe("false");
  expect(host.querySelector(`table button[aria-label="${resetLabel}"]`)).toBeNull();
});

test("ineligible matrix cells retain inspection but cannot write an override", async () => {
  const { protocols } = editableMatrix();
  protocols.openvpn.adopted = false;
  protocols.wireguard.enabled = false;
  protocols.mtproxy.canEdit = false;
  protocols.whatsapp.pending.push({ username: "Ali", enabled: 1, issue: "Gateway pending" });
  await drawEditableMatrix();
  for (const [protocol, user] of [
    ["OpenVPN", "Ali"],
    ["WireGuard", "Ali"],
    ["Telegram MTProxy", "Ali"],
    ["WhatsApp Proxy", "Ali"],
    ["SOCKS5", "disabled"],
    ["SOCKS5", "replaced"],
  ]) {
    expect(inlineSwitch(protocol!, user!)?.disabled ?? true).toBe(true);
    expect(host.querySelector(`table button[aria-label^="${user}, ${protocol}:"]`)).not.toBeNull();
  }
  expect(inlineSwitch("SOCKS5", "Ali")?.disabled).toBe(false);
  vi.mocked(api).mockRejectedValue(new Error("Fixture snapshot unavailable"));
  await act(async () =>
    host.querySelector<HTMLButtonElement>('button[aria-label="Refresh access matrix"]')!.click(),
  );
  expect(inlineSwitch("SOCKS5", "Ali")?.disabled ?? true).toBe(true);
  expect(postJson).not.toHaveBeenCalled();
});

test("bulk actions review the full roster and submit only the confirmed protocol", async () => {
  const { protocols, inventoryRevision } = editableMatrix();
  protocols.wireguard.adopted = false;
  protocols.wireguard.enabled = false;
  protocols.mtproxy.canEdit = false;
  await drawEditableMatrix();
  const grant = host.querySelector<HTMLButtonElement>(
    '[aria-label="Grant WireGuard access to all accounts"]',
  )!;
  const revoke = host.querySelector<HTMLButtonElement>(
    '[aria-label="Revoke WireGuard access from all accounts"]',
  )!;
  expect(host.querySelectorAll(".pam-bulk-button")).toHaveLength(10);
  expect(
    host.querySelector<HTMLButtonElement>(
      '[aria-label="Grant Telegram MTProxy access to all accounts"]',
    )?.disabled,
  ).toBe(true);
  const input = host.querySelector<HTMLInputElement>('[aria-label="Find a matrix account"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      input,
      "replaced",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.querySelectorAll("tbody tr[data-matrix-row]")).toHaveLength(1);
  await act(async () => grant.click());
  const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]')!;
  expect(dialog().textContent).toContain("2 current RADIUS accounts");
  expect(dialog().textContent).toContain("turns on WireGuard in the portal");
  expect(dialog().textContent).toContain("native gateway");
  await click("Cancel", dialog());
  expect(postJson).not.toHaveBeenCalled();
  await act(async () => revoke.click());
  expect(dialog().textContent).toContain("3 current RADIUS accounts");
  vi.mocked(postJson).mockResolvedValueOnce({ ok: true, affected: 3, pending: 1 });
  await click("Revoke access", dialog());
  expect(postJson).toHaveBeenLastCalledWith(
    "/api/portal-admin/policy?device=branch%20%26%20north",
    {
      scope: "bulk",
      protocol: "wireguard",
      rule: "block",
      revision: 4,
      inventoryRevision,
    },
  );
  expect(host.textContent).toContain("1 gateway update pending");
  await act(async () => grant.click());
  vi.mocked(postJson).mockResolvedValueOnce({ ok: true, affected: 2, pending: 0 });
  await click("Grant access", dialog());
  expect(postJson).toHaveBeenLastCalledWith(
    "/api/portal-admin/policy?device=branch%20%26%20north",
    {
      scope: "bulk",
      protocol: "wireguard",
      rule: "allow",
      revision: 4,
      inventoryRevision,
      enableIfOff: true,
    },
  );
});

const inspector = () => host.querySelector<HTMLElement>('[aria-label="Selected access policy"]')!;

async function inspectAccount(protocol: (typeof testProtocols)[number], username: string) {
  const name = `${username}, ${matrixProtocolLabels[protocol]}:`;
  await act(async () =>
    host.querySelector<HTMLButtonElement>(`table button[aria-label^="${name}"]`)!.click(),
  );
}

function decision(value: PortalUserRule) {
  return inspector().querySelector<HTMLButtonElement>(`[role="radio"][value="${value}"]`)!;
}

test("the router preview accounts for individual grants and disabled accounts before applying the draft", async () => {
  const snapshot = editableMatrix();
  const policy = snapshot.protocols.socks5;
  policy.overrides.push({ username: "Ali", rule: "allow" });
  await drawEditableMatrix();
  await act(async () =>
    inspector().querySelector<HTMLButtonElement>("button[aria-expanded]")!.click(),
  );
  const total = (tone: string) =>
    inspector().querySelector(
      `[aria-label="Projected access after saving"] [data-tone="${tone}"] b`,
    )?.textContent;
  expect([total("allow"), total("block")]).toEqual(["1", "3"]);
  expect(inspector().querySelector(".policy-impact-change")).toBeNull();
  expect(button("Apply to this router", inspector()).disabled).toBe(true);
  await act(async () => decision("allow").click());
  expect([total("allow"), total("block")]).toEqual(["2", "2"]);
  expect(inspector().textContent).toContain("1 account gains access");
  const offer = inspector().querySelector<HTMLButtonElement>('[role="switch"]')!;
  await act(async () => offer.click());
  expect([total("allow"), total("block")]).toEqual(["0", "4"]);
  expect(inspector().textContent).toContain("1 account loses access");
  expect(postJson).not.toHaveBeenCalled();
  vi.mocked(postJson).mockResolvedValueOnce({ ok: true });
  await click("Apply and block all", inspector());
  expect(postJson).toHaveBeenCalledExactlyOnceWith(
    "/api/portal-admin/policy?device=branch%20%26%20north",
    { scope: "global", protocol: "socks5", enabled: false, defaultAllow: true, revision: 4 },
  );
});

test.each(testProtocols)(
  "the %s inspector previews an account draft and saves only the chosen principal",
  async (protocol) => {
    editableMatrix();
    await drawEditableMatrix(protocol);
    await inspectAccount(protocol, "Ali");
    const result = () =>
      inspector().querySelector('[aria-label="Account access preview"] .policy-decision strong')
        ?.textContent;
    expect(decision("inherit").getAttribute("aria-checked")).toBe("true");
    expect(result()).toBe("Blocked");
    expect(Boolean(inspector().querySelector('input[type="file"]'))).toBe(
      protocol === "wireguard" || protocol === "openvpn",
    );
    expect(button("Save account access", inspector()).disabled).toBe(true);
    await act(async () => decision("allow").click());
    expect(result()).toBe("Allowed");
    expect(postJson).not.toHaveBeenCalled();
    vi.mocked(postJson).mockResolvedValueOnce({ ok: true });
    await click("Save account access", inspector());
    expect(postJson).toHaveBeenCalledExactlyOnceWith(
      "/api/portal-admin/policy?device=branch%20%26%20north",
      { scope: "user", protocol, username: "Ali", rule: "allow", revision: 4 },
    );
  },
);

test("read-only account inspection exposes pending sync and the inactive router without enabling writes", async () => {
  const policy = editableMatrix().protocols.wireguard;
  policy.enabled = false;
  policy.canEdit = false;
  policy.overrides.push({ username: "Ali", rule: "allow" });
  policy.pending.push({ username: "Ali", enabled: 1, issue: "Relay unavailable" });
  await drawEditableMatrix("wireguard");
  await inspectAccount("wireguard", "Ali");
  expect(decision("allow").getAttribute("aria-checked")).toBe("true");
  expect(decision("allow").disabled).toBe(true);
  expect(inspector().querySelector('[aria-label="Account access preview"]')?.textContent).toContain(
    "Portal off",
  );
  expect(inspector().textContent).toContain("Relay unavailable");
  expect(button("Retry updates", inspector()).disabled).toBe(true);
  expect(button("Save account access", inspector()).disabled).toBe(true);
  expect(postJson).not.toHaveBeenCalled();
});

test("native gateway control and a disabled RADIUS account keep their own decision states", async () => {
  const policy = editableMatrix().protocols.openvpn;
  policy.adopted = false;
  policy.enabled = false;
  await drawEditableMatrix("openvpn");
  await inspectAccount("openvpn", "Ali");
  const result = () =>
    inspector().querySelector('[aria-label="Account access preview"] .policy-decision strong')
      ?.textContent;
  expect(result()).toBe("Gateway managed");
  await inspectAccount("openvpn", "disabled");
  expect(result()).toBe("RADIUS disabled");
  expect(postJson).not.toHaveBeenCalled();
});

test("a conflicting inline change is reported and the next click uses the reloaded revision", async () => {
  const { protocols } = editableMatrix();
  await drawEditableMatrix();
  vi.mocked(postJson).mockImplementationOnce(async () => {
    protocols.socks5.revision = 7;
    protocols.socks5.defaultAllow = true;
    throw new Error("The access policy changed. Refresh and retry.");
  });
  await act(async () => inlineSwitch("SOCKS5", "Ali")!.click());
  expect(host.querySelector("table")?.textContent).toContain("The access policy changed");
  expect(inlineSwitch("SOCKS5", "Ali")?.getAttribute("aria-checked")).toBe("true");
  vi.mocked(postJson).mockImplementationOnce(async () => {
    protocols.socks5.revision++;
    protocols.socks5.overrides.push({ username: "Ali", rule: "block" });
    return { ok: true };
  });
  await act(async () => inlineSwitch("SOCKS5", "Ali")!.click());
  expect(postJson).toHaveBeenLastCalledWith(
    "/api/portal-admin/policy?device=branch%20%26%20north",
    {
      scope: "user",
      protocol: "socks5",
      username: "Ali",
      rule: "block",
      revision: 7,
    },
  );
  expect(inlineSwitch("SOCKS5", "Ali")?.getAttribute("aria-checked")).toBe("false");
});

test("pages a large directory and filters across accounts outside the rendered page", async () => {
  const usernames = Array.from({ length: 95 }, (_, i) => `user-${String(i + 1).padStart(3, "0")}`);
  loadProtocolMatrix(devices(), usernames);
  history.replaceState(null, "", protocolAccessHash("home", "socks5"));
  try {
    await act(async () => root.render(h(AaaView)));
    const matrix = host.querySelector("table")!;
    expect(matrix.querySelectorAll("tbody tr").length).toBe(40);
    const next = host.querySelector<HTMLButtonElement>('[aria-label="Next accounts"]')!;
    await act(async () => next.click());
    expect(matrix.querySelector("tbody tr")?.textContent).toContain("user-041");
    await act(async () => next.click());
    expect(matrix.querySelectorAll("tbody tr").length).toBe(15);
    expect(next.disabled).toBe(true);
    const input = host.querySelector<HTMLInputElement>('[aria-label="Find a matrix account"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "user-001",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(matrix.querySelectorAll("tbody tr").length).toBe(1);
    expect(matrix.querySelector("tbody tr")?.textContent).toContain("user-001");
    expect(reads("/api/portal-admin/matrix")).toHaveLength(1);
    expect(postJson).not.toHaveBeenCalled();
  } finally {
    history.replaceState(null, "", "#aaa");
  }
});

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

test("Portal Atlas explains an unavailable RADIUS matrix for the selected router", async () => {
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.startsWith("/api/portal-admin/matrix"))
      throw new Error("Cannot verify account metadata.");
    return {};
  });
  await act(async () => root.render(h(PortalAtlasView, { devices: devices("branch") })));
  expect(host.textContent).toContain("RADIUS policies are unavailable on branch");
  expect(host.textContent).toContain("Cannot verify account metadata.");
  expect(postJson).not.toHaveBeenCalled();
});

test("a router without User Manager skips matrix polling but still allows an explicit retry", async () => {
  const branch = devices("branch");
  loadProtocolMatrix(branch);
  const value = {
    capabilities: { branch: { packages: ["routeros"] } },
  } as unknown as React.ContextType<typeof DashboardContext>;
  await act(async () =>
    root.render(h(DashboardContext.Provider, { value }, h(PortalAtlasView, { devices: branch }))),
  );
  expect(host.textContent).toContain("no active User Manager");
  expect(reads("/api/portal-admin/matrix")).toHaveLength(0);
  await click("Refresh", host);
  expect(reads("/api/portal-admin/matrix")).toHaveLength(1);
  expect(postJson).not.toHaveBeenCalled();
});

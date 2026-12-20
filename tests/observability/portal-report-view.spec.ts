// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { api, postJson } from "../../ui/observability/services/api";
import { PortalOperationsPanel } from "../../ui/observability/pages/portal/portal-operations";
import { GlobalRule, UserRule } from "../../ui/observability/pages/portal/portal-policy-editors";

vi.mock("../../ui/observability/services/api", () => ({ api: vi.fn(), postJson: vi.fn() }));

const props = {
  protocol: "whatsapp" as const,
  device: "home",
  title: "WhatsApp Proxy",
  accounts: ["faye"],
  account: "faye",
  selectAccount: vi.fn(),
  canEdit: false,
};
const inventory = {
  globalLimit: 2,
  maxLimit: 32,
  inventoryComplete: true,
  pageSize: 50,
  capacity: { limit: 6, used: 0 },
  counts: { resources: 0, inUse: 0, activity: 1 },
  overrides: [],
  items: [],
  activity: [
    {
      id: "ev1",
      at: 1,
      username: "faye",
      protocol: null,
      actor: "user",
      action: "login",
      resourceId: null,
    },
  ],
};

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

test("keeps portal activity readable beside a failed traffic report and limits every read to the selected account", async () => {
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.includes("/operations?")) return inventory;
    throw new Error("Traffic collection unavailable");
  });
  await act(async () => root.render(h(PortalOperationsPanel, props)));
  expect(host.querySelector('[aria-label="Portal audit events"]')?.textContent).toContain(
    "Signed in",
  );
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "Traffic collection unavailable",
  );
  expect(host.querySelector(".portal-report")?.textContent).toContain(
    "Issued connections & limits",
  );
  const capInput = host.querySelector<HTMLInputElement>('input[role="spinbutton"]');
  expect(capInput?.disabled).toBe(true);
  for (const [path] of vi.mocked(api).mock.calls)
    expect(new URL(path, "http://localhost").searchParams.get("username")).toBe("faye");
  expect(postJson).not.toHaveBeenCalled();
});
test("a removed or replaced account cannot silently widen the report to all accounts", async () => {
  await act(async () => root.render(h(PortalOperationsPanel, { ...props, accounts: [] })));
  expect(host.textContent).toContain("Reports are unavailable for this account.");
  expect(api).not.toHaveBeenCalled();
  await act(async () => host.querySelector("button")?.click());
  expect(props.selectAccount).toHaveBeenCalledWith(null);
});

test("uses the gateway's separate disconnect permission and requires confirmation for the selected account", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.includes("/operations?")
      ? inventory
      : {
          asOf: 10,
          measured: false,
          status: "waiting",
          intervalOnly: false,
          canDisconnect: true,
          total: 0,
          pageSize: 50,
          rows: [],
          series: [],
        },
  );
  vi.mocked(postJson).mockResolvedValue({ ok: true });
  await act(async () => root.render(h(PortalOperationsPanel, props)));
  const action = (label: string) =>
    [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === label)!;
  await act(async () => action("Disconnect account sessions").click());
  expect(postJson).not.toHaveBeenCalled();
  await act(async () => action("Disconnect all for faye").click());
  expect(postJson).toHaveBeenCalledWith("/api/portal-admin/disconnect?device=home", {
    protocol: "whatsapp",
    username: "faye",
  });
});

test("GlobalRule and UserRule surface protocol-specific issuance cap editors for MTProto, SOCKS5, and WireGuard", async () => {
  const save = vi.fn().mockResolvedValue(true);
  const view = {
    enabled: true,
    defaultAllow: true,
    revision: 2,
    adopted: true,
    canEdit: true,
    overrides: [],
    pending: [],
    profiles: ["faye"],
    accounts: [{ username: "faye", globalDisabled: false }],
    limits: {
      capacity: { limit: 20, used: 2 },
      globalLimit: 3,
      maxLimit: 32,
      overrides: [{ username: "faye", limit: 5 }],
    },
  };
  await act(async () =>
    root.render(h(GlobalRule, { view, protocol: "mtproxy", save, busy: false })),
  );
  expect(host.textContent).toContain("Portal issuance caps (Telegram MTProto links)");
  expect(host.textContent).toContain("Router-wide Telegram MTProto links cap");
  expect(host.textContent).toContain("Default Telegram MTProto links per account");
  expect(host.textContent).toContain("1 custom account");
  expect(host.querySelector(".cap-ring")).not.toBeNull();
  expect(host.querySelector(".cap-slots")).not.toBeNull();
  expect(host.querySelector('[role="slider"]')).not.toBeNull();

  // Clicking a quick preset chip marks the card dirty, shows the delta pill, and allows saving.
  const preset50 = [...host.querySelectorAll<HTMLButtonElement>(".cap-chip")].find(
    (btn) => btn.textContent?.trim() === "50",
  )!;
  await act(async () => preset50.click());
  const poolForm = host.querySelector<HTMLFormElement>('form[data-kind="pool"]')!;
  expect(poolForm.dataset.dirty).toBe("true");
  expect(poolForm.querySelector(".cap-delta")?.textContent).toContain("20");
  expect(poolForm.querySelector(".cap-delta")?.textContent).toContain("50");
  expect(poolForm.querySelector(".cap-step")).not.toBeNull();
  await act(async () => {
    poolForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(save).toHaveBeenCalledWith("capacity", { limit: 50 });

  // Clicking the deck + button increments the value cleanly.
  const incBtn = poolForm.querySelector<HTMLButtonElement>('button[aria-label^="Increase "]')!;
  await act(async () => incBtn.click());
  expect(poolForm.querySelector<HTMLInputElement>('input[role="spinbutton"]')?.value).toBe("51");

  await act(async () =>
    root.render(
      h(GlobalRule, {
        view: {
          ...view,
          limits: { capacity: { limit: 10, used: 1 }, globalLimit: 1, maxLimit: 1, overrides: [] },
        },
        protocol: "wireguard",
        save,
        busy: false,
      }),
    ),
  );
  expect(host.textContent).toContain("Portal issuance caps (WireGuard peers)");

  await act(async () =>
    root.render(
      h(UserRule, {
        view: {
          ...view,
          limits: { capacity: { limit: 8, used: 0 }, globalLimit: 1, maxLimit: 1, overrides: [] },
        },
        protocol: "socks5",
        username: "faye",
        save,
        busy: false,
      }),
    ),
  );
  expect(host.textContent).toContain("Account issuance cap (SOCKS5 connections)");
});

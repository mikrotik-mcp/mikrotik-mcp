import type { HTMLButtonElement, Window } from "happy-dom";
import { readFileSync } from "node:fs";
import { parsePortalShell, portalWindow } from "./utils/portal-shell";
import { afterEach, expect, test, vi } from "vite-plus/test";

const assets = new URL("../deployments/portal/crates/gateway/central/", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, assets), "utf8");
const windows: Window[] = [];
const storageKey = "proxy-portal-language";

function open(languages: string[], saved?: string, denyStorage = false) {
  const win = portalWindow();
  windows.push(win);
  Object.defineProperty(win.navigator, "languages", { value: languages });
  if (saved) win.localStorage.setItem(storageKey, saved);
  if (denyStorage)
    Object.defineProperty(win, "localStorage", {
      get() {
        throw new Error("storage disabled");
      },
    });
  const shell = parsePortalShell(win);
  win.document.head.replaceChildren(...Array.from(shell.head.childNodes));
  win.document.body.replaceChildren(...Array.from(shell.body.childNodes));
  for (const attr of shell.documentElement.attributes)
    win.document.documentElement.setAttribute(attr.name, attr.value ?? "");
  win.eval(read("locale.js"));
  win.eval(read("portal-app.js"));
  return win;
}

afterEach(async () => {
  for (const win of windows.splice(0)) {
    await win.happyDOM.abort();
    win.close();
  }
});

test("the first supported browser language localizes the login and PWA controls while preserving the manifest", () => {
  const doc = open(["de-DE", "fa-IR", "en"]).document;
  expect(doc.documentElement.lang).toBe("fa");
  expect(doc.documentElement.dir).toBe("rtl");
  expect(doc.querySelector("#signin h1")?.textContent?.trim()).toBe("خوش آمدید");
  expect(doc.querySelector("#username")?.getAttribute("placeholder")).toBe("نام کاربری شما");
  expect(doc.querySelector(".remember-choice span")?.textContent).toBe("مرا بخاطر بسپر");
  expect(doc.querySelector("#login-submit .signin-pending[data-fa]")?.textContent).toBe(
    "در حال ورود…",
  );
  expect(doc.querySelector("#install-steps")?.textContent).toMatch(/[آ-ی]/);
  expect(doc.querySelector('link[rel="manifest"]')?.getAttribute("href")).toBe(
    "/manifest.webmanifest",
  );
  expect(doc.querySelector("option[data-fa]")?.textContent).toMatch(/[آ-ی]/);
});

test("an explicit choice survives reopening and follows changes from another tab", () => {
  const win = open(["fa-IR"], "en");
  const doc = win.document;
  expect(doc.documentElement.lang).toBe("en");
  doc.querySelector<HTMLButtonElement>('#signin [data-language="fa"]')!.click();
  expect(win.localStorage.getItem(storageKey)).toBe("fa");
  expect(doc.querySelectorAll('[data-language="fa"][aria-pressed="true"]')).toHaveLength(2);
  expect(open(["en-US"], win.localStorage.getItem(storageKey)!).document.documentElement.dir).toBe(
    "rtl",
  );
  win.dispatchEvent(new win.StorageEvent("storage", { key: storageKey, newValue: "en" }));
  expect(doc.documentElement.dir).toBe("ltr");
  expect(doc.querySelector("#username")?.getAttribute("placeholder")).toBe("Your username");
  expect(doc.querySelector("#signin h1")?.textContent?.trim()).toBe("Welcome back");
  expect(doc.querySelector('link[rel="manifest"]')?.getAttribute("href")).toBe(
    "/manifest.webmanifest",
  );
});

test("unsupported or unavailable preferences fall back to English and still permit switching", () => {
  expect(open(["de-DE"], "invalid").document.documentElement.lang).toBe("en");
  const win = open(["de-DE"], undefined, true);
  expect(win.document.documentElement.lang).toBe("en");
  win.document.querySelector<HTMLButtonElement>('#signin [data-language="fa"]')!.click();
  expect(win.document.documentElement.lang).toBe("fa");
});

test("Persian WhatsApp networks follow the verified peer without requiring browser notifications", async () => {
  const win = open(["fa"]);
  const doc = win.document;
  const peer = "192.0.2.21";
  const old = "192.0.2.20";
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    const status = { username: "alice", peer };
    if (path === "/network-status")
      return Response.json({
        ...status,
        state: "changed",
        reason: "network-changed",
        autoRenew: true,
        networks: [old],
        changeId: "one",
        csrf: "proof",
      });
    if (path === "/network-renew")
      return Response.json({ ...status, state: "current", networks: [peer] });
    if (path === "/api/whatsapp/location")
      return Response.json({
        ip: JSON.parse(init?.body as string),
        city: "Tehran",
        country: "Iran",
        asn: 64500,
      });
    throw new Error(path);
  });
  Object.defineProperty(win, "fetch", { value: fetch });
  win.dispatchEvent(
    new win.CustomEvent("portal-account-state", { detail: { whatsapp: true, username: "alice" } }),
  );
  const list = doc.getElementById("wa-addresses")!;
  await vi.waitFor(() => expect(list.textContent).toContain("AS64500"), { timeout: 2500 });
  expect(list.textContent).toContain(peer);
  expect(list.textContent).toContain("Iran، Tehran");
  expect(list.textContent).not.toContain(old);
  expect(doc.getElementById("wa-confirmed")!.hasAttribute("hidden")).toBe(false);
  expect(fetch.mock.calls[1][1]?.body).toBe(JSON.stringify({ changeId: "one", csrf: "proof" }));
  win.dispatchEvent(new win.CustomEvent("portal-account-state", { detail: { whatsapp: false } }));
  expect(list.children.length).toBe(0);
  expect(doc.getElementById("wa-confirmed")!.hasAttribute("hidden")).toBe(true);
});

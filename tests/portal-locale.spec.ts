import type { HTMLButtonElement } from "happy-dom";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { afterEach, expect, test } from "vite-plus/test";

const assets = new URL("../deployments/portal/crates/gateway/central/", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, assets), "utf8");
const shell = read("index.html").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
const windows: Window[] = [];
const storageKey = "proxy-portal-language";

function open(languages: string[], saved?: string, denyStorage = false) {
  const win = new Window({
    url: "https://portal.example/",
    settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true },
  });
  windows.push(win);
  Object.defineProperty(win.navigator, "languages", { value: languages });
  if (saved) win.localStorage.setItem(storageKey, saved);
  if (denyStorage)
    Object.defineProperty(win, "localStorage", {
      get() {
        throw new Error("storage disabled");
      },
    });
  win.document.write(shell);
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

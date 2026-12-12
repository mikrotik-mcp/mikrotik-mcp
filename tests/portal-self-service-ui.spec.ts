import type { HTMLButtonElement, HTMLDialogElement, HTMLInputElement } from "happy-dom";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { expect, test, vi } from "vite-plus/test";

const assets = new URL("../deployments/portal/crates/gateway/central/", import.meta.url);
const html = readFileSync(new URL("index.html", assets), "utf8");
const script = readFileSync(new URL("portal.js", assets), "utf8");
const locale = readFileSync(new URL("locale.js", assets), "utf8");

test("an account creates, opens and revokes a named connection using its own remaining capacity", async () => {
  const win = new Window({ url: "https://portal.example/" });
  const resourceId = "124c9fc1-eeef-419e-8eb9-deadbeef0001";
  let name = "";
  const operations: string[] = [];
  const page = win.document;
  try {
    page.body.innerHTML = html
      .slice(html.indexOf("<body>") + 6, html.indexOf("</body>"))
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
    Object.defineProperty(win, "BroadcastChannel", { value: undefined });
    Object.defineProperty(win.URL, "createObjectURL", {
      value: () => "blob:local-profile",
      configurable: true,
    });
    Object.defineProperty(win.URL, "revokeObjectURL", { value: () => {}, configurable: true });
    const fetch = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/healthz") return Response.json({ publicWhatsApp: null });
      const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
      if (path.startsWith("/api/me?"))
        return Response.json({
          username: "ria",
          services: [{ protocol: "mtproxy" }],
          sessions: [],
          devices: [],
          usage: { days: 30, series: [], byProtocol: [] },
          resources: {
            limits: { mtproxy: { used: name ? 1 : 0, limit: 1 } },
            items: name
              ? [
                  {
                    id: resourceId,
                    protocol: "mtproxy",
                    label: name,
                    state: "active",
                    createdAt: 1700000000000,
                  },
                ]
              : [],
          },
        });
      if (path === "/api/health")
        return Response.json({
          ok: true,
          checkedAt: 1700000000000,
          clientIp: "198.51.100.1",
          portal: { ok: true, latencyMs: 12 },
          bridge: { ok: true, latencyMs: 18 },
          services: [{ protocol: "mtproxy", available: true, activeSessions: 0 }],
        });
      operations.push(path);
      expect(body).not.toHaveProperty("username");
      if (path.endsWith("/issue")) {
        name = body.label;
        expect(body.requestId).toMatch(/^[a-f\d-]{36}$/);
      }
      if (path.endsWith("/open"))
        return Response.json({
          protocol: "mtproxy",
          content: "fixture-settings",
          filename: "settings.txt",
          links: ["https://t.me/proxy?server=example.org&port=443&secret=fixture"],
        });
      if (path.endsWith("/revoke")) {
        expect(body.id).toBe(resourceId);
        name = "";
      }
      return Response.json({ ok: true });
    });
    Object.defineProperty(win, "fetch", { value: fetch });
    win.eval(locale);
    win.eval("portalLocale.mount()");
    win.eval(script);
    const button = (id: string) => page.querySelector<HTMLButtonElement>(`#${id}`)!;
    await vi.waitFor(() => expect(page.getElementById("account-name")?.textContent).toBe("ria"));
    expect(page.querySelectorAll(".service")).toHaveLength(1);
    const label = page.querySelector<HTMLInputElement>("#issue-label")!;
    label.value = "Travel phone";
    page
      .getElementById("issue-form")!
      .dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() =>
      expect(page.getElementById("connection-limit")?.textContent).toBe("1 / 1 issued"),
    );
    expect(button("issue-submit").disabled).toBe(true);
    const row = page.querySelector(".connection-row")!;
    expect(row.textContent).toContain("Travel phone");
    row.querySelector("button")!.click();
    await vi.waitFor(() =>
      expect(page.getElementById("profile-text")!.textContent).toBe("fixture-settings"),
    );
    const callsBeforeSwitch = fetch.mock.calls.length;
    const originalLinks = () =>
      [...page.querySelectorAll("#profile-actions a")].map((link) => [
        link.getAttribute("href"),
        link.getAttribute("download"),
      ]);
    const links = originalLinks();
    const changeLanguage = (language: string) =>
      page.querySelector<HTMLButtonElement>(`#account [data-language="${language}"]`)!.click();
    // Another tab can switch the language even while this dialog is modal.
    changeLanguage("fa");
    expect(page.querySelector<HTMLDialogElement>("#profile-dialog")!.open).toBe(true);
    expect(page.getElementById("profile-title")!.textContent).toContain("تلگرام");
    expect(page.getElementById("profile-help")!.textContent).toContain("تنظیمات");
    expect(page.getElementById("profile-actions")!.textContent).toContain("دانلود تنظیمات");
    expect(page.getElementById("profile-text")!.textContent).toBe("fixture-settings");
    expect(page.getElementById("profile-text")!.getAttribute("dir")).toBe("ltr");
    expect(originalLinks()).toEqual(links);
    expect(page.getElementById("connection-limit")!.textContent).toContain("۱ از ۱");
    expect(page.getElementById("usage-period")!.textContent).toContain("۳۰ روز");
    expect(page.getElementById("connection-message")!.textContent).toContain("Travel phone");
    expect(page.getElementById("account-name")!.textContent).toBe("ria");
    changeLanguage("en");
    expect(page.getElementById("profile-title")!.textContent).toBe("Telegram MTProxy");
    expect(fetch).toHaveBeenCalledTimes(callsBeforeSwitch);
    page.querySelector<HTMLDialogElement>("#profile-dialog")!.close();
    page.querySelector<HTMLButtonElement>(".revoke-resource")!.click();
    expect(page.getElementById("revoke-message")?.textContent).toContain("Travel phone");
    button("confirm-revoke").click();
    await vi.waitFor(() =>
      expect(page.getElementById("connection-limit")?.textContent).toBe("0 / 1 issued"),
    );
    expect(page.querySelector(".connection-row")).toBeNull();
    expect(operations).toEqual([
      "/api/resources/issue",
      "/api/resources/open",
      "/api/resources/revoke",
    ]);
  } finally {
    await win.happyDOM.abort();
    win.close();
  }
});

test("the portal and its installed app retain the original light and dark sign-in palette", () => {
  const legacy = readFileSync(new URL("../templates/login.html", assets), "utf8");
  const shell = readFileSync(new URL("portal.css", assets), "utf8");
  const manifest = JSON.parse(readFileSync(new URL("manifest.webmanifest", assets), "utf8"));
  const values = (source: string, token: string) =>
    Array.from(
      source.matchAll(new RegExp(`--${token}:\\s*(#[a-f\\d]{3,6})\\s*;`, "gi")),
      ([, hex]) => (hex.length === 4 ? hex.replace(/[a-f\d]/gi, "$&$&") : hex),
    );

  for (const [current, original] of [
    ["bg", "background"],
    ["surface", "card"],
    ["ink", "ink"],
    ["muted", "subtle"],
    ["line", "line"],
    ["edge", "input"],
    ["inset", "hover"],
    ["danger", "error"],
  ]) {
    const palette = values(legacy, original);
    expect(palette).toHaveLength(2);
    expect(values(shell, current)).toEqual(palette);
  }
  const [light, dark] = values(legacy, "background");
  expect(html).toContain(`media="(prefers-color-scheme: light)" content="${light}"`);
  expect(html).toContain(`media="(prefers-color-scheme: dark)" content="${dark}"`);
  expect(manifest.theme_color).toBe(dark);
  expect(manifest.background_color).toBe(dark);
});

import type { HTMLButtonElement, HTMLSelectElement } from "happy-dom";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { afterEach, expect, test, vi } from "vite-plus/test";

const assets = new URL("../deployments/portal/crates/gateway/central/", import.meta.url);
const html = readFileSync(new URL("index.html", assets), "utf8");
const script = readFileSync(new URL("portal.js", assets), "utf8");
const locale = readFileSync(new URL("locale.js", assets), "utf8");
const windows: Window[] = [];

afterEach(async () => {
  for (const win of windows.splice(0)) {
    await win.happyDOM.abort();
    win.close();
  }
});

const service = (
  protocol: string,
  downloadBytes: number,
  uploadBytes: number,
  available = true,
) => ({
  protocol,
  downloadBytes,
  uploadBytes,
  available,
  connections: 0,
});
const day = (day: string, downloadBytes: number, uploadBytes: number) => ({
  day,
  downloadBytes,
  uploadBytes,
  connections: 0,
});

function report(
  days: number,
  byProtocol: ReturnType<typeof service>[],
  series: ReturnType<typeof day>[],
) {
  const valid = byProtocol.filter((row) => row.available);
  return {
    days,
    byProtocol,
    series,
    connections: 0,
    downloadBytes: valid.reduce((sum, row) => sum + row.downloadBytes, 0),
    uploadBytes: valid.reduce((sum, row) => sum + row.uploadBytes, 0),
  };
}

async function start(reports: Record<number, ReturnType<typeof report>>) {
  const win = new Window({ url: "https://portal.example/" });
  windows.push(win);
  const page = win.document;
  page.body.innerHTML = html
    .slice(html.indexOf("<body>") + 6, html.indexOf("</body>"))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  page.querySelector<HTMLSelectElement>("#days")!.value = "30";
  Object.defineProperty(win, "BroadcastChannel", { value: undefined });
  const fetch = vi.fn(async (path: string) => {
    if (path === "/api/logout") return Response.json({ ok: true });
    const usage = reports[Number(new URL(path, win.location.href).searchParams.get("days"))];
    return Response.json({
      username: "test-account",
      sessions: [],
      devices: [],
      services: [],
      usage,
    });
  });
  Object.defineProperty(win, "fetch", { value: fetch });
  win.eval(locale);
  win.eval("portalLocale.mount()");
  win.eval(script);
  await vi.waitFor(() =>
    expect(page.getElementById("account")?.hasAttribute("hidden")).toBe(false),
  );
  const selectDays = (days: number) => {
    const select = page.querySelector<HTMLSelectElement>("#days")!;
    select.value = String(days);
    select.dispatchEvent(new win.Event("change", { bubbles: true }));
  };
  const button = (id: string) => page.querySelector<HTMLButtonElement>(`#${id}`)!;
  return { win, page, fetch, button, selectDays };
}

test("draws daily directions to one scale and switches the service pie using the current response", async () => {
  const { win, page, button, selectDays, fetch } = await start({
    30: report(
      30,
      [
        service("openvpn", 768, 256),
        service("socks5", 256, 768),
        service("whatsapp", 0, 0, false),
        service("mtproxy", 0, 0),
      ],
      [day("2026-12-05", 256, 768), day("2026-12-04", 768, 256)],
    ),
    1: report(1, [service("socks5", 256, 768)], [day("2026-12-05", 256, 768)]),
  });
  expect(page.querySelectorAll(".share-slices circle")).toHaveLength(2);
  expect(page.querySelector("circle.service-openvpn")?.getAttribute("stroke-dasharray")).toBe(
    "75 25",
  );
  const legend = () =>
    [...page.querySelectorAll(".share-ledger tbody tr")].map((row) => row.textContent);
  expect(legend()).toEqual([
    "OpenVPN768 B75%",
    "SOCKS5256 B25%",
    "WhatsApp ProxyUnavailable—",
    "Telegram MTProxy0 B0%",
  ]);
  const values = (selector: string) =>
    [...page.querySelectorAll(selector)].map((bar) => Number(bar.getAttribute("height")));
  expect(values(".flow-download")).toEqual(values(".flow-upload").reverse());
  const frame = page.querySelector(".flow-frame")!;
  frame.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Home" }));
  expect(frame.getAttribute("aria-valuetext")).toBe("2026-12-04 UTC, Download 768 B, Upload 256 B");
  frame.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowRight" }));
  expect(frame.getAttribute("aria-valuetext")).toBe("2026-12-05 UTC, Download 256 B, Upload 768 B");
  button("share-upload").click();
  expect(page.querySelector("circle.service-openvpn")?.getAttribute("stroke-dasharray")).toBe(
    "25 75",
  );
  expect(legend()[0]).toBe("OpenVPN256 B25%");
  expect(button("share-upload").getAttribute("aria-pressed")).toBe("true");
  selectDays(1);
  await vi.waitFor(() => expect(legend()).toEqual(["SOCKS5768 B100%"]));
  expect(fetch.mock.calls.map(([path]) => path)).toEqual(["/api/me?days=30", "/api/me?days=1"]);
  expect(page.querySelector(".wheel-total")?.textContent).toBe("Upload768 B");
  expect(page.querySelectorAll("#daily-rows tr")).toHaveLength(1);
  expect(page.querySelector(".flow-frame")?.getAttribute("aria-valuemax")).toBe("1");
  button("logout").click();
  await vi.waitFor(() => expect(page.getElementById("signin")?.hasAttribute("hidden")).toBe(false));
  for (const id of ["breakdown", "chart", "daily-rows", "metrics"]) {
    expect(page.getElementById(id)?.textContent).toBe("");
  }
  expect(button("share-download").getAttribute("aria-pressed")).toBe("true");
});

test("distinguishes an unmeasured period from measured zero traffic without inventing shares", async () => {
  const { page, selectDays } = await start({
    30: report(30, [service("wireguard", 0, 0, false)], [day("2026-12-05", 0, 0)]),
    1: report(1, [service("socks5", 0, 0)], [day("2026-12-05", 0, 0)]),
  });
  expect(page.getElementById("chart")?.textContent).toContain("unavailable");
  expect(page.getElementById("daily-details")?.hasAttribute("hidden")).toBe(true);
  expect(page.querySelector(".wheel-total")?.textContent).toBe("Download—");
  expect(page.querySelector(".share-ledger tbody")?.textContent).toContain("Unavailable");
  selectDays(1);
  await vi.waitFor(() =>
    expect(page.getElementById("chart")?.textContent).toContain("No transfer recorded"),
  );
  expect(page.getElementById("daily-details")?.hasAttribute("hidden")).toBe(false);
  expect(page.querySelector(".wheel-total")?.textContent).toBe("Download0 B");
  expect(page.querySelector(".share-ledger tbody")?.textContent).toBe("SOCKS50 B—");
  expect(page.querySelectorAll(".share-slices circle")).toHaveLength(0);
});

test("translates daily UTC dates and service shares without changing the report or reloading it", async () => {
  const { page, button, fetch } = await start({
    30: report(30, [service("mtproxy", 1024, 256)], [day("2026-12-05", 1024, 256)]),
  });
  button("share-upload").click();
  page.querySelector<HTMLButtonElement>('#account [data-language="fa"]')!.click();
  const reportDay = new Intl.DateTimeFormat("fa-IR", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date("2026-12-05T00:00:00Z"));
  expect(page.querySelector("#daily-rows tr td")?.textContent).toBe(reportDay);
  expect(page.querySelector(".flow-frame")?.getAttribute("aria-valuetext")).toContain(reportDay);
  expect(page.querySelector(".share-ledger caption")?.textContent).toContain("آپلود");
  expect(page.querySelector(".share-ledger tbody")?.textContent).toContain("۲۵۶ بایت");
  expect(page.querySelector(".share-ledger tbody")?.textContent).toContain("۱۰۰٪");
  expect(page.querySelector("#period-value")?.textContent).toContain("۳۰");
  expect(button("share-upload").getAttribute("aria-pressed")).toBe("true");
  expect(fetch).toHaveBeenCalledTimes(1);
});

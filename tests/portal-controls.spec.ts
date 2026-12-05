import type { HTMLButtonElement, HTMLInputElement, HTMLSelectElement } from "happy-dom";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { expect, test, vi } from "vite-plus/test";

const assets = new URL("../deployments/portal/crates/gateway/central/", import.meta.url);
const html = readFileSync(new URL("index.html", assets), "utf8");
const script = readFileSync(new URL("portal.js", assets), "utf8");

function openPortal(fetch: (path: string, init?: RequestInit) => Promise<Response>) {
  const win = new Window({ url: "https://portal.example/" });
  win.document.body.innerHTML = html
    .slice(html.indexOf("<body>") + 6, html.indexOf("</body>"))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  Object.defineProperties(win, {
    BroadcastChannel: { value: undefined },
    fetch: { value: fetch },
  });
  win.eval(script);
  return win;
}

test("the report period commits one request, restores the last successful period on failure and clears on logout", async () => {
  const reads: string[] = [];
  const win = openPortal(async (path) => {
    if (path === "/api/logout") return Response.json({ ok: true });
    const days = new URL(path, "https://portal.example").searchParams.get("days")!;
    reads.push(days);
    if (days === "90") return new Response(null, { status: 503 });
    return Response.json({
      username: "ria",
      services: [],
      sessions: [],
      devices: [],
      usage: { days: Number(days), downloadBytes: 0, uploadBytes: 0, series: [], byProtocol: [] },
    });
  });
  try {
    const doc = win.document;
    const select = doc.querySelector<HTMLSelectElement>("#days")!;
    const trigger = doc.querySelector<HTMLButtonElement>("#period-trigger")!;
    const list = doc.getElementById("period-options")!;
    const press = (key: string) =>
      trigger.dispatchEvent(
        new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    await vi.waitFor(() =>
      expect(doc.getElementById("account")!.hasAttribute("hidden")).toBe(false),
    );
    const initial = select.value;
    trigger.click();
    press("Home");
    press("Escape");
    expect(list.hasAttribute("hidden")).toBe(true);
    expect(select.value).toBe(initial);
    expect(reads).toEqual([initial]);
    press("ArrowDown");
    press("t");
    expect(trigger.getAttribute("aria-activedescendant")).toBe("period-option-0");
    press("Enter");
    await vi.waitFor(() =>
      expect(doc.getElementById("usage-period")!.textContent).toContain("one day"),
    );
    expect(doc.getElementById("period-value")!.textContent).toBe("Today (UTC)");
    expect(list.querySelector('[aria-selected="true"]')?.textContent).toBe("Today (UTC)");
    trigger.click();
    list.querySelector<HTMLButtonElement>("#period-option-3")!.click();
    await vi.waitFor(() =>
      expect(doc.getElementById("account-message")!.hasAttribute("hidden")).toBe(false),
    );
    expect(select.value).toBe("1");
    expect(doc.getElementById("period-value")!.textContent).toBe("Today (UTC)");
    expect(reads).toEqual([initial, "1", "90"]);
    trigger.click();
    doc.querySelector<HTMLButtonElement>("#logout")!.click();
    await vi.waitFor(() =>
      expect(doc.getElementById("signin")!.hasAttribute("hidden")).toBe(false),
    );
    expect(list.hasAttribute("hidden")).toBe(true);
    expect(select.value).toBe("30");
    expect(doc.getElementById("period-value")!.textContent).toBe("30 days");
  } finally {
    await win.happyDOM.abort();
    win.close();
  }
});

test.each([true, false])("login submits the native remember choice as %s", async (remember) => {
  let credentials: unknown;
  const win = openPortal(async (path, init) => {
    if (path === "/api/login" && typeof init?.body === "string")
      credentials = JSON.parse(init.body);
    return new Response(null, { status: 401 });
  });
  try {
    const doc = win.document;
    await vi.waitFor(() =>
      expect(doc.getElementById("signin")!.hasAttribute("hidden")).toBe(false),
    );
    const box = doc.querySelector<HTMLInputElement>("#remember")!;
    expect(box.checked).toBe(true);
    if (!remember) doc.querySelector<HTMLButtonElement>("label[for=remember]")!.click();
    expect(box.checked).toBe(remember);
    doc.querySelector<HTMLInputElement>("#username")!.value = "ria";
    doc.querySelector<HTMLInputElement>("#password")!.value = "fixture";
    doc
      .getElementById("login-form")!
      .dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() =>
      expect(credentials).toEqual({ username: "ria", password: "fixture", remember }),
    );
  } finally {
    await win.happyDOM.abort();
    win.close();
  }
});

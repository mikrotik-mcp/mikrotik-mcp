/// <reference types="node" />
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vite-plus/test";

const source = readFileSync(
  new URL("../deployments/portal/assets/pwa/sw.js", import.meta.url),
  "utf8",
);
const origin = "https://portal.example:8443";
const page = { type: "window", url: `${origin}/` };
const change = { state: "changed", reason: "network-changed", changeId: "opaque-a", csrf: "first" };
const notificationTag = "wa-network-change";
const confirmationTag = "wa-network-enabled";

function device() {
  const rows = new Map<string, unknown>();
  const indexedDB = {
    open() {
      const request = {
        onsuccess: () => {},
        result: {
          close() {},
          transaction() {
            const tx = {
              oncomplete: () => {},
              objectStore: () => ({
                put: (value: unknown, key: string) => rows.set(key, value),
                get: (key: string) => ({ result: rows.get(key) }),
              }),
            };
            queueMicrotask(() => tx.oncomplete());
            return tx;
          },
        },
      };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  return { rows, indexedDB };
}

function worker(db = device(), release?: { version: string; build: string }) {
  type NotificationData = { tag: string; data?: { changeId: string } };
  type Extendable = { waitUntil: (promise: Promise<unknown>) => void };
  const handlers = new Map<string, (event: Extendable & object) => void>();
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(change));
  const showNotification = vi.fn(async (_title: string, _options: NotificationData) => {});
  const close = vi.fn();
  const focus = vi.fn();
  const navigate = vi.fn(async () => ({ focus }));
  const permission = { permission: "granted" };
  const registration = {
    showNotification,
    getNotifications: vi.fn(async () => [{ close }]),
    periodicSync: { unregister: vi.fn(async () => {}) },
  };
  const clients = {
    matchAll: vi.fn(async () => [{ ...page, navigate, focus }]),
    openWindow: vi.fn(),
    claim: vi.fn(),
  };
  const skipWaiting = vi.fn(async () => {});
  runInNewContext(source, {
    PORTAL_RELEASE: release,
    skipWaiting,
    clients,
    registration,
    fetch,
    indexedDB: db.indexedDB,
    Notification: permission,
    AbortController,
    setTimeout,
    clearTimeout,
    URL,
    Response,
    location: { origin },
    addEventListener: (type: string, handler: (event: Extendable & object) => void) =>
      handlers.set(type, handler),
  });
  async function send(type: string, fields: object) {
    let task: Promise<unknown> | undefined;
    handlers.get(type)!({
      ...fields,
      waitUntil(promise) {
        task = promise;
      },
    });
    await task;
  }
  async function message(action: string, sourcePage = page, extra = {}) {
    const port = { postMessage: vi.fn() };
    await send("message", { source: sourcePage, ports: [port], data: { type: action, ...extra } });
    return port.postMessage.mock.calls[0]?.[0];
  }
  const sync = (type = "sync") => send(type, { tag: "wa-network-check" });
  const click = (changeId = change.changeId, action = "") =>
    send("notificationclick", {
      notification: { tag: notificationTag, data: { changeId }, close },
      action,
    });
  return {
    db,
    permission,
    skipWaiting,
    fetch,
    showNotification,
    close,
    clients,
    navigate,
    focus,
    registration,
    message,
    send,
    sync,
    click,
  };
}

test("background checks only notify after opt-in and deduplicate concurrent checks and worker restarts", async () => {
  const w = worker();
  await w.sync();
  expect(w.fetch).not.toHaveBeenCalled();
  const reply = await w.message("wa-network-enable");
  expect(reply).toEqual({
    type: "wa-network-preference",
    enabled: true,
    state: "changed",
    reason: change.reason,
    changeId: change.changeId,
  });
  await Promise.all([w.sync(), w.sync("periodicsync"), w.message("wa-network-check")]);
  expect(w.showNotification.mock.calls.map(([, options]) => options.tag)).toEqual([
    confirmationTag,
    notificationTag,
  ]);
  expect(w.showNotification.mock.calls[1][1].data).toEqual({ changeId: change.changeId });
  expect([...w.db.rows.values()]).toEqual([{ enabled: true, lastChangeId: change.changeId }]);
  const restarted = worker(w.db);
  await restarted.sync();
  expect(restarted.showNotification).not.toHaveBeenCalled();
  for (const [url, options] of [...w.fetch.mock.calls, ...restarted.fetch.mock.calls]) {
    expect(url).toBe("/network-status");
    expect(options).toMatchObject({
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
      mode: "same-origin",
    });
    expect(options.method ?? "GET").toBe("GET");
  }
});

test.each(["", "renew"])(
  "a notification tap (%s) rechecks the change, posts fresh proof once and focuses the portal",
  async (action) => {
    const w = worker();
    await w.message("wa-network-enable");
    w.fetch
      .mockImplementationOnce(async () => Response.json({ ...change, csrf: "fresh-proof" }))
      .mockImplementationOnce(async () => new Response(null, { status: 204 }));
    await w.click(change.changeId, action);
    expect(w.fetch.mock.calls.map(([url]) => url)).toEqual([
      "/network-status",
      "/network-status",
      "/network-renew",
    ]);
    const options = w.fetch.mock.calls[2][1];
    expect(options).toMatchObject({
      method: "POST",
      cache: "no-store",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
    });
    expect(JSON.parse(options.body as string)).toEqual({
      changeId: change.changeId,
      csrf: "fresh-proof",
    });
    expect(w.navigate).toHaveBeenCalledWith("/");
    expect(w.focus).toHaveBeenCalledOnce();
    expect([...w.db.rows.values()]).toEqual([{ enabled: true, lastChangeId: "" }]);
    await w.click();
    expect(w.fetch).toHaveBeenCalledTimes(3);
  },
);

test.each(["focus", "open"])(
  "a browser refusal to %s the portal still completes the click",
  async (operation) => {
    const w = worker();
    await w.message("wa-network-enable");
    const denied = new DOMException("User activation expired", "InvalidAccessError");
    if (operation === "focus") {
      w.focus.mockRejectedValueOnce(denied);
    } else {
      w.clients.matchAll.mockResolvedValue([]);
      w.clients.openWindow.mockRejectedValueOnce(denied);
    }
    await expect(w.click()).resolves.toBeUndefined();
    expect(w.fetch.mock.calls.filter(([url]) => url === "/network-renew")).toHaveLength(1);
  },
);

test.each([
  { ...change, changeId: "another-account-or-network" },
  { state: "signed-out" },
  { state: "current" },
  { ...change, reason: "lease-missing" },
  { ...change, reason: "lease-expired" },
  { ...change, csrf: "" },
])(
  "stale, ineligible or unbound notification opens the portal without renewing (%j)",
  async (status) => {
    const w = worker();
    await w.message("wa-network-enable");
    w.fetch.mockImplementationOnce(async () => Response.json(status));
    w.clients.matchAll.mockResolvedValue([]);
    await w.click();
    expect(w.fetch.mock.calls.map(([url]) => url)).toEqual(["/network-status", "/network-status"]);
    expect(w.clients.openWindow).toHaveBeenCalledWith("/");
  },
);

test.each(["wa-network-disable", "permission-revoked"])(
  "opt-out or revoked permission invalidates outstanding notifications (%s)",
  async (action) => {
    const w = worker();
    await w.message("wa-network-enable");
    if (action === "permission-revoked") w.permission.permission = "denied";
    await w.message(action === "permission-revoked" ? "wa-network-preference" : action);
    await w.sync();
    await w.click();
    expect(w.fetch).toHaveBeenCalledTimes(1);
    expect(w.close).toHaveBeenCalled();
    expect(w.registration.periodicSync.unregister).toHaveBeenCalledWith("wa-network-check");
    expect([...w.db.rows.values()]).toEqual([{ enabled: false, lastChangeId: "" }]);
  },
);

test("missing leases and expired leases do not trigger actionable notifications; later network changes do", async () => {
  const w = worker();
  for (const reason of ["lease-missing", "lease-expired"]) {
    w.fetch.mockImplementationOnce(async () => Response.json({ ...change, reason }));
    expect(await w.message("wa-network-enable")).toEqual({
      type: "wa-network-preference",
      enabled: true,
      state: "changed",
      reason,
    });
  }
  expect(w.showNotification.mock.calls.map(([, options]) => options.tag)).toEqual([
    confirmationTag,
  ]);
  await w.sync();
  w.fetch.mockImplementationOnce(async () => Response.json({ state: "signed-out" }));
  await w.sync();
  expect(w.close).toHaveBeenCalledOnce();
  expect([...w.db.rows.values()]).toEqual([{ enabled: true, lastChangeId: "" }]);
});

test("transient sync and renewal errors recover without automatic POST retries", async () => {
  const w = worker();
  await w.message("wa-network-enable");
  w.fetch.mockRejectedValueOnce(new Error("offline"));
  await expect(w.sync()).rejects.toThrow("unavailable");
  w.fetch
    .mockImplementationOnce(async () => Response.json(change))
    .mockRejectedValueOnce(new Error("offline"));
  await w.click();
  await w.sync();
  expect(w.focus).toHaveBeenCalledOnce();
  expect(w.showNotification.mock.calls.map(([, options]) => options.tag)).toEqual([
    confirmationTag,
    notificationTag,
    notificationTag,
  ]);
  expect(w.fetch.mock.calls.filter(([url]) => url === "/network-renew")).toHaveLength(1);
});

test("only the portal and an explicit alert grant can enable checking", async () => {
  const w = worker();
  for (const url of ["https://unrelated.example/", `${origin}/other`]) {
    expect(await w.message("wa-network-enable", { type: "window", url })).toBeUndefined();
  }
  w.permission.permission = "default";
  expect(await w.message("wa-network-enable")).toMatchObject({ enabled: false, state: "disabled" });
  expect(w.fetch).not.toHaveBeenCalled();
  expect(w.db.rows.size).toBe(0);
});

test("confirms one explicit opt-in before the network lookup completes", async () => {
  const w = worker();
  let finish!: (response: Response) => void;
  w.fetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  let postMessage!: (data: unknown) => void;
  const acknowledged = new Promise<unknown>((resolve) => {
    postMessage = resolve;
  });
  const task = w.send("message", {
    source: page,
    ports: [{ postMessage }],
    data: { type: "wa-network-enable", acknowledge: "delivery" },
  });
  expect(await acknowledged).toEqual({ type: "wa-network-preference", enabled: true });
  expect(w.showNotification).toHaveBeenCalledOnce();
  const [title, options] = w.showNotification.mock.calls[0];
  expect(title).toBe("Network alerts are on");
  expect(options).toEqual({
    tag: confirmationTag,
    icon: "/icon-192.png",
    badge: "/badge-96.png",
    body: expect.any(String),
  });
  finish(Response.json({ state: "current" }));
  await task;
  await w.message("wa-network-preference");
  await Promise.all([w.message("wa-network-enable"), w.message("wa-network-enable")]);
  expect(w.showNotification.mock.calls.filter(([, n]) => n.tag === confirmationTag)).toHaveLength(
    1,
  );
});

test("a delivery error leaves the preference off and an explicit retry can succeed", async () => {
  const w = worker();
  w.showNotification.mockRejectedValueOnce(new Error("OS PRIVATE_DELIVERY_DETAIL"));
  const reply = await w.message("wa-network-enable", page, { acknowledge: "delivery" });
  expect(reply).toEqual({ type: "wa-network-preference", enabled: false, delivery: "failed" });
  expect((await w.message("wa-network-preference")).enabled).toBe(false);
  expect(w.fetch).not.toHaveBeenCalled();
  expect((await w.message("wa-network-enable", page, { acknowledge: "delivery" })).enabled).toBe(
    true,
  );
  expect(w.showNotification.mock.calls.filter(([, n]) => n.tag === confirmationTag)).toHaveLength(
    2,
  );
});

test("a confirmation click only focuses the portal, even if a stale change ID is attached", async () => {
  const w = worker();
  await w.message("wa-network-enable");
  w.fetch.mockClear();
  await w.send("notificationclick", {
    notification: { tag: confirmationTag, data: { changeId: change.changeId }, close: w.close },
    action: "renew",
  });
  expect(w.focus).toHaveBeenCalledOnce();
  expect(w.navigate).not.toHaveBeenCalled();
  expect(w.fetch).not.toHaveBeenCalled();
  expect([...w.db.rows.values()]).toEqual([{ enabled: true, lastChangeId: change.changeId }]);
});

test("upgrading a worker keeps existing opt-in and its actionable notification", async () => {
  const db = device();
  db.rows.set("preference", { enabled: true, lastChangeId: change.changeId });
  const w = worker(db);
  await w.message("wa-network-preference");
  await w.message("wa-network-enable", page, { acknowledge: "delivery" });
  await w.sync();
  expect(w.showNotification).not.toHaveBeenCalled();
  await w.click();
  expect(w.fetch.mock.calls.filter(([url]) => url === "/network-renew")).toHaveLength(1);
});

test("central releases wait for approval from the portal for this exact build", async () => {
  const release = { version: "1.3.0", build: "7bff9977" };
  const central = worker(device(), release);
  await central.send("install", {});
  expect(central.skipWaiting).not.toHaveBeenCalled();
  expect(await central.message("portal-release")).toEqual({ type: "portal-release", ...release });
  for (const source of [
    { type: "window", url: "https://another.example/" },
    { type: "window", url: `${origin}/other` },
    { type: "worker", url: `${origin}/` },
  ]) {
    expect(await central.message("portal-release", source)).toBeUndefined();
    await central.message("portal-activate", source, release);
  }
  await central.message("portal-activate", page, { build: "previous" });
  expect(central.skipWaiting).not.toHaveBeenCalled();
  await central.message(
    "portal-activate",
    { ...page, url: `${origin}/?source=test#usage` },
    release,
  );
  expect(central.skipWaiting).toHaveBeenCalledTimes(1);
  expect(central.fetch).not.toHaveBeenCalled();

  const standalone = worker();
  await standalone.send("install", {});
  expect(standalone.skipWaiting).toHaveBeenCalledTimes(1);
  expect(await standalone.message("portal-release")).toBeUndefined();
});

test("central notifications use the artwork for the worker release", async () => {
  const build = "0123456789abcdef";
  const central = worker(device(), { version: "1.3.1", build });
  await central.message("wa-network-enable");
  expect(central.showNotification.mock.calls).toHaveLength(2);
  for (const [, options] of central.showNotification.mock.calls) {
    expect(options).toMatchObject({
      icon: `/icons/icon-192.png?v=${build}`,
      badge: `/icons/badge-96.png?v=${build}`,
    });
  }
});

test("the central worker keeps the chosen language across restarts without enabling notifications", async () => {
  const release = { version: "1.4.0", build: "0123456789abcdef" };
  const central = worker(device(), release);
  await central.message("portal-language", page, { language: "fa" });
  expect(central.db.rows.get("language")).toBe("fa");
  await central.message(
    "portal-language",
    { ...page, url: "https://other.example/" },
    { language: "en" },
  );
  await central.message("portal-language", page, { language: "unknown" });
  expect((await central.message("wa-network-preference")).enabled).toBe(false);
  expect(central.showNotification).not.toHaveBeenCalled();

  const restarted = worker(central.db, release);
  restarted.fetch.mockRejectedValueOnce(new Error("offline"));
  let response: Promise<Response> | undefined;
  await restarted.send("fetch", {
    request: { url: page.url, method: "GET", mode: "navigate" },
    respondWith(result: Promise<Response>) {
      response = result;
    },
  });
  const offline = (await response)!;
  expect(offline.headers.get("Content-Language")).toBe("fa");
  expect(offline.headers.get("Cache-Control")).toBe("no-store");
  expect(await offline.text()).toContain('lang="fa" dir="rtl"');
  await restarted.message("wa-network-enable");
  expect(restarted.showNotification.mock.calls).toEqual([
    [
      "اعلان‌های شبکه فعال شدند",
      expect.objectContaining({ lang: "fa", dir: "rtl", tag: confirmationTag }),
    ],
    [
      "شبکهٔ شما تغییر کرد",
      expect.objectContaining({ lang: "fa", dir: "rtl", tag: notificationTag }),
    ],
  ]);
  await restarted.message("portal-language", page, { language: "en" });
  restarted.fetch.mockResolvedValueOnce(Response.json({ ...change, changeId: "another" }));
  await restarted.sync();
  expect(restarted.showNotification.mock.lastCall?.[0]).toBe("Your network changed");
});

test("language selection is scoped to the central portal", async () => {
  const standalone = worker();
  await standalone.message("portal-language", page, { language: "fa" });
  expect(standalone.db.rows.has("language")).toBe(false);
  await standalone.message("wa-network-enable", page, { language: "fa" });
  expect(standalone.showNotification.mock.calls[0][0]).toBe("Network alerts are on");
});

test("Atlas moves only an active grant and notifies after the new address is confirmed", async () => {
  const db = device();
  db.rows.set("preference", { enabled: true, lastChangeId: "" });
  const w = worker(db, { version: "1.6.1", build: "test" });
  const pending = {
    ...change,
    autoRenew: true,
    peer: "192.0.2.12",
    networks: ["192.0.2.11"],
    username: "alice",
  };
  const current = {
    state: "current",
    peer: pending.peer,
    networks: [pending.peer],
    username: "alice",
  };
  w.fetch
    .mockResolvedValueOnce(Response.json(pending))
    .mockResolvedValueOnce(Response.json(current));
  const result = await w.message("wa-network-check");
  expect(result).toMatchObject({ ...current, renewed: true });
  expect(result).not.toHaveProperty("csrf");
  expect(w.fetch.mock.calls[1]).toEqual([
    "/network-renew",
    expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ "X-Portal-Auto": "1", "X-Portal-Request": "1" }),
      body: JSON.stringify({ changeId: change.changeId, csrf: change.csrf }),
    }),
  ]);
  expect(w.showNotification).toHaveBeenCalledTimes(1);
  expect(w.showNotification.mock.calls[0][1].tag).toBe("wa-network-allowed");
  w.fetch.mockResolvedValueOnce(Response.json(current));
  await w.sync();
  expect(w.showNotification).toHaveBeenCalledTimes(1);
  w.fetch
    .mockResolvedValueOnce(Response.json(pending))
    .mockResolvedValueOnce(new Response(null, { status: 409 }));
  expect((await w.message("wa-network-check")).state).toBe("unavailable");
  expect(w.showNotification).toHaveBeenCalledTimes(1);
  expect(JSON.stringify([...db.rows.values()])).not.toContain(pending.peer);
});

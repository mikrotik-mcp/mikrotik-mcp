/// <reference types="node" />
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vite-plus/test";

const source = readFileSync(
  new URL("../deployments/whatsapp-proxy/portal/pwa/sw.js", import.meta.url),
  "utf8",
);
const origin = "https://portal.example:8443";
const page = { type: "window", url: `${origin}/` };
const change = { state: "changed", reason: "network-changed", changeId: "opaque-a", csrf: "first" };
const notificationTag = "wa-network-change";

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

function worker(db = device()) {
  type NotificationData = { tag: string; data: { changeId: string } };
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
    matchAll: vi.fn(async () => [{ ...page, navigate }]),
    openWindow: vi.fn(),
    claim: vi.fn(),
  };
  runInNewContext(source, {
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
  async function message(action: string, sourcePage = page) {
    const port = { postMessage: vi.fn() };
    await send("message", { source: sourcePage, ports: [port], data: { type: action } });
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
    fetch,
    showNotification,
    close,
    clients,
    navigate,
    focus,
    registration,
    message,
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
  expect(w.showNotification).toHaveBeenCalledTimes(1);
  expect(w.showNotification.mock.calls[0][1].data).toEqual({ changeId: change.changeId });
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
  expect(w.showNotification).not.toHaveBeenCalled();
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
  expect(w.showNotification).toHaveBeenCalledTimes(2);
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

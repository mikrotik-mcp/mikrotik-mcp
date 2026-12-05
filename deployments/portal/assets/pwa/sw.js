// Only the sign-in entry point has an offline view. Always request a fresh form
// from the portal, and let the browser handle credential submissions directly.
globalThis.addEventListener("install", (event) => {
  // The standalone WhatsApp portal has no in-page release prompt.
  if (!globalThis.PORTAL_RELEASE) event.waitUntil(globalThis.skipWaiting());
});

globalThis.addEventListener("activate", (event) => {
  event.waitUntil(globalThis.clients.claim());
});

globalThis.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.mode !== "navigate") return;
  if (request.url !== new URL("/", globalThis.location.origin).href) return;

  event.respondWith(fetch(request, { cache: "no-store" }).catch(offlinePage));
});

const checkTag = "wa-network-check";
const notificationTag = "wa-network-change";
const confirmationTag = "wa-network-enabled";
const disabled = { enabled: false, lastChangeId: "" };
const notificationArtwork = globalThis.PORTAL_RELEASE
  ? {
      icon: `/icons/icon-192.png?v=${globalThis.PORTAL_RELEASE.build}`,
      badge: `/icons/badge-96.png?v=${globalThis.PORTAL_RELEASE.build}`,
    }
  : { icon: "/icon-192.png", badge: "/badge-96.png" };

// Keep the device preference across worker restarts. The only other value is an
// opaque, non-authorizing change identifier used to suppress repeat notices.
function preferenceStore(next) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("wa-network-alerts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("settings");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("settings", next ? "readwrite" : "readonly");
      const store = tx.objectStore("settings");
      const operation = next ? store.put(next, "preference") : store.get("preference");
      tx.oncomplete = () => {
        db.close();
        resolve(next || operation.result || disabled);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

// Events from several tabs, background checks and taps can arrive together.
// Serialize their read/modify/write cycles so a stale check cannot undo opt-out.
let pending = Promise.resolve();
function inOrder(task) {
  const result = pending.then(task);
  pending = result.catch(() => {});
  return result;
}

function isPortalPage(url) {
  if (!url) return false;
  const page = new URL(url);
  return page.origin === globalThis.location.origin && page.pathname === "/" && !page.search;
}

async function clearAlerts(tag = notificationTag) {
  const notifications = await globalThis.registration.getNotifications({ tag });
  for (const notification of notifications) notification.close();
}

async function turnOff() {
  await preferenceStore(disabled);
  await Promise.allSettled([
    clearAlerts(),
    clearAlerts(confirmationTag),
    globalThis.registration.periodicSync?.unregister(checkTag),
  ]);
}

async function preference() {
  const stored = await preferenceStore();
  if (stored.enabled && globalThis.Notification?.permission !== "granted") {
    await turnOff();
    return disabled;
  }
  return stored;
}

async function portalRequest(path, init) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(path, {
      ...init,
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("Portal unavailable");
    if (path === "/network-status") return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

function actionable(status) {
  return (
    status.state === "changed" &&
    status.reason === "network-changed" &&
    typeof status.changeId === "string" &&
    status.changeId.length > 0 &&
    status.changeId.length <= 256
  );
}

async function checkNetwork(stored) {
  if (!stored.enabled) return { state: "disabled" };
  try {
    const status = await portalRequest("/network-status");
    if (
      status.state !== "current" &&
      status.state !== "signed-out" &&
      !(
        status.state === "changed" &&
        ["network-changed", "lease-missing", "lease-expired"].includes(status.reason)
      )
    ) {
      return { state: "unavailable" };
    }
    if (actionable(status)) {
      if (stored.lastChangeId !== status.changeId) {
        await globalThis.registration.showNotification("Your network changed", {
          body: "Tap to activate WhatsApp proxy access on your new network.",
          ...notificationArtwork,
          tag: notificationTag,
          data: { changeId: status.changeId },
          actions: [{ action: "renew", title: "Activate this network" }],
        });
        await preferenceStore({ enabled: true, lastChangeId: status.changeId });
      }
    } else if (stored.lastChangeId) {
      await preferenceStore({ enabled: true, lastChangeId: "" });
      await clearAlerts();
    }
    if (actionable(status))
      return { state: "changed", reason: status.reason, changeId: status.changeId };
    return status.state === "changed"
      ? { state: status.state, reason: status.reason }
      : { state: status.state };
  } catch {
    return { state: "unavailable" };
  }
}

globalThis.addEventListener("message", (event) => {
  if (event.source?.type !== "window") return;
  const type = event.data?.type;
  const release = globalThis.PORTAL_RELEASE;
  if (release && (type === "portal-release" || type === "portal-activate")) {
    const source = new URL(event.source.url);
    if (source.origin !== globalThis.location.origin || source.pathname !== "/") return;
    if (type === "portal-release") {
      event.ports[0]?.postMessage({ type, version: release.version, build: release.build });
    } else if (event.data.build === release.build) {
      event.waitUntil(globalThis.skipWaiting());
    }
    return;
  }
  if (!isPortalPage(event.source.url)) return;
  if (
    ![
      "wa-network-check",
      "wa-network-preference",
      "wa-network-enable",
      "wa-network-disable",
    ].includes(type)
  )
    return;
  const recipient = event.ports[0] || event.source;
  event.waitUntil(
    inOrder(async () => {
      const reply = { type: "wa-network-preference", enabled: false };
      try {
        let stored = await preference();
        if (type === "wa-network-disable") {
          await turnOff();
          stored = disabled;
        } else if (
          type === "wa-network-enable" &&
          !stored.enabled &&
          globalThis.Notification?.permission === "granted"
        ) {
          try {
            await globalThis.registration.showNotification("Network alerts are on", {
              body: "When this portal detects a new network, you’ll get an alert here.",
              ...notificationArtwork,
              tag: confirmationTag,
            });
          } catch {
            recipient.postMessage({ ...reply, delivery: "failed" });
            return;
          }
          try {
            stored = await preferenceStore({ enabled: true, lastChangeId: "" });
          } catch (error) {
            await clearAlerts(confirmationTag);
            throw error;
          }
        }
        reply.enabled = stored.enabled;
        if (
          type === "wa-network-enable" &&
          event.data.acknowledge === "delivery" &&
          stored.enabled
        ) {
          // A slow status request must not delay the opt-in acknowledgement.
          recipient.postMessage(reply);
          await checkNetwork(stored);
          return;
        }
        if (type === "wa-network-enable" || type === "wa-network-check") {
          Object.assign(reply, await checkNetwork(stored));
        }
      } catch {
        reply.state = "unavailable";
      }
      recipient.postMessage(reply);
    }),
  );
});

for (const name of ["sync", "periodicsync"]) {
  globalThis.addEventListener(name, (event) => {
    if (event.tag !== checkTag) return;
    event.waitUntil(
      inOrder(async () => {
        const result = await checkNetwork(await preference());
        if (result.state === "unavailable") throw new Error("Network check unavailable");
      }),
    );
  });
}

async function openPortal(refresh = true) {
  const windows = await globalThis.clients.matchAll({ type: "window", includeUncontrolled: true });
  const existing = windows.find((client) => isPortalPage(client.url));
  if (existing) {
    if (!refresh) return existing.focus();
    // Reload the GET page to reflect the server's latest account and lease.
    const refreshed = await existing.navigate("/");
    if (refreshed) return refreshed.focus();
  }
  return globalThis.clients.openWindow("/");
}

globalThis.addEventListener("notificationclick", (event) => {
  if (event.notification.tag === confirmationTag) {
    event.notification.close();
    event.waitUntil(openPortal(false).catch(() => {}));
    return;
  }
  if (event.notification.tag !== notificationTag) return;
  event.notification.close();
  event.waitUntil(
    inOrder(async () => {
      try {
        const stored = await preference();
        const changeId = event.notification.data?.changeId;
        if (
          (event.action && event.action !== "renew") ||
          !stored.enabled ||
          !changeId ||
          changeId !== stored.lastChangeId
        )
          return;
        // Re-read the current session, IP and anti-CSRF proof at the moment of
        // consent. A stale notice must never activate a different network.
        await preferenceStore({ enabled: true, lastChangeId: "" });
        const status = await portalRequest("/network-status");
        if (
          actionable(status) &&
          status.changeId === changeId &&
          typeof status.csrf === "string" &&
          status.csrf
        ) {
          await portalRequest("/network-renew", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Portal-Request": "1" },
            body: JSON.stringify({ changeId, csrf: status.csrf }),
          });
        }
      } catch {
        // The portal displays the current lease and offers manual activation if
        // the request failed. A future check can issue a fresh notification.
      } finally {
        try {
          await openPortal();
        } catch {
          // Browsers can deny focus or a new window once the tap's activation
          // expires. That does not change the result of the lease request.
        }
      }
    }),
  );
});

function offlinePage() {
  const version = globalThis.PORTAL_RELEASE?.version;
  const footer = version ? `<footer>Portal version <samp>${version}</samp></footer>` : "";
  return new Response(
    `<!doctype html>
<html lang="en" dir="ltr">
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive, nosnippet">
<title>Can’t reach the sign-in portal</title>
<style>
  :root{color-scheme:light dark;font:1rem/1.6 system-ui,sans-serif;--bg:#fff;--card:#fff;--ink:#171717;--line:#e5e5e5;--muted:#666;background:var(--bg);color:var(--ink)}
  @media(prefers-color-scheme:dark){:root{--bg:#0a0a0a;--card:#101010;--ink:#fafafa;--line:#2c2c2c;--muted:#acacac}}
  main{max-width:29rem;margin:10vh auto;padding:1.75rem;border:1px solid var(--line);border-radius:.5rem;background:var(--card)}
  h1{font-size:1.6rem;line-height:1.3}a{display:inline-block;background:var(--ink);color:var(--card);border-radius:.5rem;padding:.5rem 1rem}
  footer{margin-top:1.75rem;color:var(--muted);font-size:.8rem}
</style>
<main><h1>Can’t reach the sign-in portal</h1><p>Check your internet connection, then try again to sign in and manage your network access.</p><a href="/">Try again</a>${footer}</main>
</html>`,
    {
      status: 503,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Language": "en",
        "Cache-Control": "no-store",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
        "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    },
  );
}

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
const allowedTag = "wa-network-allowed";
const confirmationTag = "wa-network-enabled";
const disabled = { enabled: false, lastChangeId: "" };
const notificationArtwork = globalThis.PORTAL_RELEASE
  ? {
      icon: `/icons/icon-192.png?v=${globalThis.PORTAL_RELEASE.build}`,
      badge: `/icons/badge-96.png?v=${globalThis.PORTAL_RELEASE.build}`,
    }
  : { icon: "/icon-192.png", badge: "/badge-96.png" };

// Persist only local preferences and the opaque change ID; the language is independent of notification consent.
function preferenceStore(next, key = "preference") {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("wa-network-alerts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("settings");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("settings", next ? "readwrite" : "readonly");
      const store = tx.objectStore("settings");
      const operation = next ? store.put(next, key) : store.get(key);
      tx.oncomplete = () => {
        db.close();
        resolve(next || operation.result || (key === "preference" ? disabled : undefined));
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

async function portalLanguage() {
  if (!globalThis.PORTAL_RELEASE) return "en";
  const stored = await preferenceStore(undefined, "language").catch(() => undefined);
  if (stored === "fa" || stored === "en") return stored;
  const languages = globalThis.navigator?.languages ?? [globalThis.navigator?.language];
  for (const language of languages) {
    const base = language?.toLowerCase().split("-")[0];
    if (base === "en" || base === "fa") return base;
  }
  return "en";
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
    clearAlerts(allowedTag),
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
    if (path === "/network-status" || init?.headers?.["X-Portal-Auto"])
      return await response.json();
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
    if (globalThis.PORTAL_RELEASE && Array.isArray(status.networks)) {
      let result = status;
      if (actionable(status) && status.autoRenew === true && status.csrf) {
        result = await portalRequest("/network-renew", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Portal-Request": "1",
            "X-Portal-Auto": "1",
          },
          body: JSON.stringify({ changeId: status.changeId, csrf: status.csrf }),
        });
        if (
          result.state !== "current" ||
          result.peer !== status.peer ||
          !result.networks?.includes(result.peer)
        )
          return { state: "unavailable" };
        const fa = (await portalLanguage()) === "fa";
        await globalThis.registration
          .showNotification(fa ? "شبکهٔ جدید واتس‌اپ مجاز شد" : "WhatsApp network authorized", {
            body: fa
              ? "پراکسی واتس‌اپ روی اتصال جدید شما فعال است."
              : "Your WhatsApp proxy is ready on this connection.",
            ...(fa && { lang: "fa", dir: "rtl" }),
            ...notificationArtwork,
            tag: allowedTag,
          })
          .catch(() => {});
      }
      // Never forward the one-use proof or persist account addresses in worker storage.
      const { state, reason, networks, peer, username } = result;
      return {
        state,
        reason,
        networks,
        peer,
        username,
        notified: result !== status,
        renewed: result !== status,
      };
    }
    if (actionable(status)) {
      if (stored.lastChangeId !== status.changeId) {
        const fa = (await portalLanguage()) === "fa";
        await globalThis.registration.showNotification(
          fa ? "شبکهٔ شما تغییر کرد" : "Your network changed",
          {
            body: fa
              ? "برای فعال کردن دسترسی پراکسی واتس‌اپ در شبکهٔ جدید، روی این اعلان بزنید."
              : "Tap to activate WhatsApp proxy access on your new network.",
            ...(fa && { lang: "fa", dir: "rtl" }),
            ...notificationArtwork,
            tag: notificationTag,
            data: { changeId: status.changeId },
            actions: [
              { action: "renew", title: fa ? "فعال کردن این شبکه" : "Activate this network" },
            ],
          },
        );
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
  if (release && type === "portal-language") {
    const language = event.data.language;
    if (language === "fa" || language === "en")
      event.waitUntil(inOrder(() => preferenceStore(language, "language").catch(() => {})));
    return;
  }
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
            const requested = release && event.data.language;
            const fa =
              (requested === "fa" || requested === "en" ? requested : await portalLanguage()) ===
              "fa";
            await globalThis.registration.showNotification(
              fa ? "اعلان‌های شبکه فعال شدند" : "Network alerts are on",
              {
                body: fa
                  ? "وقتی پرتال تغییر شبکه را تشخیص دهد، همین‌جا به شما خبر می‌دهد."
                  : "When this portal detects a new network, you’ll get an alert here.",
                ...(fa && { lang: "fa", dir: "rtl" }),
                ...notificationArtwork,
                tag: confirmationTag,
              },
            );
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
  if (event.notification.tag === confirmationTag || event.notification.tag === allowedTag) {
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

async function offlinePage() {
  const fa = (await portalLanguage()) === "fa";
  const language = fa ? "fa" : "en";
  const heading = fa ? "دسترسی به صفحهٔ ورود ممکن نیست" : "Can’t reach the sign-in portal";
  const message = fa
    ? "اتصال اینترنت را بررسی کنید و برای ورود و مدیریت دسترسی شبکه دوباره تلاش کنید."
    : "Check your internet connection, then try again to sign in and manage your network access.";
  const version = globalThis.PORTAL_RELEASE?.version;
  const footer = version
    ? `<footer>${fa ? "نسخهٔ پرتال" : "Portal version"} <samp dir="ltr">${version}</samp></footer>`
    : "";
  return new Response(
    `<!doctype html>
<html lang="${language}" dir="${fa ? "rtl" : "ltr"}">
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive, nosnippet">
<title>${heading}</title>
<style>
  :root{color-scheme:light dark;font:1rem/1.6 system-ui,sans-serif;--bg:#fff;--card:#fff;--ink:#171717;--line:#e5e5e5;--muted:#666;background:var(--bg);color:var(--ink)}
  ${fa ? '@font-face{font-family:Estedad;src:url("/fonts/estedad-9fe77153.woff2") format("woff2");font-weight:100 900;font-display:swap}:root{font-family:Estedad,system-ui,sans-serif}' : ""}
  @media(prefers-color-scheme:dark){:root{--bg:#0a0a0a;--card:#101010;--ink:#fafafa;--line:#2c2c2c;--muted:#acacac}}
  main{max-width:29rem;margin:10vh auto;padding:1.75rem;border:1px solid var(--line);border-radius:.5rem;background:var(--card)}
  h1{font-size:1.6rem;line-height:1.3}a{display:inline-block;background:var(--ink);color:var(--card);border-radius:.5rem;padding:.5rem 1rem}
  footer{margin-top:1.75rem;color:var(--muted);font-size:.8rem}
</style>
<main><h1>${heading}</h1><p>${message}</p><a href="/">${fa ? "تلاش دوباره" : "Try again"}</a>${footer}</main>
</html>`,
    {
      status: 503,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Language": language,
        "Cache-Control": "no-store",
        "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; ${fa ? "font-src 'self'; " : ""}form-action 'none'; frame-ancestors 'none'; base-uri 'none'`,
        "X-Robots-Tag": "noindex, nofollow, noarchive, nosnippet",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    },
  );
}

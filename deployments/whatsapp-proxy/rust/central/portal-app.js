"use strict";

(() => {
  const get = (id) => document.getElementById(id);
  const installButtons = [...document.querySelectorAll("[data-install]")];
  const standalone = matchMedia("(display-mode: standalone)");
  let promptEvent;
  let installed = false;
  function showInstallButtons() {
    for (const button of installButtons)
      button.hidden = installed || standalone.matches || navigator.standalone === true;
  }
  function manualSteps() {
    const ua = navigator.userAgent;
    if (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1))
      return "In Safari, tap Share, choose Add to Home Screen, then tap Add. If prompted, enable Open as Web App.";
    if (/Android/.test(ua))
      return "In your browser menu, choose Install app or Add to Home screen. If neither appears, open this page in Chrome.";
    if (/Macintosh/.test(ua) && /Version\/.*Safari\//.test(ua))
      return "In Safari, choose File → Add to Dock, then select Add.";
    return "Open the portal in Chrome or Edge and select the install icon in the address bar, or choose the install option in the browser menu.";
  }
  get("install-steps").textContent = manualSteps();
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    promptEvent = event;
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    promptEvent = null;
    showInstallButtons();
    if (get("install-dialog").open) get("install-dialog").close();
  });
  standalone.addEventListener("change", showInstallButtons);
  for (const button of installButtons)
    button.addEventListener("click", async () => {
      const prompt = promptEvent;
      if (!prompt) {
        get("install-dialog").showModal();
        return;
      }
      promptEvent = null;
      button.disabled = true;
      try {
        await prompt.prompt();
        if ((await prompt.userChoice).outcome === "accepted") installed = true;
        showInstallButtons();
      } catch {
        get("install-dialog").showModal();
      } finally {
        button.disabled = false;
      }
    });
  showInstallButtons();

  let registration;
  let eligible = false;
  let enabled = false;
  let preferenceLoaded = false;
  let prefError = "";
  let stateVersion = 0;
  let busy = false;
  let scheduled;
  const syncTag = "wa-network-check";

  function renderPreference() {
    const supported = !!registration?.showNotification && "Notification" in window;
    const denied = supported && Notification.permission === "denied";
    const toggle = get("toggle-alerts");
    toggle.hidden = !eligible || !supported || denied || !preferenceLoaded;
    toggle.textContent = enabled ? "Disable alerts" : "Enable alerts";
    get("alert-info").textContent =
      prefError ||
      (denied
        ? "Notifications are blocked in your browser settings."
        : !supported
          ? "Keep the portal open to check for network changes."
          : enabled
            ? registration.sync || registration.periodicSync
              ? "Notifications are on. Your browser schedules background checks."
              : "Notifications are on while the portal is open."
            : "Get a notification when your public IP changes. Tap it to authorize the new network.");
  }

  function workerMessage(type) {
    return new Promise((resolve, reject) => {
      if (!registration?.active) return reject(new Error("Service worker is unavailable"));
      const port = new MessageChannel();
      const timer = setTimeout(() => {
        port.port1.close();
        reject(new Error("Network check timed out"));
      }, 16000);
      port.port1.onmessage = ({ data }) => {
        clearTimeout(timer);
        port.port1.close();
        if (typeof data?.enabled === "boolean" && data.type === "wa-network-preference")
          resolve(data);
        else reject(new Error("Unrecognized service worker response"));
      };
      registration.active.postMessage(
        type === "wa-network-enable" ? { type, acknowledge: "delivery" } : { type },
        [port.port2],
      );
    });
  }

  async function scheduleBackground(periodic = false) {
    if (!enabled || !eligible || !registration) return;
    try {
      if (registration.sync && !(await registration.sync.getTags()).includes(syncTag))
        await registration.sync.register(syncTag);
    } catch {
      /* The browser may limit one-shot sync to installed apps. */
    }
    if (!periodic || !registration.periodicSync || !navigator.permissions) return;
    try {
      const permission = await navigator.permissions.query({ name: "periodic-background-sync" });
      if (
        permission.state === "granted" &&
        !(await registration.periodicSync.getTags()).includes(syncTag)
      )
        await registration.periodicSync.register(syncTag, { minInterval: 86400000 });
    } catch {
      /* Foreground checks remain available when periodic sync is unsupported. */
    }
  }

  async function check() {
    if (!eligible || document.hidden || !navigator.onLine || busy) return;
    const version = stateVersion;
    busy = true;
    try {
      let status;
      if (enabled && registration?.active)
        status = await workerMessage("wa-network-check").catch(() => null);
      if (!status || !["changed", "current", "signed-out"].includes(status.state)) {
        const response = await fetch("/network-status", {
          method: "GET",
          credentials: "same-origin",
          mode: "same-origin",
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw new Error("The current network status is unavailable.");
        status = await response.json();
      }
      if (!eligible || version !== stateVersion) return;
      const descriptions = {
        "network-changed":
          "Your public IP changed. Select Allow this network to renew WhatsApp access.",
        "lease-expired":
          "Your network authorization expired. Select Allow this network to renew it.",
        "lease-missing": "Select Allow this network to activate WhatsApp on this connection.",
      };
      get("network-state").textContent =
        status.state === "current"
          ? "This network is authorized."
          : status.state === "changed"
            ? descriptions[status.reason] || ""
            : "";
    } catch {
      if (eligible && version === stateVersion)
        get("network-state").textContent = "Network status is temporarily unavailable.";
    } finally {
      busy = false;
    }
  }
  function queueCheck() {
    clearTimeout(scheduled);
    if (eligible && !document.hidden) scheduled = setTimeout(check, 200);
  }
  async function loadPreference() {
    if (!registration?.active || !eligible) return;
    const version = stateVersion;
    try {
      const prefs = await workerMessage("wa-network-preference");
      if (version !== stateVersion || !eligible) return;
      enabled = prefs.enabled;
      prefError = "";
      if (enabled) void scheduleBackground(true);
    } catch {
      if (version !== stateVersion || !eligible) return;
      prefError = "Your notification settings could not be read. Try again.";
    }
    preferenceLoaded = true;
    renderPreference();
    queueCheck();
  }
  get("toggle-alerts").addEventListener("click", async () => {
    const toggle = get("toggle-alerts");
    if (!eligible || !registration?.active || toggle.disabled) return;
    toggle.disabled = true;
    const version = stateVersion;
    prefError = "";
    try {
      if (
        !enabled &&
        Notification.permission !== "granted" &&
        (await Notification.requestPermission()) !== "granted"
      ) {
        prefError =
          Notification.permission === "denied"
            ? "Allow notifications in your browser settings to enable alerts."
            : "Alerts are off. You can enable them later.";
        return;
      }
      if (!eligible || version !== stateVersion) return;
      const next = !enabled;
      const prefs = await workerMessage(next ? "wa-network-enable" : "wa-network-disable");
      if (!eligible || version !== stateVersion) return;
      enabled = prefs.enabled;
      if (prefs.delivery === "failed")
        prefError =
          "Your browser could not show the confirmation. Check your notification settings and try again.";
      else if (enabled !== next) prefError = "Your notification preference could not be saved.";
      if (enabled) void scheduleBackground(true);
      queueCheck();
    } catch {
      prefError = "Your notification settings could not be saved. Try again.";
    } finally {
      toggle.disabled = false;
      renderPreference();
    }
  });

  window.addEventListener("portal-account-state", ({ detail }) => {
    if (!detail.whatsapp && eligible) {
      stateVersion++;
      clearTimeout(scheduled);
      if (registration?.active) void workerMessage("wa-network-disable").catch(() => {});
      enabled = false;
      prefError = "";
      preferenceLoaded = false;
      get("network-state").textContent = "";
    }
    const changed = eligible !== detail.whatsapp;
    eligible = detail.whatsapp;
    get("network-alerts").hidden = !eligible;
    if (eligible && changed) {
      renderPreference();
      void loadPreference();
      queueCheck();
    }
  });
  window.addEventListener("online", () => {
    queueCheck();
    void scheduleBackground();
  });
  window.addEventListener("offline", () => {
    if (eligible) get("network-state").textContent = "Reconnect to check this network.";
    void scheduleBackground();
  });
  window.addEventListener("portal-network-authorized", queueCheck);
  navigator.connection?.addEventListener("change", queueCheck);
  document.addEventListener("visibilitychange", queueCheck);
  window.addEventListener("pageshow", queueCheck);
  setInterval(queueCheck, 60000);
  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        registration = reg;
        renderPreference();
        void loadPreference();
      })
      .catch(() => {
        renderPreference();
      });
  }
})();

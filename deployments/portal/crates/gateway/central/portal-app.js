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
  function watchPortalUpdates(reg, initialController) {
    const toast = get("portal-update");
    const pageBuild = document.querySelector('meta[name="portal-build"]')?.content;
    if (!toast || !pageBuild) return;
    const pageVersion = document.querySelector('meta[name="portal-version"]')?.content;
    const workers = navigator.serviceWorker;
    const review = [...document.querySelectorAll("[data-show-portal-update]")];
    const install = get("portal-update-install");
    const later = get("portal-update-later");
    const status = get("portal-update-status");
    let firstController = initialController;
    let candidate;
    let deferred;
    let approved;
    let timer;
    let read = 0;
    let reloading = false;

    function display(state = "ready") {
      const shown = !!candidate && deferred !== candidate.build;
      toast.hidden = !shown;
      for (const button of review) button.hidden = !candidate || shown;
      if (!shown) {
        status.textContent = "";
        return;
      }
      const { version, build, active } = candidate;
      const label = version === pageVersion ? `${version} · ${build.slice(0, 8)}` : version;
      const installing = state === "installing";
      const error = state === "error";
      toast.dataset.state = state;
      get("portal-update-version").textContent = label;
      const title = error
        ? "Update paused"
        : installing
          ? "Installing update"
          : build === pageBuild
            ? "Finish portal update"
            : "Portal update available";
      get("portal-update-title").textContent = title;
      get("portal-update-description").textContent = error
        ? navigator.onLine
          ? "The update hasn’t finished. Try again when you’re ready."
          : "Reconnect before updating. This tab will stay open."
        : installing
          ? "This page will reload when the update is ready."
          : active
            ? "The new release is installed. Reload this tab when you’re ready."
            : build === pageBuild
              ? "This page has the new release. Finish installing it when you’re ready to reload."
              : "Install when you’re ready to reload this page.";
      install.textContent = installing
        ? "Installing…"
        : active
          ? "Reload portal"
          : error
            ? "Try again"
            : "Install update";
      install.disabled = later.disabled = installing;
      status.textContent = `${title}. Version ${label}.`;
    }

    function queryRelease(worker) {
      return new Promise((resolve) => {
        const channel = new MessageChannel();
        let timeout;
        const finish = (value) => {
          clearTimeout(timeout);
          channel.port1.close();
          resolve(value);
        };
        timeout = setTimeout(() => finish(null), 3000);
        channel.port1.onmessage = ({ data }) => {
          finish(
            data?.type === "portal-release" &&
              typeof data.build === "string" &&
              data.build &&
              typeof data.version === "string" &&
              data.version
              ? data
              : null,
          );
        };
        try {
          worker.postMessage({ type: "portal-release" }, [channel.port2]);
        } catch {
          finish(null);
        }
      });
    }

    function reload() {
      if (reloading) return;
      if (!navigator.onLine) {
        clearTimeout(timer);
        approved = null;
        display("error");
        return;
      }
      reloading = true;
      clearTimeout(timer);
      window.location.reload();
    }

    async function inspect() {
      const attempt = ++read;
      const controller = workers.controller;
      firstController ??= controller;
      if (approved && controller === approved) return reload();
      // A fresh document can already be newer than its controlling worker.
      // Offer a reload only if the controller changed during this document's life.
      const worker =
        reg.waiting || (firstController && firstController !== controller ? controller : null);
      const active = !!worker && worker === controller;
      if (candidate && candidate.worker === worker && candidate.active === active) return;
      const release = worker && (await queryRelease(worker));
      if (read !== attempt) return;
      if (!release || (active && release.build === pageBuild)) {
        if (!approved) {
          candidate = null;
          display();
        }
        return;
      }
      if (approved && approved !== worker) {
        approved = null;
        clearTimeout(timer);
      }
      candidate = { worker, active, build: release.build, version: release.version };
      display(approved ? "installing" : "ready");
    }

    function retry() {
      approved = null;
      display("error");
      void inspect();
    }
    install.addEventListener("click", () => {
      if (!candidate || approved) return;
      if (!navigator.onLine) {
        display("error");
        return;
      }
      if (candidate.active && candidate.worker === workers.controller) return reload();
      if (candidate.worker !== reg.waiting) {
        void inspect();
        return;
      }
      approved = candidate.worker;
      display("installing");
      timer = setTimeout(retry, 12000);
      try {
        approved.postMessage({ type: "portal-activate", build: candidate.build });
      } catch {
        retry();
      }
    });
    later.addEventListener("click", () => {
      if (!candidate) return;
      deferred = candidate.build;
      display();
      review.find((button) => button.getClientRects().length)?.focus();
    });
    for (const button of review) {
      button.addEventListener("click", () => {
        deferred = null;
        display();
        toast.focus();
      });
    }

    function watchInstall() {
      const worker = reg.installing;
      worker?.addEventListener("statechange", inspect);
      void inspect();
    }
    workers.addEventListener("controllerchange", inspect);
    reg.addEventListener("updatefound", watchInstall);
    watchInstall();

    // register() already checks on navigation. Check long-lived installed apps
    // on foreground/reconnect and while visible, coalescing focus event bursts.
    let lastCheck = Date.now();
    let checking = false;
    async function checkRelease() {
      if (document.hidden || !navigator.onLine || checking) return;
      void inspect();
      if (Date.now() - lastCheck < 60000) return;
      lastCheck = Date.now();
      checking = true;
      try {
        await reg.update();
      } catch {
        // A temporary network error is retried on the next visible check.
      } finally {
        checking = false;
      }
    }
    window.addEventListener("online", checkRelease);
    window.addEventListener("pageshow", checkRelease);
    document.addEventListener("visibilitychange", checkRelease);
    setInterval(checkRelease, 60000);
  }

  if ("serviceWorker" in navigator && window.isSecureContext) {
    const initialController = navigator.serviceWorker.controller;
    let connecting = false;
    async function connect() {
      if (registration || connecting) return;
      connecting = true;
      try {
        const reg = await navigator.serviceWorker.register("/sw.js", {
          scope: "/",
          updateViaCache: "none",
        });
        watchPortalUpdates(reg, initialController);
        registration = await navigator.serviceWorker.ready;
        renderPreference();
        void loadPreference();
      } catch {
        renderPreference();
      } finally {
        connecting = false;
      }
    }
    void connect();
    window.addEventListener("online", connect);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && navigator.onLine) void connect();
    });
  }
})();

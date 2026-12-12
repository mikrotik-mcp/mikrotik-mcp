"use strict";

(() => {
  const locale = window.portalLocale;
  locale.mount();
  const messages = {
    "In Safari, tap Share, choose Add to Home Screen, then tap Add. If prompted, enable Open as Web App.":
      "در Safari روی «اشتراک‌گذاری» بزنید، «افزودن به صفحهٔ اصلی» را انتخاب کنید و «افزودن» را بزنید. اگر گزینهٔ «باز کردن به‌عنوان برنامهٔ وب» را دیدید، آن را فعال کنید.",
    "In your browser menu, choose Install app or Add to Home screen. If neither appears, open this page in Chrome.":
      "از منوی مرورگر «نصب برنامه» یا «افزودن به صفحهٔ اصلی» را انتخاب کنید. اگر این گزینه‌ها را نمی‌بینید، این صفحه را در Chrome باز کنید.",
    "In Safari, choose File → Add to Dock, then select Add.":
      "در Safari از منوی File گزینهٔ Add to Dock و سپس Add را انتخاب کنید.",
    "Open the portal in Chrome or Edge and select the install icon in the address bar, or choose the install option in the browser menu.":
      "پرتال را در Chrome یا Edge باز کنید و روی آیکون نصب در نوار آدرس بزنید. گزینهٔ نصب در منوی مرورگر هم در دسترس است.",
    "Disable alerts": "غیرفعال‌کردن اعلان‌ها",
    "Enable alerts": "فعال‌کردن اعلان‌ها",
    "Notifications are blocked in your browser settings.":
      "اعلان‌ها در تنظیمات مرورگر شما مسدود شده‌اند.",
    "Keep the portal open to check for network changes.":
      "برای بررسی تغییر شبکه، پرتال را باز نگه دارید.",
    "Notifications are on. Your browser schedules background checks.":
      "اعلان‌ها فعال‌اند. مرورگر تغییر شبکه را در پس‌زمینه بررسی می‌کند.",
    "Notifications are on while the portal is open.": "تا زمانی که پرتال باز است، اعلان‌ها فعال‌اند.",
    "Get a notification after WhatsApp access moves to your new IP.":
      "پس از مجاز شدن آی‌پی جدید برای واتس‌اپ، اعلان دریافت کنید.",
    "Your public IP changed. Select Allow this network to renew WhatsApp access.":
      "آی‌پی عمومی شما تغییر کرده است. برای تمدید دسترسی واتس‌اپ، «مجاز کردن این شبکه» را انتخاب کنید.",
    "Your network authorization expired. Select Allow this network to renew it.":
      "مجوز این شبکه منقضی شده است. برای تمدید، «مجاز کردن این شبکه» را انتخاب کنید.",
    "Select Allow this network to activate WhatsApp on this connection.":
      "برای فعال کردن واتس‌اپ روی این اتصال، «مجاز کردن این شبکه» را انتخاب کنید.",
    "This network is authorized.": "این شبکه مجاز است.",
    "Network status is temporarily unavailable.": "وضعیت شبکه موقتاً در دسترس نیست.",
    "Reconnect to check this network.": "برای بررسی این شبکه، دوباره به اینترنت وصل شوید.",
    "Your notification settings could not be read. Try again.":
      "خواندن تنظیمات اعلان ممکن نشد. دوباره تلاش کنید.",
    "Allow notifications in your browser settings to enable alerts.":
      "برای دریافت اعلان‌ها، دسترسی اعلان را در تنظیمات مرورگر مجاز کنید.",
    "Alerts are off. You can enable them later.":
      "اعلان‌ها خاموش‌اند. می‌توانید بعداً آن‌ها را فعال کنید.",
    "Your browser could not show the confirmation. Check your notification settings and try again.":
      "مرورگر نتوانست اعلان تأیید را نشان دهد. تنظیمات اعلان را بررسی کنید و دوباره تلاش کنید.",
    "Your notification preference could not be saved.": "ذخیرهٔ انتخاب شما برای اعلان‌ها ممکن نشد.",
    "Your notification settings could not be saved. Try again.":
      "تنظیمات اعلان ذخیره نشد. دوباره تلاش کنید.",
    "Update paused": "به‌روزرسانی متوقف شد",
    "Installing update": "در حال نصب به‌روزرسانی",
    "Finish portal update": "تکمیل به‌روزرسانی پرتال",
    "Portal update available": "به‌روزرسانی پرتال آماده است",
    "The update hasn’t finished. Try again when you’re ready.":
      "به‌روزرسانی هنوز تمام نشده است. هر زمان آماده بودید، دوباره تلاش کنید.",
    "Reconnect before updating. This tab will stay open.":
      "برای به‌روزرسانی دوباره به اینترنت وصل شوید. این زبانه باز می‌ماند.",
    "This page will reload when the update is ready.":
      "پس از آماده شدن به‌روزرسانی، صفحه دوباره بارگیری می‌شود.",
    "The new release is installed. Reload this tab when you’re ready.":
      "نسخهٔ جدید نصب شده است. هر زمان آماده بودید، این زبانه را دوباره بارگیری کنید.",
    "This page has the new release. Finish installing it when you’re ready to reload.":
      "این صفحه نسخهٔ جدید را دارد. وقتی آمادهٔ بارگیری دوبارهٔ صفحه بودید، نصب را کامل کنید.",
    "Install when you’re ready to reload this page.":
      "هر زمان آمادهٔ بارگیری دوبارهٔ صفحه بودید، به‌روزرسانی را نصب کنید.",
    "Installing…": "در حال نصب…",
    "Reload portal": "بارگیری دوبارهٔ پرتال",
    "Try again": "تلاش دوباره",
    "Install update": "نصب به‌روزرسانی",
  };
  const tr = (message) => locale.text(message, messages[message] ?? message);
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
  get("install-steps").textContent = tr(manualSteps());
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
    toggle.textContent = tr(enabled ? "Disable alerts" : "Enable alerts");
    get("alert-info").textContent = tr(
      prefError ||
        (denied
          ? "Notifications are blocked in your browser settings."
          : !supported
            ? "Keep the portal open to check for network changes."
            : enabled
              ? registration.sync || registration.periodicSync
                ? "Notifications are on. Your browser schedules background checks."
                : "Notifications are on while the portal is open."
              : "Get a notification after WhatsApp access moves to your new IP."),
    );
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
        type === "wa-network-enable"
          ? { type, acknowledge: "delivery", language: locale.lang }
          : { type },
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

  let networkStatus = "";
  function showNetworkStatus(message) {
    networkStatus = message;
    get("network-state").textContent = tr(message);
  }

  let checkQueued = false;
  let networkUser;
  let toastTimer;
  let snapshot;
  const places = new Map();

  function announceAccess(notified = false) {
    const toast = get("wa-confirmed");
    toast.textContent = locale.text("WhatsApp network authorized", "شبکهٔ واتس‌اپ مجاز شد");
    toast.hidden = false;
    if (!notified && enabled && registration?.showNotification) {
      void registration
        .showNotification(toast.textContent, {
          body: locale.text(
            "Your WhatsApp proxy is ready on this connection.",
            "پراکسی واتس‌اپ روی این اتصال فعال است.",
          ),
          tag: "wa-network-allowed",
          icon: "/icons/icon-192.png",
          lang: locale.lang,
          dir: document.documentElement.dir,
        })
        .catch(() => {});
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, 5000);
  }

  async function networkPost(path, body) {
    const response = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        "X-Portal-Request": "1",
        ...(path === "/network-renew" && { "X-Portal-Auto": "1" }),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(42000),
    });
    if (!response.ok) throw new Error("Network request failed");
    return response.json();
  }

  function renderNetworks(status) {
    snapshot = status;
    const ips = status?.networks ?? [];
    const empty = get("wa-empty");
    empty.hidden = ips.length > 0;
    empty.textContent = status
      ? locale.text("No active IPs", "آی‌پی فعالی وجود ندارد")
      : locale.text("Checking networks…", "در حال بررسی شبکه‌ها…");
    const pending = [];
    const rows = ips.map((ip) => {
      const row = document.createElement("li");
      const address = document.createElement("bdi");
      address.dir = "ltr";
      address.textContent = ip;
      row.append(address);
      if (ip === status.peer) {
        const current = document.createElement("strong");
        current.textContent = locale.text("This network", "شبکهٔ فعلی");
        row.append(current);
      }
      const place = document.createElement("span");
      const asn = document.createElement("bdi");
      asn.dir = "ltr";
      row.append(place, asn);
      const show = (data) => {
        place.textContent =
          [data?.country, data?.city].filter(Boolean).join(locale.text(", ", "، ")) ||
          locale.text("Location unavailable", "موقعیت نامشخص");
        asn.textContent = data?.asn ? `AS${data.asn}` : "ASN —";
      };
      if (places.has(ip)) show(places.get(ip));
      else {
        place.textContent = "…";
        pending.push({ ip, show });
      }
      return row;
    });
    get("wa-addresses").replaceChildren(...rows);
    // Keep location requests bounded on routers with many active devices.
    async function resolvePlaces() {
      while (pending.length) {
        if (snapshot !== status) return;
        const { ip, show } = pending.shift();
        try {
          const data = await networkPost("/api/whatsapp/location", ip);
          if (snapshot !== status) return;
          if (data.ip !== ip) {
            show(null);
            continue;
          }
          if (data.city || data.country || data.asn) places.set(ip, data);
          show(data);
        } catch {
          show(null);
        }
      }
    }
    void resolvePlaces();
    void resolvePlaces();
    for (const ip of places.keys()) if (!ips.includes(ip)) places.delete(ip);
  }

  async function check() {
    if (!eligible || document.hidden || !navigator.onLine || busy) return;
    const version = stateVersion;
    busy = true;
    try {
      let status;
      if (enabled && registration?.active)
        status = await workerMessage("wa-network-check").catch(() => null);
      if (!status || !Array.isArray(status.networks)) {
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
      if (status.username !== networkUser) {
        renderNetworks(null);
        showNetworkStatus("");
        return;
      }
      if (
        status.autoRenew &&
        status.reason === "network-changed" &&
        status.csrf &&
        status.changeId
      ) {
        const renewed = await networkPost("/network-renew", {
          changeId: status.changeId,
          csrf: status.csrf,
        });
        if (!eligible || version !== stateVersion) return;
        if (
          renewed.username !== networkUser ||
          renewed.state !== "current" ||
          renewed.peer !== status.peer ||
          !renewed.networks?.includes(renewed.peer)
        )
          throw new Error("Network renewal not confirmed");
        status = renewed;
        status.renewed = true;
      }
      if (status.renewed) announceAccess(status.notified);
      renderNetworks(status);
      const descriptions = {
        "network-changed":
          "Your public IP changed. Select Allow this network to renew WhatsApp access.",
        "lease-expired":
          "Your network authorization expired. Select Allow this network to renew it.",
        "lease-missing": "Select Allow this network to activate WhatsApp on this connection.",
      };
      showNetworkStatus(
        status.state === "current"
          ? "This network is authorized."
          : status.state === "changed"
            ? descriptions[status.reason] || ""
            : "",
      );
    } catch {
      if (eligible && version === stateVersion) {
        renderNetworks(null);
        get("wa-empty").textContent = tr("Network status is temporarily unavailable.");
        showNetworkStatus("");
      }
    } finally {
      busy = false;
      if (eligible && (version !== stateVersion || checkQueued)) queueCheck();
      checkQueued = false;
    }
  }
  function queueCheck() {
    if (busy) {
      checkQueued = true;
      return;
    }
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
    const switched = networkUser !== detail.username;
    networkUser = detail.username;
    get("wa-networks").hidden = !detail.whatsapp;
    if (switched || !detail.whatsapp) {
      stateVersion++;
      renderNetworks(null);
      get("wa-confirmed").hidden = true;
    }
    if (!detail.whatsapp && eligible) {
      stateVersion++;
      clearTimeout(scheduled);
      if (registration?.active) void workerMessage("wa-network-disable").catch(() => {});
      enabled = false;
      prefError = "";
      preferenceLoaded = false;
      showNetworkStatus("");
    }
    const changed = switched || eligible !== detail.whatsapp;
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
    if (eligible) showNetworkStatus("Reconnect to check this network.");
    void scheduleBackground();
  });
  window.addEventListener("portal-network-authorized", () => {
    announceAccess();
    queueCheck();
  });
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
      get("portal-update-title").textContent = tr(title);
      get("portal-update-description").textContent = tr(
        error
          ? navigator.onLine
            ? "The update hasn’t finished. Try again when you’re ready."
            : "Reconnect before updating. This tab will stay open."
          : installing
            ? "This page will reload when the update is ready."
            : active
              ? "The new release is installed. Reload this tab when you’re ready."
              : build === pageBuild
                ? "This page has the new release. Finish installing it when you’re ready to reload."
                : "Install when you’re ready to reload this page.",
      );
      install.textContent = tr(
        installing
          ? "Installing…"
          : active
            ? "Reload portal"
            : error
              ? "Try again"
              : "Install update",
      );
      install.disabled = later.disabled = installing;
      status.textContent = locale.text(
        `${title}. Version ${label}.`,
        `${tr(title)}. نسخهٔ ⁨${label}⁩.`,
      );
    }

    locale.onChange(() => display(toast.dataset.state));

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

  function notifyWorkerOfLanguage() {
    registration?.active?.postMessage({ type: "portal-language", language: locale.lang });
  }
  locale.onChange(() => {
    get("install-steps").textContent = tr(manualSteps());
    renderPreference();
    showNetworkStatus(networkStatus);
    renderNetworks(snapshot);
    notifyWorkerOfLanguage();
  });

  if ("serviceWorker" in navigator && window.isSecureContext) {
    navigator.serviceWorker.addEventListener("controllerchange", notifyWorkerOfLanguage);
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
        notifyWorkerOfLanguage();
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

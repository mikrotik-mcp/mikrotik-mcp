"use strict";

const $ = (id) => document.getElementById(id);
const localeText = (en, fa) => globalThis.portalLocale?.text(en, fa) ?? en;
const localeTag = () => globalThis.portalLocale?.tag ?? "en-US";
const isPersian = () => globalThis.portalLocale?.lang === "fa";
function makeFormats() {
  const tag = localeTag();
  return {
    integer: new Intl.NumberFormat(tag),
    reportNumber: new Intl.NumberFormat(tag, { useGrouping: false, maximumFractionDigits: 1 }),
    percent: new Intl.NumberFormat(tag, { style: "percent", maximumFractionDigits: 1 }),
    date: new Intl.DateTimeFormat(tag, { dateStyle: "medium", timeStyle: "short" }),
    chartDay: new Intl.DateTimeFormat(tag, { month: "short", day: "numeric", timeZone: "UTC" }),
    utcDay: new Intl.DateTimeFormat(tag, {
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    }),
  };
}
let formats = makeFormats();

const protocols = {
  openvpn: {
    name: "OpenVPN",
    icon: "vpn",
    get help() {
      return localeText(
        "Download the profile and import it into your OpenVPN client.",
        "پروفایل را دانلود کنید و در برنامهٔ OpenVPN وارد کنید.",
      );
    },
  },
  wireguard: {
    name: "WireGuard",
    icon: "wg",
    get help() {
      return localeText(
        "Download the configuration and import it as a new tunnel in WireGuard. Keep this file private.",
        "فایل پیکربندی را دانلود کنید و در WireGuard به‌عنوان تونل جدید وارد کنید. این فایل را خصوصی نگه دارید.",
      );
    },
  },
  mtproxy: {
    get name() {
      return localeText("Telegram MTProxy", "پراکسی تلگرام (MTProxy)");
    },
    icon: "tg",
    get help() {
      return localeText(
        "Open your personal proxy link in Telegram or enter the connection settings manually.",
        "لینک پراکسی شخصی‌تان را در تلگرام باز کنید یا تنظیمات اتصال را دستی وارد کنید.",
      );
    },
  },
  whatsapp: {
    get name() {
      return localeText("WhatsApp Proxy", "پراکسی واتساپ");
    },
    icon: "wa",
    get help() {
      return localeText(
        "Your current network has been authorized. Open the proxy link in WhatsApp or enter the settings manually. Network permission is shared by devices on the same public IP.",
        "شبکهٔ فعلی شما مجاز شد. لینک پراکسی را در واتساپ باز کنید یا تنظیمات را دستی وارد کنید. دستگاه‌هایی که یک IP عمومی دارند، از همین مجوز استفاده می‌کنند.",
      );
    },
  },
  socks5: {
    name: "SOCKS5",
    icon: "socks",
    get help() {
      return localeText(
        "Enter the server and port in your SOCKS5 client, then sign in with your RADIUS credentials.",
        "آدرس سرور و پورت را در برنامهٔ SOCKS5 وارد کنید و با نام کاربری و رمز عبور RADIUS خود وارد شوید.",
      );
    },
  },
};
const channel =
  typeof BroadcastChannel === "function" ? new BroadcastChannel("proxy-portal-auth") : null;
let account = null;
let generation = 0;
let readId = 0;
let downloadUrl;
let revokeTarget;
let lastRead = 0;
let authBusy = false;
let profileBusy = false;
let selectedProtocol;
let pendingIssue;
let issuing = false;

function el(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function svg(tag, attributes) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function icon(name, extraClass = "") {
  const node = svg("svg", { class: `icon ${extraClass}`, "aria-hidden": true });
  node.append(svg("use", { href: `#${name}` }));
  return node;
}

function mountPeriodPicker() {
  const select = $("days");
  const trigger = $("period-trigger");
  const list = $("period-options");
  const picker = select.parentElement;
  const options = Array.from(select.options, (option, index) => {
    const item = el("li", "period-option", option.label || option.textContent);
    item.id = `period-option-${index}`;
    item.setAttribute("role", "option");
    item.addEventListener("click", () => {
      commit(index);
      trigger.focus();
    });
    list.append(item);
    return item;
  });
  let active = select.selectedIndex;
  let search = "";
  let typedAt = 0;

  function highlight(index) {
    active = index;
    options.forEach((item, i) => item.classList.toggle("highlighted", i === active));
    trigger.setAttribute("aria-activedescendant", options[active].id);
  }
  function synchronize() {
    options.forEach((item, index) => {
      const option = select.options[index];
      item.textContent = option.label || option.textContent;
    });
    $("period-value").textContent = options[select.selectedIndex].textContent;
    options.forEach((item, i) =>
      item.setAttribute("aria-selected", String(i === select.selectedIndex)),
    );
  }
  function open() {
    if (!list.hidden) return;
    list.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    highlight(select.selectedIndex);
  }
  function close() {
    list.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-activedescendant");
    search = "";
  }
  function commit(index) {
    close();
    if (select.selectedIndex === index) return;
    select.selectedIndex = index;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }

  trigger.addEventListener("click", () => (list.hidden ? open() : close()));
  trigger.addEventListener("keydown", (event) => {
    const { key } = event;
    if (key === "Tab") {
      if (!list.hidden) commit(active);
      return;
    }
    if (event.ctrlKey || event.metaKey) return;
    if (key === "Escape" && !list.hidden) close();
    else if (key === "Enter" || key === " ") {
      if (list.hidden) open();
      else commit(active);
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      if (list.hidden) open();
      else
        highlight(
          Math.max(0, Math.min(options.length - 1, active + (key === "ArrowDown" ? 1 : -1))),
        );
    } else if (key === "Home" || key === "End") {
      open();
      highlight(key === "Home" ? 0 : options.length - 1);
    } else if (key.length === 1 && !event.altKey) {
      const now = Date.now();
      search = (now - typedAt < 700 ? search : "") + key.toLowerCase();
      typedAt = now;
      const index = options.findIndex((option) =>
        option.textContent.toLowerCase().startsWith(search),
      );
      if (index >= 0) {
        open();
        highlight(index);
      }
    } else return;
    event.preventDefault();
  });
  const dismissOutside = (event) => {
    if (!list.hidden && !picker.contains(event.target)) close();
  };
  document.addEventListener("pointerdown", dismissOutside);
  document.addEventListener("focusin", dismissOutside);
  select.addEventListener("change", synchronize);
  synchronize();
  select.hidden = true;
  $("period-label").htmlFor = trigger.id;
  trigger.hidden = false;
  return {
    set(days) {
      select.value = String(days);
      synchronize();
    },
    close,
    synchronize,
  };
}
const periodPicker = mountPeriodPicker();

// Keep internal status messages in their canonical form until they are displayed.
const noticeTranslations = {
  "The portal could not be reached. Check your connection and try again.":
    "ارتباط با پرتال برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.",
  "The request could not be completed. Refresh the page and try again.":
    "درخواست انجام نشد. صفحه را تازه‌سازی کنید و دوباره تلاش کنید.",
  "Sign in again to continue.": "برای ادامه دوباره وارد شوید.",
  "Your account does not have permission for this action.": "حساب شما مجوز انجام این کار را ندارد.",
  "This profile or session is no longer available.": "این پروفایل یا نشست دیگر در دسترس نیست.",
  "The service is not ready for this action. Refresh and try again.":
    "سرویس هنوز برای این کار آماده نیست. صفحه را تازه‌سازی کنید و دوباره تلاش کنید.",
  "No issuance slot is available for this account or service.":
    "سهمیهٔ ساخت اتصال برای این حساب یا سرویس تکمیل شده است.",
  "Too many requests. Wait a moment and try again.":
    "تعداد درخواست‌ها زیاد است. کمی صبر کنید و دوباره تلاش کنید.",
  "The portal service is unavailable. Try again shortly.":
    "پرتال در دسترس نیست. کمی بعد دوباره تلاش کنید.",
  "The portal returned an unreadable response. Refresh and try again.":
    "پاسخ پرتال قابل خواندن نبود. صفحه را تازه‌سازی کنید و دوباره تلاش کنید.",
  "The account report could not be read. Try again shortly.":
    "گزارش حساب قابل خواندن نبود. کمی بعد دوباره تلاش کنید.",
  "The profile is unavailable. Contact your administrator.":
    "پروفایل در دسترس نیست. با مدیر سامانه تماس بگیرید.",
  "Sign-in failed. Check your credentials and portal access.":
    "ورود ناموفق بود. نام کاربری، رمز عبور و مجوز دسترسی به پرتال را بررسی کنید.",
  "You have signed out.": "از حساب خارج شدید.",
  "This browser has been signed out.": "نشست این مرورگر پایان یافت.",
};
const visibleNotices = new Map();
function message(id, source = "") {
  const node = $(id);
  if (!source) {
    visibleNotices.delete(id);
    node.textContent = "";
    node.hidden = true;
    return;
  }
  visibleNotices.set(id, source);
  const known = typeof source === "string" && Object.hasOwn(noticeTranslations, source);
  node.textContent =
    typeof source === "function"
      ? source()
      : known
        ? localeText(source, noticeTranslations[source])
        : localeText(
            "Something went wrong. Refresh and try again.",
            "خطایی رخ داد. صفحه را تازه‌سازی کنید و دوباره تلاش کنید.",
          );
  node.hidden = false;
}

function bytes(value) {
  if (!Number.isFinite(value) || value < 0) return localeText("Unavailable", "در دسترس نیست");
  const units = isPersian()
    ? ["B", "KB", "MB", "GB", "TB", "PB"]
    : ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit++;
  }
  return `${reportCount(size)} ${units[unit]}`;
}

// Keep Persian digits and the Latin unit together, independently of the
// surrounding label. Unavailable measurements retain their own text direction.
function reportValue(tag, text) {
  const field = el(tag);
  const number = el("bdi", "", text);
  number.dir = "auto";
  field.append(number);
  return field;
}

function inlineAmount(text) {
  return isPersian() ? `\u2066${text}\u2069` : text;
}

function count(value) {
  return Number.isFinite(value)
    ? formats.integer.format(value)
    : localeText("Unavailable", "در دسترس نیست");
}

function reportCount(value) {
  return Number.isFinite(value)
    ? formats.reportNumber.format(value)
    : localeText("Unavailable", "در دسترس نیست");
}

function date(value) {
  if (value == null || value === "") return "";
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? formats.date.format(time) : "";
}

async function request(path, body) {
  const options = {
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    headers: { Accept: "application/json" },
  };
  if (body !== undefined) {
    options.method = "POST";
    options.headers["Content-Type"] = "application/json";
    options.headers["X-Portal-Request"] = "1";
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error("The portal could not be reached. Check your connection and try again.");
  }
  if (!response.ok) {
    const errors = {
      400: "The request could not be completed. Refresh the page and try again.",
      401: "Sign in again to continue.",
      403: "Your account does not have permission for this action.",
      404: "This profile or session is no longer available.",
      409: "The service is not ready for this action. Refresh and try again.",
      422: "No issuance slot is available for this account or service.",
      429: "Too many requests. Wait a moment and try again.",
    };
    const error = new Error(
      errors[response.status] || "The portal service is unavailable. Try again shortly.",
    );
    error.status = response.status;
    throw error;
  }
  if (response.status === 204) return null;
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("The portal returned an unreadable response. Refresh and try again.");
  }
}

function resetPassword() {
  $("password").type = "password";
  $("reveal-password").setAttribute("aria-label", localeText("Show password", "نمایش رمز عبور"));
  $("reveal-password").setAttribute("aria-pressed", "false");
  $("eye-icon").setAttribute("href", "#eye");
}

function clearProfile() {
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  downloadUrl = undefined;
  delete $("profile-dialog").dataset.protocol;
  delete $("profile-dialog").dataset.resourceId;
  $("profile-text").replaceChildren();
  $("profile-actions").replaceChildren();
  $("profile-qr").replaceChildren();
  $("profile-qr").hidden = true;
  $("profile-guide-steps").replaceChildren();
  $("profile-guide").hidden = true;
  $("profile-guide").open = false;
  $("profile-details").open = false;
}

const passkeys = globalThis.createPortalPasskeys?.({
  request,
  runSignIn,
  message,
  localeText,
  date,
});

let lastHealth = null;
const healthHistory = [];
const HEALTH_HISTORY_MAX = 8;

function forgetAccount() {
  account = null;
  passkeys?.setUser(null);
  visibleNotices.delete("startup-message");
  $("startup-message").textContent = localeText(
    "Checking your sign-in…",
    "در حال بررسی وضعیت ورود…",
  );
  message("login-message");
  message("revoke-error");
  pendingIssue = null;
  selectedProtocol = undefined;
  issuing = false;
  $("issue-label").value = "";
  $("connection-list").replaceChildren();
  $("connection-desk").hidden = true;
  message("connection-message");
  generation++;
  readId++;
  if ($("profile-dialog").open) $("profile-dialog").close();
  if ($("revoke-dialog").open) $("revoke-dialog").close();
  clearProfile();
  revokeTarget = null;
  for (const id of [
    "account-name",
    "service-list",
    "service-count",
    "metrics",
    "chart",
    "daily-rows",
    "breakdown",
    "browser-list",
    "network-list",
    "browser-count",
    "network-count",
    "usage-period",
    "updated-at",
    "quota-alert",
    "diagnostics-pills",
    "diagnostics-radar",
    "diagnostics-route",
    "diagnostics-telemetry",
  ])
    $(id).replaceChildren();
  lastHealth = null;
  healthHistory.length = 0;
  $("quota-alert").hidden = true;
  $("diagnostics").dataset.state = "idle";
  $("diagnostics-body").hidden = true;
  $("diagnostics-badge").hidden = true;
  $("diagnostics-time").hidden = true;
  $("diagnostics-service-ratio").textContent = "";
  $("revoke-other-browsers").hidden = true;
  resetReport();
  $("daily-details").open = false;
  periodPicker.close();
  periodPicker.set(30);
  $("account").hidden = true;
  message("account-message");
}

function showLogin(notice = "") {
  const hadWhatsApp = account?.services.some((s) => s.protocol === "whatsapp");
  forgetAccount();
  window.dispatchEvent(
    new CustomEvent("portal-account-state", {
      detail: { whatsapp: false, signedOut: !!hadWhatsApp },
    }),
  );
  $("startup").hidden = true;
  $("signin").hidden = false;
  $("password").value = "";
  resetPassword();
  message("login-message", notice);
  document.title = localeText("Sign in · Proxy Portal", "ورود · پرتال پراکسی");
}

const serviceHints = {
  get whatsapp() {
    return localeText(
      "Open a connection on the network you want to authorize. Devices on the same public IP share access.",
      "اتصال را روی شبکه‌ای باز کنید که می‌خواهید مجاز شود. دستگاه‌هایی که یک IP عمومی دارند، از همین دسترسی استفاده می‌کنند.",
    );
  },
  get mtproxy() {
    return localeText(
      "Each connection has its own Telegram secret. Revoking a connection retires that secret.",
      "هر اتصال تلگرام کلید اختصاصی خود را دارد. با لغو اتصال، کلید آن هم باطل می‌شود.",
    );
  },
  get wireguard() {
    return localeText(
      "Use the personal WireGuard peer assigned to your account.",
      "از پیکربندی اختصاصی WireGuard حساب خود استفاده کنید.",
    );
  },
  get openvpn() {
    return localeText(
      "Use the personal OpenVPN profile assigned to your account.",
      "از پروفایل اختصاصی OpenVPN حساب خود استفاده کنید.",
    );
  },
  get socks5() {
    return localeText(
      "Use your RADIUS credentials with the SOCKS5 settings for your account.",
      "تنظیمات SOCKS5 حساب خود را با نام کاربری و رمز عبور RADIUS استفاده کنید.",
    );
  },
};
function renderServices(services) {
  const admissions = services.map((s) => s.protocol).filter((p) => Object.hasOwn(protocols, p));
  if (!admissions.includes(selectedProtocol)) selectedProtocol = admissions[0];
  const cards = admissions.map((protocol) => {
    const meta = protocols[protocol];
    const card = el("button", "service");
    card.type = "button";
    card.dataset.protocol = protocol;
    card.setAttribute("aria-controls", "connection-desk");
    card.setAttribute("aria-pressed", String(protocol === selectedProtocol));
    const glyph = el("span", "service-icon");
    glyph.append(icon(meta.icon));
    const quota = account?.resources?.limits?.[protocol];
    card.append(
      glyph,
      icon("arrow", "open"),
      el("strong", "", meta.name),
      el(
        "span",
        "service-action",
        quota
          ? localeText(
              `${count(quota.used)} of ${count(quota.limit)} issued`,
              `${count(quota.used)} از ${count(quota.limit)} اتصال ساخته شده`,
            )
          : localeText("View connections", "مشاهدهٔ اتصال‌ها"),
      ),
    );
    card.addEventListener("click", () => {
      selectedProtocol = protocol;
      pendingIssue = null;
      $("issue-label").value = "";
      message("connection-message");
      for (const other of $("service-list").children)
        other.setAttribute("aria-pressed", String(other === card));
      renderConnections();
    });
    return card;
  });
  $("service-list").replaceChildren(
    ...(cards.length
      ? cards
      : [
          el(
            "p",
            "empty",
            localeText(
              "No services are assigned to your account.",
              "هنوز سرویسی به حساب شما اختصاص داده نشده است.",
            ),
          ),
        ]),
  );
  $("service-count").textContent = localeText(
    `${count(cards.length)} available`,
    `${count(cards.length)} سرویس در دسترس`,
  );
  renderConnections();
}
function userText(tag, text) {
  const node = el(tag, "", text);
  node.dir = "auto";
  return node;
}
function stateLabel(state) {
  const labels = {
    active: "فعال",
    provisioning: "در حال ساخت",
    revoking: "در حال لغو",
    revoked: "لغوشده",
    expired: "منقضی",
  };
  return Object.hasOwn(labels, state)
    ? localeText(state, labels[state])
    : localeText("Unknown", "نامشخص");
}

function renderConnections() {
  const protocol = selectedProtocol;
  const meta = protocols[protocol];
  $("connection-desk").hidden = !meta;
  if (!meta) return;
  const inventory = account?.resources;
  const quota = inventory?.limits?.[protocol];
  const items = (inventory?.items || []).filter(
    (item) => item.protocol === protocol && item.state !== "revoked",
  );
  const unavailable = inventory?.unavailable?.includes(protocol);
  $("connection-title").textContent = localeText(
    `${meta.name} connections`,
    `اتصال‌های ${meta.name}`,
  );
  $("connection-hint").textContent = unavailable
    ? localeText(
        "The gateway is unavailable. Refresh to check existing connections before creating another.",
        "درگاه در دسترس نیست. پیش از ساخت اتصال جدید، صفحه را تازه‌سازی کنید تا اتصال‌های موجود بررسی شوند.",
      )
    : serviceHints[protocol];
  $("connection-limit").textContent = quota
    ? localeText(
        `${count(quota.used)} / ${count(quota.limit)} issued`,
        `${count(quota.used)} از ${count(quota.limit)} اتصال ساخته شده`,
      )
    : localeText("Limit unavailable", "سهمیه در دسترس نیست");
  const meter = $("capacity-meter");
  meter.max = Math.max(1, quota?.limit || 0);
  meter.value = Math.min(meter.max, quota?.used || 0);
  const atLimit = !quota || quota.used >= quota.limit;
  $("issue-label").dir = "auto";
  $("issue-label").disabled = Boolean(issuing || atLimit || unavailable);
  $("issue-submit").disabled = Boolean(issuing || atLimit || unavailable);
  $("issue-submit").textContent = issuing
    ? localeText("Creating…", "در حال ساخت…")
    : atLimit && quota
      ? localeText("Limit reached", "سهمیه تکمیل شده")
      : localeText("Create connection", "ساخت اتصال");
  const rows = items.map((item) => {
    const row = el("li", "connection-row");
    const detail = el("div", "connection-detail");
    detail.append(
      userText("strong", item.label),
      el("small", "", [stateLabel(item.state), date(item.createdAt)].filter(Boolean).join(" · ")),
    );
    row.append(detail);
    const actions = el("div", "connection-actions");
    if (item.state === "active") {
      const open = el(
        "button",
        "button compact",
        protocol === "whatsapp"
          ? localeText("Allow this network", "اجازه به این شبکه")
          : protocol === "mtproxy"
            ? localeText("Open link", "باز کردن لینک")
            : localeText("View settings", "مشاهدهٔ تنظیمات"),
      );
      open.type = "button";
      open.addEventListener("click", () => loadProfile(protocol, open, item.id));
      actions.append(open);
    }
    const revoke = el(
      "button",
      "button compact revoke-resource",
      item.state === "revoking"
        ? localeText("Retry revocation", "تلاش دوباره برای لغو")
        : localeText("Revoke", "لغو"),
    );
    revoke.type = "button";
    revoke.addEventListener("click", () => {
      revokeTarget = { id: item.id, resource: true, label: item.label, protocol };
      renderRevoke();
      message("revoke-error");
      $("revoke-dialog").showModal();
    });
    actions.append(revoke);
    row.append(actions);
    return row;
  });
  $("connection-list").replaceChildren(
    ...(rows.length
      ? rows
      : [
          el(
            "li",
            "connection-empty",
            quota && !unavailable
              ? localeText("No connections issued.", "هنوز اتصالی ساخته نشده است.")
              : localeText("Connection inventory is unavailable.", "فهرست اتصال‌ها در دسترس نیست."),
          ),
        ]),
  );
}
$("issue-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const protocol = selectedProtocol;
  const label = $("issue-label").value.trim();
  if (!account || !label || issuing) return;
  const current = generation;
  if (!pendingIssue || pendingIssue.protocol !== protocol || pendingIssue.label !== label) {
    pendingIssue = { protocol, label, requestId: crypto.randomUUID() };
  }
  issuing = true;
  renderConnections();
  try {
    await request("/api/resources/issue", pendingIssue);
    if (current !== generation) return;
    pendingIssue = null;
    $("issue-label").value = "";
    await refresh(true);
    if (current === generation)
      message("connection-message", () =>
        localeText(`Created “${label}”.`, `اتصال «\u2068${label}\u2069» ساخته شد.`),
      );
  } catch (error) {
    if (current !== generation) return;
    if (error.status === 401) showLogin();
    else {
      if ([403, 404, 409, 422].includes(error.status)) await refresh(true);
      if (current === generation) message("connection-message", error.message);
    }
  } finally {
    if (current === generation) {
      issuing = false;
      renderConnections();
    }
  }
});

function formatReportDay(day) {
  return isPersian() ? formats.utcDay.format(new Date(`${day}T00:00:00Z`)) : day;
}

let reportSignature = "";
let shareDirection = "download";
let shareSignature = "";
let lastRevealedView = "";
let shareObserver;
let dismissShareTip;

document.addEventListener("pointerdown", (event) => {
  if (!$("breakdown").contains(event.target)) dismissShareTip?.();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") dismissShareTip?.();
});

function resetReport() {
  $("breakdown").onpointerleave = null;
  shareObserver?.disconnect();
  shareObserver = undefined;
  dismissShareTip = undefined;
  shareSignature = "";
  lastRevealedView = "";
  reportSignature = "";
  shareDirection = "download";
  $("share-download").setAttribute("aria-pressed", "true");
  $("share-upload").setAttribute("aria-pressed", "false");
}

function renderHistory(series, measured) {
  const rows = measured ? [...series].sort((a, b) => a.day.localeCompare(b.day)) : [];
  $("daily-rows").replaceChildren(
    ...rows.map((row) => {
      const tr = el("tr");
      tr.append(
        el("td", "", formatReportDay(row.day)),
        reportValue("td", bytes(row.downloadBytes)),
        reportValue("td", bytes(row.uploadBytes)),
        el("td", "", reportCount(row.connections)),
      );
      return tr;
    }),
  );
  $("daily-details").hidden = !rows.length;
  const peak = rows.reduce((max, r) => Math.max(max, r.downloadBytes, r.uploadBytes), 0);
  if (!peak) {
    const message =
      measured && rows.length
        ? localeText(
            "No transfer recorded in this period.",
            "در این بازه انتقال داده‌ای ثبت نشده است.",
          )
        : localeText(
            "Transfer measurements are unavailable for this period.",
            "آمار انتقال داده در این بازه در دسترس نیست.",
          );
    $("chart").replaceChildren(el("p", "empty", message));
    return;
  }

  // Both directions use the same scale on opposite sides of the zero line.
  const width = 640;
  const middle = 88;
  const range = middle - 5;
  const step = width / rows.length;
  const barWidth = Math.min(42, step * 0.74);
  const x = (n) => (n + 0.5) * step;
  const plot = svg("svg", {
    viewBox: `0 0 ${width} ${middle * 2}`,
    preserveAspectRatio: "none",
    "aria-hidden": true,
  });
  for (const y of [
    middle - range,
    middle - range / 2,
    middle,
    middle + range / 2,
    middle + range,
  ]) {
    plot.append(
      svg("line", {
        x1: 0,
        x2: width,
        y1: y,
        y2: y,
        class: y === middle ? "flow-zero" : "flow-grid",
      }),
    );
  }
  const bars = svg("g", { class: "flow-bars" });
  rows.forEach((row, i) => {
    for (const [direction, n] of [
      ["download", row.downloadBytes],
      ["upload", row.uploadBytes],
    ]) {
      if (!n) continue;
      const height = (range * n) / peak;
      bars.append(
        svg("rect", {
          x: x(i) - barWidth / 2,
          y: direction === "download" ? middle - height : middle,
          width: barWidth,
          height,
          rx: Math.min(2, height / 2, barWidth / 3),
          class: `flow-${direction}`,
        }),
      );
    }
  });
  const guide = svg("line", { y1: 0, y2: middle * 2, class: "flow-guide" });
  plot.append(bars, guide);

  const frame = el("div", "flow-frame");
  frame.setAttribute("role", "slider");
  frame.setAttribute("aria-label", localeText("Explore daily transfer", "بررسی مصرف روزانه"));
  frame.setAttribute("aria-valuemin", "1");
  frame.setAttribute("aria-valuemax", String(rows.length));
  frame.tabIndex = 0;
  frame.append(plot);
  const scale = el("div", "flow-scale");
  for (const value of [bytes(peak), bytes(0), bytes(peak)])
    scale.append(reportValue("span", value));
  scale.setAttribute("aria-hidden", "true");
  const dates = el("div", "flow-dates");
  const shortDay = (row) => formats.chartDay.format(new Date(`${row.day}T00:00:00Z`));
  dates.append(el("span", "", shortDay(rows[0])));
  if (rows.length > 1) dates.append(el("span", "", shortDay(rows.at(-1))));
  const field = el("div", "flow-field");
  field.dir = "ltr";
  field.append(scale, frame, dates);
  const readout = el("div", "flow-readout");
  const selectedDay = el("strong");
  const downloaded = el("span", "read-download");
  const uploaded = el("span", "read-upload");
  downloaded.dir = uploaded.dir = "ltr";
  readout.append(selectedDay, downloaded, uploaded);
  let selected = -1;
  function select(index) {
    const day = Math.max(0, Math.min(rows.length - 1, index));
    if (day === selected) return;
    selected = day;
    const row = rows[day];
    const down = bytes(row.downloadBytes);
    const up = bytes(row.uploadBytes);
    frame.setAttribute("aria-valuenow", String(day + 1));
    const dayLabel = formatReportDay(row.day);
    frame.setAttribute(
      "aria-valuetext",
      localeText(
        `${dayLabel} UTC, Download ${down}, Upload ${up}`,
        `${dayLabel} به وقت جهانی، دانلود ${inlineAmount(down)}، آپلود ${inlineAmount(up)}`,
      ),
    );
    guide.setAttribute("x1", x(day));
    guide.setAttribute("x2", x(day));
    selectedDay.textContent = localeText(`${dayLabel} UTC`, `${dayLabel} به وقت جهانی`);
    downloaded.textContent = `↓ ${down}`;
    downloaded.setAttribute(
      "aria-label",
      localeText(`Download ${down}`, `دانلود ${inlineAmount(down)}`),
    );
    uploaded.textContent = `↑ ${up}`;
    uploaded.setAttribute("aria-label", localeText(`Upload ${up}`, `آپلود ${inlineAmount(up)}`));
  }
  function inspectPointer(event) {
    const bounds = frame.getBoundingClientRect();
    if (bounds.width)
      select(Math.floor(((event.clientX - bounds.left) / bounds.width) * rows.length));
  }
  frame.addEventListener("pointerdown", inspectPointer);
  frame.addEventListener("pointermove", (event) => {
    if (event.pointerType === "mouse" || event.buttons) inspectPointer(event);
  });
  frame.addEventListener("keydown", (event) => {
    const positions = {
      ArrowRight: selected + 1,
      ArrowUp: selected + 1,
      ArrowLeft: selected - 1,
      ArrowDown: selected - 1,
      Home: 0,
      End: rows.length - 1,
    };
    if (!Object.hasOwn(positions, event.key)) return;
    event.preventDefault();
    select(positions[event.key]);
  });
  select(rows.length - 1);
  $("chart").replaceChildren(field, readout);
}

function revealShare(wheel, view) {
  if (lastRevealedView === view) return;
  const play = () => {
    lastRevealedView = view;
    wheel.dataset.reveal = "playing";
  };
  if (!("IntersectionObserver" in window)) {
    play();
    return;
  }
  wheel.dataset.reveal = "waiting";
  const observer = new IntersectionObserver((entries) => {
    if (shareObserver !== observer || !entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    shareObserver = undefined;
    play();
  });
  shareObserver = observer;
  observer.observe(wheel);
}

function renderShare(byProtocol, days) {
  const rows = byProtocol.filter((row) => Object.hasOwn(protocols, row.protocol));
  const container = $("breakdown");
  const view = JSON.stringify([days, shareDirection]);
  const signature = JSON.stringify([
    view,
    localeTag(),
    rows.map(({ protocol, available, downloadBytes, uploadBytes }) => [
      protocol,
      available,
      downloadBytes,
      uploadBytes,
    ]),
  ]);
  if (signature === shareSignature) return;
  shareSignature = signature;
  container.onpointerleave = null;
  if (lastRevealedView !== view) lastRevealedView = "";
  shareObserver?.disconnect();
  shareObserver = undefined;
  dismissShareTip = undefined;
  const previousFocus = container.contains(document.activeElement)
    ? document.activeElement?.dataset.shareService
    : undefined;
  const previousTip = container.querySelector(".share-tooltip:not([hidden])");
  const keepTip = previousTip?.dataset.view === view ? previousTip.dataset.shareService : null;
  const wasPinned = keepTip && previousTip.dataset.pinned === "true";
  const measured = rows.some((row) => row.available);
  const field = shareDirection === "download" ? "downloadBytes" : "uploadBytes";
  const name =
    shareDirection === "download"
      ? localeText("Download", "دانلود")
      : localeText("Upload", "آپلود");
  const total = rows.reduce((sum, row) => sum + (row.available ? row[field] : 0), 0);
  $("share-download").setAttribute("aria-pressed", String(shareDirection === "download"));
  $("share-upload").setAttribute("aria-pressed", String(shareDirection === "upload"));
  if (!rows.length) {
    $("breakdown").replaceChildren(
      el(
        "p",
        "empty",
        localeText("No service measurements are available.", "آمار مصرف سرویس‌ها در دسترس نیست."),
      ),
    );
    return;
  }

  const wheel = el("div", "share-wheel");
  const graphic = svg("svg", { viewBox: "0 0 128 128", direction: "ltr", "aria-hidden": true });
  const circle = { cx: 64, cy: 64, r: 52, pathLength: 100, fill: "none" };
  graphic.append(svg("circle", { ...circle, class: "share-track" }));
  const defs = svg("defs", {});
  const mask = svg("mask", {
    id: "share-reveal-mask",
    maskUnits: "userSpaceOnUse",
    x: 0,
    y: 0,
    width: 128,
    height: 128,
  });
  mask.append(
    svg("circle", {
      ...circle,
      class: "share-reveal",
      stroke: "white",
      "stroke-width": 20,
      "stroke-dasharray": "100 100",
      "stroke-dashoffset": 0,
    }),
  );
  defs.append(mask);
  graphic.append(defs);
  const slices = svg("g", {
    transform: "rotate(-90 64 64)",
    class: "share-slices",
    mask: "url(#share-reveal-mask)",
  });
  const legend = el("table", "share-ledger");
  const caption = el(
    "caption",
    "sr-only",
    localeText(`${name} by service`, `${name} به تفکیک سرویس`),
  );
  const head = el("thead");
  const headings = el("tr");
  for (const text of [localeText("Service", "سرویس"), name, localeText("Share", "سهم")]) {
    const th = el("th", "", text);
    th.scope = "col";
    headings.append(th);
  }
  head.append(headings);
  const body = el("tbody");
  const tip = el("div", "share-tooltip");
  tip.id = "share-tooltip";
  tip.setAttribute("role", "tooltip");
  tip.dataset.view = view;
  tip.hidden = true;
  const services = new Map();
  let active;
  let pinned = false;
  function showTip(id) {
    const next = services.get(id);
    if (!next || next === active) return;
    hideTip();
    active = next;
    active.tr.dataset.active = "true";
    if (active.slice) active.slice.dataset.active = "true";
    active.button.setAttribute("aria-describedby", tip.id);
    tip.dataset.shareService = id;
    tip.className = `share-tooltip service-${id}`;
    const title = el("strong", "", protocols[id].name);
    title.dir = "auto";
    const details = el("dl");
    for (const [label, value] of [
      [localeText("Download", "دانلود"), active.row.downloadBytes],
      [localeText("Upload", "آپلود"), active.row.uploadBytes],
    ]) {
      const pair = el("div");
      pair.append(
        el("dt", "", label),
        reportValue("dd", bytes(active.row.available ? value : null)),
      );
      details.append(pair);
    }
    tip.replaceChildren(title, details);
    tip.hidden = false;
  }
  function hideTip() {
    if (!active) return;
    active.button.removeAttribute("aria-describedby");
    delete active.tr.dataset.active;
    if (active.slice) delete active.slice.dataset.active;
    active = undefined;
    pinned = false;
    tip.hidden = true;
    delete tip.dataset.pinned;
    delete tip.dataset.shareService;
  }
  function toggleTip(id) {
    if (active?.row.protocol === id && pinned) {
      hideTip();
    } else {
      showTip(id);
      pinned = true;
      tip.dataset.pinned = "true";
    }
  }
  let offset = 0;
  for (const row of rows) {
    const value = row[field];
    const share = total && row.available ? (value / total) * 100 : 0;
    let slice;
    if (share > 0) {
      slice = svg("circle", {
        ...circle,
        class: `slice service-${row.protocol}`,
        "data-share-service": row.protocol,
        "stroke-dasharray": `${share} ${100 - share}`,
        "stroke-dashoffset": -offset,
      });
      slices.append(slice);
      offset += share;
    }
    const tr = el("tr");
    const title = el("th");
    title.scope = "row";
    const button = el("button", "share-service");
    button.type = "button";
    button.dataset.shareService = row.protocol;
    const dot = el("i", `swatch service-${row.protocol}`);
    const serviceName = el("bdi", "", protocols[row.protocol].name);
    button.append(dot, serviceName);
    title.append(button);
    services.set(row.protocol, { row, slice, tr, button, end: offset });
    button.addEventListener("focus", () => showTip(row.protocol));
    button.addEventListener("blur", hideTip);
    button.addEventListener("click", () => toggleTip(row.protocol));
    tr.addEventListener("pointerover", (event) => {
      if (event.pointerType !== "touch") showTip(row.protocol);
    });
    const amount = reportValue(
      "td",
      row.available ? bytes(value) : localeText("Unavailable", "در دسترس نیست"),
    );
    if (row.available)
      amount.title = localeText(
        `${reportCount(value)} bytes`,
        inlineAmount(`${reportCount(value)} B`),
      );
    const percent =
      share > 0 && share < 0.1
        ? localeText("<0.1%", "کمتر از ۰٫۱٪")
        : formats.percent.format(share / 100);
    tr.append(title, amount, el("td", "", total && row.available ? percent : "—"));
    body.append(tr);
  }
  graphic.append(slices);
  const center = el("div", "wheel-total");
  center.append(el("span", "", name), reportValue("strong", measured ? bytes(total) : "—"));
  wheel.append(graphic, center);
  const figure = el("div", "share-figure");
  figure.append(wheel, tip);
  // Dash gaps can count as hits on a stroked SVG circle. Resolve the actual
  // sector from the same clockwise, top-origin coordinates used to draw it.
  function hitService(event) {
    const rect = graphic.getBoundingClientRect();
    if (!rect.width || !rect.height)
      return event.target.closest("[data-share-service]")?.dataset.shareService;
    const x = ((event.clientX - rect.left) / rect.width) * 128 - 64;
    const y = ((event.clientY - rect.top) / rect.height) * 128 - 64;
    const radius = Math.hypot(x, y);
    if (radius < 45 || radius > 59) return;
    const position = ((Math.atan2(x, -y) / (Math.PI * 2) + 1) % 1) * 100;
    for (const [id, service] of services) {
      if (service.slice && position < service.end) return id;
    }
  }
  function hoverSlice(event) {
    if (event.pointerType !== "touch") showTip(hitService(event));
  }
  graphic.addEventListener("pointerover", hoverSlice);
  graphic.addEventListener("pointermove", hoverSlice);
  graphic.addEventListener("click", (event) => {
    const id = hitService(event);
    if (id) toggleTip(id);
    else hideTip();
  });
  legend.append(caption, head, body);
  const ledger = el("div", "share-scroll");
  ledger.append(legend);
  container.replaceChildren(figure, ledger);
  container.onpointerleave = () => {
    if (!pinned && !container.contains(document.activeElement)) hideTip();
  };
  dismissShareTip = hideTip;
  if (keepTip && services.has(keepTip)) {
    showTip(keepTip);
    if (wasPinned) {
      pinned = true;
      tip.dataset.pinned = "true";
    }
  }
  services.get(previousFocus)?.button.focus({ preventScroll: true });
  if (total > 0) revealShare(wheel, view);
}

for (const direction of ["download", "upload"]) {
  $(`share-${direction}`).addEventListener("click", () => {
    if (!account || shareDirection === direction) return;
    shareDirection = direction;
    renderShare(account.usage.byProtocol, account.usage.days);
  });
}

function renderUsage(usage) {
  const period =
    usage.days === 1
      ? localeText("one day", "یک روز")
      : localeText(`${count(usage.days)} days`, `${count(usage.days)} روز`);
  const partial = usage.byProtocol.some((p) => !p.available);
  $("usage-period").textContent =
    localeText(
      `Recorded traffic and connection starts over ${period}.`,
      `مصرف و دفعات اتصال ثبت‌شده در ${period} گذشته.`,
    ) +
    (partial
      ? localeText(
          " Totals include services with available measurements.",
          " جمع مصرف فقط سرویس‌هایی را در بر می‌گیرد که آمار آن‌ها در دسترس است.",
        )
      : "");
  const measured = usage.byProtocol.some((p) => p.available);
  const metrics = [
    [localeText("Total transfer", "کل مصرف"), bytes(usage.downloadBytes + usage.uploadBytes)],
    [localeText("Downloaded", "دانلود"), bytes(usage.downloadBytes)],
    [localeText("Uploaded", "آپلود"), bytes(usage.uploadBytes)],
    [localeText("Connection starts", "دفعات اتصال"), reportCount(usage.connections)],
  ];
  $("metrics").replaceChildren(
    ...metrics.map(([label, amount]) => {
      const metric = el("dl", "metric");
      metric.append(el("dt", "", label), reportValue("dd", measured ? amount : "—"));
      return metric;
    }),
  );
  const signature = JSON.stringify([localeTag(), usage.days, usage.series, usage.byProtocol]);
  if (signature !== reportSignature) {
    renderHistory(usage.series, measured);
    renderShare(usage.byProtocol, usage.days);
    reportSignature = signature;
  }
}

function deviceAction(action) {
  return action === "Sign out"
    ? localeText("Sign out", "خروج")
    : localeText("Disconnect", "قطع اتصال");
}
function renderRevoke() {
  if (!revokeTarget) return;
  const { resource, protocol, label, action } = revokeTarget;
  const signingOut = action === "Sign out";
  const title = resource ? protocols[protocol].name : revokeTarget.title();
  $("revoke-title").textContent = resource
    ? localeText("Revoke this connection?", "این اتصال لغو شود؟")
    : signingOut
      ? localeText("Sign out this device?", "این دستگاه از حساب خارج شود؟")
      : localeText("Disconnect this session?", "این نشست قطع شود؟");
  $("revoke-message").textContent = resource
    ? localeText(
        `Revoke “${label}” for ${title}?`,
        `اتصال «\u2068${label}\u2069» برای ${title} لغو شود؟`,
      )
    : signingOut
      ? localeText(
          `${title} will need to sign in again to open the portal.`,
          `برای باز کردن پرتال در \u2068${title}\u2069 باید دوباره وارد شوید.`,
        )
      : localeText(
          `This will close the active network session for ${title}.`,
          `نشست فعال \u2068${title}\u2069 قطع خواهد شد.`,
        );
  $("confirm-revoke").textContent = resource
    ? localeText("Revoke connection", "لغو اتصال")
    : deviceAction(action);
}
function browserTitle(label) {
  if (!label || label === "Browser") return localeText("Browser", "مرورگر");
  const match =
    /^(Browser|Chrome|Chromium|Edge|Firefox|Opera|Safari|Samsung Internet) on (iOS|iPadOS|macOS|Android|Windows|ChromeOS|Linux)$/.exec(
      label,
    );
  if (!match) return label;
  return localeText(label, `${match[1] === "Browser" ? "مرورگر" : match[1]} در ${match[2]}`);
}
function networkTitle(label, meta) {
  const known = {
    "WireGuard peer": "همتای WireGuard",
    "OpenVPN tunnel": "تونل OpenVPN",
    "Proxy connection": "اتصال پراکسی",
  };
  if (label && Object.hasOwn(known, label)) return localeText(label, known[label]);
  return label || meta?.name || localeText("Connection", "اتصال");
}
function deviceRow(target) {
  const { id, glyph, current, details, action } = target;
  const title = target.title();
  const row = el("li", "device-row");
  const content = el("div", "device-content");
  content.append(userText("strong", title));
  if (current) content.append(el("span", "current", localeText("This browser", "این مرورگر")));
  for (const detail of details.filter(Boolean)) content.append(el("p", "", detail));
  row.append(icon(glyph), content);
  if (id && action) {
    const label = deviceAction(action);
    const button = el("button", "button compact", label);
    button.type = "button";
    button.setAttribute("aria-label", `${label} ${title}`);
    button.addEventListener("click", () => {
      revokeTarget = target;
      message("revoke-error");
      renderRevoke();
      $("revoke-dialog").showModal();
    });
    row.append(button);
  }
  return row;
}

function renderDevices(sessions, devices) {
  const browsers = sessions.map((s) =>
    deviceRow({
      id: s.id,
      title: () => browserTitle(s.label),
      glyph: "browser",
      current: s.current,
      action: "Sign out",
      details: [
        s.lastSeenAt
          ? localeText(`Last seen ${date(s.lastSeenAt)}`, `آخرین فعالیت ${date(s.lastSeenAt)}`)
          : localeText("Last seen has not been recorded", "زمان آخرین فعالیت ثبت نشده است"),
        s.startedAt &&
          localeText(`Signed in ${date(s.startedAt)}`, `زمان ورود ${date(s.startedAt)}`),
        s.expiresAt && localeText(`Expires ${date(s.expiresAt)}`, `انقضا ${date(s.expiresAt)}`),
      ],
    }),
  );
  const network = devices.map((s) => {
    const meta = Object.hasOwn(protocols, s.protocol) && protocols[s.protocol];
    return deviceRow({
      id: s.id,
      title: () => networkTitle(s.label, meta),
      glyph: meta?.icon || "browser",
      action: s.canDisconnect ? "Disconnect" : null,
      details: [
        [meta?.name, s.ip && (isPersian() ? `\u2066${s.ip}\u2069` : s.ip)]
          .filter(Boolean)
          .join(" · "),
        s.protocol === "wireguard"
          ? localeText(
              "Handshake observed within the last three minutes",
              "در سه دقیقهٔ گذشته ارتباط با همتا برقرار بوده است",
            )
          : s.startedAt &&
            localeText(`Connected ${date(s.startedAt)}`, `زمان اتصال ${date(s.startedAt)}`),
        [
          s.downloadBytes != null &&
            `${localeText("Down", "دانلود")} ${inlineAmount(bytes(s.downloadBytes))}`,
          s.uploadBytes != null &&
            `${localeText("Up", "آپلود")} ${inlineAmount(bytes(s.uploadBytes))}`,
        ]
          .filter(Boolean)
          .join(" · "),
      ],
    });
  });
  const activeBrowsers = sessions.filter((session) => session.active === true).length;
  const otherBrowsers = sessions.filter((session) => !session.current).length;
  $("revoke-other-browsers").hidden = otherBrowsers === 0;
  $("browser-count").textContent = localeText(
    `${count(activeBrowsers)} active · ${count(browsers.length)} signed in`,
    `${count(activeBrowsers)} فعال · ${count(browsers.length)} واردشده`,
  );
  $("network-count").textContent = count(network.length);
  $("browser-list").replaceChildren(
    ...(browsers.length
      ? browsers
      : [
          el(
            "li",
            "empty",
            localeText("No signed-in devices found.", "هیچ دستگاهی وارد حساب نشده است."),
          ),
        ]),
  );
  $("network-list").replaceChildren(
    ...(network.length
      ? network
      : [
          el(
            "li",
            "empty",
            localeText(
              "No active service connections were observed.",
              "اتصال فعالی به سرویس‌ها مشاهده نشده است.",
            ),
          ),
        ]),
  );
}

function renderQuotaAlerts(data) {
  const alertEl = $("quota-alert");
  const limits = data.resources?.limits || {};
  const warnings = [];
  for (const [protocol, quota] of Object.entries(limits)) {
    if (!quota || !quota.limit) continue;
    const ratio = quota.used / quota.limit;
    if (ratio >= 0.8) {
      const name = protocols[protocol]?.name ?? protocol;
      if (quota.used >= quota.limit) {
        warnings.push(
          localeText(
            `${name}: connection limit reached (${count(quota.used)}/${count(quota.limit)}).`,
            `${name}: سقف اتصال‌ها پر شده است (${count(quota.used)} از ${count(quota.limit)}).`,
          ),
        );
      } else {
        warnings.push(
          localeText(
            `${name}: nearing connection limit (${count(quota.used)}/${count(quota.limit)}).`,
            `${name}: نزدیک به سقف اتصال‌ها (${count(quota.used)} از ${count(quota.limit)}).`,
          ),
        );
      }
    }
  }
  if (!warnings.length) {
    alertEl.hidden = true;
    alertEl.replaceChildren();
    return;
  }
  alertEl.textContent = warnings.join(" · ");
  alertEl.hidden = false;
}

function renderAccount(data) {
  if (
    !data ||
    typeof data.username !== "string" ||
    !Array.isArray(data.services) ||
    !Array.isArray(data.sessions) ||
    !Array.isArray(data.devices) ||
    !data.usage ||
    !Array.isArray(data.usage.series) ||
    !Array.isArray(data.usage.byProtocol)
  ) {
    throw new Error("The account report could not be read. Try again shortly.");
  }
  if (account && account.username !== data.username) forgetAccount();
  const shown = $("profile-dialog").dataset.protocol;
  const shownId = $("profile-dialog").dataset.resourceId;
  if (
    shown &&
    (!data.services.some((s) => s.protocol === shown) ||
      (shownId && !data.resources?.items?.some((i) => i.id === shownId && i.state === "active")))
  ) {
    $("profile-dialog").close();
    clearProfile();
  }
  showPublicWhatsApp(data.publicWhatsApp);
  account = data;
  passkeys?.setUser(data.username);
  visibleNotices.delete("startup-message");
  $("account-name").dir = "auto";
  $("account-name").textContent = data.username;
  renderServices(data.services);
  renderQuotaAlerts(data);
  if (lastHealth) renderHealthDashboard(lastHealth, false);
  else void runHealthCheck();
  periodPicker.set(data.usage.days);
  renderUsage(data.usage);
  renderDevices(data.sessions, data.devices);
  $("updated-at").textContent = data.checkedAt
    ? localeText(`Updated ${date(data.checkedAt)}`, `آخرین به‌روزرسانی ${date(data.checkedAt)}`)
    : "";
  $("startup").hidden = true;
  $("signin").hidden = true;
  $("account").hidden = false;
  document.title = localeText("Network overview · Proxy Portal", "نمای کلی شبکه · پرتال پراکسی");
  window.dispatchEvent(
    new CustomEvent("portal-account-state", {
      detail: {
        username: data.username,
        whatsapp: data.services.some((s) => s.protocol === "whatsapp"),
      },
    }),
  );
}

async function refresh(force = false) {
  if (authBusy || (!force && (!account || Date.now() - lastRead < 10000))) return;
  await loadAccount();
}

async function loadAccount() {
  const id = ++readId;
  lastRead = Date.now();
  $("startup-retry").hidden = true;
  try {
    const data = await request(`/api/me?days=${encodeURIComponent($("days").value)}`);
    if (id !== readId) return;
    renderAccount(data);
    message("account-message");
  } catch (error) {
    if (id !== readId) return;
    if (error.status === 401 || error.status === 403) showLogin(account ? error.message : "");
    else if (account) {
      periodPicker.set(account.usage.days);
      message("account-message", error.message);
    } else {
      $("signin").hidden = true;
      $("startup").hidden = false;
      message("startup-message", error.message);
      $("startup-retry").hidden = false;
    }
  }
}

function permittedLink(raw, protocol) {
  try {
    const u = new URL(raw);
    if (u.username || u.password || u.port) return null;
    if (
      protocol === "whatsapp" &&
      u.protocol === "https:" &&
      u.hostname === "wa.me" &&
      u.pathname === "/proxy"
    )
      return u.href;
    const method = protocol === "mtproxy" ? "proxy" : protocol === "socks5" ? "socks" : null;
    if (!method) return null;
    if (u.protocol === "https:" && u.hostname === "t.me" && u.pathname === `/${method}`)
      return u.href;
    if (u.protocol === "tg:" && u.hostname === method && (u.pathname === "" || u.pathname === "/"))
      return u.href;
  } catch {
    /* An unsupported link is omitted. Manual configuration remains available. */
  }
  return null;
}

function profileAction(protocol, url) {
  if (url)
    return protocol === "whatsapp"
      ? localeText("Open WhatsApp", "باز کردن واتساپ")
      : url.startsWith("tg:")
        ? localeText("Open Telegram app", "باز کردن برنامهٔ تلگرام")
        : localeText("Open in Telegram", "باز کردن در تلگرام");
  return protocol === "openvpn"
    ? localeText("Download .ovpn", "دانلود فایل \u200E.ovpn")
    : protocol === "wireguard"
      ? localeText("Download .conf", "دانلود فایل \u200E.conf")
      : localeText("Download settings", "دانلود تنظیمات");
}
function protocolGuideSteps(protocol) {
  switch (protocol) {
    case "wireguard":
      return [
        localeText(
          "Install the official WireGuard app on iOS, Android, macOS, or Windows.",
          "اپ رسمی WireGuard را روی iOS، Android، macOS یا Windows نصب کنید.",
        ),
        localeText(
          "Tap + and scan the QR code above, or download and import the .conf file.",
          "روی + بزنید و QR Code بالا را اسکن کنید یا فایل .conf را دانلود و ایمپورت کنید.",
        ),
        localeText(
          "Enable the tunnel toggle to connect.",
          "کلید اتصال تونل را روشن کنید تا متصل شوید.",
        ),
      ];
    case "mtproxy":
      return [
        localeText(
          "Tap Open in Telegram or scan the QR code with your phone camera.",
          "روی «باز کردن در تلگرام» بزنید یا QR Code را با دوربین گوشی اسکن کنید.",
        ),
        localeText(
          "Confirm Connect Proxy inside Telegram.",
          "درون تلگرام گزینه Connect Proxy را تایید کنید.",
        ),
      ];
    case "socks5":
      return [
        localeText(
          "Tap Open in Telegram or scan the QR code, or copy the server details into your client.",
          "روی «باز کردن در تلگرام» بزنید، QR Code را اسکن کنید یا مشخصات سرور را در کلاینت خود وارد کنید.",
        ),
        localeText(
          "Sign in with your portal username and password if your app asks for credentials.",
          "در صورت درخواست برنامه، نام کاربری و رمز عبور پورتال خود را وارد کنید.",
        ),
      ];
    case "whatsapp":
      return [
        localeText(
          "Open WhatsApp → Settings → Storage and data → Proxy, or tap Open WhatsApp above.",
          "در واتساپ به مسیر Settings → Storage and data → Proxy بروید یا روی «باز کردن واتساپ» بزنید.",
        ),
        localeText(
          "Keep this connection active on your current network; renew from the portal if your IP changes.",
          "این اتصال روی شبکه فعلی شما فعال است؛ در صورت تغییر IP از پورتال آن را تمدید کنید.",
        ),
      ];
    case "openvpn":
      return [
        localeText(
          "Install OpenVPN Connect on your phone or computer.",
          "برنامه OpenVPN Connect را روی گوشی یا کامپیوتر نصب کنید.",
        ),
        localeText(
          "Download the .ovpn file above and import it into OpenVPN Connect.",
          "فایل .ovpn بالا را دانلود کرده و داخل OpenVPN Connect ایمپورت کنید.",
        ),
        localeText(
          "Connect using your portal username and password.",
          "با نام کاربری و رمز عبور پورتال خود متصل شوید.",
        ),
      ];
    default:
      return [];
  }
}

function qrPayloadForProfile(protocol, profile, permittedLinks) {
  if (protocol === "wireguard") return profile.content;
  if (permittedLinks.length > 0) return permittedLinks[0];
  return null;
}

function displayProfile(protocol, profile) {
  if (
    profile?.protocol !== protocol ||
    typeof profile.content !== "string" ||
    !profile.content ||
    typeof profile.filename !== "string"
  ) {
    throw new Error("The profile is unavailable. Contact your administrator.");
  }
  clearProfile();
  const meta = protocols[protocol];
  $("profile-dialog").dataset.protocol = protocol;
  $("profile-title").textContent = meta.name;
  $("profile-help").textContent = meta.help;
  $("profile-text").dir = "ltr";
  $("profile-text").textContent = profile.content;
  const actions = $("profile-actions");
  const validLinks = [];
  for (const raw of new Set(profile.links || [])) {
    const url = permittedLink(raw, protocol);
    if (!url) continue;
    validLinks.push(url);
    const link = el("a", "button primary", profileAction(protocol, url));
    link.href = url;
    link.rel = "noreferrer noopener";
    link.target = "_blank";
    actions.append(link);
  }
  const qrPayload = qrPayloadForProfile(protocol, profile, validLinks);
  if (qrPayload && typeof globalThis.renderPortalQrSvg === "function") {
    const qrSvg = globalThis.renderPortalQrSvg(
      qrPayload,
      localeText(`${meta.name} QR code`, `کد QR برای ${meta.name}`),
    );
    if (qrSvg) {
      const caption = el(
        "p",
        "profile-qr-caption",
        localeText(
          "Scan with your phone camera or client app for instant setup.",
          "برای تنظیم سریع، با دوربین گوشی یا اپ کلاینت اسکن کنید.",
        ),
      );
      $("profile-qr").replaceChildren(qrSvg, caption);
      $("profile-qr").hidden = false;
    }
  }
  const steps = protocolGuideSteps(protocol);
  if (steps.length) {
    $("profile-guide-steps").replaceChildren(...steps.map((step) => el("li", "", step)));
    $("profile-guide").hidden = false;
  }
  const download = el("a", `button${!actions.children.length ? " primary" : ""}`);
  downloadUrl = URL.createObjectURL(
    new Blob([profile.content], { type: "application/octet-stream" }),
  );
  download.href = downloadUrl;
  download.download = profile.filename;
  download.append(icon("download"), document.createTextNode(profileAction(protocol)));
  actions.append(download);
  $("profile-dialog").showModal();
}

async function loadProfile(protocol, card, resourceId) {
  if (profileBusy || authBusy || !account) return;
  const current = generation;
  profileBusy = true;
  card.disabled = true;
  card.setAttribute("aria-busy", "true");
  try {
    const data = await request("/api/resources/open", { id: resourceId });
    if (current !== generation || !account?.services.some((s) => s.protocol === protocol)) return;
    displayProfile(protocol, data);
    $("profile-dialog").dataset.resourceId = resourceId;
    if (protocol === "whatsapp") window.dispatchEvent(new Event("portal-network-authorized"));
    message("account-message");
  } catch (error) {
    if (current !== generation) return;
    if (error.status === 401) showLogin(error.message);
    else {
      if (error.status === 403 || error.status === 404) await refresh(true);
      if (account) message("account-message", error.message);
    }
  } finally {
    profileBusy = false;
    card.disabled = false;
    card.removeAttribute("aria-busy");
  }
}

async function runSignIn(button, authenticate) {
  if (authBusy || button.disabled) return;
  authBusy = true;
  readId++;
  const actions = document.querySelectorAll("[data-signin-action]:not([disabled])");
  for (const action of actions) action.disabled = true;
  button.setAttribute("aria-busy", "true");
  message("login-message");
  try {
    await authenticate();
    $("password").value = "";
    resetPassword();
    channel?.postMessage("updated");
    await loadAccount();
    if (account) $("account-title").focus();
  } catch (error) {
    message(
      "login-message",
      typeof error.portalMessage === "function"
        ? error.portalMessage
        : error.status === 401 || error.status === 403
          ? "Sign-in failed. Check your credentials and portal access."
          : error.message,
    );
  } finally {
    button.removeAttribute("aria-busy");
    for (const action of actions) action.disabled = false;
    authBusy = false;
  }
}

$("login-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void runSignIn($("login-submit"), () =>
    request("/api/login", {
      username: $("username").value,
      password: $("password").value,
      remember: $("remember").checked,
    }),
  );
});

$("logout").addEventListener("click", async () => {
  if (authBusy) return;
  authBusy = true;
  readId++;
  $("logout").disabled = true;
  try {
    await request("/api/logout", {});
    showLogin("You have signed out.");
    channel?.postMessage("signed-out");
    $("username").focus();
  } catch (error) {
    if (error.status === 401) showLogin();
    else message("account-message", error.message);
  } finally {
    authBusy = false;
    $("logout").disabled = false;
  }
});

$("confirm-revoke").addEventListener("click", async () => {
  if (!revokeTarget) return;
  const target = revokeTarget;
  const current = generation;
  $("confirm-revoke").disabled = true;
  try {
    await request(target.resource ? "/api/resources/revoke" : "/api/devices/revoke", {
      id: target.id,
    });
    if (generation !== current) return;
    $("revoke-dialog").close();
    if (target.current) {
      showLogin("This browser has been signed out.");
      channel?.postMessage("updated");
    } else {
      await refresh(true);
      channel?.postMessage("updated");
    }
  } catch (error) {
    if (generation !== current) return;
    if (error.status === 401) showLogin(error.message);
    else message("revoke-error", error.message);
  } finally {
    $("confirm-revoke").disabled = false;
  }
});

$("reveal-password").addEventListener("click", () => {
  if ($("password").type === "text") resetPassword();
  else {
    $("password").type = "text";
    $("reveal-password").setAttribute(
      "aria-label",
      localeText("Hide password", "پنهان کردن رمز عبور"),
    );
    $("reveal-password").setAttribute("aria-pressed", "true");
    $("eye-icon").setAttribute("href", "#hide-eye");
  }
});
for (const button of document.querySelectorAll("[data-close]"))
  button.addEventListener("click", () => button.closest("dialog").close());
$("profile-dialog").addEventListener("close", clearProfile);
$("revoke-dialog").addEventListener("close", () => {
  revokeTarget = null;
});
function svgEl(tag, attrs = {}) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function healthGrade(rttMs, bridgeOk, onlineCount, totalCount) {
  if (!bridgeOk || (totalCount > 0 && onlineCount === 0)) {
    return {
      state: "down",
      score: Math.max(12, Math.min(35, Math.round(35 - rttMs / 40))),
      label: localeText("Degraded", "ناپایدار"),
    };
  }
  const partial = totalCount > 0 && onlineCount < totalCount;
  let score = 100;
  if (rttMs > 60) score -= Math.min(35, Math.round((rttMs - 60) / 10));
  if (partial) score = Math.min(score, 74);
  score = Math.max(25, Math.min(100, score));
  if (partial || rttMs >= 260) {
    return { state: "warn", score, label: localeText("Moderate", "متوسط") };
  }
  return {
    state: "ok",
    score,
    label: rttMs < 110 ? localeText("Optimal", "عالی") : localeText("Healthy", "سالم"),
  };
}

function buildRadarSvg(score, state, scanning) {
  const r = 46;
  const circ = 2 * Math.PI * r;
  const filled = scanning ? circ * 0.28 : (circ * Math.max(4, score)) / 100;
  const svg = svgEl("svg", {
    class: `diag-radar-svg${scanning ? " is-scanning" : ""}`,
    viewBox: "0 0 120 120",
    role: "img",
    "aria-hidden": "true",
  });
  for (const ringR of [22, 34, 46]) {
    svg.append(
      svgEl("circle", {
        cx: 60,
        cy: 60,
        r: ringR,
        class: "diag-radar-ring",
      }),
    );
  }
  svg.append(svgEl("line", { x1: 60, y1: 10, x2: 60, y2: 110, class: "diag-radar-axis" }));
  svg.append(svgEl("line", { x1: 10, y1: 60, x2: 110, y2: 60, class: "diag-radar-axis" }));
  if (scanning) {
    svg.append(
      svgEl("path", {
        d: "M60 60 L60 14 A46 46 0 0 1 106 60 Z",
        class: "diag-radar-sweep",
      }),
    );
  }
  svg.append(
    svgEl("circle", {
      cx: 60,
      cy: 60,
      r,
      class: `diag-radar-arc is-${state}`,
      "stroke-dasharray": `${filled.toFixed(1)} ${circ.toFixed(1)}`,
      transform: "rotate(-90 60 60)",
    }),
  );
  const scoreText = svgEl("text", { x: 60, y: 58, class: "diag-radar-score" });
  scoreText.textContent = scanning ? "…" : count(score);
  const subText = svgEl("text", { x: 60, y: 74, class: "diag-radar-sub" });
  subText.textContent = scanning ? localeText("SCAN", "سنجش") : localeText("SCORE", "امتیاز");
  svg.append(scoreText, subText);
  return svg;
}

function buildSparklineSvg(samples) {
  const width = 112;
  const height = 28;
  const svg = svgEl("svg", {
    class: "diag-spark",
    viewBox: `0 0 ${width} ${height}`,
    "aria-hidden": "true",
  });
  if (!samples.length) return svg;
  const maxVal = Math.max(120, ...samples);
  const step = samples.length > 1 ? (width - 8) / (samples.length - 1) : 0;
  const pts = samples.map((v, i) => {
    const x = samples.length > 1 ? 4 + i * step : width / 2;
    const y = height - 4 - Math.min(1, v / maxVal) * (height - 8);
    return [x, y];
  });
  if (pts.length > 1) {
    const d = pts
      .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`)
      .join(" ");
    const areaD = `${d} L${pts[pts.length - 1][0].toFixed(1)} ${height - 2} L${pts[0][0].toFixed(1)} ${height - 2} Z`;
    svg.append(svgEl("path", { d: areaD, class: "diag-spark-area" }));
    svg.append(svgEl("path", { d, class: "diag-spark-line" }));
  }
  const [lx, ly] = pts[pts.length - 1];
  svg.append(
    svgEl("circle", { cx: lx.toFixed(1), cy: ly.toFixed(1), r: 2.8, class: "diag-spark-dot" }),
  );
  return svg;
}

function renderHealthDashboard(snapshot, scanning = false) {
  const section = $("diagnostics");
  const summary = $("diagnostics-summary");
  const badge = $("diagnostics-badge");
  const timeEl = $("diagnostics-time");
  const body = $("diagnostics-body");
  const radarWrap = $("diagnostics-radar");
  const routeWrap = $("diagnostics-route");
  const telemetryWrap = $("diagnostics-telemetry");
  const pillsWrap = $("diagnostics-pills");
  const ratioEl = $("diagnostics-service-ratio");

  if (scanning) {
    section.dataset.state = "scanning";
    summary.textContent = localeText(
      "Probing portal edge, bridge link, and authorized services…",
      "در حال سنجش لبهٔ پورتال، پل ارتباطی و سرویس‌های مجاز…",
    );
    badge.hidden = false;
    badge.className = "diag-grade is-scanning";
    badge.textContent = localeText("Scanning", "در حال تست");
    body.hidden = false;
    radarWrap.replaceChildren(buildRadarSvg(0, "scanning", true));
    return;
  }

  if (!snapshot) return;
  if (snapshot.error) {
    section.dataset.state = "down";
    badge.hidden = false;
    badge.className = "diag-grade is-down";
    badge.textContent = localeText("Offline", "قطع");
    summary.textContent = localeText(
      `Health check failed: ${snapshot.error}`,
      `خطا در تست اتصال: ${snapshot.error}`,
    );
    body.hidden = true;
    return;
  }

  const { rttMs, bridgeOk, bridgeMs, clientIp, services, portalVersion, checkedAt } = snapshot;
  const activeSet = new Set(Array.isArray(services) ? services : []);
  const accountServices = account?.services || [];
  let onlineCount = 0;
  for (const svc of accountServices) {
    if (bridgeOk && activeSet.has(svc.protocol)) onlineCount++;
  }
  const totalCount = accountServices.length;
  const grade = healthGrade(rttMs, bridgeOk, onlineCount, totalCount);

  section.dataset.state = grade.state;
  badge.hidden = false;
  badge.className = `diag-grade is-${grade.state}`;
  badge.textContent = `${grade.label} · ${count(grade.score)}/${count(100)}`;

  if (checkedAt) {
    timeEl.hidden = false;
    timeEl.textContent = localeText(`Checked ${date(checkedAt)}`, `بررسی: ${date(checkedAt)}`);
  }

  summary.textContent = bridgeOk
    ? localeText(
        `End-to-end path is active (${count(rttMs)} ms) with ${count(onlineCount)} of ${count(totalCount)} services ready.`,
        `مسیر ارتباطی فعال است (${count(rttMs)} ms) و ${count(onlineCount)} از ${count(totalCount)} سرویس آماده به کارند.`,
      )
    : localeText(
        `Portal responded (${count(rttMs)} ms), but the router bridge is unreachable.`,
        `پورتال پاسخ داد (${count(rttMs)} ms)، اما پل ارتباطی با روتر در دسترس نیست.`,
      );

  // 1) Radar gauge
  radarWrap.replaceChildren(buildRadarSvg(grade.score, grade.state, false));

  // 2) Live 3-node path visualization (Client -> Portal -> Router Bridge)
  const portalState = rttMs < 150 ? "ok" : rttMs < 350 ? "warn" : "down";
  const bridgeState = !bridgeOk ? "down" : bridgeMs < 200 ? "ok" : bridgeMs < 500 ? "warn" : "down";

  const makeNode = (roleLabel, titleText, metaText, state) => {
    const node = el("div", `diag-node is-${state}`);
    const dot = el("span", "diag-node-dot");
    const role = el("span", "diag-node-role", roleLabel);
    const title = el("strong", "diag-node-title", titleText);
    const meta = el("span", "diag-node-meta", metaText);
    node.append(dot, role, title, meta);
    return node;
  };
  const makeLink = (msText, state) => {
    const link = el("div", `diag-link is-${state}`);
    const track = el("span", "diag-link-track");
    const pulse = el("span", "diag-link-pulse");
    track.append(pulse);
    const label = el("span", "diag-link-ms", msText);
    link.append(label, track);
    return link;
  };

  routeWrap.replaceChildren(
    makeNode(
      localeText("You", "شما"),
      clientIp || "—",
      localeText("Client edge", "دستگاه فعلی"),
      "ok",
    ),
    makeLink(`${count(rttMs)} ms`, portalState),
    makeNode(
      localeText("Portal", "پورتال"),
      portalVersion ? `v${portalVersion}` : "Atlas",
      localeText("Gateway", "درگاه وب"),
      portalState,
    ),
    makeLink(bridgeOk ? `${count(bridgeMs)} ms` : localeText("Offline", "قطع"), bridgeState),
    makeNode(
      localeText("Router", "روتر"),
      bridgeOk ? localeText("Bridge OK", "پل متصل") : localeText("Unreachable", "غیرقابل دسترس"),
      localeText(
        `${count(onlineCount)}/${count(totalCount)} online`,
        `${count(onlineCount)} از ${count(totalCount)} آنلاین`,
      ),
      bridgeState,
    ),
  );

  // 3) Telemetry strip: Portal RTT + Sparkline, Bridge RTT, Client IP
  const makeTile = (labelText, valueText, subNodeOrText, state = "ok") => {
    const tile = el("div", `diag-tile is-${state}`);
    tile.append(
      el("span", "diag-tile-label", labelText),
      el("strong", "diag-tile-value", valueText),
    );
    if (subNodeOrText instanceof Node) {
      const wrap = el("div", "diag-tile-extra");
      wrap.append(subNodeOrText);
      tile.append(wrap);
    } else if (subNodeOrText) {
      tile.append(el("span", "diag-tile-sub", subNodeOrText));
    }
    return tile;
  };

  const rttTile = makeTile(
    localeText("Portal latency", "تاخیر پورتال"),
    `${count(rttMs)} ms`,
    buildSparklineSvg(healthHistory),
    portalState,
  );
  const bridgeTile = makeTile(
    localeText("Router bridge", "پل روتر"),
    bridgeOk ? `${count(bridgeMs)} ms` : localeText("Degraded", "ناپایدار"),
    bridgeOk
      ? localeText("Direct tunnel healthy", "ارتباط مستقیم برقرار است")
      : localeText("Check router connection", "اتصال روتر را بررسی کنید"),
    bridgeState,
  );
  const ipTile = makeTile(
    localeText("Detected IP", "آی‌پی شناسایی‌شده"),
    clientIp || "—",
    localeText("Current public address", "آدرس عمومی فعلی شما"),
    "ok",
  );
  telemetryWrap.replaceChildren(rttTile, bridgeTile, ipTile);

  // 4) Interactive service status cards
  ratioEl.textContent = localeText(
    `${count(onlineCount)} of ${count(totalCount)} online`,
    `${count(onlineCount)} از ${count(totalCount)} آنلاین`,
  );

  const cards = [];
  for (const svc of accountServices) {
    const proto = protocols[svc.protocol];
    const name = proto?.name ?? svc.protocol;
    const online = bridgeOk && activeSet.has(svc.protocol);
    const issued = Array.isArray(account?.resources?.items)
      ? account.resources.items.filter((i) => i.protocol === svc.protocol && i.state === "active")
          .length
      : 0;
    const card = el("button", `diag-svc-card is-${online ? "ok" : "down"}`);
    card.type = "button";
    card.addEventListener("click", () => {
      const target = document.querySelector(
        `#service-list button[data-protocol="${svc.protocol}"]`,
      );
      if (target) {
        target.click();
        target.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });

    const head = el("span", "diag-svc-head");
    const iconSvg = svgEl("svg", { class: "icon diag-svc-icon", "aria-hidden": "true" });
    iconSvg.append(svgEl("use", { href: `#${proto?.icon || "vpn"}` }));
    const dot = el("span", `diag-dot${online ? "" : " down"}`);
    head.append(iconSvg, dot);

    const title = el("strong", "diag-svc-name", name);
    const statusText = online
      ? issued > 0
        ? localeText(`Online · ${count(issued)} active`, `آنلاین · ${count(issued)} فعال`)
        : localeText("Online · Ready", "آنلاین · آماده")
      : localeText("Unavailable", "در دسترس نیست");
    const meta = el("span", "diag-svc-meta", statusText);

    card.append(head, title, meta);
    cards.push(card);
  }
  pillsWrap.replaceChildren(...cards);
  body.hidden = false;
}

async function runHealthCheck() {
  const button = $("run-health-check");
  button.disabled = true;
  renderHealthDashboard(lastHealth, true);
  const started = performance.now();
  try {
    const res = await request("/api/health");
    const rttMs = Math.max(1, Math.round(performance.now() - started));
    const bridgeMs = typeof res.bridgeMs === "number" ? res.bridgeMs : 0;
    healthHistory.push(rttMs);
    if (healthHistory.length > HEALTH_HISTORY_MAX) healthHistory.shift();
    lastHealth = {
      rttMs,
      bridgeOk: Boolean(res.bridgeOk),
      bridgeMs,
      clientIp: res.clientIp || "",
      services: Array.isArray(res.services) ? res.services : [],
      portalVersion: res.portalVersion || "",
      checkedAt: res.checkedAt || new Date().toISOString(),
    };
    renderHealthDashboard(lastHealth, false);
  } catch (error) {
    lastHealth = { error: error.message || localeText("Request failed", "خطا در درخواست") };
    renderHealthDashboard(lastHealth, false);
  } finally {
    button.disabled = false;
  }
}

$("run-health-check").addEventListener("click", () => {
  void runHealthCheck();
});

$("revoke-other-browsers").addEventListener("click", async () => {
  const button = $("revoke-other-browsers");
  button.disabled = true;
  try {
    const res = await request("/api/devices/revoke-all", {});
    const removed = typeof res.revoked === "number" ? res.revoked : 0;
    message(
      "account-message",
      removed > 0
        ? localeText(
            `Signed out ${count(removed)} other device(s).`,
            `${count(removed)} دستگاه دیگر از حساب خارج شدند.`,
          )
        : localeText("No other signed-in devices found.", "دستگاه دیگری برای خروج وجود ندارد."),
    );
    await refresh(true);
    channel?.postMessage("updated");
  } catch (error) {
    if (error.status === 401) showLogin(error.message);
    else message("account-message", error.message);
  } finally {
    button.disabled = false;
  }
});

$("days").addEventListener("change", () => refresh(true));
$("startup-retry").addEventListener("click", () => refresh(true));
if (channel)
  channel.onmessage = ({ data }) => {
    if (data === "signed-out") showLogin();
    else if (data === "updated") void refresh(true);
  };
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refresh();
});
window.addEventListener("pagehide", () => {
  forgetAccount();
  $("signin").hidden = true;
  $("startup").hidden = false;
});
window.addEventListener("pageshow", ({ persisted }) => {
  if (persisted) void refresh(true);
});
globalThis.portalLocale?.onChange(() => {
  formats = makeFormats();
  periodPicker.synchronize();
  if (account) {
    // Use the last authorized snapshot. Re-reading /api/me would discard in-progress form state.
    renderServices(account.services);
    renderQuotaAlerts(account);
    if (lastHealth) renderHealthDashboard(lastHealth, false);
    renderUsage(account.usage);
    renderDevices(account.sessions, account.devices);
    $("updated-at").textContent = account.checkedAt
      ? localeText(
          `Updated ${date(account.checkedAt)}`,
          `آخرین به‌روزرسانی ${date(account.checkedAt)}`,
        )
      : "";
    document.title = localeText("Network overview · Proxy Portal", "نمای کلی شبکه · پرتال پراکسی");
  } else if (!$("signin").hidden) {
    document.title = localeText("Sign in · Proxy Portal", "ورود · پرتال پراکسی");
  }
  const revealed = $("password").type === "text";
  $("reveal-password").setAttribute(
    "aria-label",
    revealed
      ? localeText("Hide password", "پنهان کردن رمز عبور")
      : localeText("Show password", "نمایش رمز عبور"),
  );
  const protocol = $("profile-dialog").dataset.protocol;
  if (protocol && $("profile-dialog").open) {
    $("profile-title").textContent = protocols[protocol].name;
    $("profile-help").textContent = protocols[protocol].help;
    for (const link of $("profile-actions").children)
      link.lastChild.textContent = profileAction(
        protocol,
        link.hasAttribute("download") ? null : link.href,
      );
  }
  if ($("revoke-dialog").open) renderRevoke();
  for (const [id, source] of visibleNotices) message(id, source);
});

const requiredFields = [
  ["username", "Enter your username.", "نام کاربری خود را وارد کنید."],
  ["password", "Enter your password.", "رمز عبور خود را وارد کنید."],
  ["issue-label", "Enter a connection name.", "نامی برای اتصال وارد کنید."],
];
for (const [id, en, fa] of requiredFields) {
  const field = $(id);
  field.addEventListener("invalid", () => {
    if (field.validity.valueMissing) field.setCustomValidity(localeText(en, fa));
  });
  field.addEventListener("input", () => field.setCustomValidity(""));
  globalThis.portalLocale?.onChange(() => field.setCustomValidity(""));
}
setInterval(() => {
  if (!document.hidden && account) void refresh();
}, 60000);
void refresh(true);

// A public relay must stay discoverable even when the private account bridge is offline.
function showPublicWhatsApp(endpoint) {
  if (
    !endpoint ||
    typeof endpoint.link !== "string" ||
    !endpoint.link.startsWith("https://wa.me/proxy?")
  )
    return;
  for (const card of document.querySelectorAll(".public-wa")) {
    card.querySelector("a").href = endpoint.link;
    card.querySelector("samp").textContent =
      `${endpoint.host} · ${endpoint.chat} / ${endpoint.media}`;
    card.hidden = false;
  }
}
void fetch("/healthz", { cache: "no-store", credentials: "omit" })
  .then((response) => response.json())
  .then((health) => showPublicWhatsApp(health.publicWhatsApp))
  .catch(() => {});

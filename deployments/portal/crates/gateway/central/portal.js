"use strict";

const $ = (id) => document.getElementById(id);
const protocols = {
  openvpn: {
    name: "OpenVPN",
    icon: "vpn",
    action: "Get your profile",
    help: "Download the profile and import it into your OpenVPN client.",
  },
  wireguard: {
    name: "WireGuard",
    icon: "wg",
    action: "Get your configuration",
    help: "Download the configuration and import it as a new tunnel in WireGuard. Keep this file private.",
  },
  mtproxy: {
    name: "Telegram MTProxy",
    icon: "tg",
    action: "Get your personal link",
    help: "Open your personal proxy link in Telegram or enter the connection settings manually.",
  },
  whatsapp: {
    name: "WhatsApp Proxy",
    icon: "wa",
    action: "Allow this network",
    help: "Your current network has been authorized. Open the proxy link in WhatsApp or enter the settings manually. Network permission is shared by devices on the same public IP.",
  },
  socks5: {
    name: "SOCKS5",
    icon: "socks",
    action: "View connection settings",
    help: "Enter the server and port in your SOCKS5 client, then sign in with your RADIUS credentials.",
  },
};
const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });
const integerFormat = new Intl.NumberFormat("en");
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
  };
}
const periodPicker = mountPeriodPicker();

function message(id, text = "") {
  const node = $(id);
  node.textContent = text;
  node.hidden = !text;
}

function bytes(value) {
  if (!Number.isFinite(value) || value < 0) return "Unavailable";
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit++;
  }
  return `${new Intl.NumberFormat("en", { maximumFractionDigits: unit ? 1 : 0 }).format(size)} ${units[unit]}`;
}

function count(value) {
  return Number.isFinite(value) ? integerFormat.format(value) : "Unavailable";
}

function date(value) {
  if (value == null || value === "") return "";
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? dateFormat.format(time) : "";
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
  $("reveal-password").setAttribute("aria-label", "Show password");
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
  $("profile-details").open = false;
}

function forgetAccount() {
  account = null;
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
  ])
    $(id).replaceChildren();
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
  document.title = "Sign in · Proxy Portal";
}

const serviceHints = {
  whatsapp:
    "Open a connection on the network you want to authorize. Devices on the same public IP share access.",
  mtproxy:
    "Each connection has its own Telegram secret. Revoking a connection retires that secret.",
  wireguard: "Use the personal WireGuard peer assigned to your account.",
  openvpn: "Use the personal OpenVPN profile assigned to your account.",
  socks5: "Use your RADIUS credentials with the SOCKS5 settings for your account.",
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
        quota ? `${count(quota.used)} of ${count(quota.limit)} issued` : "View connections",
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
    ...(cards.length ? cards : [el("p", "empty", "No services are assigned to your account.")]),
  );
  $("service-count").textContent = `${count(cards.length)} available`;
  renderConnections();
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
  $("connection-title").textContent = `${meta.name} connections`;
  $("connection-hint").textContent = unavailable
    ? "The gateway is unavailable. Refresh to check existing connections before creating another."
    : serviceHints[protocol];
  $("connection-limit").textContent = quota
    ? `${count(quota.used)} / ${count(quota.limit)} issued`
    : "Limit unavailable";
  const meter = $("capacity-meter");
  meter.max = Math.max(1, quota?.limit || 0);
  meter.value = Math.min(meter.max, quota?.used || 0);
  const atLimit = !quota || quota.used >= quota.limit;
  $("issue-label").disabled = Boolean(issuing || atLimit || unavailable);
  $("issue-submit").disabled = Boolean(issuing || atLimit || unavailable);
  $("issue-submit").textContent = issuing
    ? "Creating…"
    : atLimit && quota
      ? "Limit reached"
      : "Create connection";
  const rows = items.map((item) => {
    const row = el("li", "connection-row");
    const detail = el("div", "connection-detail");
    detail.append(
      el("strong", "", item.label),
      el("small", "", [item.state, date(item.createdAt)].filter(Boolean).join(" · ")),
    );
    row.append(detail);
    const actions = el("div", "connection-actions");
    if (item.state === "active") {
      const open = el(
        "button",
        "button compact",
        protocol === "whatsapp"
          ? "Allow this network"
          : protocol === "mtproxy"
            ? "Open link"
            : "View settings",
      );
      open.type = "button";
      open.addEventListener("click", () => loadProfile(protocol, open, item.id));
      actions.append(open);
    }
    const revoke = el(
      "button",
      "button compact revoke-resource",
      item.state === "revoking" ? "Retry revocation" : "Revoke",
    );
    revoke.type = "button";
    revoke.addEventListener("click", () => {
      revokeTarget = { id: item.id, resource: true };
      $("revoke-title").textContent = "Revoke this connection?";
      $("revoke-message").textContent = `Revoke “${item.label}” for ${meta.name}?`;
      message("revoke-error");
      $("confirm-revoke").textContent = "Revoke connection";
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
              ? "No connections issued."
              : "Connection inventory is unavailable.",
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
    if (current === generation) message("connection-message", `Created “${label}”.`);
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

const chartDay = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
let reportSignature = "";
let shareDirection = "download";

function resetReport() {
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
      for (const cell of [
        row.day,
        bytes(row.downloadBytes),
        bytes(row.uploadBytes),
        count(row.connections),
      ]) {
        tr.append(el("td", "", cell));
      }
      return tr;
    }),
  );
  $("daily-details").hidden = !rows.length;
  const peak = rows.reduce((max, r) => Math.max(max, r.downloadBytes, r.uploadBytes), 0);
  if (!peak) {
    const message =
      measured && rows.length
        ? "No transfer recorded in this period."
        : "Transfer measurements are unavailable for this period.";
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
  frame.setAttribute("aria-label", "Explore daily transfer");
  frame.setAttribute("aria-valuemin", "1");
  frame.setAttribute("aria-valuemax", String(rows.length));
  frame.tabIndex = 0;
  frame.append(plot);
  const scale = el("div", "flow-scale");
  for (const value of [bytes(peak), "0 B", bytes(peak)]) scale.append(el("span", "", value));
  scale.setAttribute("aria-hidden", "true");
  const dates = el("div", "flow-dates");
  const shortDay = (row) => chartDay.format(new Date(`${row.day}T00:00:00Z`));
  dates.append(el("span", "", shortDay(rows[0])));
  if (rows.length > 1) dates.append(el("span", "", shortDay(rows.at(-1))));
  const field = el("div", "flow-field");
  field.append(scale, frame, dates);
  const readout = el("div", "flow-readout");
  const selectedDay = el("strong");
  const downloaded = el("span", "read-download");
  const uploaded = el("span", "read-upload");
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
    frame.setAttribute("aria-valuetext", `${row.day} UTC, Download ${down}, Upload ${up}`);
    guide.setAttribute("x1", x(day));
    guide.setAttribute("x2", x(day));
    selectedDay.textContent = `${row.day} UTC`;
    downloaded.textContent = `↓ ${down}`;
    downloaded.setAttribute("aria-label", `Download ${down}`);
    uploaded.textContent = `↑ ${up}`;
    uploaded.setAttribute("aria-label", `Upload ${up}`);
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

function renderShare(byProtocol) {
  const rows = byProtocol.filter((row) => Object.hasOwn(protocols, row.protocol));
  const measured = rows.some((row) => row.available);
  const field = shareDirection === "download" ? "downloadBytes" : "uploadBytes";
  const name = shareDirection === "download" ? "Download" : "Upload";
  const total = rows.reduce((sum, row) => sum + (row.available ? row[field] : 0), 0);
  $("share-download").setAttribute("aria-pressed", String(shareDirection === "download"));
  $("share-upload").setAttribute("aria-pressed", String(shareDirection === "upload"));
  if (!rows.length) {
    $("breakdown").replaceChildren(el("p", "empty", "No service measurements are available."));
    return;
  }

  const wheel = el("div", "share-wheel");
  const graphic = svg("svg", { viewBox: "0 0 128 128", "aria-hidden": true });
  const circle = { cx: 64, cy: 64, r: 52, pathLength: 100, fill: "none" };
  graphic.append(svg("circle", { ...circle, class: "share-track" }));
  const slices = svg("g", { transform: "rotate(-90 64 64)", class: "share-slices" });
  const legend = el("table", "share-ledger");
  const caption = el("caption", "sr-only", `${name} by service`);
  const head = el("thead");
  const headings = el("tr");
  for (const text of ["Service", name, "Share"]) {
    const th = el("th", "", text);
    th.scope = "col";
    headings.append(th);
  }
  head.append(headings);
  const body = el("tbody");
  let offset = 0;
  for (const row of rows) {
    const value = row[field];
    const share = total && row.available ? (value / total) * 100 : 0;
    if (share > 0) {
      slices.append(
        svg("circle", {
          ...circle,
          class: `slice service-${row.protocol}`,
          "stroke-dasharray": `${share} ${100 - share}`,
          "stroke-dashoffset": -offset,
        }),
      );
      offset += share;
    }
    const tr = el("tr");
    const title = el("th");
    title.scope = "row";
    const dot = el("i", `swatch service-${row.protocol}`);
    title.append(dot, document.createTextNode(protocols[row.protocol].name));
    const amount = el("td", "", row.available ? bytes(value) : "Unavailable");
    if (row.available) amount.title = `${count(value)} bytes`;
    const percent =
      share > 0 && share < 0.1
        ? "<0.1%"
        : `${share.toLocaleString("en", { maximumFractionDigits: 1 })}%`;
    tr.append(title, amount, el("td", "", total && row.available ? percent : "—"));
    body.append(tr);
  }
  graphic.append(slices);
  const center = el("div", "wheel-total");
  center.append(el("span", "", name), el("strong", "", measured ? bytes(total) : "—"));
  wheel.append(graphic, center);
  legend.append(caption, head, body);
  const ledger = el("div", "share-scroll");
  ledger.append(legend);
  $("breakdown").replaceChildren(wheel, ledger);
}

for (const direction of ["download", "upload"]) {
  $(`share-${direction}`).addEventListener("click", () => {
    if (!account || shareDirection === direction) return;
    shareDirection = direction;
    renderShare(account.usage.byProtocol);
  });
}

function renderUsage(usage) {
  periodPicker.set(usage.days);
  const period = usage.days === 1 ? "one day" : `${usage.days} days`;
  const partial = usage.byProtocol.some((p) => !p.available);
  $("usage-period").textContent =
    `Recorded traffic and connection starts over ${period}.${partial ? " Totals include services with available measurements." : ""}`;
  const measured = usage.byProtocol.some((p) => p.available);
  const metrics = [
    ["Total transfer", bytes(usage.downloadBytes + usage.uploadBytes)],
    ["Downloaded", bytes(usage.downloadBytes)],
    ["Uploaded", bytes(usage.uploadBytes)],
    ["Connection starts", count(usage.connections)],
  ];
  $("metrics").replaceChildren(
    ...metrics.map(([label, amount]) => {
      const metric = el("dl", "metric");
      metric.append(el("dt", "", label), el("dd", "", measured ? amount : "—"));
      return metric;
    }),
  );
  const signature = JSON.stringify([usage.days, usage.series, usage.byProtocol]);
  if (signature !== reportSignature) {
    renderHistory(usage.series, measured);
    renderShare(usage.byProtocol);
    reportSignature = signature;
  }
}

function deviceRow(target) {
  const { id, title, glyph, current, details, action } = target;
  const row = el("li", "device-row");
  const content = el("div", "device-content");
  content.append(el("strong", "", title));
  if (current) content.append(el("span", "current", "This browser"));
  for (const detail of details.filter(Boolean)) content.append(el("p", "", detail));
  row.append(icon(glyph), content);
  if (id && action) {
    const button = el("button", "button compact", action);
    button.type = "button";
    button.setAttribute("aria-label", `${action} ${title}`);
    button.addEventListener("click", () => {
      revokeTarget = target;
      message("revoke-error");
      $("revoke-title").textContent =
        action === "Sign out" ? "Sign out this device?" : "Disconnect this session?";
      $("revoke-message").textContent =
        action === "Sign out"
          ? `${title} will need to sign in again to open the portal.`
          : `This will close the active network session for ${title}.`;
      $("confirm-revoke").textContent = action;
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
      title: s.label || "Browser",
      glyph: "browser",
      current: s.current,
      action: "Sign out",
      details: [
        s.lastSeenAt ? `Last seen ${date(s.lastSeenAt)}` : "Last seen has not been recorded",
        s.startedAt && `Signed in ${date(s.startedAt)}`,
        s.expiresAt && `Expires ${date(s.expiresAt)}`,
      ],
    }),
  );
  const network = devices.map((s) => {
    const meta = Object.hasOwn(protocols, s.protocol) && protocols[s.protocol];
    return deviceRow({
      id: s.id,
      title: s.label || meta?.name || "Connection",
      glyph: meta?.icon || "browser",
      action: s.canDisconnect ? "Disconnect" : null,
      details: [
        [meta?.name, s.ip].filter(Boolean).join(" · "),
        s.protocol === "wireguard"
          ? "Handshake observed within the last three minutes"
          : s.startedAt && `Connected ${date(s.startedAt)}`,
        [
          s.downloadBytes != null && `Down ${bytes(s.downloadBytes)}`,
          s.uploadBytes != null && `Up ${bytes(s.uploadBytes)}`,
        ]
          .filter(Boolean)
          .join(" · "),
      ],
    });
  });
  const activeBrowsers = sessions.filter((session) => session.active === true).length;
  $("browser-count").textContent =
    `${count(activeBrowsers)} active · ${count(browsers.length)} signed in`;
  $("network-count").textContent = count(network.length);
  $("browser-list").replaceChildren(
    ...(browsers.length ? browsers : [el("li", "empty", "No signed-in devices found.")]),
  );
  $("network-list").replaceChildren(
    ...(network.length
      ? network
      : [el("li", "empty", "No active service connections were observed.")]),
  );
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
  account = data;
  $("account-name").textContent = data.username;
  renderServices(data.services);
  renderUsage(data.usage);
  renderDevices(data.sessions, data.devices);
  $("updated-at").textContent = data.checkedAt ? `Updated ${date(data.checkedAt)}` : "";
  $("startup").hidden = true;
  $("signin").hidden = true;
  $("account").hidden = false;
  document.title = "Network overview · Proxy Portal";
  window.dispatchEvent(
    new CustomEvent("portal-account-state", {
      detail: { whatsapp: data.services.some((s) => s.protocol === "whatsapp") },
    }),
  );
}

async function refresh(force = false) {
  if (authBusy || (!force && (!account || Date.now() - lastRead < 10000))) return;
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
      $("startup-message").textContent = error.message;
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
  $("profile-text").textContent = profile.content;
  const actions = $("profile-actions");
  for (const raw of new Set(profile.links || [])) {
    const url = permittedLink(raw, protocol);
    if (!url) continue;
    const link = el(
      "a",
      "button primary",
      protocol === "whatsapp"
        ? "Open WhatsApp"
        : url.startsWith("tg:")
          ? "Open Telegram app"
          : "Open in Telegram",
    );
    link.href = url;
    link.rel = "noreferrer noopener";
    link.target = "_blank";
    actions.append(link);
  }
  const download = el("a", `button${!actions.children.length ? " primary" : ""}`);
  downloadUrl = URL.createObjectURL(
    new Blob([profile.content], { type: "application/octet-stream" }),
  );
  download.href = downloadUrl;
  download.download = profile.filename;
  download.append(
    icon("download"),
    document.createTextNode(
      protocol === "openvpn"
        ? "Download .ovpn"
        : protocol === "wireguard"
          ? "Download .conf"
          : "Download settings",
    ),
  );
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

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (authBusy) return;
  authBusy = true;
  const submit = event.target.querySelector("button[type=submit]");
  submit.disabled = true;
  message("login-message");
  try {
    await request("/api/login", {
      username: $("username").value,
      password: $("password").value,
      remember: $("remember").checked,
    });
    $("password").value = "";
    resetPassword();
    authBusy = false;
    channel?.postMessage("updated");
    await refresh(true);
    if (account) $("account-title").focus();
  } catch (error) {
    message(
      "login-message",
      error.status === 401 || error.status === 403
        ? "Sign-in failed. Check your credentials and portal access."
        : error.message,
    );
  } finally {
    authBusy = false;
    submit.disabled = false;
  }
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
    $("reveal-password").setAttribute("aria-label", "Hide password");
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
setInterval(() => {
  if (!document.hidden && account) void refresh();
}, 60000);
void refresh(true);

/// <reference types="bun" />
import { readFileSync } from "node:fs";
import type { HTMLElement, HTMLInputElement, HTMLDetailsElement } from "happy-dom";
import { Window } from "happy-dom";
import { expect, test, vi } from "vite-plus/test";

const assets = new URL("../deployments/portal/crates/gateway/central/", import.meta.url);
const html = readFileSync(new URL("index.html", assets), "utf8");
const js = readFileSync(new URL("passkeys.js", assets), "utf8");
const locale = readFileSync(new URL("locale.js", assets), "utf8");

async function fixture(supported = true) {
  const win = new Window({ url: "https://portal.example/" });
  const doc = win.document;
  doc.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("</body>"));
  Object.defineProperty(win, "isSecureContext", { value: true });
  const rawId = Uint8Array.of(255, 254).buffer;
  const get = vi.fn(async (_options: { publicKey: { challenge: Uint8Array } }) => ({
    id: "__4",
    rawId,
    type: "public-key",
    response: {
      clientDataJSON: rawId,
      authenticatorData: rawId,
      signature: rawId,
      userHandle: null,
    },
    getClientExtensionResults: () => ({}),
  }));
  const create = vi.fn(async () => ({
    id: "__4",
    rawId,
    type: "public-key",
    response: {
      clientDataJSON: rawId,
      attestationObject: rawId,
      getTransports: () => ["internal"],
    },
    getClientExtensionResults: () => ({}),
  }));
  if (supported) {
    Object.defineProperty(win, "PublicKeyCredential", { value: {} });
    Object.defineProperty(win.navigator, "credentials", { value: { get, create } });
  }
  let keys: { id: string; label: string; createdAt: string }[] = [];
  const request = vi.fn(async (path: string, _body?: Record<string, unknown>) => {
    if (path === "/api/passkeys/status") return { enabled: true };
    if (path === "/api/passkeys") return { keys };
    if (path.endsWith("register/start"))
      return { publicKey: { challenge: "_wA", user: { id: "AA" }, excludeCredentials: [] } };
    if (path.endsWith("login/start"))
      return {
        publicKey: { challenge: "_wA", allowCredentials: [{ type: "public-key", id: "__4" }] },
      };
    if (path.endsWith("register/finish"))
      keys = [{ id: "__4", label: "Phone", createdAt: "2026-12-05T00:00:00Z" }];
    if (path.endsWith("remove")) keys = [];
    return { ok: true };
  });
  const runSignIn = vi.fn(async (_button, authenticate) => authenticate());
  const message = (id: string, text?: string | (() => string)) => {
    const node = doc.querySelector<HTMLElement>(`#${id}`)!;
    node.textContent = typeof text === "function" ? text() : text || "";
    node.hidden = !text;
  };
  win.eval(locale);
  win.eval("portalLocale.mount()");
  win.eval(js);
  const api = win.eval("createPortalPasskeys")({
    request,
    runSignIn,
    message,
    localeText: win.eval("portalLocale.text"),
    date: (input: string) => input,
  });
  await vi.waitFor(() => expect(request).toHaveBeenCalledWith("/api/passkeys/status"));
  await Promise.resolve();
  return { win, doc, api, request, get, create };
}

test("sign-in sends the selected account and remember preference and only its signed assertion", async () => {
  const { win, doc, get, request } = await fixture();
  try {
    doc.querySelector<HTMLInputElement>("#username")!.value = "ria";
    doc.querySelector<HTMLInputElement>("#remember")!.checked = false;
    doc.querySelector<HTMLElement>("#passkey-signin")!.click();
    await vi.waitFor(() =>
      expect(request).toHaveBeenCalledWith("/api/passkeys/login/finish", expect.anything()),
    );
    expect(request).toHaveBeenCalledWith("/api/passkeys/login/start", {
      username: "ria",
      remember: false,
    });
    expect(Array.from(get.mock.calls[0]![0].publicKey.challenge)).toEqual([255, 0]);
    expect(request.mock.calls.at(-1)?.[1]).toEqual(
      expect.objectContaining({
        credential: expect.objectContaining({
          id: "__4",
          response: {
            clientDataJSON: "__4",
            authenticatorData: "__4",
            signature: "__4",
            userHandle: null,
          },
        }),
      }),
    );
  } finally {
    await win.happyDOM.abort();
  }
});

test("enrollment checks the password once; keys can be removed and are cleared on account switch", async () => {
  const { win, doc, api, request } = await fixture();
  try {
    const panel = doc.querySelector<HTMLDetailsElement>("#passkey-panel")!;
    api.setUser("ria");
    panel.open = true;
    panel.dispatchEvent(new win.Event("toggle"));
    doc.querySelector<HTMLElement>("#passkey-add")!.click();
    const password = doc.querySelector<HTMLInputElement>("#passkey-password")!;
    password.value = "test-fixture";
    doc.querySelector<HTMLInputElement>("#passkey-name")!.value = "Phone";
    doc
      .getElementById("passkey-enroll-form")!
      .dispatchEvent(new win.Event("submit", { cancelable: true }));
    expect(password.value).toBe("");
    await vi.waitFor(() =>
      expect(doc.getElementById("passkey-list")?.textContent).toContain("Phone"),
    );
    expect(request).toHaveBeenCalledWith("/api/passkeys/register/start", {
      password: "test-fixture",
      label: "Phone",
    });
    expect(request).toHaveBeenCalledWith("/api/passkeys/register/finish", {
      credential: expect.objectContaining({
        response: { attestationObject: "__4", clientDataJSON: "__4", transports: ["internal"] },
      }),
    });
    doc.querySelector<HTMLElement>("#passkey-list button")!.click();
    doc.querySelector<HTMLElement>("#passkey-confirm-remove")!.click();
    await vi.waitFor(() => expect(doc.getElementById("passkey-list")?.textContent).toBe(""));
    expect(request).toHaveBeenCalledWith("/api/passkeys/remove", { id: "__4" });
    api.setUser(null);
    expect(panel.hidden).toBe(true);
    expect(doc.getElementById("passkey-remove-label")?.textContent).toBe("");
  } finally {
    await win.happyDOM.abort();
  }
});

test("a browser without WebAuthn retains password login and access to its credential inventory", async () => {
  const { win, doc, api } = await fixture(false);
  try {
    api.setUser("ria");
    expect(doc.querySelector<HTMLElement>("#passkey-signin")?.hidden).toBe(true);
    expect(doc.querySelector<HTMLElement>("#passkey-add")?.hidden).toBe(true);
    expect(doc.querySelector<HTMLElement>("#passkey-panel")?.hidden).toBe(false);
  } finally {
    await win.happyDOM.abort();
  }
});

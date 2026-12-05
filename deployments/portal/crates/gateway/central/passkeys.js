"use strict";

(() => {
  // Older WebAuthn implementations accept ArrayBuffers but lack the JSON conversion methods.
  function decode(value) {
    const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  }
  function encode(buffer) {
    const binary = Array.from(new Uint8Array(buffer), (byte) => String.fromCharCode(byte)).join("");
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function publicKeyOptions(options, create) {
    const api = window.PublicKeyCredential;
    if (create && api.parseCreationOptionsFromJSON)
      return api.parseCreationOptionsFromJSON(options);
    if (!create && api.parseRequestOptionsFromJSON) return api.parseRequestOptionsFromJSON(options);
    const parsed = { ...options, challenge: decode(options.challenge) };
    if (create) parsed.user = { ...options.user, id: decode(options.user.id) };
    for (const key of ["allowCredentials", "excludeCredentials"]) {
      if (options[key])
        parsed[key] = options[key].map((item) => ({ ...item, id: decode(item.id) }));
    }
    return parsed;
  }
  function credentialJSON(credential) {
    if (credential.toJSON) return credential.toJSON();
    const response = credential.response;
    const data = { clientDataJSON: encode(response.clientDataJSON) };
    if (response.attestationObject) {
      data.attestationObject = encode(response.attestationObject);
      if (response.getTransports) data.transports = response.getTransports();
    } else {
      data.authenticatorData = encode(response.authenticatorData);
      data.signature = encode(response.signature);
      data.userHandle = response.userHandle ? encode(response.userHandle) : null;
    }
    return {
      id: credential.id,
      rawId: encode(credential.rawId),
      type: credential.type,
      response: data,
      clientExtensionResults: credential.getClientExtensionResults(),
      authenticatorAttachment: credential.authenticatorAttachment ?? null,
    };
  }

  window.createPortalPasskeys = ({ request, runSignIn, message, localeText, date }) => {
    const get = (id) => document.getElementById(id);
    const notice = (en, fa) => () => localeText(en, fa);
    const signin = get("passkey-signin");
    const panel = get("passkey-panel");
    const add = get("passkey-add");
    const list = get("passkey-list");
    const retry = get("passkey-retry");
    const enroll = get("passkey-enroll");
    const remove = get("passkey-remove");
    const form = get("passkey-enroll-form");
    let user = null,
      available = false,
      keys = [],
      selected;
    let read = 0,
      enrollment,
      removal,
      assertion;
    const supported = !!(
      window.isSecureContext &&
      window.PublicKeyCredential &&
      navigator.credentials?.get &&
      navigator.credentials?.create
    );

    function actions() {
      signin.hidden = !available || !supported;
      panel.hidden = !available || !user;
      add.hidden = !supported;
    }
    function errorNotice(error) {
      if (error.name === "NotAllowedError" || error.name === "AbortError")
        return notice(
          "Passkey verification was cancelled or timed out. Try again when ready.",
          "تأیید کلید عبور لغو شد یا زمان آن تمام شد. آماده که بودید دوباره تلاش کنید.",
        );
      if (error.name === "InvalidStateError")
        return notice(
          "This authenticator already has a passkey for this account.",
          "برای این حساب قبلاً روی این دستگاه یک کلید عبور ثبت شده است.",
        );
      if (error.name === "NotSupportedError" || error.name === "SecurityError")
        return notice(
          "This device could not use a passkey here. You can sign in with your password.",
          "استفاده از کلید عبور در این دستگاه ممکن نیست. می‌توانید با رمز عبور وارد شوید.",
        );
      return error.portalMessage || error.message;
    }
    function renderKeys() {
      list.replaceChildren();
      for (const key of keys) {
        const row = document.createElement("li");
        row.className = "device-row";
        const detail = document.createElement("div");
        detail.className = "device-content";
        const label = document.createElement("strong");
        label.dir = "auto";
        label.textContent = key.label;
        detail.append(label);
        const created = document.createElement("p");
        created.textContent = localeText(
          `Added ${date(key.createdAt)}`,
          `ثبت‌شده در ${date(key.createdAt)}`,
        );
        detail.append(created);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "button compact";
        button.textContent = localeText("Remove", "حذف");
        button.setAttribute("aria-label", localeText(`Remove ${key.label}`, `حذف ${key.label}`));
        button.addEventListener("click", () => {
          selected = key.id;
          get("passkey-remove-label").textContent = key.label;
          message("passkey-remove-status");
          remove.showModal();
        });
        row.append(detail, button);
        list.append(row);
      }
    }
    async function readKeys(success) {
      if (!user || !available || !panel.open) return;
      const round = ++read;
      retry.hidden = true;
      list.setAttribute("aria-busy", "true");
      message("passkey-list-status", notice("Loading passkeys…", "در حال دریافت کلیدهای عبور…"));
      try {
        const data = await request("/api/passkeys");
        if (round !== read) return;
        keys = data.keys;
        renderKeys();
        message(
          "passkey-list-status",
          success ||
            (!keys.length
              ? notice(
                  "No passkeys have been added to this account.",
                  "هنوز کلید عبوری برای این حساب ثبت نشده است.",
                )
              : ""),
        );
      } catch (error) {
        if (round !== read) return;
        keys = [];
        renderKeys();
        retry.hidden = false;
        message("passkey-list-status", errorNotice(error));
      } finally {
        if (round === read) list.removeAttribute("aria-busy");
      }
    }
    retry.addEventListener("click", () => void readKeys());
    panel.addEventListener("toggle", () => {
      if (panel.open) void readKeys();
    });

    signin.addEventListener("click", () => {
      const field = get("username");
      if (!field.reportValidity()) return;
      const username = field.value;
      const remember = get("remember").checked;
      void runSignIn(signin, async () => {
        const controller = new AbortController();
        assertion = controller;
        try {
          const options = await request("/api/passkeys/login/start", { username, remember });
          if (controller.signal.aborted) throw new DOMException("Cancelled", "AbortError");
          const credential = await navigator.credentials.get({
            publicKey: publicKeyOptions(options.publicKey, false),
            signal: controller.signal,
          });
          if (!credential || controller.signal.aborted)
            throw new DOMException("Cancelled", "AbortError");
          await request("/api/passkeys/login/finish", { credential: credentialJSON(credential) });
        } catch (error) {
          const translated =
            error.status === 401 || error.status === 403
              ? notice(
                  "Passkey sign-in was not completed. Sign in with your account password to continue.",
                  "ورود با کلید عبور انجام نشد. برای ادامه با رمز حساب خود وارد شوید.",
                )
              : errorNotice(error);
          if (typeof translated === "function") error.portalMessage = translated;
          throw error;
        } finally {
          if (assertion === controller) assertion = null;
        }
      });
    });

    add.addEventListener("click", () => {
      if (!user) return;
      form.reset();
      get("passkey-account").value = user;
      message("passkey-enroll-status");
      enroll.showModal();
      get("passkey-password").focus();
    });
    enroll.addEventListener("close", () => {
      if (enroll.open) return;
      enrollment?.abort();
      enrollment = null;
      form.reset();
      get("passkey-create").disabled = false;
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (enrollment || !user || !form.reportValidity()) return;
      const controller = new AbortController();
      enrollment = controller;
      const password = get("passkey-password");
      const label = get("passkey-name").value.trim();
      get("passkey-create").disabled = true;
      message(
        "passkey-enroll-status",
        notice("Confirming your password…", "در حال تأیید رمز عبور…"),
      );
      try {
        const begin = request("/api/passkeys/register/start", {
          password: password.value,
          ...(label && { label }),
        });
        password.value = "";
        const options = await begin;
        if (controller.signal.aborted) return;
        message(
          "passkey-enroll-status",
          notice("Follow the prompts on your device.", "مراحل روی دستگاه خود را دنبال کنید."),
        );
        const credential = await navigator.credentials.create({
          publicKey: publicKeyOptions(options.publicKey, true),
          signal: controller.signal,
        });
        if (!credential || controller.signal.aborted) return;
        await request("/api/passkeys/register/finish", { credential: credentialJSON(credential) });
        if (controller.signal.aborted) return;
        enroll.close();
        void readKeys(notice("Passkey added.", "کلید عبور اضافه شد."));
      } catch (error) {
        if (!controller.signal.aborted) {
          message(
            "passkey-enroll-status",
            error.status === 401
              ? notice(
                  "Check your account password and try again.",
                  "رمز حساب خود را بررسی کنید و دوباره تلاش کنید.",
                )
              : errorNotice(error),
          );
          password.focus();
        }
      } finally {
        if (enrollment === controller) {
          enrollment = null;
          get("passkey-create").disabled = false;
        }
      }
    });
    remove.addEventListener("close", () => {
      if (remove.open) return;
      selected = null;
      get("passkey-remove-label").textContent = "";
    });
    get("passkey-confirm-remove").addEventListener("click", async () => {
      if (removal || !selected || !user) return;
      const controller = new AbortController();
      removal = controller;
      const button = get("passkey-confirm-remove");
      button.disabled = true;
      try {
        await request("/api/passkeys/remove", { id: selected });
        if (controller.signal.aborted) return;
        remove.close();
        void readKeys(notice("Passkey removed.", "کلید عبور حذف شد."));
      } catch (error) {
        if (!controller.signal.aborted) message("passkey-remove-status", errorNotice(error));
      } finally {
        if (removal === controller) {
          removal = null;
          button.disabled = false;
        }
      }
    });
    function setUser(name) {
      if (name === user) {
        if (!user) assertion?.abort();
        return;
      }
      user = name;
      ++read;
      keys = [];
      selected = null;
      enrollment?.abort();
      removal?.abort();
      assertion?.abort();
      removal = null;
      if (enroll.open) enroll.close();
      if (remove.open) remove.close();
      form.reset();
      list.replaceChildren();
      list.removeAttribute("aria-busy");
      get("passkey-confirm-remove").disabled = false;
      get("passkey-remove-label").textContent = "";
      panel.open = false;
      retry.hidden = true;
      for (const id of ["passkey-list-status", "passkey-enroll-status", "passkey-remove-status"])
        message(id);
      actions();
    }
    actions();
    if (window.isSecureContext)
      request("/api/passkeys/status")
        .then((status) => {
          available = status?.enabled === true;
          actions();
        })
        .catch(() => {
          /* Password sign-in remains available. */
        });
    window.portalLocale?.onChange(renderKeys);
    return { setUser };
  };
})();

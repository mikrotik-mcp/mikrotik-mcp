"use strict";

(() => {
  const key = "proxy-portal-language";
  const valid = (value) => value === "fa" || value === "en";
  function browserLanguage() {
    const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const language of languages) {
      const base = language?.toLowerCase().split("-")[0];
      if (valid(base)) return base;
    }
    return "en";
  }
  let language = browserLanguage();
  try {
    const saved = localStorage.getItem(key);
    if (valid(saved)) language = saved;
  } catch {
    // Browsers with storage disabled can still switch for this visit.
  }

  const root = document.documentElement;
  const labels = [];
  const listeners = new Set();
  let mounted = false;
  function direction() {
    root.lang = language;
    root.dir = language === "fa" ? "rtl" : "ltr";
  }
  direction();

  // Capture the English fallback once before the portal starts rendering account data.
  function mount() {
    if (mounted) return;
    mounted = true;
    for (const node of document.querySelectorAll(
      "[data-fa], [data-fa-label], [data-fa-placeholder]",
    )) {
      if (node.hasAttribute("data-fa"))
        labels.push({ node, en: node.textContent, fa: node.dataset.fa });
      if (node.hasAttribute("data-fa-label"))
        labels.push({
          node,
          attr: "aria-label",
          en: node.getAttribute("aria-label"),
          fa: node.dataset.faLabel,
        });
      if (node.hasAttribute("data-fa-placeholder"))
        labels.push({
          node,
          attr: "placeholder",
          en: node.getAttribute("placeholder"),
          fa: node.dataset.faPlaceholder,
        });
    }
    for (const button of document.querySelectorAll("button[data-language]"))
      button.addEventListener("click", () => {
        const next = button.dataset.language;
        if (!valid(next)) return;
        try {
          localStorage.setItem(key, next);
        } catch {
          /* The selected language still applies to this page. */
        }
        change(next);
      });
    render();
  }

  function render() {
    direction();
    for (const { node, attr, en, fa } of labels) {
      const value = language === "fa" ? fa : en;
      if (attr) node.setAttribute(attr, value);
      else node.textContent = value;
    }
    for (const button of document.querySelectorAll("button[data-language]"))
      button.setAttribute("aria-pressed", String(button.dataset.language === language));
  }
  function change(next) {
    if (language === next) return;
    language = next;
    render();
    for (const listener of listeners) listener(language);
  }

  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null)
      change(valid(event.newValue) ? event.newValue : browserLanguage());
  });
  window.portalLocale = {
    get lang() {
      return language;
    },
    get tag() {
      return language === "fa" ? "fa-IR" : "en-US";
    },
    text(en, fa) {
      return language === "fa" ? fa : en;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    mount,
  };
})();

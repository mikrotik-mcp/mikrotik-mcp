import { Window } from "happy-dom";
import { readFileSync } from "node:fs";

const html = readFileSync(
  new URL("../../deployments/portal/crates/gateway/central/index.html", import.meta.url),
  "utf8",
);

export function portalWindow() {
  return new Window({
    url: "https://portal.example/",
    settings: { disableCSSFileLoading: true, disableJavaScriptFileLoading: true },
  });
}

// These tests explicitly evaluate only the portal scripts under test.
export function parsePortalShell(win: Window) {
  const page = new win.DOMParser().parseFromString(html, "text/html");
  for (const script of page.querySelectorAll("script")) script.remove();
  return page;
}

export function mountPortalBody(win: Window) {
  const { body } = parsePortalShell(win);
  win.document.body.replaceChildren(...Array.from(body.childNodes));
}

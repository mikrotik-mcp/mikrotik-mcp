import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { DataSet, Network } from "vis-network/standalone";
import { PanelScrollArea } from "../dashboard-scroll";

/** Only a port transferred by our parent can answer requests. The frame never receives the bearer token. */
const channel = new Promise<MessagePort>((resolve) => {
  function connect(event: MessageEvent) {
    if (event.source !== parent || event.data !== "memory:connect" || !event.ports[0]) return;
    window.removeEventListener("message", connect);
    resolve(event.ports[0]);
  }

  window.addEventListener("message", connect);
});
let serial = 0;
const pending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (reason: Error) => void }
>();
void channel.then((port) => {
  port.onmessage = ({ data }) => {
    const callback = pending.get(data.id);
    pending.delete(data.id);
    if (data.error) callback?.reject(new Error(data.error));
    else callback?.resolve(data.value);
  };
});
Object.assign(window, {
  vis: { Network, DataSet },
  initialCollapsed: document.body.dataset.collapsed === "true",
  initialSection: document.body.dataset.section,
  memorySection: (tab: string) => channel.then((port) => port.postMessage({ tab })),
  memorySidebar: (collapsed: boolean) => channel.then((port) => port.postMessage({ collapsed })),
  async memoryRequest(path: string, body?: object) {
    const port = await channel;
    const id = ++serial;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      port.postMessage({ id, path, body });
    });
  },
});

/** Keep upstream event listeners intact by moving their DOM nodes into the shared viewport. */
function wrap(container: HTMLElement, inside: boolean, kind: string) {
  const mount = document.createElement("div");
  mount.className = `frame-${kind}`;
  const nodes = inside ? [...container.childNodes] : [container];
  if (inside) container.append(mount);
  else container.before(mount);
  const root = createRoot(mount);
  flushSync(() =>
    root.render(
      <PanelScrollArea
        orientation={kind === "panel" ? "both" : "vertical"}
        viewportProps={{ tabIndex: 0 }}
      >
        <div className="frame-content" />
      </PanelScrollArea>,
    ),
  );
  mount.querySelector(".frame-content")!.append(...nodes);
}

for (const button of document.querySelectorAll<HTMLButtonElement>(".tab")) {
  button.title = button.textContent?.trim() ?? "";
  button.setAttribute("aria-label", button.title);
}
for (const section of document.querySelectorAll<HTMLElement>(
  "section.scrollable,.mapside .scroll",
)) {
  wrap(section, true, "panel");
}
wrap(document.querySelector("header")!, true, "nav");
wrap(document.querySelector("#event-modal-body")!, false, "modal");
wrap(document.querySelector("#timeline-rail")!, false, "rail");

wrap(document.querySelector("#detail")!, false, "selection");

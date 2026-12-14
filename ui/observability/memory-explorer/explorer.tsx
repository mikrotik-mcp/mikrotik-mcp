import { useEffect, useRef, useState } from "react";
import { api, postJson } from "../api";
import template from "./dashboard.html?raw";

const sections = new Set([
  "map",
  "timeline",
  "overview",
  "entities",
  "arcs",
  "lessons",
  "adherence",
  "dedup",
  "perf",
  "recall",
  "errors",
  "settings",
]);
const routes =
  /^\/api\/(?:stats|graph|entities|entity_events|events|activity|lessons|adherence|perf|arcs|errors|config|config_set|config_reset|run|dedup_candidates|dedup_merge|dedup_keep_both|dedup_sweep|recall|(?:event|pin|unpin|archive|delete)\/\d+-\d+)(?:\?[^#]*)?$/;

function frameSource() {
  let tab = "map",
    collapsed = false;
  try {
    const saved = sessionStorage.getItem("memory-section");
    if (saved && sections.has(saved)) tab = saved;
    collapsed = localStorage.getItem("memory-sidebar-collapsed") === "true";
  } catch {
    /* Storage is optional. */
  }
  const nonce = btoa(
    Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => String.fromCharCode(b)).join(""),
  );
  return template
    .replaceAll("__NONCE__", nonce)
    .replace("<body>", `<body data-section="${tab}" data-collapsed="${collapsed}">`);
}

/** Keep the imported document in an opaque origin with a private, route-limited message channel. */
export function MemoryExplorer() {
  const [source] = useState(frameSource);
  const cleanup = useRef<() => void>(() => {});
  useEffect(() => () => cleanup.current(), []);

  function attach(frame: HTMLIFrameElement) {
    cleanup.current();
    const { port1, port2 } = new MessageChannel();
    const controller = new AbortController();
    cleanup.current = () => {
      controller.abort();
      port1.close();
    };
    port1.onmessage = async ({ data }) => {
      if (!data || typeof data !== "object") return;
      if (sections.has(data.tab) || typeof data.collapsed === "boolean") {
        try {
          if (sections.has(data.tab)) sessionStorage.setItem("memory-section", data.tab);
          if (typeof data.collapsed === "boolean")
            localStorage.setItem("memory-sidebar-collapsed", String(data.collapsed));
        } catch {
          /* Browser storage can be disabled. */
        }
        return;
      }
      const { id, path, body } = data;
      if (!Number.isSafeInteger(id) || typeof path !== "string" || !routes.test(path)) return;
      const target = `/api/memory/dashboard/${path.slice(5)}`;
      try {
        const value =
          body === undefined
            ? await api(target, controller.signal)
            : await postJson(target, body, controller.signal);
        if (
          value &&
          typeof value === "object" &&
          "error" in value &&
          typeof value.error === "string"
        )
          throw new Error(value.error);
        port1.postMessage({ id, value });
      } catch (error) {
        if (!controller.signal.aborted)
          port1.postMessage({
            id,
            error: error instanceof Error ? error.message : "Memory request failed",
          });
      }
    };
    frame.contentWindow?.postMessage("memory:connect", "*", [port2]);
  }

  return (
    <iframe
      className="w-full min-w-0 rounded-xl border border-border"
      style={{ height: "max(640px, calc(100dvh - 222px))" }}
      title="Memory explorer"
      sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      srcDoc={source}
      onLoad={(event) => attach(event.currentTarget)}
    />
  );
}

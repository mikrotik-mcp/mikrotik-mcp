import { createContext, useContext, useSyncExternalStore } from "react";
import type { ComponentProps } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { ViewId } from "./navigation";
import { parseProtocolAccessHash } from "./navigation";

const PageScrollContext = createContext(false);

function subscribeHash(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}

const isProtocolAccess = () => parseProtocolAccessHash(location.hash) !== null;

/** Applies the page's scrolling convention to its portalled menus and dialogs too. */
export function PageScrollArea({ children, ...props }: ComponentProps<typeof ScrollArea>) {
  const active = useContext(PageScrollContext);
  return active ? (
    <ScrollArea type="auto" {...props}>
      {children}
    </ScrollArea>
  ) : (
    children
  );
}

export function DashboardFrame({ view, ...props }: ComponentProps<"div"> & { view: ViewId }) {
  const protocolAccess = useSyncExternalStore(subscribeHash, isProtocolAccess, () => false);
  const proxy =
    view === "whatsapp-proxy" || view === "socks5" || view === "mtproxy" || view === "portal-atlas";
  return (
    <PageScrollContext.Provider value={proxy || (view === "aaa" && protocolAccess)}>
      <div {...props} />
    </PageScrollContext.Provider>
  );
}

export function DashboardMain({ view, ...props }: ComponentProps<"main"> & { view: ViewId }) {
  const active = useContext(PageScrollContext);
  const content = <main {...props} />;
  if (!active && view !== "aaa") return content;
  // Keep the AAA workspace mounted while switching its tabs, including its selected router.
  return (
    <ScrollArea
      key={view}
      type="auto"
      orientation="both"
      className="shell-page-frame"
      data-page-scroll={active}
      viewportProps={{
        className: "shell-page-viewport",
        tabIndex: active ? 0 : undefined,
        role: active ? "region" : undefined,
        "aria-label": active ? "Page content" : undefined,
      }}
    >
      {content}
    </ScrollArea>
  );
}

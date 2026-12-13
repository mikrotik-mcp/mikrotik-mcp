import type { ComponentProps } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { ViewId } from "./navigation";

/** Shared scroll surface for dashboard menus, tabs and portalled dialogs. */
export function PageScrollArea(props: ComponentProps<typeof ScrollArea>) {
  return <ScrollArea type="auto" {...props} />;
}

/** Reset the viewport on page changes while preserving state across tabs of a page. */
export function DashboardMain({ view, ...props }: ComponentProps<"main"> & { view: ViewId }) {
  return (
    <PageScrollArea
      key={view}
      orientation="both"
      className="shell-page-frame"
      viewportProps={{
        className: "shell-page-viewport",
        tabIndex: 0,
        role: "region",
        "aria-label": "Page content",
      }}
    >
      <main {...props} />
    </PageScrollArea>
  );
}

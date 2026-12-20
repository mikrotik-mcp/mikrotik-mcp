import type { ComponentProps } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import type { ViewId } from "../routing/navigation";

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

/** Keep a bounded panel's scrollbars inside its flex or grid allocation. */
export function PanelScrollArea({
  className,
  orientation = "both",
  ...props
}: ComponentProps<typeof ScrollArea>) {
  return (
    <PageScrollArea
      className={cn("panel-scroll", className)}
      orientation={orientation}
      {...props}
    />
  );
}

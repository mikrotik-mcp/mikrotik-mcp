"use client";

import type { ComponentProps } from "react";
import { CodeBlockTabsTrigger } from "fumadocs-ui/components/codeblock";
import { TabsTrigger } from "fumadocs-ui/components/ui/tabs";
import { ClientLogo } from "./client-logo";

export function ClientTabTrigger({
  codeBlock = false,
  children,
  value,
  ...props
}: ComponentProps<typeof TabsTrigger> & { codeBlock?: boolean }) {
  const Trigger = codeBlock ? CodeBlockTabsTrigger : TabsTrigger;
  return (
    <Trigger
      {...props}
      value={value}
      data-mcp-client={value}
      onClick={({ currentTarget }) => {
        // Base UI skips onValueChange when reselecting a plugin after a manual-only client.
        if (currentTarget.getAttribute("aria-selected") !== "true") return;
        const other = document.querySelector<HTMLButtonElement>(
          `[data-mcp-client="${CSS.escape(value)}"][aria-selected="false"]`,
        );
        other?.click();
      }}
    >
      <ClientLogo name={value} />
      {children}
    </Trigger>
  );
}

/** Cult UI @cult-ui/halo-badge, minimal variant. See cult-ui.LICENSE. */
import type { ReactNode } from "react";
import { useMemo } from "react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { badgeVariants } from "./badge";
const layoutTransition = {
  type: "spring" as const,
  bounce: 0,
  duration: 0.32,
};

export function HaloBadge({
  live = false,
  children,
  className,
}: {
  live?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const variant = "ghost",
    tabularNums = true;
  const reduceMotion = useReducedMotion() ?? false;
  const enableLayout = !reduceMotion;
  const pulseTransition = useMemo(
    () => ({
      duration: reduceMotion ? 0 : 1.15,
      ease: "easeInOut" as const,
      repeat: reduceMotion ? 0 : Number.POSITIVE_INFINITY,
    }),
    [reduceMotion],
  );

  const body =
    tabularNums || live ? (
      <span
        className={cn(
          "inline-flex items-center leading-none",
          tabularNums && "font-variant-numeric tabular-nums tracking-tight",
          live && "min-w-[1ch]",
        )}
      >
        {children}
      </span>
    ) : (
      <span className="inline-flex items-center leading-none">{children}</span>
    );

  return (
    <motion.span
      className={cn(badgeVariants({ variant }), "relative", className)}
      layout={enableLayout}
      transition={layoutTransition}
    >
      {live ? (
        <motion.span
          animate={reduceMotion ? { opacity: 1 } : { opacity: [0.35, 1, 0.35] }}
          aria-hidden
          className="size-1.5 shrink-0 translate-y-[0.5px] self-center rounded-full bg-current opacity-90"
          transition={pulseTransition}
        />
      ) : null}
      {body}
    </motion.span>
  );
}

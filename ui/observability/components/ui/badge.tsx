import * as React from "react";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import { AnimatedBadge } from "../beui/registry/components/motion/animated-badge";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-(--pill-radius) border border-transparent px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "border-border bg-secondary text-secondary-foreground [a&]:hover:bg-overlay-08",
        secondary: "bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
        destructive: "bg-bad-soft text-destructive [a&]:hover:brightness-95",
        outline:
          "border-border text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        ghost: "[a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        link: "text-primary underline-offset-4 [a&]:hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: Omit<React.ComponentProps<"span">, "onDrag" | "onDragStart" | "onDragEnd" | "onAnimationStart"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  if (asChild)
    return <Slot.Root className={cn(badgeVariants({ variant }), className)} {...props} />;

  return (
    <AnimatedBadge
      status={variant === "destructive" ? "danger" : variant === "default" ? "info" : "neutral"}
      size="sm"
      showIcon={false}
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };

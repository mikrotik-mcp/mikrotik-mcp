/** Adapted from @cult-ui/copy-button. See cult-ui.LICENSE. */

import * as React from "react";
import { Check, Copy } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { toast } from "../../lib/toast-action";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

const ICON_SPRING = {
  type: "spring" as const,
  duration: 0.3,
  bounce: 0,
};

function iconMotion(reduceMotion: boolean) {
  if (reduceMotion) {
    return {
      initial: { opacity: 1, scale: 1, filter: "blur(0px)" },
      animate: { opacity: 1, scale: 1, filter: "blur(0px)" },
      exit: { opacity: 1, scale: 1, filter: "blur(0px)" },
      transition: { duration: 0 },
    };
  }
  return {
    initial: { opacity: 0, scale: 0.25, filter: "blur(4px)" },
    animate: { opacity: 1, scale: 1, filter: "blur(0px)" },
    exit: { opacity: 0, scale: 0.25, filter: "blur(4px)" },
    transition: ICON_SPRING,
  };
}

export function CopyButton({
  value,
  className,
  variant = "ghost",
  label = "Copy to clipboard",

  ...props
}: React.ComponentProps<typeof Button> & {
  value: string;
  label?: string;
}) {
  const [hasCopied, setHasCopied] = React.useState(false);
  const reduceMotion = useReducedMotion();

  React.useEffect(() => {
    if (hasCopied) {
      const timer = setTimeout(() => setHasCopied(false), 2000);
      return () => clearTimeout(timer);
    }
  }, [hasCopied]);

  const motionProps = iconMotion(!!reduceMotion);

  return (
    <Button
      aria-label={hasCopied ? "Copied to clipboard" : label}
      className={cn("relative shrink-0 motion-safe:active:scale-[0.96]", className)}
      data-copied={hasCopied}
      data-slot="copy-button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setHasCopied(true);
        } catch {
          toast.error("Clipboard unavailable. Select the text and copy it manually.");
        }
      }}
      size="icon"
      variant={variant}
      {...props}
    >
      <span aria-atomic="true" aria-live="polite" className="sr-only">
        {hasCopied ? "Copied" : ""}
      </span>
      <span aria-hidden="true" className="relative inline-flex size-4 items-center justify-center">
        <AnimatePresence initial={false} mode="sync">
          {hasCopied ? (
            <motion.span
              className="absolute inset-0 flex items-center justify-center"
              key="check"
              {...motionProps}
            >
              <Check className="size-4" strokeWidth={2} />
            </motion.span>
          ) : (
            <motion.span
              className="absolute inset-0 flex items-center justify-center"
              key="copy"
              {...motionProps}
            >
              <Copy className="size-4" strokeWidth={2} />
            </motion.span>
          )}
        </AnimatePresence>
      </span>
    </Button>
  );
}

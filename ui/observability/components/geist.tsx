/**
 * The dashboard's component vocabulary, backed by BeUI controls.
 *
 * These were hand-built to Vercel's Geist spec and styled by `.geist-*` rules in
 * `styles.css`. They now delegate to the BeUI adapters under
 * `components/ui/*`, while keeping their original prop signatures so the ~800
 * call sites across the dashboard did not all have to change at once.
 *
 * The one deliberate exception is {@link Select}: the listbox reports changes
 * as `onValueChange(value)` rather than a native `onChange(event)`, and renders
 * its own items instead of `<option>` children. No wrapper can hide that, so its
 * call sites were migrated.
 *
 * As before, `type` is the SEMANTIC variant (success / warning / error / …),
 * never the native button type — which is always "button".
 */
import type { ComponentProps, ReactNode } from "react";
import { Loader } from "@/components/beui/registry/components/motion/loader";
import { Tooltip as BeuiTooltip } from "@/components/beui/registry/components/motion/tooltip";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge as UiBadge } from "@/components/ui/badge";
import { Button as UiButton } from "@/components/ui/button";
import { Card as UiCard } from "@/components/ui/card";
import { Select as KitSelect } from "../kit";
import { cn } from "@/lib/utils";

/** Geist semantic colour variants, shared by Button / Note / Badge / Dot. */
export type GeistType = "default" | "secondary" | "success" | "warning" | "error" | "accent";

/**
 * Geist's semantic types onto the shared button variants. `success` / `warning` /
 * `accent` take the `ghost` shape (which
 * contributes no colour of its own) and paint their surface from the tokens.
 */
const BUTTON_VARIANT = {
  default: "default",
  secondary: "secondary",
  error: "destructive",
  success: "ghost",
  warning: "ghost",
  accent: "ghost",
} as const;

const BUTTON_TONE: Record<GeistType, string> = {
  default: "",
  secondary: "",
  error: "",
  success: "bg-success text-on-sig hover:bg-success/90",
  warning: "bg-warning text-on-sig hover:bg-warning/90",
  accent: "bg-brand text-brand-foreground hover:bg-brand/90",
};

/** Ghost = border-only: no painted surface, semantic colour moves to the text. */
const BUTTON_GHOST: Record<GeistType, string> = {
  default: "border bg-transparent text-foreground hover:bg-accent",
  secondary: "border bg-transparent text-muted-foreground hover:bg-accent",
  error: "border border-destructive/40 bg-transparent text-destructive hover:bg-destructive/10",
  success: "border border-success/40 bg-transparent text-success hover:bg-success/10",
  warning: "border border-warning/40 bg-transparent text-warning hover:bg-warning/10",
  accent: "border border-brand/40 bg-transparent text-brand hover:bg-brand/10",
};

interface ButtonProps extends Omit<ComponentProps<"button">, "type"> {
  /** Geist semantic variant (NOT the native button type — that is always "button"). */
  type?: GeistType;
  size?: "sm" | "md";
  /** Render a quieter, border-only treatment. */
  ghost?: boolean;
  /** Show a spinner and disable while an async action runs. */
  loading?: boolean;
  /** Leading icon node. */
  icon?: ReactNode;
}

/** Geist Button. `type` selects the semantic variant (not the HTML button type). */
export function Button({
  type = "default",
  size = "md",
  ghost = false,
  loading = false,
  icon,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps): ReactNode {
  return (
    <UiButton
      type="button"
      variant={ghost ? "ghost" : BUTTON_VARIANT[type]}
      size={size === "sm" ? "sm" : "default"}
      className={cn(ghost ? BUTTON_GHOST[type] : BUTTON_TONE[type], className)}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <Spinner small /> : icon}
      {/* inline-flex so an icon passed *inside* children (not via the `icon`
          prop) still aligns and gets the gap, instead of collapsing in a bare
          non-flex span. */}
      {children != null && <span className="inline-flex items-center gap-1.5">{children}</span>}
    </UiButton>
  );
}

const NOTE_TONE: Record<GeistType, string> = {
  default: "",
  secondary: "text-muted-foreground",
  success: "border-success/40 text-success",
  warning: "border-warning/40 text-warning",
  error: "border-destructive/40 text-destructive",
  accent: "border-brand/40 text-brand",
};

/** Geist Note — a labelled callout for inline guidance, warnings and errors. */
export function Note({
  type = "default",
  label,
  children,
  className,
}: {
  type?: GeistType;
  /** Bold lead-in label; pass `false` to omit. Defaults to the type name. */
  label?: ReactNode | false;
  children: ReactNode;
  className?: string;
}): ReactNode {
  const lead = label === false ? null : (label ?? type);
  return (
    <Alert role="note" className={cn(NOTE_TONE[type], className)}>
      <AlertDescription className="text-current">
        {lead != null && <b className="font-semibold">{lead}:</b>} {children}
      </AlertDescription>
    </Alert>
  );
}

const BADGE_VARIANT = {
  default: "default",
  secondary: "secondary",
  error: "destructive",
  success: "outline",
  warning: "outline",
  accent: "outline",
} as const;

const BADGE_TONE: Record<GeistType, string> = {
  default: "",
  secondary: "",
  error: "",
  success: "border-success/40 text-success",
  warning: "border-warning/40 text-warning",
  accent: "border-brand/40 text-brand",
};

/** Geist Badge — a small status/label pill. */
export function Badge({
  type = "default",
  children,
  className,
}: {
  type?: GeistType;
  children: ReactNode;
  className?: string;
}): ReactNode {
  return (
    <UiBadge variant={BADGE_VARIANT[type]} className={cn("font-mono", BADGE_TONE[type], className)}>
      {children}
    </UiBadge>
  );
}

const DOT_TONE: Record<GeistType, string> = {
  default: "bg-muted-foreground",
  secondary: "bg-muted-foreground/60",
  success: "bg-success",
  warning: "bg-warning",
  error: "bg-destructive",
  accent: "bg-brand",
};

/** Geist Dot — a coloured status indicator, optionally pulsing. */
export function Dot({
  type = "default",
  pulse = false,
  color,
  className,
}: {
  type?: GeistType;
  pulse?: boolean;
  /** Explicit colour override (e.g. a persisted per-device colour). */
  color?: string;
  className?: string;
}): ReactNode {
  return (
    <span
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        !color && DOT_TONE[type],
        pulse && "animate-pulse",
        className,
      )}
      style={color ? { background: color } : undefined}
    />
  );
}

/** Loading indicator. */
export function Spinner({ small = false }: { small?: boolean }): ReactNode {
  return (
    <Loader variant="spinner" size={small ? 12 : 16} label="Loading" className="text-current" />
  );
}

/** Geist Input, drawn as the kit's text field (Kit-Inputs). */
export function Input({ className, ...rest }: ComponentProps<"input">): ReactNode {
  return (
    <div
      className={cn("kit-input", className)}
      data-mono="true"
      data-disabled={rest.disabled || undefined}
      data-readonly={rest.readOnly || undefined}
    >
      {/* kit-exempt: drawn inside the kit's field frame; keeps the native input props */}
      <input {...rest} />
    </div>
  );
}

/** One choice in a {@link Select}. */
export interface SelectOption {
  value: string;
  label: ReactNode;
}

/**
 * Geist Select, on the kit's Select (Kit-Select). Keeps its original props, so
 * every call site moves to the kit without changes. A label that is not plain
 * text shows its value instead.
 */
export function Select({
  value,
  onValueChange,
  options,
  placeholder,
  className,
  disabled,
  size = "md",
  "aria-label": ariaLabel,
}: {
  value: string;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  size?: "sm" | "md";
  "aria-label"?: string;
}): ReactNode {
  return (
    <KitSelect
      value={value}
      onChange={onValueChange}
      options={options.map((o) => ({
        value: o.value,
        label:
          typeof o.label === "string" || typeof o.label === "number" ? String(o.label) : o.value,
      }))}
      label={ariaLabel ?? placeholder ?? "Choose"}
      placeholder={placeholder}
      disabled={disabled}
      size={size}
      className={className}
    />
  );
}

/** Geist Card — a bordered surface for grouping content. */
export function Card({
  children,
  className,
  hoverable = false,
}: {
  children: ReactNode;
  className?: string;
  hoverable?: boolean;
}): ReactNode {
  return (
    <UiCard
      className={cn(
        "gap-0 py-0",
        hoverable && "transition-colors hover:border-brand/40",
        className,
      )}
    >
      {children}
    </UiCard>
  );
}

/**
 * Geist Tooltip, preserving the existing immediate hover/focus hint with BeUI.
 */
export function Tooltip({
  text,
  children,
  className,
}: {
  text: ReactNode;
  children: ReactNode;
  className?: string;
}): ReactNode {
  return (
    <BeuiTooltip content={text} delay={0} wrapperClassName={className}>
      <span className="inline-flex" tabIndex={0}>
        {children}
      </span>
    </BeuiTooltip>
  );
}

"use client";

import { Menu, X } from "lucide-react";
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import s from "./home.module.css";

export function Navigation({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <div
      className={s.navigation}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          toggle.current?.focus();
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={toggle}
        type="button"
        onClick={() => setOpen(!open)}
        aria-label={open ? "Close navigation" : "Open navigation"}
        aria-controls="main-nav"
        aria-expanded={open}
      >
        {open ? <X size={21} /> : <Menu size={21} />}
      </button>
      <nav id="main-nav" aria-label="Main" data-open={open} onClick={() => setOpen(false)}>
        {children}
      </nav>
    </div>
  );
}

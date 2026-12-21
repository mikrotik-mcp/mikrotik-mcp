"use client";

import { useRef, useState } from "react";
import { installCommands } from "@root/lib/install-commands";
import s from "./home.module.css";

export function Install() {
  const [client, setClient] = useState<keyof typeof installCommands>("Codex");
  const [message, setMessage] = useState("");
  const code = useRef<HTMLElement>(null);
  const command = installCommands[client];

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setMessage("Copied");
    } catch {
      if (code.current) window.getSelection()?.selectAllChildren(code.current);
      setMessage("Copy manually");
    }
  }

  return (
    <div className={s.install}>
      <div className={s.clients} role="group" aria-label="Install MikroTik MCP for">
        {(Object.keys(installCommands) as (keyof typeof installCommands)[]).map((name) => (
          <button
            type="button"
            key={name}
            aria-pressed={client === name}
            onClick={() => {
              setClient(name);
              setMessage("");
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <div className={s.command}>
        <code ref={code}>{command}</code>
        <button
          type="button"
          onClick={copy}
          aria-label={`Copy ${client} install command`}
          title="Copy"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            {message === "Copied" ? (
              <path d="m5 12 4 4L19 6" />
            ) : (
              <>
                <rect x="8" y="8" width="13" height="13" rx="2" />
                <path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v9a1 1 0 0 0 1 1h1" />
              </>
            )}
          </svg>
        </button>
      </div>
      <div className={s.installNote}>
        <span>
          Requires <a href="https://bun.sh">Bun</a> in your terminal.
        </span>
        <span role="status">{message}</span>
      </div>
    </div>
  );
}

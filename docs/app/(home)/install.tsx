"use client";

import Link from "next/link";
import { Tabs, TabsContent, TabsList } from "fumadocs-ui/components/ui/tabs";
import { Check, Copy, Pause, Play } from "lucide-react";
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { clientTabGroup, installCommands } from "@root/lib/install-commands";
import { manualConfigs } from "@root/lib/manual-config";
import { ClientLogo } from "../client-logo";
import { ClientTabTrigger } from "../client-tab-trigger";
import s from "./home.module.css";

export function Snippet({
  title,
  children,
  inline = false,
}: {
  title?: string;
  children: ReactNode;
  inline?: boolean;
}) {
  const [message, setMessage] = useState("");
  const code = useRef<HTMLElement>(null);

  async function copy() {
    if (!code.current) return;
    try {
      await navigator.clipboard.writeText(code.current.textContent);
      setMessage("Copied");
    } catch {
      window.getSelection()?.selectAllChildren(code.current);
      setMessage("Copy manually");
    }
    setTimeout(() => setMessage(""), 2200);
  }

  return (
    <div className={inline ? s.inline : s.snippet}>
      {title && <div>{title}</div>}
      <code ref={code}>{children}</code>
      <button type="button" onClick={copy} aria-label={`Copy ${title ?? "command"}`}>
        {message === "Copied" ? <Check size={16} /> : <Copy size={16} />}
      </button>
      <span role="status">{message}</span>
    </div>
  );
}

function ClientTabs({
  label,
  names,
  children,
}: {
  label: string;
  names: string[];
  children: ReactNode;
}) {
  return (
    <Tabs className={s.install} defaultValue={names[0]} groupId={clientTabGroup}>
      <TabsList className={s.clients} aria-label={label} activateOnFocus>
        {names.map((name) => (
          <ClientTabTrigger key={name} value={name}>
            {name}
          </ClientTabTrigger>
        ))}
      </TabsList>
      {children}
    </Tabs>
  );
}

export function Install() {
  return (
    <ClientTabs label="Plugin client" names={Object.keys(installCommands)}>
      {Object.entries(installCommands).map(([name, command]) => (
        <TabsContent key={name} value={name} keepMounted>
          {name === "Cursor" && (
            <p>
              On macOS or Linux, run from the root of your{" "}
              <a href="https://github.com/mikrotik-mcp/mikrotik-mcp">local checkout</a>, then
              restart Cursor.
            </p>
          )}
          <Snippet title={name}>{command}</Snippet>
        </TabsContent>
      ))}
    </ClientTabs>
  );
}

export function ManualConfig() {
  return (
    <ClientTabs label="Manual client configuration" names={Object.keys(manualConfigs)}>
      {Object.entries(manualConfigs).map(([name, { title, code }]) => (
        <TabsContent key={name} value={name} keepMounted>
          <Snippet title={title}>
            {code.split(/("[^"]+":?|^\[mcp_servers\.mikrotik\]|^command|^args)/gm).map((token, i) =>
              i % 2 ? (
                <span key={i} className={token.endsWith('"') ? s.value : s.key}>
                  {token}
                </span>
              ) : (
                token
              ),
            )}
          </Snippet>
          {name === "ChatGPT" && (
            <p>
              Use your authenticated endpoint or a Secure MCP Tunnel.{" "}
              <Link href="/docs/guides/connecting-clients#chatgpt">Connect ChatGPT →</Link>
            </p>
          )}
        </TabsContent>
      ))}
    </ClientTabs>
  );
}

export function ClientStrip() {
  const [paused, setPaused] = useState(false);
  const clients = [
    "Claude Desktop",
    "Codex",
    "Cursor",
    "ChatGPT",
    "VS Code",
    "Claude Code",
    "Gemini CLI",
    "Windsurf",
    "Zed",
    "Antigravity",
  ];
  return (
    <section className={s.strip} aria-label="MCP clients">
      <Link href="/docs/guides/connecting-clients">Works with your MCP client</Link>
      <button
        onClick={() => setPaused(!paused)}
        aria-label={paused ? "Play animation" : "Pause animation"}
      >
        {paused ? <Play size={14} /> : <Pause size={14} />}
      </button>
      <div data-paused={paused}>
        {[0, 1].map((i) => (
          <div key={i} aria-hidden={i === 1}>
            {clients.map((name) => (
              <span className={s.client} key={name}>
                <ClientLogo name={name} />
                {name}
              </span>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

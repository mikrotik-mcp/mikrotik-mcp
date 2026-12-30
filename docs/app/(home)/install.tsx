"use client";

import Link from "next/link";
import { Tabs, TabsContent, TabsList } from "fumadocs-ui/components/ui/tabs";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { clientTabGroup, installCommands } from "@root/lib/install-commands";
import { manualConfigs } from "@root/lib/manual-config";
import { ClientLogo } from "../client-logo";
import { ClientTabTrigger } from "../client-tab-trigger";
import s from "./home.module.css";

export function Snippet({
  title,
  children,
  inline = false,
  scrollable = false,
}: {
  title?: string;
  children: ReactNode;
  inline?: boolean;
  scrollable?: boolean;
}) {
  const command = inline && typeof children === "string" ? children : "";
  const split = command.lastIndexOf(" ") + 1;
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
      <code
        ref={code}
        tabIndex={scrollable ? 0 : undefined}
        style={command ? ({ "--letters": command.length } as CSSProperties) : undefined}
      >
        {command ? (
          <>
            {command.slice(0, split)}
            <span>{command.slice(split)}</span>
          </>
        ) : (
          children
        )}
      </code>
      <button type="button" onClick={copy} aria-label={`Copy ${title ?? "command"}`}>
        {message === "Copied" ? <Check size={16} /> : <Copy size={16} />}
      </button>
      <span role="status">{message}</span>
    </div>
  );
}

type Client = keyof typeof manualConfigs;

export function Connect({ install }: { install: string }) {
  const [client, setClient] = useState<Client>("Codex");
  // Restoring the saved client can remove the plugin instructions above this anchor.
  useEffect(() => {
    if (location.hash !== "#manual-configuration") return;
    const navigation = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    if (navigation?.type === "back_forward") return;
    const frame = requestAnimationFrame(() => {
      if (location.hash === "#manual-configuration")
        document.getElementById("manual-configuration")?.scrollIntoView({ behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const { title, code } = manualConfigs[client];
  const plugin = Object.hasOwn(installCommands, client)
    ? installCommands[client as keyof typeof installCommands]
    : null;
  return (
    <Tabs
      className={s.setup}
      groupId={clientTabGroup}
      value={client}
      onValueChange={(name) => setClient(name as Client)}
    >
      <div>
        <p className={s.label}>03 / Connect</p>
        <h2 id="plugin-title" data-type="cut">
          Connect your client.
        </h2>
        <p>Choose your AI assistant to see how to connect it to MikroTik MCP.</p>
        <TabsList className={s.clients} aria-label="MCP client" activateOnFocus>
          {Object.keys(manualConfigs).map((name) => (
            <ClientTabTrigger key={name} value={name}>
              {name}
            </ClientTabTrigger>
          ))}
        </TabsList>
        <Link className={s.more} href="/docs/guides/getting-started#install-the-plugin">
          Connect your first router <ArrowUpRight size={16} />
        </Link>
      </div>
      <div className={s.install}>
        {plugin && (
          <>
            <h3>Install the plugin</h3>
            <p>
              With <a href="https://bun.sh">Bun</a> on your client’s PATH, run the commands below.
              The plugin starts the server and dashboard.
            </p>
            {client === "Cursor" && (
              <p>
                On macOS or Linux, run from the root of your{" "}
                <a href="https://github.com/mikrotik-mcp/mikrotik-mcp">local checkout</a>, then
                restart Cursor.
              </p>
            )}
            <Snippet title={client} scrollable>
              {plugin}
            </Snippet>
            <p>Open a new chat and ask “Show my MikroTik dashboard link.”</p>
          </>
        )}
        {/* Keep the anchor outside the tab panel. A hash inside it overrides the saved client on reload. */}
        <div id="manual-configuration">
          <TabsContent key={client} value={client}>
            {client === "ChatGPT" ? (
              <>
                <h3>Connect over HTTPS</h3>
                <p>
                  Use your authenticated endpoint or a Secure MCP Tunnel.{" "}
                  <Link href="/docs/guides/connecting-clients#chatgpt">Connect ChatGPT →</Link>
                </p>
              </>
            ) : (
              <>
                <h3>{plugin ? "Prefer manual setup?" : "Manual setup"}</h3>
                <p>
                  {plugin ? "Skip this step if you installed the plugin. " : ""}Install the CLI with{" "}
                  <a href="https://bun.sh">Bun</a>.
                </p>
                <div className={s.examples}>
                  <Snippet scrollable>{`${install}\nmikrotik-mcp --version`}</Snippet>
                </div>
                <p>
                  Merge this entry into your settings. Replace <code>/path/to/devices.json</code>{" "}
                  with the absolute path to your{" "}
                  <Link href="/docs/guides/multi-device">device file</Link>.
                </p>
              </>
            )}
            <Snippet title={title} scrollable>
              {code
                .split(/("[^"]+":?|^\[mcp_servers\.mikrotik\]|^command|^args)/gm)
                .map((token, i) =>
                  i % 2 ? (
                    <span key={i} className={token.endsWith('"') ? s.value : s.key}>
                      {token}
                    </span>
                  ) : (
                    token
                  ),
                )}
            </Snippet>
            <Link className={s.more} href="/docs/guides/connecting-clients#local-stdio-template">
              Client setup guide <ArrowUpRight size={16} />
            </Link>
          </TabsContent>
        </div>
      </div>
    </Tabs>
  );
}

export function ClientStrip() {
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
    <section data-clients="" className={s.strip} aria-label="MCP clients">
      <Link href="/docs/guides/connecting-clients">Works with your MCP client</Link>
      <div>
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

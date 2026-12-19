import { Cmd } from "../../core/routeros";
import { checkedRead } from "../../home/read";
import type { ToolContext } from "../../core/context";
import { isYes } from "../../utils/yes";

export async function vpnEvidence(ctx: ToolContext) {
  const sessions = [];
  const missing = [];
  const at = Date.now();
  for (const kind of ["WireGuard", "OpenVPN"] as const) {
    try {
      const query =
        kind === "WireGuard"
          ? new Cmd("/interface wireguard peers print").raw(
              "as-value proplist=interface,disabled,last-handshake,rx,tx",
            )
          : new Cmd("/ppp active print")
              .raw("as-value proplist=service,uptime")
              .raw("where")
              .set("service", "ovpn");
      const values = JSON.parse(await checkedRead(query.jsonResult(true), ctx)) as Record<
        string,
        string
      >[];
      if (!Array.isArray(values)) throw new TypeError("Missing session table");
      let i = 0;
      for (const r of values) {
        if (isYes(r.disabled ?? "") || (kind === "OpenVPN" && r.service !== "ovpn")) continue;
        const counter = (v?: string) =>
          v && /^\d+$/.test(v) && Number.isSafeInteger(Number(v)) ? Number(v) : undefined;
        sessions.push({
          kind,
          at,
          ref:
            kind === "WireGuard"
              ? `${(r.interface || "WG").slice(0, 100)} · ${++i}`
              : `Session ${++i}`,
          rxBytes: counter(r.rx),
          txBytes: counter(r.tx),
          age: kind === "WireGuard" ? r["last-handshake"] || undefined : r.uptime || undefined,
        });
      }
    } catch {
      missing.push(kind);
    }
  }
  if (missing.length === 2) throw new Error("Unavailable VPN tables");
  return { sessions: sessions.slice(0, 500), missing };
}

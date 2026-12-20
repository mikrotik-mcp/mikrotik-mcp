import { useState } from "react";
import type { IpIntelligence } from "../../../../src/core/ip-intelligence";
import { postJson } from "../../services/api";
import { TextInput } from "../../kit";
import { MonitorButton } from "../../components/monitoring-ui";
export function IdentityLookup({ append }: { append: (row: unknown, target: string) => void }) {
  const [ip, address] = useState(""),
    [target, setTarget] = useState("NL"),
    [path, setPath] = useState("Gateway"),
    [browser, setRegion] = useState(""),
    [error, warn] = useState(""),
    [busy, wait] = useState(false);
  async function lookup() {
    wait(true);
    warn("");
    try {
      const r = await postJson<IpIntelligence | { error: string }>("/api/ip-intelligence", {
        ip: ip.trim(),
      });
      if ("error" in r) throw new Error(r.error);
      if (!r.public) throw new Error("Use an observed public address.");
      const city = r.providers.city.data,
        org = r.providers.asn.data;
      const code =
        (city?.country as { iso_code?: unknown })?.iso_code ??
        (city?.location as { country_code?: unknown })?.country_code ??
        city?.country_code;
      const asn = org?.autonomous_system_number ?? (org?.isp as { asn?: unknown })?.asn ?? org?.asn;
      append(
        {
          path,
          ip: r.ip,
          at: Date.now(),
          provider: "IP Intelligence",
          asn: typeof asn === "number" || typeof asn === "string" ? String(asn) : undefined,
          browser: browser || undefined,
          database:
            typeof code === "string" && /^[a-z]{2}$/i.test(code) ? code.toUpperCase() : undefined,
        },
        target,
      );
    } catch (e) {
      warn(e instanceof Error ? e.message : "Lookup failed");
    } finally {
      wait(false);
    }
  }
  return (
    <div className="nl-actions">
      <TextInput
        aria-label="Observed public IP"
        value={ip}
        onChange={address}
        placeholder="Observed public IP"
      />
      <TextInput aria-label="Path" value={path} onChange={setPath} placeholder="Path" />
      <TextInput
        aria-label="Target country"
        value={target}
        onChange={(v) => setTarget(v.toUpperCase())}
        placeholder="Target country"
        maxLength={2}
      />
      <TextInput
        aria-label="Browser country"
        value={browser}
        onChange={(v) => setRegion(v.toUpperCase())}
        placeholder="Browser country"
        maxLength={2}
      />
      <MonitorButton
        onClick={lookup}
        disabled={busy || !ip.trim() || !path.trim() || target.length !== 2 || browser.length === 1}
      >
        Look up and compare
      </MonitorButton>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

import { useState } from "react";
import { withToken } from "../services/api";

/** Country flags are served by the dashboard, including on token-protected installations. */
export function CountryFlag({ code }: { code: string }) {
  const [failedCode, setFailedCode] = useState("");
  const iso = code.toLowerCase();
  const known = /^[a-z]{2}$/.test(iso);
  return (
    <span className="monitor-chip ovpn-country" data-known={known || undefined}>
      {known && failedCode !== iso && (
        <img
          width={16}
          height={16}
          alt=""
          src={withToken(`/api/flag/${iso}`)}
          loading="lazy"
          onError={() => setFailedCode(iso)}
        />
      )}
      {known ? iso.toUpperCase() : "—"}
    </span>
  );
}

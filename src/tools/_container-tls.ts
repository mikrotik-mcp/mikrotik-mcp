import { X509Certificate } from "node:crypto";
import { z } from "zod";

export const peerHost = z
  .hostname()
  .max(253)
  .regex(/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,63}$/);
export function tlsProbe(host: string) {
  const name = peerHost.parse(host);
  // Drop session keys and diagnostics inside the container, before crossing SSH.
  return `{ timeout 4 openssl s_client -connect '${name}:443' -servername '${name}' -verify_hostname '${name}' -verify_return_error -showcerts -no_ticket </dev/null 2>&1 && echo MCP_OK; } | awk '
/^-----BEGIN CERTIFICATE-----$/{pem=1}
pem{bytes+=length($0); if(bytes>48000) exit; print}
/^-----END CERTIFICATE-----$/{pem=0}
/^Verify return code: 0 /{ok=1}
/^Verify return code: [1-9]|^verify error:num=/{failed=1}
/^MCP_OK$/{done=1}
END{if(failed) print "verification failed"; else if(done && ok) print "verified"}'`;
}

export function tlsReport(output: string) {
  const unavailable =
    "Error: TLS diagnostic unavailable. Check sh, awk, timeout, OpenSSL, DNS and connectivity.";
  if (output.length > 52000) return unavailable;
  const lines = output.trim().replaceAll("\r", "");
  const verification = lines.split("\n").at(-1);
  if (verification !== "verified" && verification !== "verification failed") return unavailable;
  try {
    const chain = (
      lines.match(/-----BEGIN CERTIFICATE-----[a-zA-Z0-9+/=\n]+-----END CERTIFICATE-----/g) ?? []
    ).map((pem) => {
      const { issuer, subject, validFrom, validTo } = new X509Certificate(pem);
      return { issuer, subject, validFrom, validTo };
    });
    if (verification === "verified" && !chain.length) return unavailable;
    return JSON.stringify({ verification, chain });
  } catch {
    return unavailable;
  }
}
